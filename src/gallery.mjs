// Build a shareable "illustration collection" image for the lap that just
// ended. Each drawing attempt (including a topic that was passed) gets a card
// showing its drawer, reconstructed drawing(s), answer word and result. Several
// variations are supported so the copied/saved image can be tuned:
//   - drawingMode: 'final', 'reveal' (at the first correct answer), or 'both'.
//   - showFirstCorrect / showCorrectPlayers: annotate the winner(s).
//   - showAnswer / showResult and columns: control metadata and layout.
//
// A lap is a range of schedule slots, not a fixed range of turn IDs: passes
// consume extra turn IDs, so turns can shift past a multiple of eight. New
// rooms now persist roundStartIndex/roundStartTurn to make the boundary exact;
// older rooms use a best-effort schedule/order fallback. Drawings and, once a
// turn's claim has ended, the answer word are readable under existing rules.
//
// Reveal-time reconstruction relies on a server timestamp `t` stored on every
// drawing event, which is comparable with the claim's first-correct `at`.
import { ref, get } from './database.mjs';
import { reduceDrawingEvents } from './drawing.mjs';
import { correctEntries } from './rounds.mjs';

const LOGICAL_W = 900;
const LOGICAL_H = 540;
const PAD = 24;

// Which lap (0-based) the just-ended turns belong to.
export function lapIndex(room) {
  const extra = Number(room?.extraRounds);
  return Number.isInteger(extra) && extra >= 0 ? extra : 0;
}

export function lapStartIndex(room) {
  const schedule = Array.isArray(room?.schedule) ? room.schedule : [];
  if (Number.isInteger(room?.roundStartIndex) && room.roundStartIndex >= 0 && room.roundStartIndex <= schedule.length) return room.roundStartIndex;
  if (lapIndex(room) === 0) return 0;
  // Compatibility for matches created before roundStartIndex was persisted:
  // the current round's order is appended as one contiguous schedule segment.
  const order = Array.isArray(room?.order) ? room.order : [];
  if (order.length && order.length <= schedule.length) {
    outer: for (let i = schedule.length - order.length; i >= 0; i--) {
      for (let j = 0; j < order.length; j++) if (schedule[i + j] !== order[j]) continue outer;
      return i;
    }
  }
  return Math.max(0, schedule.length - order.length);
}

// Turns (including individual pass attempts) belonging to the just-ended lap.
// A slot starts with roundStartTurn + its offset. Each pass replaces that slot
// with the next allocated turn ID, but the passed turn itself remains a real
// drawing/result and should appear as its own card in the collection.
export function lapDrawings(room, claims = {}) {
  if (!room) return [];
  const schedule = Array.isArray(room.schedule) ? room.schedule : [];
  const start = lapStartIndex(room);
  const turnIds = room.turnIds || {};
  const hasPersistedBase = Number.isInteger(room.roundStartTurn) && room.roundStartTurn >= 0;
  const hasBase = hasPersistedBase || lapIndex(room) === 0;
  const base = hasPersistedBase ? room.roundStartTurn : hasBase ? 0 : null;
  let nextPassTurn = hasBase ? base + 8 : null;
  const passCount = Object.values(claims || {}).filter(claim => claim?.ended?.reason === 'pass').length;
  const entries = [];

  for (let i = start; i < schedule.length; i++) {
    const uid = schedule[i];
    if (!uid) continue;
    const initialTurn = hasBase ? base + (i - start) : Number(turnIds[i] ?? i);
    const mappedTurn = Number(turnIds[i] ?? initialTurn);
    let turn = initialTurn;
    let attempts = 0;
    if (hasBase) {
      while (claims?.[turn]?.ended?.reason === 'pass' && attempts < passCount) {
        entries.push({ turn, uid, scheduleIndex: i, attempt: attempts, passed: true });
        turn = nextPassTurn++;
        attempts++;
      }
      // The map is authoritative for the final attempt. This also handles
      // incomplete/legacy claim history without losing the last drawing.
      if (Number.isFinite(mappedTurn) && turn !== mappedTurn) turn = mappedTurn;
    }
    if (!Number.isFinite(turn)) continue;
    entries.push({ turn, uid, scheduleIndex: i, attempt: attempts, passed: false });
  }
  return entries;
}

// Pull the raw data for the lap's drawings once, so toggling options re-renders
// the canvas without re-reading Firebase.
export async function fetchLapDetails({ room, code, db, claims, serverOffset = 0 }) {
  const gameId = room.gameId;
  let savedClaims = claims || {};
  // The room phase and claim listeners can arrive in either order for a late
  // joiner, so refresh the claims snapshot before deciding which pass attempts
  // and first-correct timestamps belong in the collection.
  try { const snap = await get(ref(db, `claims/${code}/${gameId}`)); savedClaims = snap.val() || savedClaims; }
  catch { /* fall back to the already-subscribed snapshot */ }
  const entries = lapDrawings(room, savedClaims);
  if (!entries.length) return null;
  const latestSecretAt = entries.reduce((latest,e)=>{
    const at=savedClaims[e.turn]?.ended?.at;
    return Number.isFinite(at)?Math.max(latest,at+2000):latest;
  },0);
  const waitMs = latestSecretAt-(Date.now()+serverOffset)+50;
  // Skip turns can advance immediately. Wait for the same two-second answer
  // reveal gate used by Firebase rules before fetching their secret words.
  if (waitMs > 0) await new Promise(resolve=>setTimeout(resolve,Math.min(waitMs,2500)));
  return Promise.all(entries.map(async (e) => {
    let events = {};
    try { const snap = await get(ref(db, `drawings/${code}/${gameId}/${e.turn}`)); events = snap.val() || {}; }
    catch { events = {}; }
    const keys = Object.keys(events).sort();
    const strokes = reduceDrawingEvents(keys.map((k) => events[k]));
    let word = null;
    try { const snap = await get(ref(db, `secrets/${code}/${gameId}/${e.turn}`)); word = snap.val() || null; }
    catch { word = null; }
    const claim = savedClaims[e.turn] || null;
    const correct = correctEntries(claim);
    const first = correct[0];
    const firstCorrectUid = first?.uid || null;
    const firstCorrectAt = typeof first?.at === 'number' ? first.at : null;
    const firstCorrectName = firstCorrectUid ? (room.players?.[firstCorrectUid]?.name || 'だれか') : null;
    const correctNames = correct.map(entry => ({uid:entry.uid,name:room.players?.[entry.uid]?.name || 'だれか'}));
    return {
      ...e, events, strokes, word, claim,
      name: room.players?.[e.uid]?.name || 'だれか',
      firstCorrectUid, firstCorrectAt, firstCorrectName, correctNames,
      label: resultLabel(claim),
    };
  }));
}

// Reconstruct only the strokes drawn up to `uptoMs`. Returns null when the
// events carry no timestamps (e.g. a turn started before this update), so the
// caller can fall back to the final drawing.
export function reconstructAt(events, uptoMs) {
  const all = Object.keys(events || {}).sort();
  // Mixed old/new clients can leave only some events timestamped. In that case
  // a partial timeline would be misleading, so the caller falls back to final.
  if (!all.length || all.some((k) => typeof events[k]?.t !== 'number')) return null;
  // Keep the push-key order: events created in the same millisecond must still
  // replay in their original order (especially undo/clear operations).
  const included = all.filter((k) => events[k].t <= uptoMs);
  return reduceDrawingEvents(included.map((k) => events[k]));
}

function drawSegment(ctx, stroke, sx, sy) {
  if (typeof stroke?.points !== 'string') return;
  let pts;
  try { pts = JSON.parse(stroke.points); } catch { return; }
  if (!Array.isArray(pts) || !pts.length) return;
  ctx.strokeStyle = stroke.color || '#393632';
  ctx.lineWidth = Math.max(1, (Number(stroke.width) || 5) * sx);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(pts[0][0] * sx, pts[0][1] * sy);
  if (pts.length === 1) ctx.lineTo(pts[0][0] * sx + sx, pts[0][1] * sy + sy);
  else for (const p of pts.slice(1)) ctx.lineTo(p[0] * sx, p[1] * sy);
  ctx.stroke();
}

function renderThumb(size, strokes) {
  const c = document.createElement('canvas');
  c.width = size; c.height = size;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, size, size);
  const sx = size / LOGICAL_W, sy = size / LOGICAL_H;
  for (const stroke of strokes) {
    if (stroke?.segments) { for (const seg of stroke.segments) drawSegment(ctx, seg, sx, sy); continue; }
    drawSegment(ctx, stroke, sx, sy);
  }
  return c;
}

export function resultLabel(claim) {
  if (!claim?.ended) return '終了';
  const n = correctEntries(claim).length;
  const reason = claim.ended.reason;
  if (reason === 'pass') return 'パス';
  if (reason === 'skip') return '出題者離席';
  if (reason === 'time') return n ? `時間切れ（${n}人正解）` : '時間切れ';
  if (reason === 'whistle') return n ? `ホイッスル（${n}人正解）` : 'ホイッスル';
  if (reason === 'full') return `正解 ${n}人`;
  return n ? `正解 ${n}人` : '終了';
}

function resultColor(label) {
  if (label.startsWith('正解')) return '#3f9d6b';
  if (label.startsWith('時間切れ')) return '#b0783a';
  if (label.startsWith('ホイッスル')) return '#6d83a3';
  if (label === 'パス' || label === '出題者離席') return '#9a8f86';
  return '#6b6258';
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function truncate(ctx, text, max) {
  if (ctx.measureText(text).width <= max) return text;
  let t = text;
  while (t.length > 1 && ctx.measureText(t + '…').width > max) t = t.slice(0, -1);
  return t + '…';
}

const FONT = '"Hiragino Sans","Yu Gothic","Noto Sans JP",sans-serif';

function drawCell(ctx, d, x, y, cellW, cellH, opts) {
  ctx.fillStyle = '#ffffff';
  roundRect(ctx, x, y, cellW, cellH, 18); ctx.fill();
  ctx.strokeStyle = '#ece6dc'; ctx.lineWidth = 2;
  roundRect(ctx, x, y, cellW, cellH, 18); ctx.stroke();

  const both = opts.mode === 'both';
  const hasFirst = Number.isFinite(d.firstCorrectAt);
  const reveal = hasFirst ? reconstructAt(d.events, d.firstCorrectAt) : null;
  const finalStrokes = d.strokes;
  let panels;
  if (opts.mode === 'final') panels = [{ s: finalStrokes, cap: '' }];
  else if (opts.mode === 'reveal') panels = [{ s: reveal || finalStrokes, cap: reveal ? '正解時点' : hasFirst ? '最終（代用）' : '正解なし・最終' }];
  else panels = [
    { s: reveal || [], cap: reveal ? '正解時点' : hasFirst ? '正解時点の記録なし' : '正解なし' },
    { s: finalStrokes, cap: '最終' },
  ];

  const areaW = cellW - 2 * PAD;
  const gap = 12;
  const thumbSize = panels.length === 1 ? Math.min(240, areaW) : (areaW - gap) / 2;
  const totalW = panels.length * thumbSize + (panels.length - 1) * gap;
  const startX = x + (cellW - totalW) / 2;
  const ty = y + 16;
  panels.forEach((p, i) => {
    const tx = startX + i * (thumbSize + gap);
    const t = renderThumb(Math.round(thumbSize), p.s);
    ctx.drawImage(t, tx, ty, thumbSize, thumbSize);
    if (p.cap) { ctx.fillStyle = '#a99e92'; ctx.font = `500 16px ${FONT}`; ctx.textAlign = 'center'; ctx.fillText(p.cap, tx + thumbSize / 2, ty + thumbSize + 18); }
  });

  let ny = ty + thumbSize + (both ? 34 : 14);
  ctx.textAlign = 'center';
  ctx.fillStyle = '#473c37'; ctx.font = `bold 26px ${FONT}`;
  ctx.fillText(truncate(ctx, d.name, cellW - 24), x + cellW / 2, ny);
  ny += 30;
  if (opts.showFirstCorrect && d.firstCorrectName) {
    ctx.fillStyle = '#c98a2e'; ctx.font = `600 20px ${FONT}`;
    ctx.fillText(`🥇 ${truncate(ctx, d.firstCorrectName, cellW - 24)}`, x + cellW / 2, ny); ny += 28;
  }
  if (opts.showCorrectPlayers && d.correctNames?.length) {
    const names = d.correctNames.filter(item => !opts.showFirstCorrect || item.uid !== d.firstCorrectUid).map(item => item.name);
    if (names.length) {
      ctx.fillStyle = '#51816a'; ctx.font = `500 18px ${FONT}`;
      ctx.fillText(truncate(ctx, `正解者：${names.join('・')}`, cellW - 24), x + cellW / 2, ny); ny += 26;
    }
  }
  if (opts.showAnswer) {
    ctx.fillStyle = '#6b6258'; ctx.font = `500 22px ${FONT}`;
    ctx.fillText(d.word ? `お題：${d.word}` : 'お題：？', x + cellW / 2, ny); ny += 28;
  }
  if (opts.showResult) {
    ctx.fillStyle = resultColor(d.label); ctx.font = `bold 22px ${FONT}`;
    ctx.fillText(d.label, x + cellW / 2, ny);
  }
}

export function renderLapGallery(detail, room, code, options = {}) {
  if (!detail || !detail.length) return null;
  const requestedMode = options.drawingMode || 'final';
  const mode = ['final','reveal','both'].includes(requestedMode) ? requestedMode : 'final';
  const showFirstCorrect = !!options.showFirstCorrect;
  const showCorrectPlayers = !!options.showCorrectPlayers;
  const showAnswer = options.showAnswer !== false;
  const showResult = options.showResult !== false;
  const both = mode === 'both';
  const cellW = both ? 500 : 360;
  const cellH = 450;
  const n = detail.length;
  const requestedColumns = Number(options.columns);
  const cols = Number.isInteger(requestedColumns) && requestedColumns >= 1 && requestedColumns <= 4
    ? Math.min(n, requestedColumns)
    : n <= 4 ? 2 : n <= 6 ? 3 : 4;
  const rows = Math.ceil(n / cols);
  const titleH = 150, footerH = 64;
  const W = cols * cellW + (cols + 1) * PAD;
  const H = titleH + rows * cellH + (rows + 1) * PAD + footerH;
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#f8f7f2';
  ctx.fillRect(0, 0, W, H);

  const lap = lapIndex(room);
  const lapLabel = `第${lap + 1}周`;
  const modeLabel = mode === 'final' ? '（最終の絵）' : mode === 'reveal' ? '（正解時点の絵）' : '（正解時点＋最終）';
  ctx.textAlign = 'center';
  ctx.fillStyle = '#473c37';
  ctx.font = `bold 46px ${FONT}`;
  ctx.fillText('🎨 おえかきバトル！ イラスト全集', W / 2, 70, W - 32);
  ctx.fillStyle = '#8a7d70';
  ctx.font = `600 24px ${FONT}`;
  ctx.fillText(`${lapLabel}　全${n}枚の絵${modeLabel}`, W / 2, 112, W - 32);

  detail.forEach((d, idx) => {
    const r = Math.floor(idx / cols), c = idx % cols;
    const x = PAD + c * (cellW + PAD);
    const y = titleH + PAD + r * (cellH + PAD);
    drawCell(ctx, d, x, y, cellW, cellH, { mode, showFirstCorrect, showCorrectPlayers, showAnswer, showResult });
  });

  ctx.fillStyle = '#b3a89c';
  ctx.font = `16px ${FONT}`;
  ctx.fillText(`合言葉 ${code}　｜　おえかきバトル！`, W / 2, H - 24);

  return { canvas, label: `おえかきバトル ${lapLabel} イラスト全集` };
}

export async function buildLapGallery({ room, code, db, claims, options }) {
  const detail = await fetchLapDetails({ room, code, db, claims });
  if (!detail) return null;
  return renderLapGallery(detail, room, code, options);
}

const {test}=require('node:test');
const assert=require('node:assert/strict');

test('最初の周は開始位置から描いた人の順に列挙する',async()=>{
  const {lapIndex,lapStartIndex,lapDrawings}=await import('../src/gallery.mjs');
  const room={extraRounds:0,roundStartIndex:0,roundStartTurn:0,turn:2,turnIds:null,
    schedule:['a','b','c'],players:{a:{},b:{},c:{}}};
  assert.equal(lapIndex(room),0);
  assert.equal(lapStartIndex(room),0);
  assert.deepEqual(lapDrawings(room).map(e=>e.uid),['a','b','c']);
  assert.deepEqual(lapDrawings(room).map(e=>e.turn),[0,1,2]);
});

test('パスでターンIDがずれても今の周を正しく集め、パス前の絵も含める',async()=>{
  const {lapIndex,lapDrawings}=await import('../src/gallery.mjs');
  // 前の周の3枠の後、次の周は turn 11 から開始。d が2回、eが1回
  // パスすると、差し替えIDは順に19/20/21。fは通常どおり13。
  const room={extraRounds:1,roundStartIndex:3,roundStartTurn:11,turn:13,
    turnIds:{0:0,1:1,2:2,3:20,4:21,5:13},
    schedule:['a','b','c','d','e','f'],players:{}};
  const claims={11:{ended:{reason:'pass'}},19:{ended:{reason:'pass'}},12:{ended:{reason:'pass'}},20:{ended:{reason:'time'}},21:{ended:{reason:'full'}}};
  assert.equal(lapIndex(room),1);
  const entries=lapDrawings(room,claims);
  assert.deepEqual(entries.map(e=>e.turn),[11,19,20,12,21,13]);
  assert.deepEqual(entries.map(e=>e.uid),['d','d','d','e','e','f']);
  assert.deepEqual(entries.map(e=>e.passed),[true,true,false,true,false,false]);
});

test('開始時点では新しいメタデータがなくても最初の周のパスを保持する',async()=>{
  const {lapDrawings}=await import('../src/gallery.mjs');
  const room={extraRounds:0,turnIds:{0:8},schedule:['a'],players:{}};
  const claims={0:{ended:{reason:'pass'}},8:{ended:{reason:'time'}}};
  assert.deepEqual(lapDrawings(room,claims).map(e=>e.turn),[0,8]);
});

test('最終ランキングでは roundStartIndex 以降の最後の周だけを集める',async()=>{
  const {lapIndex,lapDrawings}=await import('../src/gallery.mjs');
  // 2周前にパスが何度あって turn ID が 8 の倍数からずれていても、
  // 保存した開始位置・開始IDが最後の周を正確に特定する。
  const room={extraRounds:2,roundStartIndex:6,roundStartTurn:25,turn:28,
    turnIds:{0:0,1:1,2:8,3:9,4:16,5:17,6:25,7:26,8:27,9:28},
    schedule:['a','b','c','d','e','f','g','h','i','j'],players:{}};
  assert.equal(lapIndex(room),2);
  assert.deepEqual(lapDrawings(room).map(e=>e.turn),[25,26,27,28]);
  assert.deepEqual(lapDrawings(room).map(e=>e.uid),['g','h','i','j']);
});

test('正解時点の絵は、最初の正解時刻までに描かれた線だけを再現する',async()=>{
  const {reconstructAt}=await import('../src/gallery.mjs');
  const events={
    a:{color:'#000',width:5,points:'[[0,0],[1,1]]',t:1000},
    b:{action:'undo',t:2000},
    c:{color:'#f00',width:5,points:'[[10,10]]',t:3000},
  };
  // 正解は t=2500。a と b は含み、c は含めない。undo で a が消えるので空になる。
  assert.deepEqual(reconstructAt(events,2500),[]);
  // 全期間なら a→undo→c で c だけ残る
  assert.equal(reconstructAt(events,5000).length,1);
  // 正解が t=500 なら何も描かれていない
  assert.deepEqual(reconstructAt(events,500),[]);
});

test('タイムスタンプのない絵や混在データは時間を再現できず null を返す',async()=>{
  const {reconstructAt}=await import('../src/gallery.mjs');
  assert.equal(reconstructAt({a:{color:'#000',width:5,points:'[[0,0]]'}},5000),null);
  assert.equal(reconstructAt({a:{color:'#000',width:5,points:'[[0,0]]',t:1000},b:{action:'undo'}},5000),null);
});

test('時間切れは正解者がいても結果として優先し、パスは独立表示する',async()=>{
  const {resultLabel}=await import('../src/gallery.mjs');
  assert.equal(resultLabel({slots:{s0:{uid:'a'}},ended:{reason:'time',at:10}}),'時間切れ（1人正解）');
  assert.equal(resultLabel({ended:{reason:'pass',at:10}}),'パス');
  assert.equal(resultLabel({slots:{s0:{uid:'a'}},ended:{reason:'full',at:10}}),'正解 1人');
});

test('列数と絵の種類を選んで合成し、正解時点の記録がない場合は明記する',async()=>{
  const {renderLapGallery}=await import('../src/gallery.mjs');
  const previousDocument=global.document;
  const labels=[];
  const ctx={
    fillRect(){},beginPath(){},moveTo(){},arcTo(){},closePath(){},fill(){},stroke(){},drawImage(){},
    measureText(text){return {width:String(text).length*10};},fillText(text){labels.push(String(text));},
  };
  global.document={createElement:()=>({width:0,height:0,style:{},getContext:()=>ctx})};
  try{
    const detail=[{strokes:[],events:{},firstCorrectAt:null,firstCorrectName:null,correctNames:[],name:'描き手',word:'ねこ',label:'時間切れ'}];
    const room={extraRounds:0};
    const final=renderLapGallery(detail,room,'ABC123',{drawingMode:'final',columns:1});
    assert.equal(final.canvas.width,408);
    const both=renderLapGallery(detail,room,'ABC123',{drawingMode:'both',columns:1});
    assert.equal(both.canvas.width,548);
    assert.ok(labels.includes('正解なし'));
    assert.ok(labels.includes('最終'));
  }finally{global.document=previousDocument;}
});

test('schedule の空スロットはカードに含めない',async()=>{
  const {lapDrawings}=await import('../src/gallery.mjs');
  const room={extraRounds:0,roundStartIndex:0,roundStartTurn:0,turn:1,turnIds:null,
    schedule:['a',null,'c'],players:{a:{},c:{}}};
  assert.deepEqual(lapDrawings(room).map(e=>e.uid),['a','c']);
});

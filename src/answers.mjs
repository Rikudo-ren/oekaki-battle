// Keep answer comparison, displayed letter counts, hints, and secret answer keys in sync.
export const MAX_ENGLISH_ANSWER_LENGTH = 20;

export function normalizeAnswer(value, language = 'ja') {
  const text = String(value ?? '').trim().normalize('NFKC');
  return language === 'en' ? text.toLowerCase().replace(/\s+/g, '') : text;
}

export function isValidAnswer(value, language = 'ja') {
  const answer = normalizeAnswer(value, language);
  return language === 'en' ? /^[a-z]+$/.test(answer) : /^[\u3041-\u3096ー]+$/.test(answer);
}

export function answerLength(value, language = 'ja') {
  return Array.from(normalizeAnswer(value, language)).length;
}

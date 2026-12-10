/**
 * Bilingual VI / EN helpers for HuuDuyChess Studio.
 */

let currentLang = 'vi';

export function getLang() {
  return currentLang;
}

export function setLang(lang) {
  currentLang = lang === 'en' ? 'en' : 'vi';
  return currentLang;
}

export function tr(vi, en) {
  return currentLang === 'en' ? en : vi;
}

export function pick(bilingual, fallback = '') {
  if (!bilingual) return fallback;
  if (typeof bilingual === 'string') return bilingual;
  const lang = getLang();
  return bilingual[lang] || bilingual.vi || bilingual.en || fallback;
}

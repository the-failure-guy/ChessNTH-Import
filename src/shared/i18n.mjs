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

// Piece letters of the Vietnamese algebraic notation, as on the website: Vua, Hậu, Xe, Tượng, Mã
// (pawns have none). English K Q R B N -> V H X T M.
const VI_PIECE_LETTERS = { K: 'V', Q: 'H', R: 'X', B: 'T', N: 'M' };

let currentNotation = null; // 'vi' | 'en'; null = follow the language

/** The piece letters moves are shown with: 'vi' (V H X T M) or 'en' (K Q R B N). */
export function getNotation() {
  return currentNotation || currentLang;
}

export function setNotation(notation) {
  currentNotation = notation === 'vi' || notation === 'en' ? notation : null;
  return getNotation();
}

/**
 * Moves in algebraic notation (Nf3, Bxe5+, e8=Q, O-O, or a whole line "1. e4 e5 2. Nf3") written
 * with the chosen piece letters: Vietnamese gives Mf3, Txe5+, e8=H. Only for display: stored
 * moves, PGN and FEN keep the English letters. Squares are lowercase and castling is O-O, so only
 * the piece letters change.
 */
export function localizeSan(text, notation = getNotation()) {
  if (text === null || text === undefined) return '';
  const s = String(text);
  if (notation !== 'vi') return s;
  return s.replace(/[KQRBN]/g, letter => VI_PIECE_LETTERS[letter]);
}

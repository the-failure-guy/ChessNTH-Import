/**
 * ChessBase database reader (.cbh index + .cbg games + .cbp players + .cbt tournaments).
 *
 * Decodes games (main line and variations) into PGN, so every PGN feature of the Studio
 * (step through moves, extract an exercise / puzzle, batch import) works on ChessBase files.
 *
 * The record layouts, the setup-position bit stream and the move tables follow cbh2pgn
 * (https://github.com/asdfjkl/cbh2pgn), Copyright (c) 2022 Dominik Klein, MIT License.
 *
 * Not decoded: Chess960 games, games with ChessBase's "special encoding" flag, and
 * annotations / comments (.cba). Such games are skipped and reported.
 */
import { Chess, fen as fenLib } from '../../vendor/chessops.js';
import { parseMoveOnPosition } from './chessLogic.mjs';

const CBH_RECORD_SIZE = 46;
const CBP_RECORD_SIZE = 67;
const CBT_RECORD_SIZE = 99;

// .cbg game header (first 4 bytes, big endian)
const MASK_NOT_ENCODED = 0x80000000;
const MASK_NOT_INITIAL = 0x40000000;
const MASK_SPECIAL_ENCODING = 0x4000000;
const MASK_IS_960 = 0xa000000;
const MASK_GAME_LEN = 0x00ffffff;

/**
 * Text encodings a ChessBase file may use (ChessBase writes the Windows ANSI code page).
 * Vietnamese databases are usually typed in Windows-1252, with "Ð" (Eth) standing in for "Đ".
 */
export const CHESSBASE_ENCODINGS = ['windows-1252', 'windows-1258', 'utf-8'];

// One-byte move codes: [piece letter, piece number, dx, dy] per code (dx = file step, dy = rank step).
// Pawn steps are from the moving side's point of view (black pawns are flipped).
const MOVE_TABLE = (() => {
  const t = new Map();
  const add = (role, nr, codes, deltas) => codes.forEach((code, i) => t.set(code, { role, nr, dx: deltas[i][0], dy: deltas[i][1] }));
  const LINE = [[0, 1], [0, 2], [0, 3], [0, 4], [0, 5], [0, 6], [0, 7], [1, 0], [2, 0], [3, 0], [4, 0], [5, 0], [6, 0], [7, 0]];
  const DIAG = [[1, 1], [2, 2], [3, 3], [4, 4], [5, 5], [6, 6], [7, 7], [1, 7], [2, 6], [3, 5], [4, 4], [5, 3], [6, 2], [7, 1]];
  const KNIGHT = [[2, 1], [1, 2], [-1, 2], [-2, 1], [-2, -1], [-1, -2], [1, -2], [2, -1]];
  const PAWN = [[0, 1], [0, 2], [1, 1], [-1, 1]];
  const KING = [[0, 1], [1, 1], [1, 0], [1, 7], [0, 7], [7, 7], [7, 0], [7, 1], [2, 0], [-2, 0]];

  add('k', 0, [0x49, 0x39, 0xd8, 0x5d, 0xc2, 0xb1, 0xb2, 0x47, 0x76, 0xb5], KING);
  add('q', 0, [0xa5, 0xb8, 0xcb, 0x53, 0x7f, 0x6b, 0x8d, 0x79, 0xbe, 0xeb, 0x21, 0x99, 0xd2, 0x57, 0x4d, 0xb4, 0xbf, 0x62, 0xbd, 0x24, 0x96, 0xa7, 0x48, 0x28, 0x6e, 0x2f, 0x5a, 0x18], [...LINE, ...DIAG]);
  add('q', 1, [0xe5, 0x94, 0x50, 0x11, 0xea, 0x31, 0x01, 0x5c, 0x95, 0xca, 0xd3, 0x1d, 0x7e, 0xef, 0x44, 0x80, 0xa0, 0x1f, 0x83, 0x00, 0x4b, 0x67, 0x20, 0x5b, 0x2a, 0x92, 0xb6, 0x60], [...LINE, ...DIAG]);
  add('q', 2, [0x1a, 0x42, 0x0f, 0x0d, 0xb0, 0xd1, 0x23, 0xf0, 0x7a, 0x54, 0x4f, 0xf4, 0xa8, 0x72, 0xe7, 0x40, 0x38, 0x59, 0x87, 0xe8, 0x6c, 0x86, 0x04, 0xf1, 0x8c, 0xce, 0x6a, 0xdb], [...LINE, ...DIAG]);
  add('r', 0, [0x4e, 0xf8, 0x43, 0xd7, 0x63, 0x9c, 0xe6, 0x2e, 0xc6, 0x26, 0x88, 0x30, 0x61, 0x6f], LINE);
  add('r', 1, [0x14, 0xa9, 0x68, 0xee, 0xfb, 0x77, 0xe2, 0xa6, 0x05, 0x8b, 0xa1, 0x98, 0x32, 0x52], LINE);
  add('r', 2, [0x81, 0x82, 0x9a, 0x1b, 0x9d, 0x0a, 0x2b, 0x8f, 0xcd, 0xed, 0x10, 0x74, 0x69, 0xd6], LINE);
  add('b', 0, [0x02, 0x97, 0xe1, 0x41, 0xc3, 0x7c, 0xe4, 0x06, 0xb7, 0x55, 0xd9, 0x2c, 0xae, 0x37], DIAG);
  add('b', 1, [0xf6, 0x3f, 0x08, 0x93, 0x73, 0x5e, 0x78, 0x35, 0xf2, 0x6d, 0x71, 0xa2, 0xf3, 0x16], DIAG);
  add('b', 2, [0x51, 0xb9, 0x45, 0x3b, 0x56, 0x91, 0xfd, 0xab, 0x66, 0x3e, 0x46, 0xb3, 0xfc, 0xc8], DIAG);
  add('n', 0, [0x58, 0x3d, 0xfa, 0xe9, 0xba, 0xd4, 0xdd, 0x4a], KNIGHT);
  add('n', 1, [0xc4, 0x0e, 0xfe, 0x5f, 0x75, 0x07, 0x89, 0x34], KNIGHT);
  add('n', 2, [0x9b, 0xc0, 0xe3, 0xa3, 0xac, 0xc9, 0xec, 0x27], KNIGHT);
  add('p', 0, [0x2d, 0xc1, 0x8e, 0xf5], PAWN);
  add('p', 1, [0x64, 0x17, 0x70, 0xa4], PAWN);
  add('p', 2, [0x7b, 0xda, 0xe0, 0x85], PAWN);
  add('p', 3, [0xc5, 0x0b, 0x90, 0xf9], PAWN);
  add('p', 4, [0x84, 0xff, 0x15, 0x36], PAWN);
  add('p', 5, [0x09, 0x9e, 0x7d, 0xde], PAWN);
  add('p', 6, [0xbb, 0xdf, 0xbc, 0x3a], PAWN);
  add('p', 7, [0x12, 0x33, 0x13, 0x19], PAWN);
  return t;
})();

const CODE_CASTLE_SHORT = 0x76;
const CODE_CASTLE_LONG = 0xb5;
const CODE_TWO_BYTE = 0x29;
const CODE_VARIATION_START = 0xdc;
const CODE_VARIATION_END = 0x0c;
const CODE_SKIP = 0x9f;
const CODE_NULL_MOVE = 0xaa;
// Codes that do not advance the move counter
const SPECIAL_CODES = new Set([CODE_TWO_BYTE, CODE_VARIATION_START, CODE_VARIATION_END, CODE_SKIP]);

// De-obfuscation table of two-byte moves
const DEOBFUSCATE_2B = [
  0xa2, 0x95, 0x43, 0xf5, 0xc1, 0x3d, 0x4a, 0x6c, 0x53, 0x83, 0xcc, 0x7c, 0xff, 0xae, 0x68, 0xad,
  0xd1, 0x92, 0x8b, 0x8d, 0x35, 0x81, 0x5e, 0x74, 0x26, 0x8e, 0xab, 0xca, 0xfd, 0x9a, 0xf3, 0xa0,
  0xa5, 0x15, 0xfc, 0xb1, 0x1e, 0xed, 0x30, 0xea, 0x22, 0xeb, 0xa7, 0xcd, 0x4e, 0x6f, 0x2e, 0x24,
  0x32, 0x94, 0x41, 0x8c, 0x6e, 0x58, 0x82, 0x50, 0xbb, 0x02, 0x8a, 0xd8, 0xfa, 0x60, 0xde, 0x52,
  0xba, 0x46, 0xac, 0x29, 0x9d, 0xd7, 0xdf, 0x08, 0x21, 0x01, 0x66, 0xa3, 0xf1, 0x19, 0x27, 0xb5,
  0x91, 0xd5, 0x42, 0x0e, 0xb4, 0x4c, 0xd9, 0x18, 0x5f, 0xbc, 0x25, 0xa6, 0x96, 0x04, 0x56, 0x6a,
  0xaa, 0x33, 0x1c, 0x2b, 0x73, 0xf0, 0xdd, 0xa4, 0x37, 0xd3, 0xc5, 0x10, 0xbf, 0x5a, 0x23, 0x34,
  0x75, 0x5b, 0xb8, 0x55, 0xd2, 0x6b, 0x09, 0x3a, 0x57, 0x12, 0xb3, 0x77, 0x48, 0x85, 0x9b, 0x0f,
  0x9e, 0xc7, 0xc8, 0xa1, 0x7f, 0x7a, 0xc0, 0xbd, 0x31, 0x6d, 0xf6, 0x3e, 0xc3, 0x11, 0x71, 0xce,
  0x7d, 0xda, 0xa8, 0x54, 0x90, 0x97, 0x1f, 0x44, 0x40, 0x16, 0xc9, 0xe3, 0x2c, 0xcb, 0x84, 0xec,
  0x9f, 0x3f, 0x5c, 0xe6, 0x76, 0x0b, 0x3c, 0x20, 0xb7, 0x36, 0x00, 0xdc, 0xe7, 0xf9, 0x4f, 0xf7,
  0xaf, 0x06, 0x07, 0xe0, 0x1a, 0x0a, 0xa9, 0x4b, 0x0c, 0xd6, 0x63, 0x87, 0x89, 0x1d, 0x13, 0x1b,
  0xe4, 0x70, 0x05, 0x47, 0x67, 0x7b, 0x2f, 0xee, 0xe2, 0xe8, 0x98, 0x0d, 0xef, 0xcf, 0xc4, 0xf4,
  0xfb, 0xb0, 0x17, 0x99, 0x64, 0xf2, 0xd4, 0x2a, 0x03, 0x4d, 0x78, 0xc6, 0xfe, 0x65, 0x86, 0x88,
  0x79, 0x45, 0x3b, 0xe5, 0x49, 0x8f, 0x2d, 0xb9, 0xbe, 0x62, 0x93, 0x14, 0xe9, 0xd0, 0x38, 0x9c,
  0xb2, 0xc2, 0x59, 0x5d, 0xb6, 0x72, 0x51, 0xf8, 0x28, 0x7e, 0x61, 0x39, 0xe1, 0xdb, 0x69, 0x80,
];

// Setup position: 5-bit piece codes in the bit stream
const SETUP_PIECES = {
  0b10001: 'K', 0b10010: 'Q', 0b10011: 'N', 0b10100: 'B', 0b10101: 'R', 0b10110: 'P',
  0b11001: 'k', 0b11010: 'q', 0b11011: 'n', 0b11100: 'b', 0b11101: 'r', 0b11110: 'p',
};

const FILES = 'abcdefgh';
const squareName = (x, y) => `${FILES[x]}${y + 1}`;

const readU24 = (b, o) => (b[o] << 16) | (b[o + 1] << 8) | b[o + 2];
const readU32 = (b, o) => ((b[o] << 24) >>> 0) + ((b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]);
const readU16 = (b, o) => (b[o] << 8) | b[o + 1];

function makeDecoder(encoding) {
  const enc = CHESSBASE_ENCODINGS.includes(encoding) ? encoding : 'windows-1252';
  let fallback;
  try {
    fallback = new TextDecoder(enc);
  } catch {
    fallback = new TextDecoder('windows-1252');
  }
  const utf8 = new TextDecoder('utf-8', { fatal: true });
  return bytes => {
    let end = bytes.indexOf(0);
    if (end < 0) end = bytes.length;
    const slice = bytes.subarray(0, end);
    let text;
    // Newer databases may hold UTF-8: use it when the bytes are valid UTF-8 with non-ASCII characters
    if (slice.some(c => c >= 0x80)) {
      try {
        text = utf8.decode(slice);
      } catch {
        text = fallback.decode(slice);
      }
    } else {
      text = fallback.decode(slice);
    }
    if (enc === 'windows-1252') text = text.replace(/Ð/g, 'Đ').replace(/ð/g, 'đ');
    return text.normalize('NFC').trim();
  };
}

/** Header size of a .cbp / .cbt file (32 for current versions, 28 for old ones), or 0 when unreadable. */
function namesHeaderSize(bytes) {
  if (!bytes || bytes.length < 28) return 0;
  return bytes[0x18] === 4 ? 32 : bytes[0x18] === 0 ? 28 : 32;
}

function readPlayer(cbp, id, decode) {
  const head = namesHeaderSize(cbp);
  const off = head + id * CBP_RECORD_SIZE;
  if (!head || off + CBP_RECORD_SIZE > cbp.length) return '';
  const last = decode(cbp.subarray(off + 9, off + 39));
  const first = decode(cbp.subarray(off + 39, off + 59));
  return last && first ? `${last}, ${first}` : last || first;
}

function readTournament(cbt, id, decode) {
  const head = namesHeaderSize(cbt);
  const off = head + id * CBT_RECORD_SIZE;
  if (!head || off + CBT_RECORD_SIZE > cbt.length) return { title: '', place: '' };
  return { title: decode(cbt.subarray(off + 9, off + 49)), place: decode(cbt.subarray(off + 49, off + 79)) };
}

/**
 * Board tracker in ChessBase terms: each piece is "the n-th piece of its kind", which is what the
 * one-byte move codes name. Squares are indexed x * 8 + y (a1, a2, ... a8, b1, ...).
 */
class CbBoard {
  constructor() {
    this.sq = new Array(64).fill(null); // { kind: 'Q' | 'q' | ..., nr }
    this.lists = {}; // kind -> array of square index or null
  }

  clone() {
    const c = new CbBoard();
    c.sq = this.sq.map(p => (p ? { ...p } : null));
    for (const [k, arr] of Object.entries(this.lists)) c.lists[k] = [...arr];
    return c;
  }

  list(kind) {
    if (!this.lists[kind]) this.lists[kind] = [];
    return this.lists[kind];
  }

  place(kind, square) {
    const list = this.list(kind);
    let nr = list.indexOf(null);
    if (nr < 0) nr = list.length;
    list[nr] = square;
    this.sq[square] = { kind, nr };
  }

  /** Removes the piece on a square; later pieces of the same kind move one number down (not pawns, kings). */
  capture(square) {
    const p = this.sq[square];
    this.sq[square] = null;
    if (!p) return;
    const list = this.list(p.kind);
    const role = p.kind.toLowerCase();
    if (role === 'p' || role === 'k') {
      list[p.nr] = null;
      return;
    }
    list.splice(p.nr, 1);
    list.forEach((s, nr) => {
      if (s !== null && this.sq[s]) this.sq[s].nr = nr;
    });
  }

  move(from, to, promotionKind = null) {
    const p = this.sq[from];
    if (!p) throw new Error('no piece on source square');
    // en passant: a pawn moving diagonally to an empty square takes the pawn behind it
    const role = p.kind.toLowerCase();
    const fx = from >> 3;
    const tx = to >> 3;
    if (role === 'p' && fx !== tx && !this.sq[to]) {
      this.capture(tx * 8 + (from & 7));
    }
    if (this.sq[to]) this.capture(to);
    this.sq[from] = null;
    if (promotionKind) {
      this.list(p.kind)[p.nr] = null;
      this.place(promotionKind, to);
      return;
    }
    this.sq[to] = p;
    this.list(p.kind)[p.nr] = to;
    // castling: also move the rook
    if (role === 'k' && Math.abs(tx - fx) === 2) {
      const y = to & 7;
      const rookFrom = (tx > fx ? 7 : 0) * 8 + y;
      const rookTo = (tx > fx ? 5 : 3) * 8 + y;
      const rook = this.sq[rookFrom];
      if (rook) {
        this.sq[rookFrom] = null;
        this.sq[rookTo] = rook;
        this.list(rook.kind)[rook.nr] = rookTo;
      }
    }
  }
}

function boardFromFenBoard(boardPart) {
  const cb = new CbBoard();
  const ranks = boardPart.split('/');
  // number pieces in ChessBase scan order: a1..a8, b1..b8, ...
  const grid = [];
  ranks.forEach((rank, r) => {
    let x = 0;
    for (const ch of rank) {
      const n = Number(ch);
      if (n) x += n;
      else {
        grid.push({ x, y: 7 - r, ch });
        x += 1;
      }
    }
  });
  grid.sort((a, b) => a.x * 8 + a.y - (b.x * 8 + b.y));
  for (const g of grid) cb.place(g.ch, g.x * 8 + g.y);
  return cb;
}

const INITIAL_BOARD = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR';

/** Reads the 28-byte setup block after the game header: returns the FEN and the ChessBase board. */
function decodeSetup(bytes, off) {
  const flags = bytes[off + 1];
  const castling = bytes[off + 2];
  const moveNo = bytes[off + 3] || 1;
  const blackToMove = Boolean(flags & 0x10);
  const epFile = flags & 0x7;

  const cb = new CbBoard();
  const grid = new Array(64).fill(null);
  let bit = 0;
  const totalBits = 24 * 8;
  const readBit = () => {
    const b = bytes[off + 4 + (bit >> 3)];
    const v = (b >> (7 - (bit & 7))) & 1;
    bit += 1;
    return v;
  };
  for (let square = 0; square < 64 && bit < totalBits; square++) {
    if (readBit() === 0) continue;
    if (totalBits - bit < 4) throw new Error('setup position is cut short');
    let code = 1;
    for (let i = 0; i < 4; i++) code = (code << 1) | readBit();
    const ch = SETUP_PIECES[code];
    if (!ch) throw new Error(`unknown piece code ${code.toString(2)} in setup position`);
    grid[square] = ch;
    cb.place(ch, square);
  }

  let boardFen = '';
  for (let y = 7; y >= 0; y--) {
    let empty = 0;
    for (let x = 0; x < 8; x++) {
      const ch = grid[x * 8 + y];
      if (!ch) empty += 1;
      else {
        if (empty) boardFen += empty;
        empty = 0;
        boardFen += ch;
      }
    }
    if (empty) boardFen += empty;
    if (y) boardFen += '/';
  }
  let rights = '';
  if (castling & 2) rights += 'K';
  if (castling & 1) rights += 'Q';
  if (castling & 8) rights += 'k';
  if (castling & 4) rights += 'q';
  const ep = epFile >= 1 && epFile <= 8 ? `${FILES[epFile - 1]}${blackToMove ? 3 : 6}` : '-';
  return { fen: `${boardFen} ${blackToMove ? 'b' : 'w'} ${rights || '-'} ${ep} 0 ${moveNo}`, cb };
}

function setupPosition(fenStr) {
  const parsed = fenLib.parseFen(fenStr);
  if (parsed.isErr) return null;
  const pos = Chess.fromSetup(parsed.value);
  if (pos.isOk) return pos.value;
  // drop an impossible en passant square / castling right before giving up
  const setup = parsed.value;
  setup.epSquare = undefined;
  let retry = Chess.fromSetup(setup);
  if (retry.isOk) return retry.value;
  return null;
}

/**
 * Decodes the move bytes of one game into a tree: { children: [ { uci, san, children } ] }.
 * children[0] is the main line, the others are variations. On a bad byte, returns the moves read
 * so far with `error` set.
 */
function decodeMoves(bytes, startPos, startCb) {
  const root = { children: [] };
  let node = root;
  let pos = startPos.clone();
  let cb = startCb;
  const stack = [];
  let counter = 0;

  const addMove = (fromSq, toSq, promotion = '') => {
    const fx = fromSq >> 3;
    const fy = fromSq & 7;
    const tx = toSq >> 3;
    const ty = toSq & 7;
    const uci = `${squareName(fx, fy)}${squareName(tx, ty)}${promotion}`;
    const parsed = parseMoveOnPosition(pos, uci);
    if (!parsed) throw new Error(`illegal move ${uci}`);
    pos.play(parsed.move);
    const child = { uci: parsed.uci, san: parsed.san, children: [] };
    node.children.push(child);
    node = child;
  };

  let idx = 0;
  try {
    while (idx < bytes.length) {
      const tkn = (bytes[idx] - counter) & 0xff;
      if (!SPECIAL_CODES.has(tkn)) counter = (counter + 1) & 0xff;

      if (tkn === CODE_SKIP) {
        idx += 1;
        continue;
      }
      if (tkn === CODE_NULL_MOVE) {
        const child = { uci: '0000', san: '--', children: [] };
        node.children.push(child);
        node = child;
        const setup = pos.toSetup();
        setup.turn = setup.turn === 'white' ? 'black' : 'white';
        setup.epSquare = undefined;
        const next = Chess.fromSetup(setup);
        if (next.isErr) throw new Error('null move into an illegal position');
        pos = next.value;
        idx += 1;
        continue;
      }
      if (tkn === CODE_TWO_BYTE) {
        if (idx + 2 >= bytes.length) throw new Error('two-byte move is cut short');
        const hi = DEOBFUSCATE_2B[(bytes[idx + 1] - counter) & 0xff];
        const lo = DEOBFUSCATE_2B[(bytes[idx + 2] - counter) & 0xff];
        const value = (hi << 8) | lo;
        const from = value & 0x3f;
        const to = (value >> 6) & 0x3f;
        const piece = cb.sq[from];
        if (!piece) throw new Error('two-byte move from an empty square');
        let promoKind = null;
        let promo = '';
        if (piece.kind.toLowerCase() === 'p' && ((to & 7) === 7 || (to & 7) === 0)) {
          promo = ['q', 'r', 'b', 'n'][(value >> 12) & 0x3];
          promoKind = piece.kind === 'P' ? promo.toUpperCase() : promo;
        }
        addMove(from, to, promo);
        cb.move(from, to, promoKind);
        counter = (counter + 1) & 0xff;
        idx += 3;
        continue;
      }
      if (tkn === CODE_VARIATION_START) {
        stack.push({ node, pos: pos.clone(), cb: cb.clone() });
        idx += 1;
        continue;
      }
      if (tkn === CODE_VARIATION_END) {
        // every line ends with this code; the last one ends the game
        if (!stack.length) break;
        ({ node, pos, cb } = stack.pop());
        idx += 1;
        continue;
      }

      const entry = MOVE_TABLE.get(tkn);
      if (!entry) throw new Error(`unknown move code 0x${tkn.toString(16)}`);
      const white = pos.turn === 'white';
      const kind = white ? entry.role.toUpperCase() : entry.role;
      const from = cb.list(kind)[entry.nr];
      if (from === undefined || from === null) throw new Error(`no ${kind}${entry.nr + 1} on the board`);
      let { dx, dy } = entry;
      if (entry.role === 'p' && !white) {
        dx = -dx;
        dy = -dy;
      }
      const tx = (((from >> 3) + dx) % 8 + 8) % 8;
      const ty = (((from & 7) + dy) % 8 + 8) % 8;
      const to = tx * 8 + ty;
      let promo = '';
      let promoKind = null;
      if (entry.role === 'p' && (ty === 7 || ty === 0)) {
        promo = 'q';
        promoKind = white ? 'Q' : 'q';
      }
      addMove(from, to, promo);
      cb.move(from, to, promoKind);
      idx += 1;
    }
  } catch (err) {
    // keep the moves read so far
    return { root, error: err.message };
  }
  return { root, error: '' };
}

function mainLine(root) {
  const out = [];
  let n = root.children[0];
  while (n) {
    out.push(n);
    n = n.children[0];
  }
  return out;
}

function pgnEscape(value) {
  return String(value ?? '').replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

/** PGN movetext of a move tree (main line with variations in parentheses). */
function treeToMovetext(root, startFen) {
  const [, turn, , , , full] = startFen.split(' ');
  const out = [];
  const walk = (parent, ply) => {
    // ply counts half moves from a white-to-move first move: even = white to move
    let node = parent;
    let p = ply;
    let needNumber = true;
    while (node.children.length) {
      const [main, ...alts] = node.children;
      const white = p % 2 === 0;
      const num = Math.floor(p / 2) + 1;
      if (white) out.push(`${num}. ${main.san}`);
      else out.push(needNumber ? `${num}... ${main.san}` : main.san);
      needNumber = false;
      for (const alt of alts) {
        out.push('(');
        out.push(white ? `${num}. ${alt.san}` : `${num}... ${alt.san}`);
        walk(alt, p + 1);
        out.push(')');
        needNumber = true;
      }
      node = main;
      p += 1;
    }
  };
  const startPly = (Math.max(1, Number(full) || 1) - 1) * 2 + (turn === 'b' ? 1 : 0);
  walk(root, startPly);
  return out.join(' ').replace(/\( /g, '(').replace(/ \)/g, ')');
}

/**
 * Reads a ChessBase database.
 * @param {{ cbh: Uint8Array, cbg: Uint8Array, cbp?: Uint8Array, cbt?: Uint8Array }} files
 * @param {{ encoding?: string, start?: number, limit?: number }} [opts]
 *   start: first game number (1-based), limit: how many game records to read at most.
 * @returns {{ ok: boolean, total: number, games: object[], skipped: object[], pgn: string, error?: string, nextStart: number }}
 */
export function readChessBaseDatabase(files, { encoding = 'windows-1252', start = 1, limit = 5000 } = {}) {
  const cbh = files?.cbh;
  const cbg = files?.cbg;
  if (!cbh || cbh.length < CBH_RECORD_SIZE || !cbg) {
    return { ok: false, total: 0, games: [], skipped: [], pgn: '', nextStart: 0, error: 'missing_files' };
  }
  const cbp = files.cbp || null;
  const cbt = files.cbt || null;
  const decode = makeDecoder(encoding);
  const total = Math.floor(cbh.length / CBH_RECORD_SIZE) - 1;
  const first = Math.max(1, Math.floor(start) || 1);
  const last = Math.min(total, first + Math.max(1, Math.floor(limit) || 1) - 1);
  const games = [];
  const skipped = [];

  for (let i = first; i <= last; i++) {
    const rec = cbh.subarray(i * CBH_RECORD_SIZE, (i + 1) * CBH_RECORD_SIZE);
    const flags = rec[0];
    if (!(flags & 0x01)) continue; // a text page, not a game
    if (flags & 0x80) continue; // marked as deleted
    const gameOffset = readU32(rec, 1);
    if (gameOffset + 4 > cbg.length) {
      skipped.push({ number: i, reason: 'offset' });
      continue;
    }
    const head = readU32(cbg, gameOffset);
    const gameLen = head & MASK_GAME_LEN;
    if (head & MASK_NOT_ENCODED || head & MASK_SPECIAL_ENCODING || head & MASK_IS_960) {
      skipped.push({ number: i, reason: head & MASK_IS_960 ? 'chess960' : 'encoding' });
      continue;
    }
    if (gameOffset + gameLen > cbg.length || gameLen < 4) {
      skipped.push({ number: i, reason: 'length' });
      continue;
    }

    const white = cbp ? readPlayer(cbp, readU24(rec, 9), decode) : '';
    const black = cbp ? readPlayer(cbp, readU24(rec, 12), decode) : '';
    const tour = cbt ? readTournament(cbt, readU24(rec, 15), decode) : { title: '', place: '' };
    const date = readU24(rec, 24);
    const year = date >> 9;
    const month = (date >> 5) & 0xf;
    const day = date & 0x1f;
    const resultCode = rec[27];
    const result = resultCode === 2 ? '1-0' : resultCode === 1 ? '1/2-1/2' : resultCode === 0 ? '0-1' : '*';
    const round = rec[29];
    const subround = rec[30];
    const whiteElo = readU16(rec, 31);
    const blackElo = readU16(rec, 33);

    try {
      let startFen = fenLib.INITIAL_FEN;
      let cb;
      let movesOffset = gameOffset + 4;
      if (head & MASK_NOT_INITIAL) {
        if (gameLen < 32) throw new Error('setup position is cut short');
        const setup = decodeSetup(cbg, gameOffset + 4);
        startFen = setup.fen;
        cb = setup.cb;
        movesOffset += 28;
      } else {
        cb = boardFromFenBoard(INITIAL_BOARD);
      }
      const pos = setupPosition(startFen);
      if (!pos) throw new Error('illegal start position');
      startFen = fenLib.makeFen(pos.toSetup());
      const { root: tree, error: warning } = decodeMoves(cbg.subarray(movesOffset, gameOffset + gameLen), pos, cb);
      const headers = {
        Event: tour.title || '?',
        Site: tour.place || '?',
        Date: `${year ? String(year).padStart(4, '0') : '????'}.${month ? String(month).padStart(2, '0') : '??'}.${day ? String(day).padStart(2, '0') : '??'}`,
        Round: round ? (subround ? `${round}.${subround}` : String(round)) : '?',
        White: white || '?',
        Black: black || '?',
        Result: result,
      };
      if (whiteElo) headers.WhiteElo = String(whiteElo);
      if (blackElo) headers.BlackElo = String(blackElo);
      if (startFen !== fenLib.INITIAL_FEN) {
        headers.SetUp = '1';
        headers.FEN = startFen;
      }
      const line = mainLine(tree);
      games.push({
        number: i,
        headers,
        startFen,
        mainLine: line.map(n => n.uci),
        mainLineSan: line.map(n => n.san),
        movetext: treeToMovetext(tree, startFen),
        warning,
      });
    } catch (err) {
      skipped.push({ number: i, reason: err.message });
    }
  }

  const pgn = games
    .map(g => {
      const tags = Object.entries(g.headers)
        .map(([k, v]) => `[${k} "${pgnEscape(v)}"]`)
        .join('\n');
      return `${tags}\n\n${g.movetext ? `${g.movetext} ` : ''}${g.headers.Result}\n`;
    })
    .join('\n');

  return {
    ok: games.length > 0,
    total,
    games,
    skipped,
    pgn,
    nextStart: last < total ? last + 1 : 0,
  };
}

/** Tables for tests that build ChessBase files (not part of the reader's API). */
export const CHESSBASE_TEST_TABLES = { MOVE_TABLE, DEOBFUSCATE_2B, SETUP_PIECES };

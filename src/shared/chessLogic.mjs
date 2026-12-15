/**
 * Pure chess domain logic for HuuDuyChess Studio.
 * Mirrors ChessNTH server validation rules (src/server/moves.mjs, src/server/library.mjs,
 * src/server/puzzleAdmin.mjs) so exercises and puzzles are validated before uploading.
 */
import { Chess, compat, fen as fenLib, makeUci, parseSquare, parseUci, san } from '../../vendor/chessops.js';
import { EDITABLE_PUZZLE_THEMES } from './puzzleThemes.mjs';

export const INITIAL_FEN = fenLib.INITIAL_FEN;
export const EMPTY_BOARD_FEN = '8/8/8/8/8/8/8/8';
export const TWO_KINGS_BOARD_FEN = '4k3/8/8/8/8/8/8/4K3';
export const STANDARD_BOARD_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR';

export const PUZZLE_RATING_MIN = 400;
export const PUZZLE_RATING_MAX = 3500;
export const PUZZLE_MAX_MOVES = 40;
export const UCI_RE = /^[a-h][1-8][a-h][1-8][qrbn]?$/;

export const WHITE_PIECES = [
  { code: 'wK', color: 'white', role: 'king', vi: 'Vua Trắng', en: 'White King' },
  { code: 'wQ', color: 'white', role: 'queen', vi: 'Hậu Trắng', en: 'White Queen' },
  { code: 'wR', color: 'white', role: 'rook', vi: 'Xe Trắng', en: 'White Rook' },
  { code: 'wB', color: 'white', role: 'bishop', vi: 'Tượng Trắng', en: 'White Bishop' },
  { code: 'wN', color: 'white', role: 'knight', vi: 'Mã Trắng', en: 'White Knight' },
  { code: 'wP', color: 'white', role: 'pawn', vi: 'Tốt Trắng', en: 'White Pawn' },
];

export const BLACK_PIECES = [
  { code: 'bK', color: 'black', role: 'king', vi: 'Vua Đen', en: 'Black King' },
  { code: 'bQ', color: 'black', role: 'queen', vi: 'Hậu Đen', en: 'Black Queen' },
  { code: 'bR', color: 'black', role: 'rook', vi: 'Xe Đen', en: 'Black Rook' },
  { code: 'bB', color: 'black', role: 'bishop', vi: 'Tượng Đen', en: 'Black Bishop' },
  { code: 'bN', color: 'black', role: 'knight', vi: 'Mã Đen', en: 'Black Knight' },
  { code: 'bP', color: 'black', role: 'pawn', vi: 'Tốt Đen', en: 'Black Pawn' },
];

const msg = (lang, vi, en) => (lang === 'en' ? en : vi);

export function normalizeCastlingUci(uci) {
  if (uci === 'e1h1') return 'e1g1';
  if (uci === 'e1a1') return 'e1c1';
  if (uci === 'e8h8') return 'e8g8';
  if (uci === 'e8a8') return 'e8c8';
  return uci;
}

/** Standard UCI where castling is king-two-squares (only when the moving piece is a king). */
export function normalizeMoveUci(position, move) {
  const uci = makeUci(move);
  return position.board.get(move.from)?.role === 'king' ? normalizeCastlingUci(uci) : uci;
}

export function inferCastlingRights(boardFenPart) {
  const ranks = String(boardFenPart || '').split('/');
  if (ranks.length !== 8) return '-';
  const expandRank = r =>
    Array.from(r || '').reduce((acc, ch) => {
      const n = Number.parseInt(ch, 10);
      return acc + (n >= 1 && n <= 8 ? '.'.repeat(n) : ch);
    }, '');
  const rank8 = expandRank(ranks[0]);
  const rank1 = expandRank(ranks[7]);
  let castling = '';
  if (rank1[4] === 'K') {
    if (rank1[7] === 'R') castling += 'K';
    if (rank1[0] === 'R') castling += 'Q';
  }
  if (rank8[4] === 'k') {
    if (rank8[7] === 'r') castling += 'k';
    if (rank8[0] === 'r') castling += 'q';
  }
  return castling || '-';
}

export function normalizeFen(rawFen, preferredTurn = null, castlingOverride = null, epOverride = null) {
  const trimmed = String(rawFen || '').trim();
  if (!trimmed) return '';
  const parts = trimmed.split(/\s+/);
  const board = parts[0];
  let turnLetter = parts[1] === 'b' ? 'b' : 'w';
  if (preferredTurn) {
    turnLetter = String(preferredTurn).toLowerCase().startsWith('b') ? 'b' : 'w';
  }
  const castling =
    castlingOverride !== null && castlingOverride !== undefined
      ? (String(castlingOverride).trim() || '-')
      : (parts[2] || inferCastlingRights(board));
  const ep =
    epOverride !== null && epOverride !== undefined
      ? (String(epOverride).trim() || '-')
      : (parts[3] || '-');
  const half = /^\d+$/.test(parts[4] || '') ? parts[4] : '0';
  const full = /^[1-9]\d*$/.test(parts[5] || '') ? parts[5] : '1';
  return `${board} ${turnLetter} ${castling} ${ep} ${half} ${full}`;
}

export function parseCastlingFlags(castlingStr) {
  const s = String(castlingStr || '');
  return {
    K: s.includes('K'),
    Q: s.includes('Q'),
    k: s.includes('k'),
    q: s.includes('q'),
  };
}

export function buildCastlingString(flags) {
  let out = '';
  if (flags?.K) out += 'K';
  if (flags?.Q) out += 'Q';
  if (flags?.k) out += 'k';
  if (flags?.q) out += 'q';
  return out || '-';
}

/**
 * Validates a FEN as a legal, non-ended chess position (required by both exercises & puzzles).
 */
export function validatePositionFen(rawFen, lang = 'vi', { allowEnd = false } = {}) {
  const trimmed = String(rawFen || '').trim();
  if (!trimmed) {
    return { ok: false, error: msg(lang, 'Thiếu thế cờ (FEN).', 'The position (FEN) is missing.') };
  }
  const normalized = normalizeFen(trimmed);
  const parsed = fenLib.parseFen(normalized);
  if (parsed.isErr) {
    return { ok: false, error: msg(lang, 'Mã FEN không đúng định dạng.', 'Invalid FEN format.') };
  }
  const posRes = Chess.fromSetup(parsed.value);
  if (posRes.isErr) {
    const code = String(posRes.error?.message || posRes.error || '');
    if (code.includes('OPPOSITE_CHECK')) {
      return {
        ok: false,
        error: msg(
          lang,
          'Thế cờ không hợp lệ: phe không đến lượt đi đang bị chiếu tướng. Hãy đổi lượt đi hoặc chỉnh lại quân.',
          'Illegal position: the side not to move is in check. Switch turn or adjust pieces.',
        ),
      };
    }
    if (code.includes('KINGS')) {
      return {
        ok: false,
        error: msg(
          lang,
          'Thế cờ không hợp lệ: mỗi bên phải có đúng 1 quân Vua.',
          'Illegal position: each side must have exactly one King.',
        ),
      };
    }
    if (code.includes('PAWN')) {
      return {
        ok: false,
        error: msg(
          lang,
          'Thế cờ không hợp lệ: không thể đặt Tốt ở hàng 1 hoặc hàng 8.',
          'Illegal position: pawns cannot be placed on rank 1 or rank 8.',
        ),
      };
    }
    return {
      ok: false,
      error: msg(
        lang,
        'Thế cờ không hợp lệ (kiểm tra số lượng Vua, vị trí Tốt, quyền nhập thành).',
        'Illegal chess position (check kings, pawns, castling rights).',
      ),
    };
  }
  const position = posRes.value;
  if (!allowEnd && position.isEnd()) {
    return {
      ok: false,
      error: msg(
        lang,
        'Thế cờ đã kết thúc (chiếu hết, hòa pat hoặc không đủ quân chiếu hết).',
        'Position is already finished (checkmate, stalemate, or insufficient material).',
      ),
    };
  }
  const canonicalFen = fenLib.makeFen(position.toSetup());
  return {
    ok: true,
    fen: canonicalFen,
    position,
    turn: position.turn,
    isCheck: position.isCheck(),
    isCheckmate: position.isCheckmate(),
    isStalemate: position.isStalemate(),
    isEnd: position.isEnd(),
    dests: compat.chessgroundDests(position),
  };
}

export function preprocessMovesString(raw) {
  let s = String(raw || '').replace(/^\uFEFF/, '').trim();
  s = s
    .replace(/\{[^}]*\}/g, ' ')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/(?:^|\s)(?:1-0|0-1|1\/2-1\/2|\*)(?=\s|$)/g, ' ');
  s = s.replace(/(?:^|\s+)(trắng|trang|đen|den|lên|len|xuống|xuong|đi|di|chạy|chay|về|ve)(?:\s+|$)/giu, ' ');
  s = s.replace(/(?:^|\s+)(trắng|trang|đen|den|lên|len|xuống|xuong|đi|di|chạy|chay|về|ve)(?:\s+|$)/giu, ' ');
  s = s.replace(/\s*(ăn|bắt|chém|an|bat|chem)\s*/gi, 'x');
  s = s.replace(/x\s*(tốt|tot|xe|mã|ma|tượng|tuong|hậu|hau|vua)\s+([a-h][1-8])/gi, 'x$2');
  s = s.replace(/\s*(sang|đến|den|tới|toi|vào|vao|->|→|=>|–|—)\s*/gi, '-');
  s = s.replace(/\s*-\s*/g, '-');
  s = s.replace(/\s*:\s*/g, 'x');
  s = s.replace(
    /\b([Xx]e|[Mm][ãa]|[Tt][ượuo]+ng|[Tt]tg|[Vv]ua|[Hh]ậu|[Hh]au|[Tt]ốt|[Tt]ot|[XxMmTtVvHh])\s+([a-h][1-8]|x[a-h][1-8]|[a-h]x[a-h][1-8]|[a-h]-[a-h][1-8])/gi,
    '$1$2',
  );
  s = s.replace(/\b([a-h][1-8])\s+([a-h][1-8])\b/gi, '$1$2');
  return s.trim();
}

const VI_TO_EN_PIECE = { V: 'K', H: 'Q', X: 'R', T: 'B', M: 'N' };

export function convertVietnameseMoveToSan(raw) {
  let s = String(raw || '').trim();
  // Only strip move numbers followed by dot(s) (e.g. "1.", "12...", "...") so "0-0" / "0-0-0" stay intact
  s = s.replace(/^(\d+\s*\.{1,3}|\.{1,3})\s*/g, '').replace(/^(\.{1,3})\s*/g, '').trim();
  s = s.replace(/(\s*->\s*|\s*→\s*|\s*=>\s*)/g, '-').replace(/:/g, 'x');
  // promotion to a Vietnamese piece letter: e8=H, e8H -> e8=Q
  s = s.replace(/^([a-h](?:x[a-h])?[18])=?([VHXTM])(?=[+#!?]*$)/, (m, sq, l) => `${sq}=${VI_TO_EN_PIECE[l]}`);
  // one capital Vietnamese piece letter + a SAN tail (Ma4, Xe4, Txe5+, Hh5, Vf8, Mbd7): before the
  // spelled-out names below, so "Ma4" (knight to a4) is not read as "Mã" + "4"
  if (/^[VHXTM][a-h]?[1-8]?x?[a-h][1-8]/.test(s)) return VI_TO_EN_PIECE[s[0]] + s.slice(1);
  s = s.replace(/^[Xx]e\s*/i, 'R');
  s = s.replace(/^[Mm][ãa]\s*/i, 'N');
  s = s.replace(/^[Tt][ượuo]+ng\s*/i, 'B');
  s = s.replace(/^[Vv]ua\s*/i, 'K');
  s = s.replace(/^[Hh]ậu\s*|^[Hh]au\s*/i, 'Q');
  s = s.replace(/^[Tt]ốt\s*|^[Tt]ot\s*/i, '');
  if (/^[Xx][a-h1-8x\-–—]/.test(s)) s = 'R' + s.slice(1);
  else if (/^[Mm][a-h1-8x\-–—]/.test(s)) s = 'N' + s.slice(1);
  else if (/^[Tt][a-h1-8x\-–—]/.test(s)) s = 'B' + s.slice(1);
  else if (/^[Vv][a-h1-8x\-–—]/.test(s)) s = 'K' + s.slice(1);
  else if (/^[Hh][a-h1-8x\-–—]/.test(s) && !/^[hH][1-8]/.test(s)) s = 'Q' + s.slice(1);
  return s;
}

/**
 * Parses a single move token (UCI, SAN, Vietnamese notation, castling, unique-move square)
 * on `position`, returning `{ move, uci, san }` or `null`.
 */
export function parseMoveOnPosition(position, rawToken) {
  const str = String(rawToken || '').trim();
  if (!str || /^\d+[\s.]*$/.test(str) || /^\.+$/.test(str)) return null;
  const cleanStr = convertVietnameseMoveToSan(str);
  if (!cleanStr) return null;

  const accept = move => {
    if (!move || !position.isLegal(move)) return null;
    const uci = normalizeMoveUci(position, move);
    const sanStr = san.makeSan(position, move);
    return { move, uci, san: sanStr };
  };

  // 1. Direct UCI or coordinate pairs (e2e4, e2-e4, e7e8q)
  const coordNorm = cleanStr
    .replace(/[x\-–—:\s]/g, '')
    .replace(/[+#!?=]/g, '')
    .toLowerCase();
  for (const cand of [cleanStr.toLowerCase(), coordNorm, `${coordNorm}q`]) {
    if (!cand) continue;
    const m = parseUci(cand);
    const res = accept(m);
    if (res) return res;
  }

  // 2. Standard SAN
  for (const cand of [cleanStr, cleanStr.replace(/[+#!?]/g, '')]) {
    try {
      const m = san.parseSan(position, cand);
      const res = accept(m);
      if (res) return res;
    } catch {}
  }

  // 3. Lowercase piece letter SAN (e.g. nf3)
  if (cleanStr.length >= 2) {
    for (const cand of [cleanStr, cleanStr.replace(/[+#!?]/g, '')]) {
      try {
        const cap = cand[0].toUpperCase() + cand.slice(1);
        const m = san.parseSan(position, cap);
        const res = accept(m);
        if (res) return res;
      } catch {}
    }
  }

  // 4. Castling variants
  if (/^(o-o|0-0)[+#!?]*$/i.test(cleanStr)) {
    try {
      const res = accept(san.parseSan(position, 'O-O'));
      if (res) return res;
    } catch {}
  }
  if (/^(o-o-o|0-0-0)[+#!?]*$/i.test(cleanStr)) {
    try {
      const res = accept(san.parseSan(position, 'O-O-O'));
      if (res) return res;
    } catch {}
  }

  // 5. Unique legal move from a single square
  if (/^[a-h][1-8]$/.test(cleanStr)) {
    const dests = compat.chessgroundDests(position);
    const targets = dests.get(cleanStr);
    if (targets && targets.length === 1) {
      const res = accept(parseUci(`${cleanStr}${targets[0]}`));
      if (res) return res;
    }
  }

  return null;
}

export function isPromotionMove(position, orig, dest) {
  const fromSq = parseSquare(orig);
  const toSq = parseSquare(dest);
  if (fromSq === undefined || toSq === undefined) return false;
  const piece = position.board.get(fromSq);
  if (!piece || piece.role !== 'pawn') return false;
  const destRank = dest[1];
  return (piece.color === 'white' && destRank === '8') || (piece.color === 'black' && destRank === '1');
}

/**
 * Replays an array of UCI moves from `startFen`, producing rich step metadata.
 */
export function replayUciLine(startFen, uciMoves, lang = 'vi') {
  const checked = validatePositionFen(startFen, lang, { allowEnd: true });
  if (!checked.ok) return { ok: false, error: checked.error, steps: [] };
  const list = Array.isArray(uciMoves)
    ? uciMoves.map(m => String(m || '').trim().toLowerCase()).filter(Boolean)
    : String(uciMoves || '')
        .trim()
        .split(/[\s,]+/)
        .map(m => m.trim().toLowerCase())
        .filter(Boolean);

  const pos = checked.position.clone();
  const steps = [];
  let fullmove = pos.fullmoves || 1;
  for (let i = 0; i < list.length; i++) {
    const raw = list[i];
    const fenBefore = fenLib.makeFen(pos.toSetup());
    const turn = pos.turn;
    const move = UCI_RE.test(raw) ? parseUci(raw) : null;
    if (!move || !pos.isLegal(move)) {
      return {
        ok: false,
        error: msg(
          lang,
          `Nước thứ ${i + 1} (${raw}) không hợp lệ ở thế cờ đó.`,
          `Move ${i + 1} (${raw}) is not legal in that position.`,
        ),
        steps,
        failedIndex: i,
      };
    }
    const uci = normalizeMoveUci(pos, move);
    const sanStr = san.makeSan(pos, move);
    const moveNumber = fullmove;
    const captured = Boolean(pos.board.get(move.to)) || (pos.board.get(move.from)?.role === 'pawn' && move.to === pos.epSquare);
    const pieceRole = pos.board.get(move.from)?.role || '';
    const isCastle = pieceRole === 'king' && Math.abs((move.from & 7) - (move.to & 7)) >= 2;
    const isEnPassant = pieceRole === 'pawn' && move.to === pos.epSquare;
    pos.play(move);
    const fenAfter = fenLib.makeFen(pos.toSetup());
    steps.push({
      index: i,
      uci,
      san: sanStr,
      turn,
      moveNumber,
      fenBefore,
      fenAfter,
      captured,
      isCastle,
      isEnPassant,
      promotion: move.promotion || null,
      isCheck: pos.isCheck(),
      isCheckmate: pos.isCheckmate(),
      isStalemate: pos.isStalemate(),
      isEnd: pos.isEnd(),
    });
    if (pos.turn === 'white') fullmove += 1;
  }
  return {
    ok: true,
    startFen: checked.fen,
    endFen: fenLib.makeFen(pos.toSetup()),
    endPosition: pos,
    steps,
  };
}

/**
 * Formats a UCI line as standard SAN with move numbers ("1. Qxh7+ Kxh7 2. Rg3+").
 */
export function formatSanLine(startFen, uciMoves) {
  const res = replayUciLine(startFen, uciMoves);
  if (!res.ok || !res.steps.length) return '';
  const parts = [];
  for (let i = 0; i < res.steps.length; i++) {
    const step = res.steps[i];
    if (step.turn === 'white') parts.push(`${step.moveNumber}.`);
    else if (i === 0) parts.push(`${step.moveNumber}...`);
    parts.push(step.san);
  }
  return parts.join(' ');
}

/**
 * Parses a move input string (SAN / UCI / Vietnamese notation / sequential line / comma alternatives).
 */
export function parseMoveText(startFen, rawText, lang = 'vi') {
  const checked = validatePositionFen(startFen, lang);
  if (!checked.ok) return { ok: false, error: checked.error };
  const clean = preprocessMovesString(rawText);
  if (!clean) {
    return { ok: true, mode: 'empty', moves: [], ucis: [], lineMoves: [] };
  }
  const hasComma = /[,;]/.test(clean);
  const rawTokens = hasComma
    ? clean.split(/[,;]+/).map(s => s.trim()).filter(Boolean)
    : clean.split(/\s+/).map(s => s.trim()).filter(Boolean);
  const tokens = rawTokens.filter(t => !/^\d+[\s.]*$/.test(t) && !/^\.+$/.test(t));
  if (!tokens.length) {
    return { ok: true, mode: 'empty', moves: [], ucis: [], lineMoves: [] };
  }

  // Try sequential move line first when not explicitly comma-separated
  if (!hasComma && tokens.length > 1) {
    const linePos = checked.position.clone();
    const ucis = [];
    let allLegal = true;
    for (const tok of tokens) {
      const parsed = parseMoveOnPosition(linePos, tok);
      if (!parsed) {
        allLegal = false;
        break;
      }
      ucis.push(parsed.uci);
      linePos.play(parsed.move);
    }
    if (allLegal) {
      const replayed = replayUciLine(checked.fen, ucis, lang);
      return {
        ok: true,
        mode: 'line',
        moves: replayed.steps,
        ucis,
        lineMoves: ucis,
        playerMoveCount: Math.ceil(ucis.length / 2),
      };
    }
  }

  // Otherwise parse as single move or comma-separated alternative first moves
  const alternatives = [];
  const invalid = [];
  for (const tok of tokens) {
    const parsed = parseMoveOnPosition(checked.position, tok);
    if (parsed) {
      if (!alternatives.some(a => a.uci === parsed.uci)) {
        alternatives.push(parsed);
      }
    } else {
      invalid.push(tok);
    }
  }
  if (invalid.length > 0) {
    return {
      ok: false,
      error: msg(
        lang,
        `Nước đi không hợp lệ: "${invalid.slice(0, 3).join(', ')}".`,
        `Illegal move(s): "${invalid.slice(0, 3).join(', ')}".`,
      ),
    };
  }
  return {
    ok: true,
    mode: alternatives.length === 1 ? 'line' : 'alternatives',
    moves: alternatives.map((a, idx) => ({ index: idx, uci: a.uci, san: a.san, turn: checked.turn })),
    ucis: alternatives.map(a => a.uci),
    lineMoves: alternatives.length === 1 ? [alternatives[0].uci] : [],
    playerMoveCount: 1,
  };
}

/** "draw", "hòa"/"hoà", "hoa", "1/2", "½", "1/2-1/2" (any case) -> true: the batch column for "Kết quả thế cờ: Hòa cờ". */
export function isDrawResultText(text) {
  return /^(draw|h(?:òa|oà|oa)(?:\s*c[oờ])?|1\/2(?:-1\/2)?|½(?:-½)?)$/i.test(String(text || '').normalize('NFC').trim());
}

/**
 * Validates and builds the exact API payload for POST/PUT /api/library/exercises.
 */
export function validateExerciseDraft(draft, lang = 'vi') {
  const src = draft && typeof draft === 'object' ? draft : {};
  const checked = validatePositionFen(src.fen, lang);
  if (!checked.ok) return { ok: false, error: checked.error };

  const titleVi = String(src.titleVi ?? src.questionVi ?? '').trim();
  const titleEn = String(src.titleEn ?? src.questionEn ?? '').trim();
  if (!titleVi) {
    return {
      ok: false,
      error: msg(lang, 'Vui lòng nhập tên bài tập.', 'Please enter an exercise title.'),
    };
  }

  const playMode = src.playMode === 'two_players' ? 'two_players' : 'stockfish';
  let acceptedMovesStr = '';
  let moveCount = 0;

  if (Array.isArray(src.recordedMoves) && src.recordedMoves.length > 0) {
    const replayed = replayUciLine(checked.fen, src.recordedMoves, lang);
    if (!replayed.ok) return { ok: false, error: replayed.error };
    acceptedMovesStr = formatSanLine(checked.fen, replayed.steps.map(s => s.uci));
    moveCount = replayed.steps.length;
  } else if (typeof src.acceptedMoves === 'string' && src.acceptedMoves.trim()) {
    const parsedMoves = parseMoveText(checked.fen, src.acceptedMoves, lang);
    if (!parsedMoves.ok) return { ok: false, error: parsedMoves.error };
    if (parsedMoves.mode === 'line' && parsedMoves.lineMoves.length > 0) {
      acceptedMovesStr = formatSanLine(checked.fen, parsedMoves.lineMoves);
    } else if (parsedMoves.mode === 'alternatives' && parsedMoves.moves.length > 0) {
      acceptedMovesStr = parsedMoves.moves.map(m => m.san).join(', ');
    }
    moveCount = parsedMoves.ucis.length;
  }

  let maxMoves = null;
  if (src.goal === 'moves' || (src.goal === undefined && src.maxMoves !== null && src.maxMoves !== undefined && String(src.maxMoves).trim() !== '')) {
    const n = Number(src.maxMoves);
    if (!Number.isInteger(n) || n < 1 || n > 100) {
      return {
        ok: false,
        error: msg(
          lang,
          'Giới hạn số nước đi phải là số nguyên từ 1 đến 100.',
          'Move limit must be a whole number from 1 to 100.',
        ),
      };
    }
    maxMoves = n;
  }

  const strictLine = Boolean(src.strictLine && moveCount > 0);
  // "Kết quả thế cờ": 'draw' = holding the draw solves it; 'win' (the default) = the player has to win
  const result = src.result === 'draw' ? 'draw' : 'win';
  const explanationVi = String(src.explanationVi || '').trim();
  const explanationEn = String(src.explanationEn || '').trim();

  return {
    ok: true,
    payload: {
      type: 'board',
      folderId: String(src.folderId || '').trim(),
      playMode,
      fen: checked.fen,
      sideToMove: checked.turn,
      questionVi: titleVi,
      questionEn: titleEn || titleVi,
      acceptedMoves: acceptedMovesStr,
      maxMoves,
      strictLine,
      result,
      ...(explanationVi ? { explanationVi } : {}),
      ...(explanationEn ? { explanationEn } : {}),
    },
  };
}

/**
 * Parses and replays a sequential move line (accepting UCI, SAN, Vietnamese notation,
 * optional move numbers like "1.", "1...", comments/variations, and result markers).
 */
export function parsePuzzleMovesLine(startFen, rawMoves, lang = 'vi', { allowEnd = false } = {}) {
  const checked = validatePositionFen(startFen, lang, { allowEnd });
  if (!checked.ok) return { ok: false, error: checked.error, steps: [], ucis: [] };

  let tokens = [];
  if (Array.isArray(rawMoves)) {
    tokens = rawMoves
      .flatMap(item =>
        stripPgnAnnotations(String(item || ''))
          .replace(/\$\d+/g, ' ')
          .replace(/(?:^|\s)(?:1-0|0-1|1\/2-1\/2|\*)(?=\s|$)/g, ' ')
          .trim()
          .split(/[\s,]+/),
      )
      .map(tok => tok.replace(/^\d+\.{1,3}/, '').trim())
      .filter(tok => tok && !/^\d+[\s.]*$/.test(tok) && !/^\.+$/.test(tok));
  } else {
    const cleaned = stripPgnAnnotations(String(rawMoves || '').replace(/^\uFEFF/, ''))
      .replace(/\$\d+/g, ' ')
      .replace(/(?:^|\s)(?:1-0|0-1|1\/2-1\/2|\*)(?=\s|$)/g, ' ')
      .trim();
    tokens = cleaned
      ? cleaned
          .split(/[\s,]+/)
          .map(tok => tok.replace(/^\d+\.{1,3}/, '').trim())
          .filter(tok => tok && !/^\d+[\s.]*$/.test(tok) && !/^\.+$/.test(tok))
      : [];
  }

  const pos = checked.position.clone();
  const ucis = [];
  for (let i = 0; i < tokens.length; i++) {
    const parsed = parseMoveOnPosition(pos, tokens[i]);
    if (!parsed) {
      return {
        ok: false,
        error: msg(
          lang,
          `Nước thứ ${i + 1} (${tokens[i]}) không hợp lệ ở thế cờ đó.`,
          `Move ${i + 1} (${tokens[i]}) is not legal in that position.`,
        ),
        steps: [],
        ucis,
        failedIndex: i,
      };
    }
    ucis.push(parsed.uci);
    pos.play(parsed.move);
  }
  const replayed = replayUciLine(checked.fen, ucis, lang);
  if (!replayed.ok) return { ...replayed, ucis };
  return { ...replayed, ucis };
}

/**
 * Validates and builds the exact API payload for POST/PUT /api/library/puzzles.
 * Mirrors ChessNTH/src/server/puzzleAdmin.mjs.
 */
export function validatePuzzleDraft(draft, lang = 'vi') {
  const src = draft && typeof draft === 'object' ? draft : {};
  const parsedLine = parsePuzzleMovesLine(src.fen, src.moves, lang);
  if (!parsedLine.ok) return { ok: false, error: parsedLine.error };
  const uciMoves = parsedLine.ucis;

  if (uciMoves.length < 2) {
    return {
      ok: false,
      error: msg(
        lang,
        'Lời giải thử thách cần ít nhất 2 nước: nước đi đầu tiên của đối thủ, sau đó là nước giải của người chơi.',
        "A challenge line needs at least 2 moves: the opponent's setup move first, then the solver's answer.",
      ),
    };
  }
  if (uciMoves.length > PUZZLE_MAX_MOVES) {
    return {
      ok: false,
      error: msg(
        lang,
        `Lời giải dài quá ${PUZZLE_MAX_MOVES} nước.`,
        `The line is longer than ${PUZZLE_MAX_MOVES} moves.`,
      ),
    };
  }

  const rating = Number(src.rating ?? 1500);
  if (!Number.isInteger(rating) || rating < PUZZLE_RATING_MIN || rating > PUZZLE_RATING_MAX) {
    return {
      ok: false,
      error: msg(
        lang,
        `Elo phải là số nguyên từ ${PUZZLE_RATING_MIN} đến ${PUZZLE_RATING_MAX}.`,
        `Rating must be an integer from ${PUZZLE_RATING_MIN} to ${PUZZLE_RATING_MAX}.`,
      ),
    };
  }

  const themes = [...new Set((Array.isArray(src.themes) ? src.themes : []).map(t => String(t || '').trim()).filter(Boolean))];
  const unknown = themes.filter(t => !EDITABLE_PUZZLE_THEMES.includes(t));
  if (unknown.length > 0) {
    return {
      ok: false,
      error: msg(
        lang,
        `Chủ đề không có trong danh sách: ${unknown.join(', ')}.`,
        `Unknown themes: ${unknown.join(', ')}.`,
      ),
    };
  }
  if (!themes.length) {
    return {
      ok: false,
      error: msg(lang, 'Vui lòng chọn ít nhất một chủ đề cho thử thách.', 'Please select at least one challenge theme.'),
    };
  }

  return {
    ok: true,
    payload: {
      fen: parsedLine.startFen,
      moves: uciMoves,
      rating,
      themes,
    },
  };
}

/**
 * Suggests valid ChessNTH puzzle theme keys based on the board position & move line.
 */
export function suggestPuzzleThemes(startFen, moves) {
  const replayed = parsePuzzleMovesLine(startFen, moves, 'en', { allowEnd: true });
  if (!replayed.ok || replayed.steps.length < 2) return [];
  const themes = new Set();
  const steps = replayed.steps;
  const solverSteps = steps.filter((_, idx) => idx % 2 === 1);
  const solverCount = solverSteps.length;
  const lastStep = steps[steps.length - 1];

  // Length tag
  if (solverCount === 1) themes.add('oneMove');
  else if (solverCount === 2) themes.add('short');
  else if (solverCount === 3) themes.add('long');
  else if (solverCount >= 4) themes.add('veryLong');

  // Checkmate tags
  if (lastStep.isCheckmate) {
    themes.add('mate');
    if (solverCount === 1) themes.add('mateIn1');
    else if (solverCount === 2) themes.add('mateIn2');
    else if (solverCount === 3) themes.add('mateIn3');
    else if (solverCount === 4) themes.add('mateIn4');
    else if (solverCount >= 5) themes.add('mateIn5');
  }

  // Special moves by solver
  for (const st of solverSteps) {
    if (st.isCastle) themes.add('castling');
    if (st.isEnPassant) themes.add('enPassant');
    if (st.promotion) {
      themes.add('promotion');
      if (st.promotion !== 'queen') themes.add('underPromotion');
    }
  }

  // Phase detection from position after opponent's first move
  const afterFirst = validatePositionFen(steps[0].fenAfter, 'en', { allowEnd: true });
  if (afterFirst.ok) {
    const board = afterFirst.position.board;
    const roles = { pawn: 0, knight: 0, bishop: 0, rook: 0, queen: 0, king: 0 };
    let majorMinor = 0;
    for (const [, piece] of board) {
      roles[piece.role] = (roles[piece.role] || 0) + 1;
      if (piece.role !== 'king' && piece.role !== 'pawn') majorMinor += 1;
    }
    const fullmove = afterFirst.position.fullmoves || 1;
    if (majorMinor <= 6) {
      themes.add('endgame');
      const nonPawnNonKing = ['knight', 'bishop', 'rook', 'queen'].filter(r => roles[r] > 0);
      if (nonPawnNonKing.length === 0) themes.add('pawnEndgame');
      else if (nonPawnNonKing.length === 1) {
        const only = nonPawnNonKing[0];
        if (only === 'rook') themes.add('rookEndgame');
        else if (only === 'bishop') themes.add('bishopEndgame');
        else if (only === 'knight') themes.add('knightEndgame');
        else if (only === 'queen') themes.add('queenEndgame');
      } else if (nonPawnNonKing.length === 2 && roles.queen > 0 && roles.rook > 0) {
        themes.add('queenRookEndgame');
      }
    } else if (fullmove <= 12 && majorMinor >= 12) {
      themes.add('opening');
    } else {
      themes.add('middlegame');
    }
  }

  return [...themes].filter(t => EDITABLE_PUZZLE_THEMES.includes(t));
}

/**
 * Strips nested (...) variations and {...} comments from a PGN movetext block.
 */
function stripPgnAnnotations(movetext) {
  let out = '';
  let inBrace = false;
  let parenDepth = 0;
  let inLineComment = false;
  for (let i = 0; i < movetext.length; i++) {
    const ch = movetext[i];
    if (inLineComment) {
      if (ch === '\n' || ch === '\r') {
        inLineComment = false;
        out += ' ';
      }
      continue;
    }
    if (inBrace) {
      if (ch === '}') {
        inBrace = false;
        out += ' ';
      }
      continue;
    }
    if (ch === '{') {
      inBrace = true;
      continue;
    }
    if (ch === ';') {
      inLineComment = true;
      continue;
    }
    if (ch === '(') {
      parenDepth += 1;
      continue;
    }
    if (ch === ')') {
      if (parenDepth > 0) parenDepth -= 1;
      out += ' ';
      continue;
    }
    if (parenDepth === 0) {
      out += ch;
    }
  }
  return out;
}

/**
 * Parses one or more PGN games from raw text into playable move timelines.
 */
export function parsePgnGames(pgnText, lang = 'vi') {
  const raw = String(pgnText || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim();
  if (!raw) {
    return { ok: false, error: msg(lang, 'Nội dung PGN đang trống.', 'PGN content is empty.'), games: [] };
  }

  // Split into individual games: a tag block `[Key "Val"]` starting after movetext (or a new [Event]) begins a new game.
  const lines = raw.split('\n');
  const rawGames = [];
  let curHeaders = {};
  let curMoves = [];
  let seenMoves = false;

  const flush = () => {
    if (Object.keys(curHeaders).length > 0 || curMoves.join(' ').trim()) {
      rawGames.push({ headers: curHeaders, movetext: curMoves.join('\n') });
    }
    curHeaders = {};
    curMoves = [];
    seenMoves = false;
  };

  for (const line of lines) {
    const trimmed = line.trim();
    const tagMatch = trimmed.match(/^\[([A-Za-z0-9_]+)\s+"((?:\\.|[^"\\])*)"\]$/);
    if (tagMatch) {
      if (seenMoves || (tagMatch[1] === 'Event' && Object.keys(curHeaders).length > 0)) flush();
      curHeaders[tagMatch[1]] = tagMatch[2].replace(/\\"/g, '"').replace(/\\\\/g, '\\');
    } else if (trimmed) {
      seenMoves = true;
      curMoves.push(trimmed);
    }
  }
  flush();

  const games = [];
  const errors = [];

  for (let gIdx = 0; gIdx < rawGames.length; gIdx++) {
    const g = rawGames[gIdx];
    const startFenRaw = g.headers.FEN || INITIAL_FEN;
    const checked = validatePositionFen(startFenRaw, lang, { allowEnd: true });
    if (!checked.ok) {
      errors.push(msg(lang, `Ván ${gIdx + 1}: ${checked.error}`, `Game ${gIdx + 1}: ${checked.error}`));
      continue;
    }
    const cleanText = stripPgnAnnotations(g.movetext)
      .replace(/\$\d+/g, ' ')
      .replace(/(?:^|\s)(?:1-0|0-1|1\/2-1\/2|\*)(?=\s|$)/g, ' ');
    const tokens = cleanText
      .split(/\s+/)
      .map(tok => tok.replace(/^\d+\.{1,3}/, '').trim())
      .filter(tok => tok && !/^\.+$/.test(tok) && !/^\d+$/.test(tok));

    const pos = checked.position.clone();
    const steps = [];
    let fullmove = pos.fullmoves || 1;
    let gameErr = null;
    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i];
      const fenBefore = fenLib.makeFen(pos.toSetup());
      const turn = pos.turn;
      const parsed = parseMoveOnPosition(pos, tok);
      if (!parsed) {
        gameErr = msg(
          lang,
          `Ván ${gIdx + 1}: Nước không hợp lệ "${tok}" tại nước #${i + 1}.`,
          `Game ${gIdx + 1}: Illegal move "${tok}" at ply #${i + 1}.`,
        );
        break;
      }
      const moveNumber = fullmove;
      pos.play(parsed.move);
      steps.push({
        index: i,
        uci: parsed.uci,
        san: parsed.san,
        turn,
        moveNumber,
        fenBefore,
        fenAfter: fenLib.makeFen(pos.toSetup()),
        isCheck: pos.isCheck(),
        isCheckmate: pos.isCheckmate(),
      });
      if (pos.turn === 'white') fullmove += 1;
    }
    if (gameErr) {
      errors.push(gameErr);
      if (!steps.length) continue;
    }
    const white = g.headers.White || '?';
    const black = g.headers.Black || '?';
    const event = g.headers.Event || '';
    const title =
      g.headers.Event && g.headers.Event !== '?'
        ? `${event}${white !== '?' || black !== '?' ? ` (${white} - ${black})` : ''}`
        : white !== '?' || black !== '?'
          ? `${white} - ${black}`
          : msg(lang, `Ván cờ #${gIdx + 1}`, `Game #${gIdx + 1}`);
    games.push({
      title,
      headers: g.headers,
      startFen: checked.fen,
      steps,
      warning: gameErr,
    });
  }

  if (!games.length) {
    return {
      ok: false,
      error: errors[0] || msg(lang, 'Không đọc được ván cờ nào từ PGN.', 'No valid chess games found in PGN.'),
      games: [],
      errors,
    };
  }
  return { ok: true, games, errors };
}

/**
 * Parses bulk import text (JSON array or line-separated FEN/CSV entries) into draft items.
 * Supported formats:
 * - JSON array of { kind: 'exercise' | 'puzzle', ... }
 * - Exercise lines: `FEN | Title | Moves | MaxMoves` (pipe-separated, only FEN required)
 * - Puzzle lines: `FEN | Moves(UCI) | Rating | Themes(space or comma)` OR standard Lichess CSV
 */
export function parseBatchImport(rawText, defaultKind = 'exercise', lang = 'vi') {
  const text = String(rawText || '').replace(/^\uFEFF/, '').trim();
  if (!text) {
    return { ok: false, items: [], errors: [msg(lang, 'Nội dung nhập hàng loạt đang trống.', 'Batch input is empty.')] };
  }

  // 1. JSON array or object with items
  if (text.startsWith('[') || text.startsWith('{')) {
    try {
      const parsed = JSON.parse(text);
      const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed.items) ? parsed.items : [parsed];
      const items = [];
      const errors = [];
      list.forEach((entry, idx) => {
        if (!entry || typeof entry !== 'object') {
          errors.push(msg(lang, `Mục #${idx + 1}: không phải đối tượng JSON hợp lệ.`, `Item #${idx + 1}: invalid JSON object.`));
          return;
        }
        const kind = entry.kind === 'puzzle' || (!entry.kind && defaultKind === 'puzzle') ? 'puzzle' : 'exercise';
        const normalized = { kind, ...entry };
        if (kind === 'puzzle') {
          if (typeof normalized.moves === 'string') {
            normalized.moves = normalized.moves.trim().split(/[\s,]+/).filter(Boolean);
          }
          if (typeof normalized.themes === 'string') {
            normalized.themes = normalized.themes.trim().split(/[\s,]+/).filter(Boolean);
          }
        }
        items.push(normalized);
      });
      return { ok: items.length > 0, items, errors };
    } catch (err) {
      return {
        ok: false,
        items: [],
        errors: [msg(lang, `Lỗi cú pháp JSON: ${err.message}`, `JSON syntax error: ${err.message}`)],
      };
    }
  }

  // 2. Line-by-line (pipe-separated or Lichess puzzle CSV)
  const lines = text.split(/\r?\n/).map(l => l.trim()).filter(l => l && !l.startsWith('#'));
  const items = [];
  const errors = [];

  lines.forEach((line, idx) => {
    const lineNo = idx + 1;
    // Skip CSV header if present
    if (lineNo === 1 && /^PuzzleId,FEN,Moves/i.test(line)) return;

    if (defaultKind === 'puzzle') {
      // Lichess CSV: id,fen,moves,rating,rd,pop,plays,themes,...
      if (!line.includes('|') && line.split(',').length >= 8) {
        const cols = line.split(',');
        const [, fen, movesStr, ratingStr, , , , themesStr] = cols;
        const themes = String(themesStr || '').trim().split(/\s+/).filter(t => EDITABLE_PUZZLE_THEMES.includes(t));
        items.push({
          kind: 'puzzle',
          fen: String(fen || '').trim(),
          moves: String(movesStr || '').trim().split(/\s+/).filter(Boolean),
          rating: Number.parseInt(ratingStr, 10) || 1500,
          themes: themes.length ? themes : ['middlegame'],
        });
        return;
      }
      const parts = line.split('|').map(p => p.trim());
      if (parts.length < 2) {
        errors.push(
          msg(
            lang,
            `Dòng ${lineNo}: cần tối thiểu "FEN | Lời giải (UCI)" (cách bằng dấu |).`,
            `Line ${lineNo}: expected at least "FEN | Moves (UCI)" separated by "|".`,
          ),
        );
        return;
      }
      const [fen, movesStr, ratingStr, themesStr] = parts;
      const themes = String(themesStr || '')
        .split(/[\s,]+/)
        .map(t => t.trim())
        .filter(t => EDITABLE_PUZZLE_THEMES.includes(t));
      const moves = String(movesStr || '').split(/\s+/).filter(Boolean);
      const suggested = themes.length ? themes : suggestPuzzleThemes(fen, moves);
      items.push({
        kind: 'puzzle',
        fen,
        moves,
        rating: Number.parseInt(ratingStr, 10) || 1500,
        themes: suggested.length ? suggested : ['middlegame'],
      });
    } else {
      // Exercise line: FEN | Title | Moves | MaxMoves | strict | draw
      const parts = line.split('|').map(p => p.trim());
      const [fen, title, movesStr = '', maxMovesStr = '', strictStr = '', resultStr = ''] = parts;
      const maxN = Number.parseInt(maxMovesStr, 10);
      items.push({
        kind: 'exercise',
        fen,
        titleVi: title || msg(lang, `Bài tập #${lineNo}`, `Exercise #${lineNo}`),
        titleEn: title || `Exercise #${lineNo}`,
        acceptedMoves: movesStr,
        playMode: 'stockfish',
        goal: Number.isInteger(maxN) && maxN >= 1 && maxN <= 100 ? 'moves' : 'check',
        maxMoves: Number.isInteger(maxN) && maxN >= 1 && maxN <= 100 ? maxN : null,
        strictLine: /^(1|true|yes|strict)$/i.test(strictStr),
        result: isDrawResultText(resultStr) ? 'draw' : 'win',
      });
    }
  });

  return { ok: items.length > 0, items, errors };
}

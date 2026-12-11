// ChessBase reader: builds small .cbh/.cbg/.cbp/.cbt files with an independent encoder and reads them back.
import assert from 'node:assert/strict';
import test from 'node:test';
import { Chess, fen as fenLib, parseUci } from '../vendor/chessops.js';
import { CHESSBASE_TEST_TABLES, readChessBaseDatabase } from '../src/shared/chessbase.mjs';
import { parsePgnGames } from '../src/shared/chessLogic.mjs';

const { MOVE_TABLE, DEOBFUSCATE_2B, SETUP_PIECES } = CHESSBASE_TEST_TABLES;
const DEOB_INV = new Map(DEOBFUSCATE_2B.map((plain, idx) => [plain, idx]));
const SETUP_CODE = Object.fromEntries(Object.entries(SETUP_PIECES).map(([code, ch]) => [ch, Number(code)]));
const sq = name => (name.charCodeAt(0) - 97) * 8 + (Number(name[1]) - 1); // ChessBase index: file * 8 + rank

/** ChessBase-style piece numbering: n-th piece of a kind, scan order a1..a8, b1.. */
class Tracker {
  constructor(fen) {
    this.board = new Array(64).fill(null);
    this.lists = {};
    const rows = fen.split(' ')[0].split('/');
    const found = [];
    rows.forEach((row, r) => {
      let x = 0;
      for (const ch of row) {
        if (/\d/.test(ch)) x += Number(ch);
        else found.push({ ch, s: x++ * 8 + (7 - r) });
      }
    });
    found.sort((a, b) => a.s - b.s).forEach(({ ch, s }) => this.add(ch, s));
  }
  add(kind, s) {
    const list = (this.lists[kind] ||= []);
    let nr = list.indexOf(null);
    if (nr < 0) nr = list.length;
    list[nr] = s;
    this.board[s] = { kind, nr };
  }
  remove(s) {
    const p = this.board[s];
    this.board[s] = null;
    if (!p) return;
    const list = this.lists[p.kind];
    if ('pPkK'.includes(p.kind)) list[p.nr] = null;
    else {
      list.splice(p.nr, 1);
      list.forEach((at, nr) => at !== null && (this.board[at].nr = nr));
    }
  }
}

/** Encodes UCI lines as ChessBase move bytes. `line` items: 'e2e4' or { variations: [[...], ...] }. */
function encodeGame(startFen, line) {
  const out = [];
  let counter = 0;
  const special = code => out.push((code + counter) & 0xff);
  const cloneTracker = t => Object.assign(Object.create(Tracker.prototype), structuredClone(t));
  // Each extra alternative: a start marker before the main move; after the main line's end marker,
  // the alternative (its own end is the enclosing line's end marker)
  const encodeLine = (pos, tracker, moves) => {
    for (let i = 0; i < moves.length; i++) {
      const item = moves[i];
      if (typeof item !== 'string') continue;
      const next = moves[i + 1];
      const alts = next && typeof next === 'object' ? next.variations : [];
      if (!alts.length) {
        playEncoded(pos, tracker, item);
        continue;
      }
      for (let k = 0; k < alts.length; k++) special(0xdc);
      const before = { pos: pos.clone(), tracker: cloneTracker(tracker) };
      playEncoded(pos, tracker, item);
      encodeLine(pos, tracker, moves.slice(i + 2));
      for (const alt of alts) {
        special(0x0c);
        encodeLine(before.pos.clone(), cloneTracker(before.tracker), alt);
      }
      return;
    }
  };
  const playEncoded = (pos, tracker, uci) => {
    const from = sq(uci.slice(0, 2));
    const to = sq(uci.slice(2, 4));
    const promo = uci[4] || '';
    const piece = tracker.board[from];
    const white = pos.turn === 'white';
    let dx = (to >> 3) - (from >> 3);
    let dy = (to & 7) - (from & 7);
    const role = piece.kind.toLowerCase();
    if (role === 'p' && !white) {
      dx = -dx;
      dy = -dy;
    }
    let code = null;
    if (!promo) {
      for (const [c, e] of MOVE_TABLE) {
        if (e.role !== role || e.nr !== piece.nr) continue;
        const same = role === 'k' && Math.abs(dx) === 2 ? e.dx === dx : ((e.dx - dx) % 8 + 8) % 8 === 0 && ((e.dy - dy) % 8 + 8) % 8 === 0;
        if (same && !(role === 'k' && Math.abs(e.dx) === 2 && Math.abs(dx) !== 2)) {
          code = c;
          break;
        }
      }
    }
    if (code !== null) {
      out.push((code + counter) & 0xff);
      counter = (counter + 1) & 0xff;
    } else {
      const value = from | (to << 6) | (promo ? 'qrbn'.indexOf(promo) << 12 : 0);
      special(0x29);
      out.push((DEOB_INV.get(value >> 8) + counter) & 0xff, (DEOB_INV.get(value & 0xff) + counter) & 0xff);
      counter = (counter + 1) & 0xff;
    }
    // board bookkeeping (ChessBase semantics)
    if (role === 'p' && from >> 3 !== to >> 3 && !tracker.board[to]) tracker.remove((to >> 3) * 8 + (from & 7));
    if (tracker.board[to]) tracker.remove(to);
    tracker.board[from] = null;
    if (promo) {
      tracker.lists[piece.kind][piece.nr] = null;
      tracker.add(white ? promo.toUpperCase() : promo, to);
    } else {
      tracker.board[to] = piece;
      tracker.lists[piece.kind][piece.nr] = to;
      if (role === 'k' && Math.abs(dx) === 2) {
        const y = to & 7;
        const rf = ((to >> 3) > (from >> 3) ? 7 : 0) * 8 + y;
        const rt = ((to >> 3) > (from >> 3) ? 5 : 3) * 8 + y;
        const rook = tracker.board[rf];
        tracker.board[rf] = null;
        tracker.board[rt] = rook;
        tracker.lists[rook.kind][rook.nr] = rt;
      }
    }
    // chessops writes castling as king-takes-rook
    const move = parseUci(uci);
    const played = role === 'k' && Math.abs(dx) === 2 ? { from: move.from, to: (move.to & ~7) | (dx > 0 ? 7 : 0) } : move;
    assert.ok(pos.isLegal(played), `test line has an illegal move ${uci}`);
    pos.play(played);
  };
  const pos = Chess.fromSetup(fenLib.parseFen(startFen).unwrap()).unwrap();
  encodeLine(pos, new Tracker(startFen), line);
  special(0x0c);
  return out;
}

function encodeSetup(fen) {
  const [board, turn, castling, ep, , full] = fen.split(' ');
  const bits = [];
  const grid = new Array(64).fill(null);
  board.split('/').forEach((row, r) => {
    let x = 0;
    for (const ch of row) {
      if (/\d/.test(ch)) x += Number(ch);
      else grid[x++ * 8 + (7 - r)] = ch;
    }
  });
  for (const ch of grid) {
    if (!ch) bits.push(0);
    else for (let b = 4; b >= 0; b--) bits.push((SETUP_CODE[ch] >> b) & 1);
  }
  const bytes = new Array(28).fill(0);
  bytes[1] = (turn === 'b' ? 0x10 : 0) | (ep !== '-' ? ep.charCodeAt(0) - 96 : 0);
  bytes[2] = (castling.includes('Q') ? 1 : 0) | (castling.includes('K') ? 2 : 0) | (castling.includes('q') ? 4 : 0) | (castling.includes('k') ? 8 : 0);
  bytes[3] = Number(full) || 1;
  bits.forEach((bit, i) => (bytes[4 + (i >> 3)] |= bit << (7 - (i & 7))));
  return bytes;
}

function buildDatabase(games) {
  const cbg = [...new Array(26).fill(0)];
  const cbh = new Array(46).fill(0);
  const names = (records, size, nameAt) => {
    const out = new Array(32).fill(0);
    out[0x18] = 4;
    for (const text of records) {
      const rec = new Array(size).fill(0);
      [...Buffer.from(text, 'latin1')].forEach((b, i) => (rec[nameAt + i] = b));
      out.push(...rec);
    }
    return Uint8Array.from(out);
  };
  games.forEach((g, i) => {
    const setup = g.fen ? encodeSetup(g.fen) : [];
    const moves = encodeGame(g.fen || fenLib.INITIAL_FEN, g.line);
    const len = 4 + setup.length + moves.length;
    const offset = cbg.length;
    const head = (g.fen ? 0x40000000 : 0) | len;
    cbg.push(head >>> 24, (head >> 16) & 0xff, (head >> 8) & 0xff, head & 0xff, ...setup, ...moves);
    const rec = new Array(46).fill(0);
    rec[0] = 0x01;
    rec.splice(1, 4, offset >>> 24, (offset >> 16) & 0xff, (offset >> 8) & 0xff, offset & 0xff);
    rec.splice(9, 3, 0, 0, i * 2);
    rec.splice(12, 3, 0, 0, i * 2 + 1);
    rec.splice(15, 3, 0, 0, i);
    const date = (2024 << 9) | (5 << 5) | 17;
    rec.splice(24, 3, date >> 16, (date >> 8) & 0xff, date & 0xff);
    rec[27] = 2;
    rec[29] = i + 1;
    cbh.push(...rec);
  });
  return {
    cbh: Uint8Array.from(cbh),
    cbg: Uint8Array.from(cbg),
    cbp: names(games.flatMap((g, i) => [`White${i}`, `Black${i}`]), 67, 9),
    cbt: names(games.map(g => g.event), 99, 9),
  };
}

test('ChessBase: standard game with castling both ways, en passant and captures', () => {
  const line = ['e2e4', 'd7d5', 'e4d5', 'c7c5', 'd5c6', 'b8c6', 'g1f3', 'c8g4', 'f1e2', 'd8d7', 'e1g1', 'e8c8', 'd2d4', 'g4f3', 'e2f3', 'd7d4', 'd1d4', 'd8d4'];
  const db = buildDatabase([{ event: 'Test Open', line }]);
  const res = readChessBaseDatabase(db);
  assert.equal(res.ok, true);
  assert.equal(res.games.length, 1);
  const g = res.games[0];
  assert.equal(g.warning, '');
  assert.deepEqual(g.mainLine, line);
  assert.equal(g.mainLineSan[4], 'dxc6');
  assert.equal(g.mainLineSan[10], 'O-O');
  assert.equal(g.mainLineSan[11], 'O-O-O');
  assert.equal(g.headers.Event, 'Test Open');
  assert.equal(g.headers.White, 'White0');
  assert.equal(g.headers.Black, 'Black0');
  assert.equal(g.headers.Date, '2024.05.17');
  assert.equal(g.headers.Result, '1-0');
  assert.equal(g.headers.FEN, undefined);
});

test('ChessBase: setup position, underpromotion (two-byte move) and renumbering after a capture', () => {
  // black takes the first white rook (a1): the h1 rook becomes "rook 1" and moves with its one-byte codes
  const fen = 'r3k3/1P6/8/8/8/8/8/R3K2R b - - 0 1';
  const line = ['a8a1', 'e1d2', 'e8f8', 'h1h7', 'f8g8', 'b7b8n', 'g8h7', 'b8d7', 'h7g6', 'd7f8'];
  const db = buildDatabase([{ event: 'Bai 1', fen, line }]);
  const g = readChessBaseDatabase(db).games[0];
  assert.equal(g.warning, '');
  assert.equal(g.startFen, fen);
  assert.deepEqual(g.mainLine, line);
  assert.equal(g.mainLineSan[5], 'b8=N');
  assert.equal(g.mainLineSan[9], 'Nf8+');
  assert.equal(g.headers.SetUp, '1');
  assert.equal(g.headers.FEN, fen);
});

test('ChessBase: variations become PGN variations; the PGN parses in the Studio', () => {
  const db = buildDatabase([
    { event: 'Var', line: ['e2e4', 'e7e5', { variations: [['c7c5', 'g1f3']] }, 'g1f3', 'b8c6'] },
  ]);
  const res = readChessBaseDatabase(db);
  const g = res.games[0];
  assert.equal(g.warning, '');
  assert.deepEqual(g.mainLine, ['e2e4', 'e7e5', 'g1f3', 'b8c6']);
  assert.equal(g.movetext, '1. e4 e5 (1... c5 2. Nf3) 2. Nf3 Nc6');
  const parsed = parsePgnGames(res.pgn, 'en');
  assert.equal(parsed.ok, true);
  assert.deepEqual(
    parsed.games[0].steps.map(s => s.uci),
    ['e2e4', 'e7e5', 'g1f3', 'b8c6'],
  );
});

test('ChessBase: paging, deleted records and text encodings', () => {
  const games = [1, 2, 3].map(n => ({ event: `BÀI ${n} Ð`, line: ['e2e4'] }));
  const db = buildDatabase(games);
  db.cbh[46 * 2] |= 0x80; // game 2 deleted
  const first = readChessBaseDatabase(db, { start: 1, limit: 2 });
  assert.equal(first.total, 3);
  assert.deepEqual(first.games.map(g => g.number), [1]);
  assert.equal(first.nextStart, 3);
  const rest = readChessBaseDatabase(db, { start: first.nextStart, limit: 2 });
  assert.deepEqual(rest.games.map(g => g.number), [3]);
  assert.equal(rest.nextStart, 0);
  // Windows-1252 (default): "Ð" typed for "Đ"
  assert.equal(rest.games[0].headers.Event, 'BÀI 3 Đ');
  assert.equal(readChessBaseDatabase(db, { encoding: 'windows-1258' }).games[0].headers.Event, 'BÀI 1 Đ');
});

test('ChessBase: missing or truncated files are reported, not thrown', () => {
  assert.equal(readChessBaseDatabase({}).ok, false);
  const db = buildDatabase([{ event: 'X', line: ['e2e4', 'e7e5'] }]);
  const cut = readChessBaseDatabase({ ...db, cbg: db.cbg.subarray(0, 30) });
  assert.equal(cut.games.length, 0);
  assert.equal(cut.skipped.length, 1);
});

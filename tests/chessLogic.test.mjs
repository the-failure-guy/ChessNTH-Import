import assert from 'node:assert/strict';
import test from 'node:test';
import {
  INITIAL_FEN,
  formatSanLine,
  isDrawResultText,
  inferCastlingRights,
  normalizeFen,
  parseBatchImport,
  parseMoveOnPosition,
  parseMoveText,
  parsePgnGames,
  parsePuzzleMovesLine,
  replayUciLine,
  suggestPuzzleThemes,
  validateExerciseDraft,
  validatePositionFen,
  validatePuzzleDraft,
} from '../src/shared/chessLogic.mjs';

test('FEN normalization and validation', () => {
  const start = validatePositionFen(INITIAL_FEN, 'vi');
  assert.equal(start.ok, true);
  assert.equal(start.turn, 'white');
  assert.equal(start.isEnd, false);

  // Partial FEN (board placement only) gets completed with inferred castling
  assert.equal(inferCastlingRights('r3k2r/8/8/8/8/8/8/R3K2R'), 'KQkq');
  assert.equal(normalizeFen('6k1/5ppp/8/8/8/8/5PPP/R5K1', 'black'), '6k1/5ppp/8/8/8/8/5PPP/R5K1 b - - 0 1');

  // Empty & invalid FEN
  assert.equal(validatePositionFen('', 'vi').ok, false);
  assert.equal(validatePositionFen('not-a-fen', 'en').ok, false);

  // Missing king
  assert.equal(validatePositionFen('8/8/8/8/8/8/8/4K3 w - - 0 1', 'vi').ok, false);

  // Pawn on rank 1 or 8
  assert.equal(validatePositionFen('4k2P/8/8/8/8/8/8/4K3 w - - 0 1', 'vi').ok, false);

  // Opposite side already in check
  const oppCheck = validatePositionFen('4k3/4R3/8/8/8/8/8/4K3 w - - 0 1', 'vi');
  assert.equal(oppCheck.ok, false);
  assert.match(oppCheck.error, /chiếu tướng/i);

  // Already checkmate position
  const matePos = validatePositionFen('R5k1/5ppp/8/8/8/8/5PPP/6K1 b - - 0 1', 'vi');
  assert.equal(matePos.ok, false);
  assert.match(matePos.error, /kết thúc/i);
});

test('Move parsing: UCI, SAN, Vietnamese notation, and king-only castling normalization', () => {
  const start = validatePositionFen(INITIAL_FEN).position;
  assert.equal(parseMoveOnPosition(start, 'e2e4')?.uci, 'e2e4');
  assert.equal(parseMoveOnPosition(start, 'Nf3')?.uci, 'g1f3');
  assert.equal(parseMoveOnPosition(start, 'Mã f3')?.uci, 'g1f3');
  assert.equal(parseMoveOnPosition(start, 'Mf3')?.uci, 'g1f3');

  // Castling normalization ONLY for King, NOT for Rook moving e1-h1
  const castlePos = validatePositionFen('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1').position;
  assert.equal(parseMoveOnPosition(castlePos, 'O-O')?.uci, 'e1g1');
  assert.equal(parseMoveOnPosition(castlePos, '0-0-0')?.uci, 'e1c1');
  assert.equal(parseMoveOnPosition(castlePos, 'e1h1')?.uci, 'e1g1');

  const rookOnE1Pos = validatePositionFen('6k1/8/8/8/8/8/8/4R2K w - - 0 1').position;
  // Move king off h1 first so rook can go e1-h1
  const rookFreePos = validatePositionFen('6k1/8/8/8/8/8/6K1/4R3 w - - 0 1').position;
  assert.equal(parseMoveOnPosition(rookFreePos, 'Rh1')?.uci, 'e1h1');
  assert.equal(parseMoveOnPosition(rookFreePos, 'Xe h1')?.uci, 'e1h1');

  // Promotion
  const promoPos = validatePositionFen('6k1/4P3/8/8/8/8/8/4K3 w - - 0 1').position;
  assert.equal(parseMoveOnPosition(promoPos, 'e8=N')?.uci, 'e7e8n');
  assert.equal(parseMoveOnPosition(promoPos, 'e7e8q')?.uci, 'e7e8q');
  assert.ok(rookOnE1Pos);
});

test('Sequential move replay, SAN formatting, and alternative moves parsing', () => {
  const fen = '6k1/4pppp/8/8/8/8/5PPP/R5K1 b - - 0 1';
  const rep = replayUciLine(fen, ['g8f8', 'a1a8']);
  assert.equal(rep.ok, true);
  assert.equal(rep.steps.length, 2);
  assert.equal(rep.steps[0].san, 'Kf8');
  assert.equal(rep.steps[1].san, 'Ra8#');
  assert.equal(rep.steps[1].isCheckmate, true);
  assert.equal(formatSanLine(fen, ['g8f8', 'a1a8']), '1... Kf8 2. Ra8#');

  // Illegal move mid-line
  const bad = replayUciLine(fen, ['g8f8', 'a1a1']);
  assert.equal(bad.ok, false);
  assert.equal(bad.failedIndex, 1);

  // Alternative comma-separated moves
  const alts = parseMoveText(INITIAL_FEN, 'e4, d4, Nf3');
  assert.equal(alts.ok, true);
  assert.equal(alts.mode, 'alternatives');
  assert.deepEqual(alts.ucis, ['e2e4', 'd2d4', 'g1f3']);
});

test('Exercise draft validation matches ChessNTH server contract', () => {
  // Valid exercise with recorded line + strictLine + maxMoves
  const good = validateExerciseDraft({
    fen: '6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1',
    titleVi: 'Chiếu hết hàng cuối',
    folderId: 'libf_abc',
    playMode: 'stockfish',
    recordedMoves: ['a1a8'],
    strictLine: true,
    goal: 'moves',
    maxMoves: 1,
  });
  assert.equal(good.ok, true);
  assert.equal(good.payload.type, 'board');
  assert.equal(good.payload.sideToMove, 'white');
  assert.equal(good.payload.acceptedMoves, '1. Ra8#');
  assert.equal(good.payload.maxMoves, 1);
  assert.equal(good.payload.strictLine, true);
  assert.equal(good.payload.result, 'win');

  // "Kết quả thế cờ: Hòa cờ" is sent as result 'draw'; anything else is a win
  const draw = validateExerciseDraft({ fen: '8/8/8/4k3/8/8/4P3/4K3 b - - 0 1', titleVi: 'Giữ hòa', result: 'draw', goal: 'check' });
  assert.equal(draw.ok, true);
  assert.equal(draw.payload.result, 'draw');
  assert.equal(draw.payload.maxMoves, null);
  assert.equal(validateExerciseDraft({ fen: INITIAL_FEN, titleVi: 'A', result: 'lose' }).payload.result, 'win');

  // Valid exercise with empty moves (Stockfish auto) forces strictLine false
  const autoSf = validateExerciseDraft({
    fen: INITIAL_FEN,
    titleVi: 'Khai cuộc tự do',
    acceptedMoves: '',
    strictLine: true,
    goal: 'check',
  });
  assert.equal(autoSf.ok, true);
  assert.equal(autoSf.payload.strictLine, false);
  assert.equal(autoSf.payload.maxMoves, null);

  // Missing title rejected
  assert.equal(validateExerciseDraft({ fen: INITIAL_FEN, titleVi: '   ' }).ok, false);

  // Invalid maxMoves boundary values rejected
  assert.equal(validateExerciseDraft({ fen: INITIAL_FEN, titleVi: 'A', goal: 'moves', maxMoves: 0 }).ok, false);
  assert.equal(validateExerciseDraft({ fen: INITIAL_FEN, titleVi: 'A', goal: 'moves', maxMoves: 101 }).ok, false);
  assert.equal(validateExerciseDraft({ fen: INITIAL_FEN, titleVi: 'A', goal: 'moves', maxMoves: 2.5 }).ok, false);

  // Manual 0-0 / 0-0-0 / trailing * are normalized to canonical SAN for ChessNTH server parity
  const castle00 = validateExerciseDraft({
    fen: 'r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1',
    titleVi: 'Nhập thành ngắn',
    acceptedMoves: '0-0 *',
  });
  assert.equal(castle00.ok, true);
  assert.equal(castle00.payload.acceptedMoves, '1. O-O');

  const castleAlts = validateExerciseDraft({
    fen: 'r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1',
    titleVi: 'Nhập thành hai cánh',
    acceptedMoves: '0-0, 0-0-0',
  });
  assert.equal(castleAlts.ok, true);
  assert.equal(castleAlts.payload.acceptedMoves, 'O-O, O-O-O');
});

test('Puzzle draft validation and theme auto-suggestion match ChessNTH puzzleAdmin.mjs', () => {
  // Valid puzzle with SAN + move numbers + result marker auto-converted to UCI
  const mateFen = '6k1/4pppp/8/8/8/8/5PPP/R5K1 b - - 0 1';
  const good = validatePuzzleDraft({
    fen: mateFen,
    moves: '1... Kf8 2. Ra8# *',
    rating: 1200,
    themes: ['mateIn1', 'endgame'],
  });
  assert.equal(good.ok, true);
  assert.deepEqual(good.payload.moves, ['g8f8', 'a1a8']);
  assert.equal(good.payload.rating, 1200);
  assert.deepEqual(good.payload.themes, ['mateIn1', 'endgame']);

  const parsedLine = parsePuzzleMovesLine(mateFen, '1... Kf8 2. Ra8#');
  assert.equal(parsedLine.ok, true);
  assert.deepEqual(parsedLine.ucis, ['g8f8', 'a1a8']);

  // Auto theme suggestion works on both UCI arrays and SAN strings with move numbers
  const suggested = suggestPuzzleThemes(mateFen, ['g8f8', 'a1a8']);
  assert.ok(suggested.includes('mate'));
  assert.ok(suggested.includes('mateIn1'));
  assert.ok(suggested.includes('oneMove'));
  assert.ok(suggested.includes('endgame'));
  assert.ok(suggested.includes('rookEndgame'));

  const suggestedFromSan = suggestPuzzleThemes(mateFen, '1... Kf8 2. Ra8#');
  assert.deepEqual(suggestedFromSan, suggested);

  // Underpromotion detection
  const underPromo = suggestPuzzleThemes('7k/4P1pp/8/8/8/8/8/4K3 b - - 0 1', ['h8g8', 'e7e8n']);
  assert.ok(underPromo.includes('promotion'));
  assert.ok(underPromo.includes('underPromotion'));

  // Edge cases rejected
  assert.equal(validatePuzzleDraft({ fen: '6k1/5ppp/8/8/8/8/5PPP/R5K1 b - - 0 1', moves: 'g8f8', rating: 1500, themes: ['endgame'] }).ok, false);
  assert.equal(validatePuzzleDraft({ fen: '6k1/5ppp/8/8/8/8/5PPP/R5K1 b - - 0 1', moves: 'g8f8 a1a8', rating: 399, themes: ['endgame'] }).ok, false);
  assert.equal(validatePuzzleDraft({ fen: '6k1/5ppp/8/8/8/8/5PPP/R5K1 b - - 0 1', moves: 'g8f8 a1a8', rating: 3501, themes: ['endgame'] }).ok, false);
  assert.equal(validatePuzzleDraft({ fen: '6k1/5ppp/8/8/8/8/5PPP/R5K1 b - - 0 1', moves: 'g8f8 a1a8', rating: 1500, themes: [] }).ok, false);
  assert.equal(validatePuzzleDraft({ fen: '6k1/5ppp/8/8/8/8/5PPP/R5K1 b - - 0 1', moves: 'g8f8 a1a8', rating: 1500, themes: ['mix'] }).ok, false);
  assert.equal(validatePuzzleDraft({ fen: '6k1/5ppp/8/8/8/8/5PPP/R5K1 b - - 0 1', moves: 'g8f8 a1a8', rating: 1500, themes: ['notARealTheme'] }).ok, false);
});

test('PGN parser handles comments, nested variations, custom FEN, and multi-game PGN', () => {
  const samplePgn = `
[Event "Scholar Mate"]
[White "Alice"]
[Black "Bob"]
[Result "1-0"]

1. e4 {center control} e5 (1... c5 2. Nf3 (2. c3 d5)) 2. Bc4 Nc6 3. Qh5 Nf6?? $4 4. Qxf7# 1-0

[Event "Custom Setup"]
[FEN "6k1/5ppp/8/8/8/8/5PPP/R5K1 b - - 0 1"]
[SetUp "1"]

1... Kf8 2. Ra8# 1-0
  `;
  const parsed = parsePgnGames(samplePgn);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.games.length, 2);
  assert.equal(parsed.games[0].steps.length, 7);
  assert.equal(parsed.games[0].steps[6].san, 'Qxf7#');
  assert.equal(parsed.games[0].steps[6].isCheckmate, true);
  assert.equal(parsed.games[1].steps.length, 2);
  assert.equal(parsed.games[1].steps[1].uci, 'a1a8');

  // Unfinished PGN ending in * and UTF-8 BOM must produce zero warnings/errors
  const bomStar = parsePgnGames('\uFEFF[Event "Study"]\n\n1. e4 e5 2. Nf3 Nc6 *\n\n[Event "DiagramOnly"]\n[FEN "6k1/4pppp/8/8/8/8/5PPP/R5K1 w - - 0 1"]\n\n[Event "NextGame"]\n1. d4 d5 *');
  assert.equal(bomStar.ok, true);
  assert.equal(bomStar.games.length, 3);
  assert.equal(bomStar.games[0].warning, null);
  assert.deepEqual(bomStar.errors, []);
  assert.equal(bomStar.games[1].steps.length, 0);
  assert.equal(bomStar.games[2].steps.length, 2);

  assert.equal(parsePgnGames('').ok, false);
});

test('Batch import parses pipe-delimited lines, Lichess CSV, and JSON arrays', () => {
  const exBatch = parseBatchImport(
    `# comment line\n6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1 | Chiếu hết hàng cuối | Ra8# | 1 | strict`,
    'exercise',
  );
  assert.equal(exBatch.ok, true);
  assert.equal(exBatch.items.length, 1);
  assert.equal(exBatch.items[0].titleVi, 'Chiếu hết hàng cuối');
  assert.equal(exBatch.items[0].maxMoves, 1);
  assert.equal(exBatch.items[0].strictLine, true);
  assert.equal(exBatch.items[0].result, 'win');

  const drawBatch = parseBatchImport(
    `8/8/8/4k3/8/8/4P3/4K3 b - - 0 1 | Giữ hòa | | | | hòa\n8/8/8/4k3/8/8/4P3/4K3 b - - 0 1 | Giữ hòa 2 | | 3 | | draw`,
    'exercise',
  );
  assert.deepEqual(drawBatch.items.map(i => [i.result, i.maxMoves]), [['draw', null], ['draw', 3]]);
  for (const t of ['draw', 'Draw', 'hòa', 'Hoà', 'hoa', 'Hòa cờ', '1/2', '½', '1/2-1/2']) assert.equal(isDrawResultText(t), true, t);
  for (const t of ['', 'win', 'thắng', 'strict', '1-0']) assert.equal(isDrawResultText(t), false, t);

  const csvBatch = parseBatchImport(
    `PuzzleId,FEN,Moves,Rating,RatingDeviation,Popularity,NbPlays,Themes,GameUrl\n008D5,6k1/5ppp/8/8/8/8/5PPP/R5K1 b - - 0 1,g8f8 a1a8,1100,75,90,500,mateIn1 backRankMate,https://lichess.org/abc`,
    'puzzle',
  );
  assert.equal(csvBatch.ok, true);
  assert.equal(csvBatch.items.length, 1);
  assert.deepEqual(csvBatch.items[0].moves, ['g8f8', 'a1a8']);
  assert.equal(csvBatch.items[0].rating, 1100);
  assert.deepEqual(csvBatch.items[0].themes, ['mateIn1', 'backRankMate']);

  const jsonBatch = parseBatchImport(JSON.stringify([{ kind: 'puzzle', fen: INITIAL_FEN, moves: ['e2e4', 'e7e5'], rating: 1000, themes: ['opening'] }]));
  assert.equal(jsonBatch.ok, true);
  assert.equal(jsonBatch.items[0].kind, 'puzzle');

  // JSON puzzles with string moves & string themes must normalize to arrays (never crash Queue UI)
  const jsonStringFields = parseBatchImport(
    JSON.stringify([
      {
        kind: 'puzzle',
        fen: '6k1/5ppp/8/8/8/8/5PPP/R5K1 b - - 0 1',
        moves: 'g8f8 a1a8',
        rating: 1200,
        themes: 'mateIn1 backRankMate',
      },
    ]),
    'puzzle',
  );
  assert.equal(jsonStringFields.ok, true);
  assert.deepEqual(jsonStringFields.items[0].moves, ['g8f8', 'a1a8']);
  assert.deepEqual(jsonStringFields.items[0].themes, ['mateIn1', 'backRankMate']);
  assert.equal(validatePuzzleDraft(jsonStringFields.items[0]).ok, true);

  assert.equal(parseBatchImport('{bad json').ok, false);
});

test('Vietnamese piece letters: read as input, shown as on the website', async () => {
  const { convertVietnameseMoveToSan, validateExerciseDraft } = await import('../src/shared/chessLogic.mjs');
  const { localizeSan, setNotation, setLang } = await import('../src/shared/i18n.mjs');
  // one capital letter + square: "Ma4" is knight a4, "Xe4" rook e4 (not "Mã"/"Xe" + a digit)
  const cases = { Ma4: 'Na4', Xe4: 'Re4', 'Txe5+': 'Bxe5+', Hh5: 'Qh5', Vf8: 'Kf8', Mbd7: 'Nbd7', 'e8=H': 'e8=Q', 'exd8=M#': 'exd8=N#', 'Xe e4': 'Re4', 'Mã f3': 'Nf3', h5: 'h5', 'O-O': 'O-O', Nf3: 'Nf3' };
  for (const [vi, en] of Object.entries(cases)) assert.equal(convertVietnameseMoveToSan(vi), en, vi);
  // typed in Vietnamese, stored in English like the website
  const ex = validateExerciseDraft({ fen: '6k1/4pppp/8/8/8/8/1R3PPP/R5K1 w - - 0 1', titleVi: 't', acceptedMoves: 'Xa8#, Xb8#', playMode: 'stockfish', goal: 'check' }, 'vi');
  assert.equal(ex.payload.acceptedMoves, 'Ra8#, Rb8#');
  // display: V H X T M in Vietnamese, unchanged in English; squares, castling and pawns untouched
  setLang('vi');
  setNotation('');
  assert.equal(localizeSan('1. Nf3 d5 2. Bxe5+ Kf8 3. e8=Q O-O Rb8#'), '1. Mf3 d5 2. Txe5+ Vf8 3. e8=H O-O Xb8#');
  setNotation('en');
  assert.equal(localizeSan('Nf3'), 'Nf3');
  setNotation('');
  setLang('en');
  assert.equal(localizeSan('Nf3'), 'Nf3');
  setNotation('vi');
  assert.equal(localizeSan('Qh5'), 'Hh5');
  setNotation('');
  setLang('vi');
});

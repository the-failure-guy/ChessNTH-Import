import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import test from 'node:test';
import {
  ApiError,
  adminLogin,
  createLibraryExercise,
  createLibraryFolder,
  createLibraryPuzzle,
  deleteLibraryExercise,
  deleteLibraryFolder,
  deleteLibraryPuzzle,
  getEngineHints,
  getLibrary,
  getLibraryOwners,
  getLibraryPuzzle,
  getPuzzlesOverview,
  listLibraryPuzzles,
  logout,
  normalizeServerUrl,
  pingServer,
  updateLibraryExercise,
  updateLibraryFolder,
  updateLibraryPuzzle,
  verifyAdminSession,
} from '../src/main/apiClient.mjs';
import { validateExerciseDraft, validatePuzzleDraft } from '../src/shared/chessLogic.mjs';

const CHESSNTH_DIR = path.resolve('/home/zader/Documents/NTH/ChessNTH');
const sleep = ms => new Promise(r => setTimeout(r, ms));

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
    srv.on('error', reject);
  });
}

async function startChessNthServer() {
  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const proc = spawn(process.execPath, ['server.mjs'], {
    cwd: CHESSNTH_DIR,
    env: {
      ...process.env,
      PORT: String(port),
      DATABASE_URL: '',
      DB_PATH: '',
      NEWS_PICTURES: 'off',
      DISABLE_DOTENV: '1',
    },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  let stderr = '';
  proc.stderr.on('data', chunk => {
    stderr += String(chunk);
  });
  for (let i = 0; i < 80; i++) {
    try {
      const res = await fetch(`${baseUrl}/api/engine/levels`);
      if (res.ok) return { baseUrl, proc };
    } catch {}
    await sleep(150);
  }
  proc.kill();
  throw new Error(`ChessNTH server did not start in time. stderr: ${stderr}`);
}

test('normalizeServerUrl edge cases', () => {
  assert.equal(normalizeServerUrl('http://localhost:3000/'), 'http://localhost:3000');
  assert.equal(normalizeServerUrl('localhost:3000'), 'http://localhost:3000');
  assert.equal(normalizeServerUrl('192.168.1.50:3000/'), 'http://192.168.1.50:3000');
  assert.equal(normalizeServerUrl('huuduychess.vn'), 'https://huuduychess.vn');
  assert.throws(() => normalizeServerUrl(''), ApiError);
  assert.throws(() => normalizeServerUrl('ftp://example.com'), ApiError);
});

test('Full integration against live ChessNTH server: admin-only login, exercises, puzzles, and Stockfish hints', async () => {
  const { baseUrl, proc } = await startChessNthServer();
  try {
    // 1. Ping server
    const ping = await pingServer(baseUrl, 'vi');
    assert.equal(ping.ok, true);
    assert.equal(ping.serverUrl, baseUrl);

    // 2. Create non-admin accounts (user, teacher, student) via public register + admin role update
    const stamp = Date.now() % 100000;
    const regUser = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: `user${stamp}`,
        email: `user${stamp}@example.com`,
        password: 'password123',
        confirmPassword: 'password123',
        fullName: 'Plain User',
      }),
    });
    assert.equal(regUser.status, 201);
    const plainUsername = `user${stamp}`;

    const regTeacher = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: `teach${stamp}`,
        email: `teach${stamp}@example.com`,
        password: 'password123',
        confirmPassword: 'password123',
        fullName: 'Teacher User',
      }),
    });
    assert.equal(regTeacher.status, 201);
    const teacherData = await regTeacher.json();

    // 3. Plain user MUST be rejected by adminLogin with 403 admin_only
    await assert.rejects(
      () => adminLogin({ serverUrl: baseUrl, username: plainUsername, password: 'password123', lang: 'vi' }),
      err => err instanceof ApiError && err.status === 403 && err.code === 'admin_only',
    );

    // 4. Wrong admin password MUST be rejected with 401
    await assert.rejects(
      () => adminLogin({ serverUrl: baseUrl, username: 'admin', password: 'wrongpassword', lang: 'vi' }),
      err => err instanceof ApiError && err.status === 401,
    );

    // 5. Valid admin login succeeds
    const session = await adminLogin({ serverUrl: baseUrl, username: 'admin', password: 'admin123', lang: 'vi' });
    assert.equal(session.user.role, 'admin');
    assert.ok(session.token);

    // Promote second user to teacher and verify teacher is ALSO rejected by adminLogin!
    const promoteRes = await fetch(`${baseUrl}/api/users/${encodeURIComponent(teacherData.user.id)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.token}` },
      body: JSON.stringify({ role: 'teacher' }),
    });
    assert.equal(promoteRes.status, 200);
    await assert.rejects(
      () => adminLogin({ serverUrl: baseUrl, username: teacherData.user.username, password: 'password123', lang: 'vi' }),
      err => err instanceof ApiError && err.status === 403 && err.code === 'admin_only',
    );

    // 6. Session verify succeeds for admin
    const verified = await verifyAdminSession({ serverUrl: baseUrl, token: session.token, lang: 'vi' });
    assert.equal(verified.authenticated, true);
    assert.equal(verified.user.role, 'admin');

    // 7. Library owners & folders CRUD
    const ownersRes = await getLibraryOwners({ serverUrl: baseUrl, token: session.token });
    assert.equal(ownersRes.ok, true);
    assert.ok(Array.isArray(ownersRes.owners));

    const folderRes = await createLibraryFolder({
      serverUrl: baseUrl,
      token: session.token,
      name: 'Chiếu hết Studio Test',
      section: 'exercises',
    });
    assert.equal(folderRes.ok, true);
    const folderId = folderRes.folder.id;
    assert.ok(folderId);

    const renamedFolder = await updateLibraryFolder({
      serverUrl: baseUrl,
      token: session.token,
      folderId,
      name: 'Chiếu hết Đã Đổi Tên',
    });
    assert.equal(renamedFolder.folder.name, 'Chiếu hết Đã Đổi Tên');

    // 8. Create, update, verify, and delete a Simulation Exercise in Kho bài tập
    const exDraft = validateExerciseDraft({
      fen: '6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1',
      titleVi: 'Chiếu hết hàng cuối từ Windows Studio',
      titleEn: 'Back Rank Mate from Windows Studio',
      folderId,
      playMode: 'stockfish',
      recordedMoves: ['a1a8'],
      strictLine: true,
      goal: 'moves',
      maxMoves: 1,
      explanationVi: 'Xe xuống hàng 8 chiếu hết ngay lập tức.',
    });
    assert.equal(exDraft.ok, true);

    const createdEx = await createLibraryExercise({
      serverUrl: baseUrl,
      token: session.token,
      payload: exDraft.payload,
    });
    assert.equal(createdEx.ok, true);
    const exId = createdEx.exercise.id;
    assert.equal(createdEx.exercise.folderId, folderId);
    assert.equal(createdEx.exercise.strictLine, true);
    assert.equal(createdEx.exercise.maxMoves, 1);
    assert.deepEqual(createdEx.exercise.acceptedMoves, ['a1a8']);

    const libCheck = await getLibrary({ serverUrl: baseUrl, token: session.token });
    assert.ok(libCheck.library.exercises.some(e => e.id === exId));

    const updatedEx = await updateLibraryExercise({
      serverUrl: baseUrl,
      token: session.token,
      exerciseId: exId,
      payload: { ...exDraft.payload, questionVi: 'Tên đã cập nhật' },
    });
    assert.equal(updatedEx.exercise.question.vi, 'Tên đã cập nhật');

    await deleteLibraryExercise({ serverUrl: baseUrl, token: session.token, exerciseId: exId });
    await deleteLibraryFolder({ serverUrl: baseUrl, token: session.token, folderId });
    const libAfterDel = await getLibrary({ serverUrl: baseUrl, token: session.token });
    assert.equal(libAfterDel.library.exercises.some(e => e.id === exId), false);

    // 8b. Verify 0-0 and 0-0-0 castling exercises push cleanly to live ChessNTH server
    const castleDraft = validateExerciseDraft({
      fen: 'r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1',
      titleVi: 'Nhập thành ngắn 0-0',
      acceptedMoves: '0-0',
    });
    assert.equal(castleDraft.ok, true);
    const createdCastle = await createLibraryExercise({
      serverUrl: baseUrl,
      token: session.token,
      payload: castleDraft.payload,
    });
    assert.deepEqual(createdCastle.exercise.acceptedMoves, ['e1g1']);
    await deleteLibraryExercise({ serverUrl: baseUrl, token: session.token, exerciseId: createdCastle.exercise.id });

    // 8c. Verify teacher library isolation (?owner=<teacherId>)
    const teacherId = teacherData.user.id;
    const tFolder = await createLibraryFolder({
      serverUrl: baseUrl,
      token: session.token,
      owner: teacherId,
      name: 'Thư mục Giáo viên',
      section: 'exercises',
    });
    const tExDraft = validateExerciseDraft({
      fen: '6k1/4pppp/8/8/8/8/5PPP/R5K1 w - - 0 1',
      titleVi: 'Bài tập riêng của Giáo viên',
      folderId: tFolder.folder.id,
      acceptedMoves: 'Ra8#',
    });
    const tEx = await createLibraryExercise({
      serverUrl: baseUrl,
      token: session.token,
      owner: teacherId,
      payload: tExDraft.payload,
    });
    const teacherLib = await getLibrary({ serverUrl: baseUrl, token: session.token, owner: teacherId });
    const adminLib = await getLibrary({ serverUrl: baseUrl, token: session.token });
    assert.ok(teacherLib.library.exercises.some(e => e.id === tEx.exercise.id));
    assert.equal(adminLib.library.exercises.some(e => e.id === tEx.exercise.id), false);
    await deleteLibraryExercise({ serverUrl: baseUrl, token: session.token, owner: teacherId, exerciseId: tEx.exercise.id });
    await deleteLibraryFolder({ serverUrl: baseUrl, token: session.token, owner: teacherId, folderId: tFolder.folder.id });

    // 9. Create, read, list, update, and delete a Puzzle in Kho thử thách
    const beforeOverview = await getPuzzlesOverview({ serverUrl: baseUrl, token: session.token });
    const beforeMate1 = beforeOverview.themes?.mateIn1 || 0;

    const pzDraft = validatePuzzleDraft({
      fen: '6k1/5ppp/8/8/8/8/5PPP/R5K1 b - - 0 1',
      moves: ['g8f8', 'a1a8'],
      rating: 1150,
      themes: ['mateIn1', 'endgame'],
    });
    assert.equal(pzDraft.ok, true);

    const createdPz = await createLibraryPuzzle({
      serverUrl: baseUrl,
      token: session.token,
      payload: pzDraft.payload,
    });
    const pzId = createdPz.puzzle.id;
    assert.match(pzId, /^[0-9A-Za-z]{5,8}$/);
    assert.equal(createdPz.puzzle.rating, 1150);

    const afterOverview = await getPuzzlesOverview({ serverUrl: baseUrl, token: session.token });
    assert.equal(afterOverview.themes.mateIn1, beforeMate1 + 1);

    const fetchedPz = await getLibraryPuzzle({ serverUrl: baseUrl, token: session.token, puzzleId: pzId });
    assert.equal(fetchedPz.puzzle.id, pzId);

    const listed = await listLibraryPuzzles({ serverUrl: baseUrl, token: session.token, theme: 'mateIn1', limit: 30 });
    assert.ok(Array.isArray(listed.puzzles));

    const updatedPz = await updateLibraryPuzzle({
      serverUrl: baseUrl,
      token: session.token,
      puzzleId: pzId,
      payload: { rating: 1320, themes: ['mateIn2', 'endgame'] },
    });
    assert.equal(updatedPz.puzzle.rating, 1320);
    assert.ok(updatedPz.puzzle.themes.includes('mateIn2'));

    await deleteLibraryPuzzle({ serverUrl: baseUrl, token: session.token, puzzleId: pzId });
    await assert.rejects(
      () => getLibraryPuzzle({ serverUrl: baseUrl, token: session.token, puzzleId: pzId }),
      err => err instanceof ApiError && err.status === 404,
    );

    // 10. Admin Stockfish Hints API
    const hintsRes = await getEngineHints({
      serverUrl: baseUrl,
      token: session.token,
      fen: '6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1',
      sideToMove: 'white',
    });
    assert.ok(Array.isArray(hintsRes.hints));
    assert.ok(hintsRes.hints.length > 0);
    assert.equal(hintsRes.hints[0].uci, 'a1a8');

    // 11. Logout invalidates session
    await logout({ serverUrl: baseUrl, token: session.token });
    const afterLogout = await verifyAdminSession({ serverUrl: baseUrl, token: session.token });
    assert.equal(afterLogout.authenticated, false);
  } finally {
    proc.kill();
  }
});

test('adminLogin strictly rejects non-admin and calls logout even against legacy server without /api/auth/admin-login', async () => {
  let logoutCalled = false;
  const mockServer = http.createServer((req, res) => {
    if (req.url === '/api/auth/admin-login') {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Not found' }));
      return;
    }
    if (req.url === '/api/auth/login') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ token: 'non-admin-tok', user: { id: 'u1', username: 'plain', role: 'user' } }));
      return;
    }
    if (req.url === '/api/auth/logout') {
      logoutCalled = true;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise(resolve => mockServer.listen(0, '127.0.0.1', resolve));
  const { port } = mockServer.address();
  try {
    await assert.rejects(
      () => adminLogin({ serverUrl: `http://127.0.0.1:${port}`, username: 'plain', password: 'secret', lang: 'vi' }),
      err => err instanceof ApiError && err.status === 403 && err.code === 'admin_only',
    );
    assert.equal(logoutCalled, true, 'Non-admin token from legacy server must be immediately revoked via /api/auth/logout');
  } finally {
    await new Promise(resolve => mockServer.close(resolve));
  }
});

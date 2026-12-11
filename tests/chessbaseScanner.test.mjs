// Finding ChessBase databases on disk: a temporary folder tree stands in for the drives.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { chessBaseHiddenReason, defaultScanRoots, estimateChessBaseGames, scanForChessBase } from '../src/main/chessbaseScanner.mjs';

function makeTree() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hdc-cbscan-'));
  const put = (rel, bytes = 0) => {
    const full = path.join(root, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, Buffer.alloc(bytes));
  };
  put('Documents/ChessBase/Mega/Mega 2026.cbh', 46 * 11); // header + 10 games
  put('Documents/ChessBase/Mega/Mega 2026.cbg', 10);
  put('Downloads/CANBAN1/CAP DO CAN BAN.CBH', 46 * 172); // upper-case extension (copied from Windows)
  put('Downloads/CANBAN1/CAP DO CAN BAN.CBG', 10);
  put('Downloads/Lonely.cbh', 46 * 3); // its .cbg is missing
  put('Downloads/Tactics.cbv', 5000); // archive
  put('Projects/app/node_modules/pkg/hidden.cbh', 92); // skipped folder
  put('Documents/notes.txt', 5);
  put('Documents/ChessBase/New.cbh', 46); // header only: no games
  put('Documents/ChessBase/New.cbg', 0);
  put('AppData/Local/Temp/TempOpening.cbh', 46 * 4); // ChessBase's own working file
  put('AppData/Local/Temp/TempOpening.cbg', 10);
  try {
    fs.symlinkSync(root, path.join(root, 'Documents', 'loop'), 'dir'); // must not be followed
  } catch {}
  return root;
}

test('finds databases on every drive, skips caches and links', async () => {
  const root = makeTree();
  try {
    const found = [];
    const progress = [];
    const res = await scanForChessBase({ roots: [root], onFound: it => found.push(it), onProgress: p => progress.push(p) });
    assert.equal(res.canceled, false);
    const byName = Object.fromEntries(res.items.map(it => [it.name, it]));
    assert.deepEqual(Object.keys(byName).sort(), ['CAP DO CAN BAN', 'Lonely', 'Mega 2026', 'New', 'Tactics', 'TempOpening']);
    // what ChessBase itself lists stays visible; the rest is marked with the reason
    assert.deepEqual(
      res.items.filter(it => !it.hidden).map(it => it.name).sort(),
      ['CAP DO CAN BAN', 'Mega 2026'],
    );
    assert.equal(byName.Lonely.hidden, 'incomplete');
    assert.equal(byName.Tactics.hidden, 'archive');
    assert.equal(byName.New.hidden, 'empty');
    assert.equal(byName.TempOpening.hidden, 'system');
    assert.equal(found.length, res.items.length, 'each database is reported as it is found');
    assert.equal(byName['Mega 2026'].games, 10);
    assert.equal(byName['Mega 2026'].complete, true);
    assert.equal(byName['Mega 2026'].dir, path.join(root, 'Documents', 'ChessBase', 'Mega'));
    assert.equal(byName['CAP DO CAN BAN'].games, 171);
    assert.equal(byName['CAP DO CAN BAN'].complete, true, '.CBG matches case-insensitively');
    assert.equal(byName.Lonely.complete, false);
    assert.equal(byName.Tactics.kind, 'archive');
    assert.equal(byName.Tactics.games, null);
    assert.ok(progress.length >= 1 && progress.at(-1).found === 6);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('a stopped scan ends early and says so', async () => {
  const root = makeTree();
  try {
    const controller = new AbortController();
    controller.abort();
    const res = await scanForChessBase({ roots: [root], signal: controller.signal });
    assert.equal(res.canceled, true);
    assert.equal(res.items.length, 0);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('scan roots: every drive letter on Windows, the whole disk elsewhere', () => {
  const present = new Set(['C:\\', 'D:\\', 'E:\\']);
  assert.deepEqual(defaultScanRoots({ platform: 'win32', exists: p => present.has(p) }), ['C:\\', 'D:\\', 'E:\\']);
  assert.deepEqual(defaultScanRoots({ platform: 'darwin', exists: () => true }), ['/']);
  assert.deepEqual(defaultScanRoots({ platform: 'linux', exists: p => p === '/run/media' }), ['/', '/run/media']);
  assert.equal(estimateChessBaseGames(46), 0);
  const db = dir => ({ kind: 'cbh', complete: true, games: 5, dir });
  assert.equal(chessBaseHiddenReason(db('C:\\Users\\An\\Documents\\ChessBase'), 'win32', 'C:\\'), '');
  assert.equal(chessBaseHiddenReason(db('C:\\Users\\An\\AppData\\Roaming\\ChessBase'), 'win32', 'C:\\'), 'system');
  assert.equal(chessBaseHiddenReason(db('C:\\Program Files\\ChessBase\\Data'), 'win32', 'C:\\'), 'system');
  assert.equal(chessBaseHiddenReason(db('/tmp/x'), 'linux', '/'), 'system');
  assert.equal(chessBaseHiddenReason(db('/tmp/scan/ChessBase'), 'linux', '/tmp/scan'), '', 'a folder chosen to scan is never hidden itself');
  assert.equal(estimateChessBaseGames(46 * 172), 171);
});

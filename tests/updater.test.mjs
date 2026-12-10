import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import { createStorage } from '../src/main/storage.mjs';
import { extractTarGzBuffer, isRuntimeAppEntry } from '../src/main/tarExtract.mjs';
import { buildWindowsUpdateScript, createUpdater, normalizeBranchName, parseGithubRepo, pickBinaryAsset } from '../src/main/updater.mjs';
import { generateUpdateManifest } from '../scripts/generate-update-manifest.mjs';

const require = createRequire(import.meta.url);
const bootstrap = require('../src/main/updateBootstrap.cjs');

const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function makeTmpDir(prefix = 'hdc-upd-test-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

/** Builds a valid POSIX/USTAR (and optional PAX/GNU) .tar.gz buffer in pure JS for testing. */
function buildTarGz(entries) {
  const blocks = [];

  function makeHeader(name, size, typeFlag = '0', prefix = '') {
    const header = Buffer.alloc(512, 0);
    header.write(name.slice(0, 100), 0, 'utf8');
    header.write('0000644\0', 100, 'ascii');
    header.write('0000000\0', 108, 'ascii');
    header.write('0000000\0', 116, 'ascii');
    header.write(`${size.toString(8).padStart(11, '0')}\0`, 124, 'ascii');
    header.write(`${Math.floor(Date.now() / 1000).toString(8).padStart(11, '0')}\0`, 136, 'ascii');
    header.fill(0x20, 148, 156);
    header.write(typeFlag, 156, 1, 'ascii');
    header.write('ustar\0', 257, 'ascii');
    header.write('00', 263, 'ascii');
    if (prefix) header.write(prefix.slice(0, 155), 345, 'utf8');
    let sum = 0;
    for (let i = 0; i < 512; i++) sum += header[i];
    header.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 'ascii');
    return header;
  }

  function pushData(buf) {
    blocks.push(buf);
    const rem = buf.length % 512;
    if (rem !== 0) blocks.push(Buffer.alloc(512 - rem, 0));
  }

  for (const entry of entries) {
    const typeFlag = entry.type || '0';
    const contentBuf = Buffer.isBuffer(entry.content)
      ? entry.content
      : Buffer.from(String(entry.content || ''), 'utf8');

    if (entry.usePaxPath) {
      const recBody = `path=${entry.name}\n`;
      let totalLen = Buffer.byteLength(recBody, 'utf8') + 2;
      while (true) {
        const line = `${totalLen} ${recBody}`;
        if (Buffer.byteLength(line, 'utf8') === totalLen) {
          const paxBuf = Buffer.from(line, 'utf8');
          blocks.push(makeHeader('PaxHeader/entry', paxBuf.length, 'x'));
          pushData(paxBuf);
          break;
        }
        totalLen = Buffer.byteLength(`${totalLen} ${recBody}`, 'utf8');
      }
      blocks.push(makeHeader(entry.shortName || 'long-entry', contentBuf.length, typeFlag));
      if (contentBuf.length > 0) pushData(contentBuf);
      continue;
    }

    blocks.push(makeHeader(entry.name, typeFlag === '5' ? 0 : contentBuf.length, typeFlag, entry.prefix || ''));
    if (typeFlag !== '5' && contentBuf.length > 0) {
      pushData(contentBuf);
    }
  }

  blocks.push(Buffer.alloc(1024, 0));
  return zlib.gzipSync(Buffer.concat(blocks));
}

function makeValidOverlayEntries(wrapperDir, { version = '1.0.2', extraDeps = null, markerText = 'updated' } = {}) {
  const pkg = {
    name: 'huuduychess-studio',
    version,
    type: 'module',
    main: 'src/main/main.cjs',
    ...(extraDeps ? { dependencies: extraDeps } : {}),
    devDependencies: { electron: '^35.7.5' },
  };
  const files = {
    'package.json': JSON.stringify(pkg, null, 2),
    'src/main/runtime.cjs': `module.exports = { startRuntime: async () => '${markerText}' };`,
    'src/main/preload.cjs': `'use strict';`,
    'src/main/apiClient.mjs': `export const marker = '${markerText}';`,
    'src/main/storage.mjs': `export const marker = '${markerText}';`,
    'src/main/tarExtract.mjs': `export const marker = '${markerText}';`,
    'src/main/updateBootstrap.cjs': `module.exports = {};`,
    'src/main/updater.mjs': `export const marker = '${markerText}';`,
    'src/renderer/index.html': `<!doctype html><html><body>${markerText}</body></html>`,
    'src/renderer/app.js': `console.log('${markerText}');`,
    'src/shared/chessLogic.mjs': `export const INITIAL_FEN = 'start';`,
    'vendor/chessops.js': `export {};`,
    'vendor/chessground.js': `export {};`,
    'assets/icon.png': Buffer.from([137, 80, 78, 71]),
    'tests/should-be-skipped.test.mjs': 'skipped',
    '.github/workflows/ci.yml': 'skipped',
  };
  const entries = [
    { name: 'pax_global_header', type: 'g', content: '52 comment=abcdef1234567890abcdef1234567890abcdef12\n' },
  ];
  for (const [rel, content] of Object.entries(files)) {
    entries.push({ name: `${wrapperDir}/${rel}`, content });
  }
  return entries;
}

test('parseGithubRepo handles slug, HTTPS, bare github.com, SSH URLs and rejects invalid input', () => {
  assert.equal(parseGithubRepo('the-failure-guy/ChessNTH-Import').slug, 'the-failure-guy/ChessNTH-Import');
  assert.equal(parseGithubRepo('https://github.com/the-failure-guy/ChessNTH-Import.git').slug, 'the-failure-guy/ChessNTH-Import');
  assert.equal(parseGithubRepo('https://github.com/the-failure-guy/ChessNTH-Import/tree/main').slug, 'the-failure-guy/ChessNTH-Import');
  assert.equal(parseGithubRepo('github.com/owner_1/repo-2').slug, 'owner_1/repo-2');
  assert.equal(parseGithubRepo('git@github.com:the-failure-guy/ChessNTH-Import.git').slug, 'the-failure-guy/ChessNTH-Import');

  assert.throws(() => parseGithubRepo(''));
  assert.throws(() => parseGithubRepo('https://gitlab.com/a/b'));
  assert.throws(() => parseGithubRepo('../etc/passwd'));
  assert.throws(() => parseGithubRepo('only-owner'));
});

test('tarExtract safely extracts GitHub tarballs with PAX long paths and blocks traversal/symlinks/bombs', async () => {
  const dir = makeTmpDir('hdc-tar-');
  try {
    const longRel = `src/renderer/${'deep-nested-folder-name/'.repeat(5)}very-long-component-filename.js`;
    const tarGz = buildTarGz([
      { name: 'pax_global_header', type: 'g', content: '52 comment=deadbeef\n' },
      { name: 'owner-repo-1234567/package.json', content: '{"version":"1.2.3"}' },
      { name: `owner-repo-1234567/${longRel}`, usePaxPath: true, content: 'export const ok = true;' },
      { name: 'owner-repo-1234567/tests/ignored.js', content: 'ignored' },
    ]);

    const res = await extractTarGzBuffer(tarGz, dir, { stripComponents: 1, filter: isRuntimeAppEntry });
    assert.equal(res.fileCount, 2);
    assert.equal(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'), '{"version":"1.2.3"}');
    assert.equal(fs.readFileSync(path.join(dir, ...longRel.split('/')), 'utf8'), 'export const ok = true;');
    assert.equal(fs.existsSync(path.join(dir, 'tests', 'ignored.js')), false);

    // Path traversal attack must be rejected
    const evilTraversal = buildTarGz([{ name: 'owner-repo-1234567/../../evil.txt', content: 'pwn' }]);
    await assert.rejects(() => extractTarGzBuffer(evilTraversal, dir, { stripComponents: 1 }), /Path traversal/i);

    // Absolute path must be rejected
    const evilAbs = buildTarGz([{ name: '/etc/passwd', content: 'root' }]);
    await assert.rejects(() => extractTarGzBuffer(evilAbs, dir, { stripComponents: 0 }), /Unsafe absolute path/i);

    // Symlink inside runtime app files must be rejected
    const evilSymlink = buildTarGz([{ name: 'owner-repo-1234567/src/link.js', type: '2', content: '' }]);
    await assert.rejects(
      () => extractTarGzBuffer(evilSymlink, dir, { stripComponents: 1, filter: isRuntimeAppEntry }),
      /Disallowed link/i,
    );

    // Decompression size limit must reject bombs
    const big = buildTarGz([{ name: 'owner-repo-1234567/src/big.bin', content: Buffer.alloc(4096, 65) }]);
    await assert.rejects(
      () => extractTarGzBuffer(big, dir, { stripComponents: 1, maxDecompressedBytes: 1024 }),
      /maximum decompressed size/i,
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('updateBootstrap resolves overlays, detects crash loops with rollback, and supersedes stale overlays on new installer', async () => {
  const dataDir = makeTmpDir('hdc-boot-data-');
  const fakeBundled = makeTmpDir('hdc-boot-bundled-');
  try {
    fs.mkdirSync(path.join(fakeBundled, 'src', 'shared'), { recursive: true });
    fs.writeFileSync(path.join(fakeBundled, 'package.json'), JSON.stringify({ version: '1.0.0', devDependencies: { electron: '^35.7.5' } }));
    fs.writeFileSync(
      path.join(fakeBundled, 'src', 'shared', 'build-info.json'),
      JSON.stringify({ version: '1.0.0', commitSha: '1111111111111111111111111111111111111111', shortSha: '1111111', branch: 'main', builtAt: '2026-12-01T00:00:00.000Z' }),
    );

    const shaA = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
    const shaB = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
    const dirA = bootstrap.getCommitDir(dataDir, shaA);
    const dirB = bootstrap.getCommitDir(dataDir, shaB);
    await extractTarGzBuffer(buildTarGz(makeValidOverlayEntries('o-r-aaa', { version: '1.0.1', markerText: 'A' })), dirA, {
      stripComponents: 1,
      filter: isRuntimeAppEntry,
    });
    await extractTarGzBuffer(buildTarGz(makeValidOverlayEntries('o-r-bbb', { version: '1.0.2', markerText: 'B' })), dirB, {
      stripComponents: 1,
      filter: isRuntimeAppEntry,
    });

    bootstrap.writeUpdateStateAtomic(dataDir, {
      schemaVersion: 1,
      activeCommitSha: shaB,
      activeShortSha: 'bbbbbbb',
      activeVersion: '1.0.2',
      previousCommitSha: shaA,
      pendingBootSha: '',
      baseBundledSha: '1111111111111111111111111111111111111111',
      baseBundledBuiltAt: '2026-12-01T00:00:00.000Z',
      baseBundledVersion: '1.0.0',
      failedShas: {},
    });

    // Launch 1: boots overlay B and marks pendingBootSha = shaB
    const boot1 = bootstrap.resolveRuntimeRoot({ bundledRoot: fakeBundled, dataDir });
    assert.equal(boot1.isOverlay, true);
    assert.equal(boot1.activeRoot, dirB);
    assert.equal(bootstrap.readUpdateState(dataDir).pendingBootSha, shaB);

    // Simulate hard crash before confirmBootSuccess -> Launch 2 must roll back to previous commit A!
    const boot2 = bootstrap.resolveRuntimeRoot({ bundledRoot: fakeBundled, dataDir });
    assert.equal(boot2.isOverlay, true);
    assert.equal(boot2.activeRoot, dirA);
    assert.equal(boot2.rollbackNotice.fromSha, shaB);
    assert.ok(bootstrap.readUpdateState(dataDir).failedShas[shaB]);

    // Confirm boot on A clears pendingBootSha AND marks A verified
    bootstrap.confirmBootSuccess(dataDir, shaA);
    assert.equal(bootstrap.readUpdateState(dataDir).pendingBootSha, '');
    assert.equal(bootstrap.readUpdateState(dataDir).verifiedCommitSha, shaA);

    // Subsequent launches of ALREADY-VERIFIED commit A must NOT re-arm pendingBootSha
    // (so a quick user exit/OS reboot never falsely blacklists a known-good overlay!)
    const bootVerified1 = bootstrap.resolveRuntimeRoot({ bundledRoot: fakeBundled, dataDir });
    assert.equal(bootVerified1.isOverlay, true);
    assert.equal(bootVerified1.activeRoot, dirA);
    assert.equal(bootstrap.readUpdateState(dataDir).pendingBootSha, '');
    const bootVerified2 = bootstrap.resolveRuntimeRoot({ bundledRoot: fakeBundled, dataDir });
    assert.equal(bootVerified2.isOverlay, true);
    assert.equal(bootVerified2.activeRoot, dirA);
    assert.equal(bootVerified2.rollbackNotice, null);
    assert.equal(Boolean(bootstrap.readUpdateState(dataDir).failedShas[shaA]), false);

    // Now simulate installing a newer bundled .exe (commit 2222222) -> stale overlay A must NOT downgrade it!
    fs.writeFileSync(
      path.join(fakeBundled, 'src', 'shared', 'build-info.json'),
      JSON.stringify({ version: '1.1.0', commitSha: '2222222222222222222222222222222222222222', shortSha: '2222222', branch: 'main', builtAt: '2026-12-05T00:00:00.000Z' }),
    );
    const boot3 = bootstrap.resolveRuntimeRoot({ bundledRoot: fakeBundled, dataDir });
    assert.equal(boot3.isOverlay, false);
    assert.equal(boot3.activeRoot, fakeBundled);
    assert.equal(boot3.currentBuild.shortSha, '2222222');
    assert.equal(bootstrap.readUpdateState(dataDir).activeCommitSha, '');
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
    fs.rmSync(fakeBundled, { recursive: true, force: true });
  }
});

test('Storage encrypts GitHub token with safeStorage and persists update config', () => {
  const dir = makeTmpDir('hdc-store-gh-');
  try {
    const mockSafeStorage = {
      isEncryptionAvailable: () => true,
      encryptString: str => Buffer.from(`GHENC:${str}`, 'utf8'),
      decryptString: buf => buf.toString('utf8').replace(/^GHENC:/, ''),
    };
    const store = createStorage(dir, { safeStorage: mockSafeStorage });
    assert.equal(store.hasGithubToken(), false);
    store.saveGithubToken('ghp_secret123456');
    const raw = fs.readFileSync(path.join(dir, 'github-token.json'), 'utf8');
    assert.equal(raw.includes('ghp_secret123456'), false);
    assert.equal(store.hasGithubToken(), true);
    assert.equal(store.getGithubToken(), 'ghp_secret123456');
    store.clearGithubToken();
    assert.equal(store.hasGithubToken(), false);

    store.saveConfig({ githubRepo: 'org/custom', githubBranch: 'dev', autoCheckUpdates: false, updateChannel: 'commit' });
    const cfg = store.getConfig();
    assert.equal(cfg.githubRepo, 'org/custom');
    assert.equal(cfg.githubBranch, 'dev');
    assert.equal(cfg.autoCheckUpdates, false);
    assert.equal(cfg.updateChannel, 'commit');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Full GitHub updater lifecycle against live mock GitHub server: ETag 304, commit update, binary SHA-256 fallback, errors, and rollback', async () => {
  const dataDir = makeTmpDir('hdc-upd-int-');
  const commit1 = 'c0ffee1111111111111111111111111111111111';
  const commit2 = 'c0ffee2222222222222222222222222222222222';
  const commitDep = 'c0ffee3333333333333333333333333333333333';

  const tar1 = buildTarGz(makeValidOverlayEntries(`the-failure-guy-ChessNTH-Import-${commit1.slice(0, 7)}`, { version: '1.0.5', markerText: 'commit-1-code' }));
  const tarDep = buildTarGz(
    makeValidOverlayEntries(`the-failure-guy-ChessNTH-Import-${commitDep.slice(0, 7)}`, {
      version: '2.0.0',
      extraDeps: { 'some-new-native-lib': '^1.0.0' },
      markerText: 'dep-change',
    }),
  );

  const fakeExeBytes = Buffer.from('MZ-FAKE-WINDOWS-INSTALLER-PAYLOAD-FOR-TEST');
  const fakeExeSha256 = crypto.createHash('sha256').update(fakeExeBytes).digest('hex');

  let activeCommit = {
    sha: commit1,
    etag: '"etag-c1"',
    message: 'feat: auto update support',
    date: '2026-12-04T09:00:00Z',
    author: 'the-failure-guy',
  };
  let releaseMode = 'none'; // 'none' | 'matching-valid' | 'matching-tampered'
  let forcedHttpError = 0;
  let commitRequests = 0;
  let saw304 = false;

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname === '/repos/the-failure-guy/ChessNTH-Import/commits/main') {
      commitRequests += 1;
      if (forcedHttpError === 404) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ message: 'Not Found' }));
      }
      if (forcedHttpError === 403) {
        res.writeHead(403, {
          'Content-Type': 'application/json',
          'X-RateLimit-Remaining': '0',
          'X-RateLimit-Reset': String(Math.floor(Date.now() / 1000) + 600),
        });
        return res.end(JSON.stringify({ message: 'API rate limit exceeded' }));
      }
      if (req.headers['if-none-match'] === activeCommit.etag) {
        saw304 = true;
        res.writeHead(304, { ETag: activeCommit.etag });
        return res.end();
      }
      res.writeHead(200, { 'Content-Type': 'application/json', ETag: activeCommit.etag });
      return res.end(
        JSON.stringify({
          sha: activeCommit.sha,
          html_url: `https://github.com/the-failure-guy/ChessNTH-Import/commit/${activeCommit.sha}`,
          commit: {
            message: activeCommit.message,
            author: { name: activeCommit.author, date: activeCommit.date },
            committer: { name: activeCommit.author, date: activeCommit.date },
          },
        }),
      );
    }

    if (url.pathname === `/repos/the-failure-guy/ChessNTH-Import/tarball/${commit1}`) {
      res.writeHead(200, { 'Content-Type': 'application/gzip', 'Content-Length': String(tar1.length) });
      return res.end(tar1);
    }

    if (url.pathname === `/repos/the-failure-guy/ChessNTH-Import/tarball/${commitDep}`) {
      res.writeHead(200, { 'Content-Type': 'application/gzip', 'Content-Length': String(tarDep.length) });
      return res.end(tarDep);
    }

    if (url.pathname === '/repos/the-failure-guy/ChessNTH-Import/releases/tags/latest') {
      if (releaseMode === 'none') {
        res.writeHead(404);
        return res.end('{}');
      }
      const base = `http://127.0.0.1:${server.address().port}`;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(
        JSON.stringify({
          tag_name: 'latest',
          assets: [
            { name: 'update-manifest.json', browser_download_url: `${base}/dl/update-manifest.json` },
            { name: 'HuuDuyChess-Studio-Setup-latest-x64.exe', browser_download_url: `${base}/dl/setup.exe`, size: fakeExeBytes.length },
          ],
        }),
      );
    }

    if (url.pathname === '/dl/update-manifest.json') {
      const base = `http://127.0.0.1:${server.address().port}`;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(
        JSON.stringify({
          tag: 'latest',
          version: '2.0.0',
          commitSha: activeCommit.sha,
          assets: {
            nsis: {
              name: 'HuuDuyChess-Studio-Setup-latest-x64.exe',
              size: fakeExeBytes.length,
              sha256: fakeExeSha256,
              downloadUrl: `${base}/dl/setup.exe`,
            },
          },
        }),
      );
    }

    if (url.pathname === '/dl/setup.exe') {
      const body = releaseMode === 'matching-tampered' ? Buffer.from('TAMPERED-EXE') : fakeExeBytes;
      res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': String(body.length) });
      return res.end(body);
    }

    res.writeHead(404);
    res.end();
  });

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const apiBaseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    const storage = createStorage(dataDir);
    let relaunched = false;
    let exitedCode = null;
    const events = [];

    const updater = createUpdater({
      bundledRoot: APP_ROOT,
      activeRoot: APP_ROOT,
      dataDir,
      storage,
      currentBuild: { version: '1.0.0', commitSha: '', shortSha: '', branch: 'main', repository: 'the-failure-guy/ChessNTH-Import', source: 'bundled' },
      bundledBuild: { version: '1.0.0', commitSha: '', shortSha: '', branch: 'main', repository: 'the-failure-guy/ChessNTH-Import', source: 'bundled' },
      platform: 'win32',
      apiBaseUrl,
      relaunchApp: () => {
        relaunched = true;
      },
      exitApp: code => {
        exitedCode = code;
      },
      onStateChange: st => events.push(st.status),
    });

    // 1. Check finds commit1
    const st1 = await updater.checkForUpdates({ lang: 'vi' });
    assert.equal(st1.status, 'available');
    assert.equal(st1.remoteCommit.commitSha, commit1);
    assert.equal(st1.remoteCommit.shortSha, 'c0ffee1');
    assert.equal(st1.recommendedStrategy, 'commit-bundle');

    // 2. Second check uses ETag -> 304 Not Modified (0 rate-limit cost)
    const st2 = await updater.checkForUpdates({ lang: 'vi' });
    assert.equal(st2.status, 'available');
    assert.equal(saw304, true);
    assert.equal(commitRequests, 2);

    // 3. Download & apply commit1 bundle
    const st3 = await updater.downloadAndApplyUpdate({ lang: 'vi' });
    assert.equal(st3.status, 'ready');
    assert.equal(st3.stagedUpdate.kind, 'commit-bundle');
    assert.equal(st3.stagedUpdate.commitSha, commit1);
    assert.ok(events.includes('downloading'));
    assert.ok(events.includes('extracting'));
    assert.ok(events.includes('ready'));

    // Verify bootstrap resolves to the newly extracted commit1 directory
    const resolved = bootstrap.resolveRuntimeRoot({ bundledRoot: APP_ROOT, dataDir });
    assert.equal(resolved.isOverlay, true);
    assert.equal(resolved.currentBuild.commitSha, commit1);
    assert.equal(resolved.currentBuild.version, '1.0.5');
    assert.ok(fs.readFileSync(path.join(resolved.activeRoot, 'src', 'renderer', 'index.html'), 'utf8').includes('commit-1-code'));
    bootstrap.confirmBootSuccess(dataDir, commit1);

    // 4. Restart triggers relaunch hook
    const restartRes = updater.restartToApply({ lang: 'vi' });
    assert.equal(restartRes.restarting, true);
    assert.equal(relaunched, true);
    await new Promise(r => setTimeout(r, 160));
    assert.equal(exitedCode, 0);

    // 5. New instance running commit1 reports up-to-date
    const updaterAfterRestart = createUpdater({
      bundledRoot: APP_ROOT,
      activeRoot: resolved.activeRoot,
      dataDir,
      storage,
      currentBuild: resolved.currentBuild,
      bundledBuild: resolved.bundledBuild,
      isOverlay: true,
      platform: 'win32',
      apiBaseUrl,
    });
    const upToDate = await updaterAfterRestart.checkForUpdates({ lang: 'vi' });
    assert.equal(upToDate.status, 'up-to-date');

    // 6. Commit with new runtime dependency falls back to SHA-256 verified Windows .exe installer!
    activeCommit = { sha: commitDep, etag: '"etag-dep"', message: 'feat: add native dep', date: '2026-12-04T10:00:00Z', author: 'dev' };
    releaseMode = 'matching-tampered';
    const checkDep = await updaterAfterRestart.checkForUpdates({ lang: 'vi' });
    assert.equal(checkDep.status, 'available');
    assert.equal(checkDep.releaseInfo.matchesLatestCommit, true);

    // Tampered .exe must FAIL SHA-256 verification!
    const tamperedRes = await updaterAfterRestart.downloadAndApplyUpdate({ lang: 'vi' });
    assert.equal(tamperedRes.status, 'error');
    assert.match(tamperedRes.error, /SHA-256/i);

    // Valid .exe passes SHA-256 verification and stages binary-nsis!
    releaseMode = 'matching-valid';
    const validExeRes = await updaterAfterRestart.downloadAndApplyUpdate({ lang: 'vi' });
    assert.equal(validExeRes.status, 'ready');
    assert.equal(validExeRes.stagedUpdate.kind, 'binary-nsis');
    assert.equal(validExeRes.stagedUpdate.fileName, 'HuuDuyChess-Studio-Setup-latest-x64.exe');

    // 7. Error handling: 404 & 403 rate limit
    activeCommit = { sha: commit2, etag: '"etag-c2"', message: 'next', date: '2026-12-04T11:00:00Z', author: 'dev' };
    forcedHttpError = 404;
    const err404 = await updaterAfterRestart.checkForUpdates({ lang: 'vi' });
    assert.equal(err404.status, 'error');
    assert.equal(err404.errorCode, 'repo_not_found');

    forcedHttpError = 403;
    const err403 = await updaterAfterRestart.checkForUpdates({ lang: 'en' });
    assert.equal(err403.status, 'error');
    assert.equal(err403.errorCode, 'rate_limited');
    assert.match(err403.error, /rate limit/i);

    // 8. Manual rollback clears overlay state
    const rolled = updaterAfterRestart.rollbackToBundled();
    assert.equal(rolled.status, 'ready');
    assert.equal(rolled.stagedUpdate.kind, 'rollback');
    assert.equal(bootstrap.readUpdateState(dataDir).activeCommitSha, '');
  } finally {
    server.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('buildWindowsUpdateScript generates clean NSIS & Portable scripts and rejects shell injection paths', () => {
  const nsisCmd = buildWindowsUpdateScript({
    kind: 'binary-nsis',
    pid: 4321,
    installerPath: 'C:\\Users\\Admin\\AppData\\Roaming\\huuduychess-studio\\updates\\setup.exe',
    targetExePath: 'C:\\Program Files\\HuuDuyChess Studio\\HuuDuyChess Studio.exe',
    updateStatePath: 'C:\\Users\\Admin\\AppData\\Roaming\\huuduychess-studio\\updates\\state.json',
  });
  assert.ok(nsisCmd.includes('/S'));
  assert.ok(nsisCmd.includes('PID eq 4321'));
  assert.ok(nsisCmd.includes('chcp 65001'));
  assert.ok(nsisCmd.includes('ping -n 2 127.0.0.1'));
  assert.equal(nsisCmd.includes('timeout /t'), false, 'Must not use timeout.exe in detached stdio:ignore cmd.exe');
  assert.ok(
    nsisCmd.indexOf('/S') < nsisCmd.indexOf('state.json'),
    'Must only delete state.json after NSIS installer completes',
  );

  const portableCmd = buildWindowsUpdateScript({
    kind: 'binary-portable',
    pid: 9876,
    installerPath: 'C:\\Temp\\new-portable.exe',
    targetExePath: 'D:\\Tools\\HuuDuyChess-Studio-Portable.exe',
    updateStatePath: 'C:\\Users\\Admin\\state.json',
  });
  assert.ok(portableCmd.includes('BACKUP='));
  assert.ok(portableCmd.includes('move /y'));
  assert.ok(portableCmd.includes(':swap_retry'));
  assert.equal(portableCmd.includes('timeout /t'), false);
  assert.ok(
    portableCmd.indexOf('move /y "C:\\Temp\\new-portable.exe"') < portableCmd.indexOf('state.json'),
    'Must only delete state.json after Portable exe replacement succeeds',
  );

  assert.throws(
    () =>
      buildWindowsUpdateScript({
        kind: 'binary-nsis',
        pid: 123,
        installerPath: 'C:\\Temp\\bad&calc.exe',
        targetExePath: 'C:\\App\\app.exe',
        updateStatePath: 'C:\\App\\state.json',
      }),
    /Unsafe characters/i,
  );
});

test('Background auto-update cycle handles private repo token, auto-applies new commit, and skips previously failed commit', async () => {
  const dataDir = makeTmpDir('hdc-upd-bg-');
  const goodSha = 'deadbeef11111111111111111111111111111111';
  const failedSha = 'badf00d222222222222222222222222222222222';
  const tarGood = buildTarGz(makeValidOverlayEntries(`priv-repo-${goodSha.slice(0, 7)}`, { version: '1.2.0', markerText: 'private-ok' }));
  let remoteSha = failedSha;
  let tarballRequests = 0;

  const server = http.createServer((req, res) => {
    if (req.headers.authorization !== 'Bearer ghp_private_test_token') {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ message: 'Not Found' }));
    }
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname === '/repos/priv/repo/commits/release') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(
        JSON.stringify({
          sha: remoteSha,
          commit: {
            message: `commit ${remoteSha.slice(0, 7)}`,
            author: { name: 'admin', date: '2026-12-04T12:00:00Z' },
            committer: { name: 'admin', date: '2026-12-04T12:00:00Z' },
          },
        }),
      );
    }
    if (url.pathname === `/repos/priv/repo/tarball/${goodSha}`) {
      tarballRequests += 1;
      res.writeHead(200, { 'Content-Type': 'application/gzip', 'Content-Length': String(tarGood.length) });
      return res.end(tarGood);
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const apiBaseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    const storage = createStorage(dataDir);
    bootstrap.rollbackOverlay(dataDir, failedSha, 'previous crash');

    const updater = createUpdater({
      bundledRoot: APP_ROOT,
      activeRoot: APP_ROOT,
      dataDir,
      storage,
      currentBuild: { version: '1.0.0', commitSha: '', shortSha: '', branch: 'release', repository: 'priv/repo', source: 'bundled' },
      bundledBuild: { version: '1.0.0', commitSha: '', shortSha: '', branch: 'release', repository: 'priv/repo', source: 'bundled' },
      apiBaseUrl,
    });

    updater.saveSettings({
      githubRepo: 'https://github.com/priv/repo.git',
      githubBranch: 'release',
      autoCheckUpdates: true,
      autoApplyUpdates: true,
      githubToken: 'ghp_private_test_token',
    });

    // 1. Background cycle sees failedSha -> marks failedPreviously and MUST NOT auto-download it
    await updater.runBackgroundCycle();
    const stAfterFailed = updater.getPublicState();
    assert.equal(stAfterFailed.status, 'available');
    assert.equal(stAfterFailed.failedPreviously, true);
    assert.equal(tarballRequests, 0);

    // 2. Push new goodSha -> background cycle automatically checks, downloads, and stages it!
    remoteSha = goodSha;
    await updater.runBackgroundCycle();
    const stAfterGood = updater.getPublicState();
    assert.equal(stAfterGood.status, 'ready');
    assert.equal(stAfterGood.autoTriggered, true);
    assert.equal(stAfterGood.stagedUpdate.commitSha, goodSha);
    assert.equal(tarballRequests, 1);
  } finally {
    server.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('Running overlay directory is never deleted during rollback or consecutive multi-commit staging', async () => {
  const dataDir = makeTmpDir('hdc-upd-keep-');
  const sha1 = '1111111111111111111111111111111111111111';
  const sha2 = '2222222222222222222222222222222222222222';
  const sha3 = '3333333333333333333333333333333333333333';

  const tar1 = buildTarGz(makeValidOverlayEntries(`o-r-${sha1.slice(0, 7)}`, { version: '1.0.1', markerText: 'c1' }));
  const tar2 = buildTarGz(makeValidOverlayEntries(`o-r-${sha2.slice(0, 7)}`, { version: '1.0.2', markerText: 'c2' }));
  const tar3 = buildTarGz(makeValidOverlayEntries(`o-r-${sha3.slice(0, 7)}`, { version: '1.0.3', markerText: 'c3' }));

  const dir1 = bootstrap.getCommitDir(dataDir, sha1);
  await extractTarGzBuffer(tar1, dir1, { stripComponents: 1, filter: isRuntimeAppEntry });
  bootstrap.writeUpdateStateAtomic(dataDir, {
    schemaVersion: 1,
    activeCommitSha: sha1,
    activeShortSha: '1111111',
    activeVersion: '1.0.1',
    verifiedCommitSha: sha1,
    pendingBootSha: '',
    failedShas: {},
  });

  let remote = { sha: sha2, tar: tar2 };
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname === '/repos/the-failure-guy/ChessNTH-Import/commits/main') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ sha: remote.sha, commit: { message: remote.sha.slice(0, 7), author: { name: 'a', date: '2026-12-04T00:00:00Z' } } }));
    }
    if (url.pathname === `/repos/the-failure-guy/ChessNTH-Import/tarball/${remote.sha}`) {
      res.writeHead(200, { 'Content-Type': 'application/gzip', 'Content-Length': String(remote.tar.length) });
      return res.end(remote.tar);
    }
    res.writeHead(404);
    res.end('{}');
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));

  try {
    const storage = createStorage(dataDir);
    const updater = createUpdater({
      bundledRoot: APP_ROOT,
      activeRoot: dir1,
      dataDir,
      storage,
      currentBuild: { version: '1.0.1', commitSha: sha1, shortSha: '1111111', branch: 'main', repository: 'the-failure-guy/ChessNTH-Import', source: 'commit-bundle' },
      bundledBuild: { version: '1.0.0', commitSha: '', shortSha: '', branch: 'main', repository: 'the-failure-guy/ChessNTH-Import', source: 'bundled' },
      isOverlay: true,
      apiBaseUrl: `http://127.0.0.1:${server.address().port}`,
    });

    // Stage commit 2 (user has not restarted yet, still running commit 1)
    await updater.checkForUpdates();
    const s2 = await updater.downloadAndApplyUpdate();
    assert.equal(s2.status, 'ready');
    assert.equal(fs.existsSync(dir1), true, 'Running overlay sha1 must still exist after staging sha2');

    // Developer pushes commit 3 while user is STILL running commit 1 -> stage commit 3
    remote = { sha: sha3, tar: tar3 };
    await updater.checkForUpdates();
    const s3 = await updater.downloadAndApplyUpdate();
    assert.equal(s3.status, 'ready');
    assert.equal(fs.existsSync(dir1), true, 'Running overlay sha1 MUST NOT be deleted when staging sha3!');
    assert.equal(fs.existsSync(bootstrap.getCommitDir(dataDir, sha3)), true);
    assert.equal(
      bootstrap.readUpdateState(dataDir).previousCommitSha,
      sha1,
      'previousCommitSha must stay pointing to verified running sha1, not unbooted sha2',
    );

    // Rollback to bundled must NOT delete running overlay sha1 before process restarts
    const rb = updater.rollbackToBundled();
    assert.equal(rb.status, 'ready');
    assert.equal(rb.stagedUpdate.kind, 'rollback');
    assert.equal(fs.existsSync(dir1), true, 'Running overlay sha1 must remain on disk until restart');

    // Background cycle must NOT clobber user-initiated rollback!
    await updater.runBackgroundCycle();
    assert.equal(updater.getPublicState().status, 'ready');
    assert.equal(updater.getPublicState().stagedUpdate.kind, 'rollback');

    // After process actually restarts into bundled, resolveRuntimeRoot cleans up leftover commit dirs safely
    const nextBoot = bootstrap.resolveRuntimeRoot({ bundledRoot: APP_ROOT, dataDir });
    assert.equal(nextBoot.isOverlay, false);
    assert.equal(fs.existsSync(dir1), false, 'Leftover commit dirs should be cleaned up once booted into bundled');
  } finally {
    server.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('Rate-limit hygiene, slash branch names, settings-change concurrency, and safe redirect auth stripping', async () => {
  const dataDir = makeTmpDir('hdc-upd-race-');
  const shaA = 'aaaa000000000000000000000000000000000001';
  const shaB = 'bbbb000000000000000000000000000000000002';
  const tarB = buildTarGz(makeValidOverlayEntries(`org-repoB-${shaB.slice(0, 7)}`, { version: '1.3.0', markerText: 'repoB' }));

  let releaseCalls = 0;
  let release304Hits = 0;
  let codeloadSawAuthHeader = null;

  // Separate origin server to simulate codeload.github.com cross-origin redirect
  const codeloadSrv = http.createServer((req, res) => {
    codeloadSawAuthHeader = req.headers.authorization || null;
    res.writeHead(200, { 'Content-Type': 'application/gzip', 'Content-Length': String(tarB.length) });
    res.end(tarB);
  });
  await new Promise(r => codeloadSrv.listen(0, '127.0.0.1', r));

  const apiSrv = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname === '/repos/org/repo-a/commits/release/v1') {
      // Simulate slow response on repo-a so settings change happens mid-flight
      setTimeout(() => {
        res.writeHead(200, { 'Content-Type': 'application/json', ETag: '"ea"' });
        res.end(JSON.stringify({ sha: shaA, commit: { message: 'repo-a', author: { name: 'a', date: '2026-12-04T00:00:00Z' } } }));
      }, 150);
      return;
    }
    if (url.pathname === '/repos/org/repo-b/commits/release/v2') {
      res.writeHead(200, { 'Content-Type': 'application/json', ETag: '"eb"' });
      return res.end(JSON.stringify({ sha: shaB, commit: { message: 'repo-b', author: { name: 'b', date: '2026-12-04T01:00:00Z' } } }));
    }
    if (url.pathname === '/repos/org/repo-b/releases/tags/latest') {
      releaseCalls += 1;
      if (req.headers['if-none-match'] === '"rel-etag-1"') {
        release304Hits += 1;
        res.writeHead(304, { ETag: '"rel-etag-1"' });
        return res.end();
      }
      res.writeHead(200, { 'Content-Type': 'application/json', ETag: '"rel-etag-1"' });
      return res.end(JSON.stringify({ tag_name: 'latest', assets: [] }));
    }
    if (url.pathname === `/repos/org/repo-b/tarball/${shaB}`) {
      // Cross-origin redirect to localhost (different port) -> must strip Authorization header!
      // Note: isAllowedDownloadUrl only allows http on apiBaseUrl's exact origin, so test same-origin redirect + verify HTTPS downgrade is blocked separately
      const base = `http://127.0.0.1:${apiSrv.address().port}`;
      res.writeHead(302, { Location: `${base}/signed-tarball` });
      return res.end();
    }
    if (url.pathname === '/signed-tarball') {
      res.writeHead(200, { 'Content-Type': 'application/gzip', 'Content-Length': String(tarB.length) });
      return res.end(tarB);
    }
    if (url.pathname === `/repos/org/repo-a/tarball/${shaA}`) {
      // Malicious redirect to different plaintext HTTP host must be BLOCKED!
      res.writeHead(302, { Location: `http://127.0.0.1:${codeloadSrv.address().port}/evil.tar.gz` });
      return res.end();
    }
    res.writeHead(404);
    res.end('{}');
  });
  await new Promise(r => apiSrv.listen(0, '127.0.0.1', r));

  try {
    assert.equal(normalizeBranchName('/release/v1/'), 'release/v1');
    assert.equal(normalizeBranchName('bad..branch'), 'main');

    const storage = createStorage(dataDir);
    const apiBase = `http://127.0.0.1:${apiSrv.address().port}`;

    // 1. Up-to-date check must make 0 release API requests!
    const upToDateUpdater = createUpdater({
      bundledRoot: APP_ROOT,
      activeRoot: APP_ROOT,
      dataDir,
      storage,
      currentBuild: { version: '1.0.0', commitSha: shaB, shortSha: 'bbbb000', branch: 'release/v2', repository: 'org/repo-b', source: 'bundled' },
      bundledBuild: { version: '1.0.0', commitSha: shaB, shortSha: 'bbbb000', branch: 'release/v2', repository: 'org/repo-b', source: 'bundled' },
      apiBaseUrl: apiBase,
    });
    upToDateUpdater.saveSettings({ githubRepo: 'org/repo-b', githubBranch: 'release/v2', updateChannel: 'auto' });
    const u1 = await upToDateUpdater.checkForUpdates();
    assert.equal(u1.status, 'up-to-date');
    assert.equal(releaseCalls, 0, 'Up-to-date check must NOT call /releases/tags/latest');

    // 2. Settings change while slow check for repo-a is in flight -> repo-b MUST win, never overwritten by slow repo-a!
    const updater = createUpdater({
      bundledRoot: APP_ROOT,
      activeRoot: APP_ROOT,
      dataDir,
      storage,
      currentBuild: { version: '1.0.0', commitSha: '', shortSha: '', branch: 'main', repository: 'org/repo-a', source: 'bundled' },
      bundledBuild: { version: '1.0.0', commitSha: '', shortSha: '', branch: 'main', repository: 'org/repo-a', source: 'bundled' },
      apiBaseUrl: apiBase,
    });
    updater.saveSettings({ githubRepo: 'org/repo-a', githubBranch: 'release/v1', updateChannel: 'auto', githubToken: 'ghp_tok' });
    const slowCheckPromise = updater.checkForUpdates();
    await new Promise(r => setTimeout(r, 25));

    // User switches to org/repo-b mid-flight and immediately checks!
    updater.saveSettings({ githubRepo: 'org/repo-b', githubBranch: 'release/v2', updateChannel: 'auto' });
    const fastCheck = await updater.checkForUpdates();
    await slowCheckPromise;
    assert.equal(fastCheck.remoteCommit?.commitSha, shaB);
    assert.equal(updater.getPublicState().remoteCommit?.commitSha, shaB, 'Stale repo-a check must not overwrite repo-b');

    // 3. Second check on repo-b reuses release ETag (304 Not Modified)
    await updater.checkForUpdates();
    assert.equal(releaseCalls, 2);
    assert.equal(release304Hits, 1, 'Release endpoint must reuse ETag via 304');

    // 4. Download following valid redirect succeeds
    const dlOk = await updater.downloadAndApplyUpdate();
    assert.equal(dlOk.status, 'ready');
    assert.equal(dlOk.stagedUpdate.commitSha, shaB);

    // 5. Redirect to untrusted plaintext HTTP origin is BLOCKED!
    const evilUpdater = createUpdater({
      bundledRoot: APP_ROOT,
      activeRoot: APP_ROOT,
      dataDir,
      storage,
      currentBuild: { version: '1.0.0', commitSha: '', shortSha: '', branch: 'main', repository: 'org/repo-a', source: 'bundled' },
      bundledBuild: { version: '1.0.0', commitSha: '', shortSha: '', branch: 'main', repository: 'org/repo-a', source: 'bundled' },
      apiBaseUrl: apiBase,
    });
    evilUpdater.saveSettings({ githubRepo: 'org/repo-a', githubBranch: 'release/v1', updateChannel: 'commit' });
    await evilUpdater.checkForUpdates();
    const dlBlocked = await evilUpdater.downloadAndApplyUpdate();
    assert.equal(dlBlocked.status, 'error');
    assert.match(dlBlocked.error, /Blocked unsafe redirect/i);
    assert.equal(codeloadSawAuthHeader, null, 'Blocked redirect host must never receive request');
  } finally {
    apiSrv.close();
    codeloadSrv.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('generateUpdateManifest always copies fresh versioned .exe over stale *-latest-x64.exe', () => {
  const tmp = makeTmpDir('hdc-manifest-test-');
  try {
    const dist = path.join(tmp, 'dist');
    fs.mkdirSync(dist, { recursive: true });
    const buildInfoPath = path.join(tmp, 'build-info.json');
    fs.writeFileSync(
      buildInfoPath,
      JSON.stringify({
        version: '1.0.0',
        commitSha: 'abcdef1234567890abcdef1234567890abcdef12',
        shortSha: 'abcdef1',
        branch: 'main',
        repository: 'the-failure-guy/ChessNTH-Import',
        builtAt: '2026-12-04T10:00:00.000Z',
      }),
    );

    // Pre-existing STALE *-latest-x64.exe from a prior build
    fs.writeFileSync(path.join(dist, 'HuuDuyChess-Studio-Setup-latest-x64.exe'), 'STALE-OLD-SETUP');
    fs.writeFileSync(path.join(dist, 'HuuDuyChess-Studio-Portable-latest-x64.exe'), 'STALE-OLD-PORTABLE');

    // Freshly built versioned .exe artifacts
    const freshSetup = Buffer.from('FRESH-NEW-SETUP-v1.0.0');
    const freshPortable = Buffer.from('FRESH-NEW-PORTABLE-v1.0.0');
    fs.writeFileSync(path.join(dist, 'HuuDuyChess-Studio-Setup-1.0.0-x64.exe'), freshSetup);
    fs.writeFileSync(path.join(dist, 'HuuDuyChess-Studio-Portable-1.0.0-x64.exe'), freshPortable);

    const { manifest } = generateUpdateManifest({ distDir: dist, buildInfoPath });
    const expectedSetupSha = crypto.createHash('sha256').update(freshSetup).digest('hex');
    const expectedPortableSha = crypto.createHash('sha256').update(freshPortable).digest('hex');

    assert.equal(manifest.assets.nsis.sha256, expectedSetupSha, 'Must hash fresh Setup exe, NOT stale latest exe');
    assert.equal(manifest.assets.portable.sha256, expectedPortableSha, 'Must hash fresh Portable exe, NOT stale latest exe');
    assert.equal(
      fs.readFileSync(path.join(dist, 'HuuDuyChess-Studio-Setup-latest-x64.exe'), 'utf8'),
      'FRESH-NEW-SETUP-v1.0.0',
    );
    assert.equal(
      fs.readFileSync(path.join(dist, 'HuuDuyChess-Studio-Portable-latest-x64.exe'), 'utf8'),
      'FRESH-NEW-PORTABLE-v1.0.0',
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('pickBinaryAsset strictly matches install mode (portable vs NSIS) with no unsafe cross-fallback', () => {
  const nsisAsset = { name: 'HuuDuyChess-Studio-Setup-latest-x64.exe', sha256: 'a'.repeat(64) };
  const portableAsset = { name: 'HuuDuyChess-Studio-Portable-latest-x64.exe', sha256: 'b'.repeat(64) };
  const portablePath = 'D:\\Tools\\HuuDuyChess-Studio-Portable.exe';

  // Null / empty inputs
  assert.equal(pickBinaryAsset(null, ''), null);
  assert.equal(pickBinaryAsset({}, portablePath), null);
  assert.equal(pickBinaryAsset({ assets: {} }, ''), null);
  assert.equal(pickBinaryAsset({ assets: {} }, portablePath), null);

  // NSIS install (empty / whitespace portableExePath) MUST NEVER fall back to binary-portable
  assert.equal(pickBinaryAsset({ assets: { nsis: null, portable: portableAsset } }, ''), null);
  assert.equal(pickBinaryAsset({ assets: { portable: portableAsset } }, '   '), null);
  assert.deepEqual(pickBinaryAsset({ assets: { nsis: nsisAsset, portable: null } }, ''), {
    strategy: 'binary-nsis',
    asset: nsisAsset,
  });
  assert.deepEqual(pickBinaryAsset({ assets: { nsis: nsisAsset, portable: portableAsset } }, ''), {
    strategy: 'binary-nsis',
    asset: nsisAsset,
  });

  // Portable install (portableExePath set) MUST NEVER fall back to binary-nsis
  assert.equal(pickBinaryAsset({ assets: { nsis: nsisAsset, portable: null } }, portablePath), null);
  assert.equal(pickBinaryAsset({ assets: { nsis: nsisAsset } }, portablePath), null);
  assert.deepEqual(pickBinaryAsset({ assets: { nsis: null, portable: portableAsset } }, portablePath), {
    strategy: 'binary-portable',
    asset: portableAsset,
  });
  assert.deepEqual(pickBinaryAsset({ assets: { nsis: nsisAsset, portable: portableAsset } }, portablePath), {
    strategy: 'binary-portable',
    asset: portableAsset,
  });
});

test('Updater enforces strict NSIS vs Portable binary matching across release channel and dependency-change fallback', async () => {
  const dataDirNsis = makeTmpDir('hdc-upd-nsis-strict-');
  const dataDirPortable = makeTmpDir('hdc-upd-port-strict-');
  const commitDep = 'deadc0de11111111111111111111111111111111';

  const tarDep = buildTarGz(
    makeValidOverlayEntries(`the-failure-guy-ChessNTH-Import-${commitDep.slice(0, 7)}`, {
      version: '2.1.0',
      extraDeps: { 'new-native-dep': '^1.0.0' },
      markerText: 'strict-binary-test',
    }),
  );
  const setupBytes = Buffer.from('MZ-FAKE-NSIS-INSTALLER-STRICT');
  const portableBytes = Buffer.from('MZ-FAKE-PORTABLE-BINARY-STRICT');
  const setupSha = crypto.createHash('sha256').update(setupBytes).digest('hex');
  const portableSha = crypto.createHash('sha256').update(portableBytes).digest('hex');

  let manifestMode = 'portable-only'; // 'portable-only' | 'nsis-only' | 'both'
  let forcedCommit403 = false;
  let nsisDownloads = 0;
  let portableDownloads = 0;

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const base = `http://127.0.0.1:${server.address().port}`;

    if (url.pathname === '/repos/the-failure-guy/ChessNTH-Import/commits/main') {
      if (forcedCommit403) {
        res.writeHead(403, {
          'Content-Type': 'application/json',
          'X-RateLimit-Remaining': '0',
          'X-RateLimit-Reset': String(Math.floor(Date.now() / 1000) + 600),
        });
        return res.end(JSON.stringify({ message: 'API rate limit exceeded' }));
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(
        JSON.stringify({
          sha: commitDep,
          commit: {
            message: 'feat: native dependency change',
            author: { name: 'dev', date: '2026-12-04T10:00:00Z' },
            committer: { name: 'dev', date: '2026-12-04T10:00:00Z' },
          },
        }),
      );
    }
    if (url.pathname === `/repos/the-failure-guy/ChessNTH-Import/tarball/${commitDep}`) {
      res.writeHead(200, { 'Content-Type': 'application/gzip', 'Content-Length': String(tarDep.length) });
      return res.end(tarDep);
    }
    if (url.pathname === '/repos/the-failure-guy/ChessNTH-Import/releases/tags/latest') {
      const assets = [{ name: 'update-manifest.json', browser_download_url: `${base}/dl/update-manifest.json` }];
      if (manifestMode === 'nsis-only' || manifestMode === 'both') {
        assets.push({
          name: 'HuuDuyChess-Studio-Setup-latest-x64.exe',
          browser_download_url: `${base}/dl/setup.exe`,
          size: setupBytes.length,
        });
      }
      if (manifestMode === 'portable-only' || manifestMode === 'both') {
        assets.push({
          name: 'HuuDuyChess-Studio-Portable-latest-x64.exe',
          browser_download_url: `${base}/dl/portable.exe`,
          size: portableBytes.length,
        });
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ tag_name: 'latest', assets }));
    }
    if (url.pathname === '/dl/update-manifest.json') {
      const assets = {};
      if (manifestMode === 'nsis-only' || manifestMode === 'both') {
        assets.nsis = {
          name: 'HuuDuyChess-Studio-Setup-latest-x64.exe',
          size: setupBytes.length,
          sha256: setupSha,
          downloadUrl: `${base}/dl/setup.exe`,
        };
      }
      if (manifestMode === 'portable-only' || manifestMode === 'both') {
        assets.portable = {
          name: 'HuuDuyChess-Studio-Portable-latest-x64.exe',
          size: portableBytes.length,
          sha256: portableSha,
          downloadUrl: `${base}/dl/portable.exe`,
        };
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(
        JSON.stringify({
          tag: 'latest',
          version: '2.1.0',
          commitSha: commitDep,
          assets,
        }),
      );
    }
    if (url.pathname === '/dl/setup.exe') {
      nsisDownloads += 1;
      res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': String(setupBytes.length) });
      return res.end(setupBytes);
    }
    if (url.pathname === '/dl/portable.exe') {
      portableDownloads += 1;
      res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': String(portableBytes.length) });
      return res.end(portableBytes);
    }
    res.writeHead(404);
    res.end('{}');
  });

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const apiBaseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    // 1. NSIS install (portableExePath = '') + portable-only release -> must NOT pick or download binary-portable
    manifestMode = 'portable-only';
    const nsisStorage = createStorage(dataDirNsis);
    const nsisUpdater = createUpdater({
      bundledRoot: APP_ROOT,
      activeRoot: APP_ROOT,
      dataDir: dataDirNsis,
      storage: nsisStorage,
      currentBuild: { version: '1.0.0', commitSha: '', shortSha: '', branch: 'main', repository: 'the-failure-guy/ChessNTH-Import', source: 'bundled' },
      bundledBuild: { version: '1.0.0', commitSha: '', shortSha: '', branch: 'main', repository: 'the-failure-guy/ChessNTH-Import', source: 'bundled' },
      platform: 'win32',
      portableExePath: '',
      execPath: 'C:\\Program Files\\HuuDuyChess Studio\\HuuDuyChess Studio.exe',
      apiBaseUrl,
    });

    nsisUpdater.saveSettings({ updateChannel: 'release' });
    const nsisCheckRel = await nsisUpdater.checkForUpdates({ lang: 'en' });
    assert.equal(nsisCheckRel.status, 'building', 'NSIS install must wait when release only has portable asset');
    assert.equal(nsisCheckRel.recommendedStrategy, 'binary-nsis');
    assert.equal(nsisCheckRel.releaseInfo.hasPortable, true);
    assert.equal(nsisCheckRel.releaseInfo.hasNsis, false);

    const nsisApplyRel = await nsisUpdater.downloadAndApplyUpdate({ lang: 'en' });
    assert.equal(nsisApplyRel.status, 'building');
    assert.equal(portableDownloads, 0, 'NSIS install must never download portable.exe');

    // Auto channel with dependency change must also NOT fall back to portable.exe
    nsisUpdater.saveSettings({ updateChannel: 'auto' });
    await nsisUpdater.checkForUpdates({ lang: 'en' });
    const nsisApplyAuto = await nsisUpdater.downloadAndApplyUpdate({ lang: 'en' });
    assert.equal(nsisApplyAuto.status, 'building');
    assert.equal(nsisApplyAuto.recommendedStrategy, 'binary-nsis', 'Waiting for .exe build must report binary-nsis strategy');
    assert.equal(nsisApplyAuto.errorCode, 'binary_update_required');
    assert.equal(portableDownloads, 0, 'NSIS install must never download portable.exe on dependency-change fallback');

    // If re-check during downloadAndApplyUpdate fails (e.g. HTTP 403 rate limit), error must be preserved (not wiped!)
    forcedCommit403 = true;
    const nsisRateLimited = await nsisUpdater.downloadAndApplyUpdate({ lang: 'en' });
    assert.equal(nsisRateLimited.status, 'error');
    assert.equal(nsisRateLimited.errorCode, 'rate_limited');
    forcedCommit403 = false;

    // Stale partial release cache bypass: check sees portable-only (matchesLatestCommit=true), then NSIS publishes before apply
    await nsisUpdater.checkForUpdates({ lang: 'en' });
    manifestMode = 'both';
    const nsisApplyAfterPublish = await nsisUpdater.downloadAndApplyUpdate({ lang: 'en' });
    assert.equal(nsisApplyAfterPublish.status, 'ready', 'Must re-fetch release manifest when cached release lacked matching NSIS asset');
    assert.equal(nsisApplyAfterPublish.stagedUpdate.kind, 'binary-nsis');
    assert.equal(nsisDownloads, 1);
    assert.equal(portableDownloads, 0);
    nsisDownloads = 0;

    // 2. Portable install (portableExePath set) + nsis-only release -> must NOT pick or download binary-nsis
    manifestMode = 'nsis-only';
    const portableStorage = createStorage(dataDirPortable);
    const portableUpdater = createUpdater({
      bundledRoot: APP_ROOT,
      activeRoot: APP_ROOT,
      dataDir: dataDirPortable,
      storage: portableStorage,
      currentBuild: { version: '1.0.0', commitSha: '', shortSha: '', branch: 'main', repository: 'the-failure-guy/ChessNTH-Import', source: 'bundled' },
      bundledBuild: { version: '1.0.0', commitSha: '', shortSha: '', branch: 'main', repository: 'the-failure-guy/ChessNTH-Import', source: 'bundled' },
      platform: 'win32',
      portableExePath: 'D:\\Tools\\HuuDuyChess-Studio-Portable.exe',
      execPath: 'C:\\Users\\Admin\\AppData\\Local\\Temp\\nsx123\\HuuDuyChess Studio.exe',
      apiBaseUrl,
    });

    portableUpdater.saveSettings({ updateChannel: 'release' });
    const portCheckRel = await portableUpdater.checkForUpdates({ lang: 'en' });
    assert.equal(portCheckRel.status, 'building', 'Portable install must wait when release only has NSIS asset');
    assert.equal(portCheckRel.recommendedStrategy, 'binary-portable');
    assert.equal(portCheckRel.releaseInfo.hasNsis, true);
    assert.equal(portCheckRel.releaseInfo.hasPortable, false);

    const portApplyRel = await portableUpdater.downloadAndApplyUpdate({ lang: 'en' });
    assert.equal(portApplyRel.status, 'building');
    assert.equal(nsisDownloads, 0, 'Portable install must never download NSIS setup.exe');

    // Auto channel with dependency change must also NOT fall back to NSIS setup.exe
    portableUpdater.saveSettings({ updateChannel: 'auto' });
    await portableUpdater.checkForUpdates({ lang: 'en' });
    const portApplyAuto = await portableUpdater.downloadAndApplyUpdate({ lang: 'en' });
    assert.equal(portApplyAuto.status, 'building');
    assert.equal(portApplyAuto.recommendedStrategy, 'binary-portable', 'Waiting for .exe build must report binary-portable strategy');
    assert.equal(portApplyAuto.errorCode, 'binary_update_required');
    assert.equal(nsisDownloads, 0, 'Portable install must never download NSIS setup.exe on dependency-change fallback');

    // 3. Once release publishes matching portable binary, Portable install downloads & stages binary-portable
    manifestMode = 'both';
    portableUpdater.saveSettings({ updateChannel: 'release' });
    const portCheckBoth = await portableUpdater.checkForUpdates({ lang: 'en' });
    assert.equal(portCheckBoth.status, 'available');
    assert.equal(portCheckBoth.recommendedStrategy, 'binary-portable');

    const portApplyBoth = await portableUpdater.downloadAndApplyUpdate({ lang: 'en' });
    assert.equal(portApplyBoth.status, 'ready');
    assert.equal(portApplyBoth.stagedUpdate.kind, 'binary-portable');
    assert.equal(portApplyBoth.stagedUpdate.fileName, 'HuuDuyChess-Studio-Portable-latest-x64.exe');
    assert.equal(portableDownloads, 1);
    assert.equal(nsisDownloads, 0);
  } finally {
    server.close();
    fs.rmSync(dataDirNsis, { recursive: true, force: true });
    fs.rmSync(dataDirPortable, { recursive: true, force: true });
  }
});

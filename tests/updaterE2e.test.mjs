/**
 * Real Electron E2E test for GitHub Commit Auto-Updater:
 * 1. Launches actual Electron app pointed at a local mock GitHub API server.
 * 2. Checks for latest commit, downloads & stages live commit tarball via the real Update Modal UI.
 * 3. Restarts Electron on the same userData dir and verifies the updated commit code actually booted!
 * 4. Verifies automatic crash-safe rollback when a broken commit's runtime.cjs throws on startup.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import { extractTarGzBuffer, isRuntimeAppEntry } from '../src/main/tarExtract.mjs';

const require = createRequire(import.meta.url);
const bootstrap = require('../src/main/updateBootstrap.cjs');

const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ELECTRON_BIN = path.join(APP_ROOT, 'node_modules', '.bin', 'electron');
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

function connectCdp(wsUrl) {
  return new Promise((resolve, reject) => {
    const url = new URL(wsUrl);
    const socket = net.createConnection({ host: url.hostname, port: Number(url.port) });
    const key = crypto.randomBytes(16).toString('base64');
    let upgraded = false;
    let buffer = Buffer.alloc(0);
    let seq = 0;
    const pending = new Map();
    const exceptions = [];

    function sendFrame(text) {
      const payload = Buffer.from(text, 'utf8');
      const mask = crypto.randomBytes(4);
      let header;
      if (payload.length < 126) {
        header = Buffer.from([0x81, 0x80 | payload.length]);
      } else if (payload.length < 65536) {
        header = Buffer.alloc(4);
        header[0] = 0x81;
        header[1] = 0x80 | 126;
        header.writeUInt16BE(payload.length, 2);
      } else {
        header = Buffer.alloc(10);
        header[0] = 0x81;
        header[1] = 0x80 | 127;
        header.writeBigUInt64BE(BigInt(payload.length), 2);
      }
      const masked = Buffer.alloc(payload.length);
      for (let i = 0; i < payload.length; i++) masked[i] = payload[i] ^ mask[i % 4];
      socket.write(Buffer.concat([header, mask, masked]));
    }

    function send(method, params = {}) {
      const id = ++seq;
      return new Promise((res, rej) => {
        pending.set(id, { res, rej });
        sendFrame(JSON.stringify({ id, method, params }));
      });
    }

    async function evalJs(expression) {
      const res = await send('Runtime.evaluate', {
        expression: `(async () => { ${expression} })()`,
        awaitPromise: true,
        returnByValue: true,
      });
      if (res.exceptionDetails) {
        throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text || 'Renderer eval failed');
      }
      return res.result?.value;
    }

    async function waitFor(label, conditionExpr, timeoutMs = 15000) {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        const val = await evalJs(`return Boolean(${conditionExpr});`);
        if (val) return;
        await sleep(120);
      }
      throw new Error(`Timed out waiting for: ${label}`);
    }

    function processFrames() {
      while (buffer.length >= 2) {
        const b0 = buffer[0];
        const b1 = buffer[1];
        const opcode = b0 & 0x0f;
        let len = b1 & 0x7f;
        let offset = 2;
        if (len === 126) {
          if (buffer.length < 4) return;
          len = buffer.readUInt16BE(2);
          offset = 4;
        } else if (len === 127) {
          if (buffer.length < 10) return;
          len = Number(buffer.readBigUInt64BE(2));
          offset = 10;
        }
        if (buffer.length < offset + len) return;
        const payload = buffer.subarray(offset, offset + len);
        buffer = buffer.subarray(offset + len);

        if (opcode === 0x8) {
          socket.end();
          return;
        }
        if (opcode === 0x1) {
          const msg = JSON.parse(payload.toString('utf8'));
          if (msg.id && pending.has(msg.id)) {
            const { res, rej } = pending.get(msg.id);
            pending.delete(msg.id);
            if (msg.error) rej(new Error(msg.error.message || 'CDP error'));
            else res(msg.result);
          } else if (msg.method === 'Runtime.exceptionThrown') {
            exceptions.push(msg.params?.exceptionDetails?.exception?.description || msg.params?.exceptionDetails?.text || 'Uncaught exception');
          }
        }
      }
    }

    socket.on('connect', () => {
      socket.write(
        [
          `GET ${url.pathname}${url.search} HTTP/1.1`,
          `Host: ${url.host}`,
          'Upgrade: websocket',
          'Connection: Upgrade',
          `Sec-WebSocket-Key: ${key}`,
          'Sec-WebSocket-Version: 13',
          '\r\n',
        ].join('\r\n'),
      );
    });

    socket.on('data', chunk => {
      buffer = Buffer.concat([buffer, chunk]);
      if (!upgraded) {
        const idx = buffer.indexOf('\r\n\r\n');
        if (idx === -1) return;
        upgraded = true;
        buffer = buffer.subarray(idx + 4);
        send('Runtime.enable')
          .then(() =>
            resolve({
              send,
              evalJs,
              waitFor,
              getExceptions: () => [...exceptions],
              close: () => socket.destroy(),
            }),
          )
          .catch(reject);
      }
      if (upgraded) processFrames();
    });
    socket.on('error', reject);
  });
}

function packRealAppTarGz(wrapperDir, overrides = {}) {
  const blocks = [];

  function makeHeader(name, size, typeFlag = '0') {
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

  function addEntry(fullName, contentBuf) {
    if (Buffer.byteLength(fullName, 'utf8') > 95) {
      const recBody = `path=${fullName}\n`;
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
      blocks.push(makeHeader('long-path', contentBuf.length, '0'));
    } else {
      blocks.push(makeHeader(fullName, contentBuf.length, '0'));
    }
    if (contentBuf.length > 0) pushData(contentBuf);
  }

  function walk(relDir) {
    const abs = path.join(APP_ROOT, relDir);
    for (const dirent of fs.readdirSync(abs, { withFileTypes: true })) {
      const childRel = relDir ? `${relDir}/${dirent.name}` : dirent.name;
      if (dirent.isDirectory()) {
        walk(childRel);
      } else if (dirent.isFile()) {
        const buf = Object.prototype.hasOwnProperty.call(overrides, childRel)
          ? Buffer.isBuffer(overrides[childRel])
            ? overrides[childRel]
            : Buffer.from(String(overrides[childRel]), 'utf8')
          : fs.readFileSync(path.join(APP_ROOT, childRel));
        addEntry(`${wrapperDir}/${childRel}`, buf);
      }
    }
  }

  const pkgContent = Object.prototype.hasOwnProperty.call(overrides, 'package.json')
    ? Buffer.from(String(overrides['package.json']), 'utf8')
    : fs.readFileSync(path.join(APP_ROOT, 'package.json'));
  addEntry(`${wrapperDir}/package.json`, pkgContent);

  walk('src');
  walk('vendor');
  walk('assets');

  blocks.push(Buffer.alloc(1024, 0));
  return zlib.gzipSync(Buffer.concat(blocks));
}

async function launchElectronInstance({ dataDir, apiBaseUrl, disableAutoTimer = true, startupDelayMs = '' }) {
  const cdpPort = await getFreePort();
  const appTarget = process.env.HDC_TEST_APP_PATH || '.';
  const proc = spawn(
    'xvfb-run',
    [
      '-a',
      ELECTRON_BIN,
      appTarget,
      '--no-sandbox',
      '--disable-gpu',
      '--disable-dev-shm-usage',
      `--remote-debugging-port=${cdpPort}`,
    ],
    {
      cwd: APP_ROOT,
      detached: true,
      env: {
        ...process.env,
        HDC_STUDIO_DATA_DIR: dataDir,
        HDC_GITHUB_API_BASE: apiBaseUrl,
        ...(disableAutoTimer ? { HDC_DISABLE_AUTO_UPDATE_TIMER: '1' } : {}),
        ...(startupDelayMs !== '' ? { HDC_UPDATE_STARTUP_DELAY_MS: String(startupDelayMs) } : {}),
        ELECTRON_DISABLE_SECURITY_WARNINGS: '1',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );

  let logs = '';
  proc.stdout.on('data', d => {
    logs += String(d);
  });
  proc.stderr.on('data', d => {
    logs += String(d);
  });

  let targetWs = '';
  for (let i = 0; i < 100; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${cdpPort}/json/list`);
      if (res.ok) {
        const targets = await res.json();
        const page = targets.find(t => t.type === 'page' && String(t.url || '').startsWith('app://'));
        if (page?.webSocketDebuggerUrl) {
          targetWs = page.webSocketDebuggerUrl;
          break;
        }
      }
    } catch {}
    await sleep(120);
  }
  if (!targetWs) {
    try {
      process.kill(-proc.pid, 'SIGKILL');
    } catch {}
    throw new Error(`Electron CDP target did not appear. Logs:\n${logs}`);
  }

  const cdp = await connectCdp(targetWs);
  await cdp.waitFor('login screen ready', `document.querySelector('#login-update-btn') !== null`);

  const stop = async () => {
    cdp.close();
    try {
      process.kill(-proc.pid, 'SIGTERM');
    } catch {}
    await sleep(300);
    try {
      process.kill(-proc.pid, 'SIGKILL');
    } catch {}
  };

  return { proc, cdp, stop, getLogs: () => logs };
}

test('Real Electron E2E: GitHub commit auto-update downloads, boots updated overlay on restart, and rolls back broken commit', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hdc-upd-e2e-'));
  const shaGood = 'aaaa111222233334444555566667777888899990';
  const shaBroken = 'bbbb222333344445555666677778888999900001';

  const origPkg = JSON.parse(fs.readFileSync(path.join(APP_ROOT, 'package.json'), 'utf8'));
  const origAppJs = fs.readFileSync(path.join(APP_ROOT, 'src', 'renderer', 'app.js'), 'utf8');

  const updatedAppJs = origAppJs.replace(
    '<h1 class="login-title">HuuDuyChess Studio</h1>',
    '<h1 class="login-title" data-live-commit="aaaa111">HuuDuyChess Studio (Commit aaaa111)</h1>',
  );
  assert.notEqual(updatedAppJs, origAppJs, 'Marker replacement in app.js must succeed');

  const tarGood = packRealAppTarGz(`the-failure-guy-ChessNTH-Import-${shaGood.slice(0, 7)}`, {
    'package.json': JSON.stringify({ ...origPkg, version: '1.0.99' }, null, 2),
    'src/renderer/app.js': updatedAppJs,
  });

  const tarBroken = packRealAppTarGz(`the-failure-guy-ChessNTH-Import-${shaBroken.slice(0, 7)}`, {
    'package.json': JSON.stringify({ ...origPkg, version: '1.0.100' }, null, 2),
    'src/main/runtime.cjs': `'use strict';\nthrow new Error('Simulated broken commit runtime boot failure');\n`,
  });

  let currentRemote = {
    sha: shaGood,
    message: 'feat: live commit update marker aaaa111',
    tar: tarGood,
  };

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname === '/repos/the-failure-guy/ChessNTH-Import/commits/main') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(
        JSON.stringify({
          sha: currentRemote.sha,
          html_url: `https://github.com/the-failure-guy/ChessNTH-Import/commit/${currentRemote.sha}`,
          commit: {
            message: currentRemote.message,
            author: { name: 'the-failure-guy', date: '2026-12-04T09:30:00Z' },
            committer: { name: 'the-failure-guy', date: '2026-12-04T09:30:00Z' },
          },
        }),
      );
    }
    if (url.pathname === `/repos/the-failure-guy/ChessNTH-Import/tarball/${currentRemote.sha}`) {
      res.writeHead(200, {
        'Content-Type': 'application/gzip',
        'Content-Length': String(currentRemote.tar.length),
      });
      return res.end(currentRemote.tar);
    }
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end('{}');
  });

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const apiBaseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    // --- Run 1: Open update modal, check GitHub, download & stage commit aaaa111 ---
    const run1 = await launchElectronInstance({ dataDir, apiBaseUrl, disableAutoTimer: true });
    try {
      await run1.cdp.evalJs(`document.querySelector('#login-update-btn').click();`);
      await run1.cdp.waitFor('update modal open', `document.querySelector('#upd-btn-check') !== null`);

      await run1.cdp.evalJs(`document.querySelector('#upd-btn-check').click();`);
      await run1.cdp.waitFor(
        'commit aaaa111 discovered',
        `document.querySelector('#upd-btn-apply') !== null && document.querySelector('#upd-live-status-region').textContent.includes('aaaa111')`,
      );

      await run1.cdp.evalJs(`document.querySelector('#upd-btn-apply').click();`);
      await run1.cdp.waitFor(
        'update staged and ready to restart',
        `document.querySelector('#upd-btn-restart') !== null && document.querySelector('#update-ready-banner') !== null`,
      );
      assert.deepEqual(run1.cdp.getExceptions(), []);
    } finally {
      await run1.stop();
    }

    // --- Run 2: Restart Electron -> verify REAL Electron booted from commit aaaa111 overlay! ---
    const run2 = await launchElectronInstance({ dataDir, apiBaseUrl, disableAutoTimer: true });
    try {
      const bootedInfo = await run2.cdp.evalJs(`
        const title = document.querySelector('.login-title');
        const stateRes = await window.hdcStudio.getUpdateState();
        return {
          titleText: title?.textContent || '',
          liveAttr: title?.getAttribute('data-live-commit') || '',
          updateState: stateRes.updateState,
        };
      `);
      assert.equal(bootedInfo.liveAttr, 'aaaa111', 'Renderer must serve updated app.js from commit overlay');
      assert.ok(bootedInfo.titleText.includes('Commit aaaa111'));
      assert.equal(bootedInfo.updateState.isOverlay, true);
      assert.equal(bootedInfo.updateState.currentBuild.version, '1.0.99');
      assert.equal(bootedInfo.updateState.currentBuild.shortSha, 'aaaa111');

      // confirmBootSuccess must have cleared pendingBootSha on disk
      const diskState = JSON.parse(fs.readFileSync(path.join(dataDir, 'updates', 'state.json'), 'utf8'));
      assert.equal(diskState.pendingBootSha, '');

      // Checking now must report up-to-date!
      await run2.cdp.evalJs(`document.querySelector('#login-update-btn').click();`);
      await run2.cdp.waitFor('update modal open', `document.querySelector('#upd-btn-check') !== null`);
      await run2.cdp.evalJs(`document.querySelector('#upd-btn-check').click();`);
      await run2.cdp.waitFor(
        'status reports up-to-date',
        `document.querySelector('#upd-status-badge')?.textContent?.includes('Đã mới nhất')`,
      );

      // --- Push broken commit bbbb222 and apply it ---
      currentRemote = {
        sha: shaBroken,
        message: 'chore: broken runtime commit for rollback test',
        tar: tarBroken,
      };
      await run2.cdp.evalJs(`document.querySelector('#upd-btn-check').click();`);
      await run2.cdp.waitFor(
        'broken commit bbbb222 detected',
        `document.querySelector('#upd-btn-apply') !== null && document.querySelector('#upd-live-status-region').textContent.includes('bbbb222')`,
      );
      await run2.cdp.evalJs(`document.querySelector('#upd-btn-apply').click();`);
      await run2.cdp.waitFor('broken commit staged', `document.querySelector('#upd-btn-restart') !== null`);
      assert.deepEqual(run2.cdp.getExceptions(), []);
    } finally {
      await run2.stop();
    }

    // --- Run 3: Restart Electron -> broken runtime.cjs throws -> main.cjs MUST auto-rollback safely! ---
    const run3 = await launchElectronInstance({ dataDir, apiBaseUrl, disableAutoTimer: true });
    try {
      await run3.cdp.waitFor('rollback warning banner visible', `document.querySelector('#update-rollback-banner') !== null`);
      const rollbackInfo = await run3.cdp.evalJs(`
        const stateRes = await window.hdcStudio.getUpdateState();
        return {
          bannerText: document.querySelector('#update-rollback-banner')?.textContent || '',
          isOverlay: stateRes.updateState.isOverlay,
          rollbackNotice: stateRes.updateState.rollbackNotice,
          titleText: document.querySelector('.login-title')?.textContent || '',
        };
      `);
      assert.equal(rollbackInfo.isOverlay, false, 'Must fall back cleanly to bundled version');
      assert.equal(rollbackInfo.rollbackNotice?.fromShortSha, 'bbbb222');
      assert.ok(rollbackInfo.bannerText.includes('bbbb222'));
      assert.equal(rollbackInfo.titleText, 'HuuDuyChess Studio');
      assert.deepEqual(run3.cdp.getExceptions(), []);
    } finally {
      await run3.stop();
    }
  } finally {
    server.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('Real Electron E2E: zero-click automatic startup check & download to latest GitHub commit', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hdc-upd-auto-e2e-'));
  const shaAuto = 'f00d444555566667777888899990000111122223';

  const origPkg = JSON.parse(fs.readFileSync(path.join(APP_ROOT, 'package.json'), 'utf8'));
  const origAppJs = fs.readFileSync(path.join(APP_ROOT, 'src', 'renderer', 'app.js'), 'utf8');
  const updatedAppJs = origAppJs.replace(
    '<h1 class="login-title">HuuDuyChess Studio</h1>',
    '<h1 class="login-title" data-auto-commit="f00d444">HuuDuyChess Studio (Auto f00d444)</h1>',
  );

  const tarAuto = packRealAppTarGz(`the-failure-guy-ChessNTH-Import-${shaAuto.slice(0, 7)}`, {
    'package.json': JSON.stringify({ ...origPkg, version: '1.1.0' }, null, 2),
    'src/renderer/app.js': updatedAppJs,
  });

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname === '/repos/the-failure-guy/ChessNTH-Import/commits/main') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(
        JSON.stringify({
          sha: shaAuto,
          commit: {
            message: 'feat: zero-click automatic update',
            author: { name: 'the-failure-guy', date: '2026-12-04T10:15:00Z' },
            committer: { name: 'the-failure-guy', date: '2026-12-04T10:15:00Z' },
          },
        }),
      );
    }
    if (url.pathname === `/repos/the-failure-guy/ChessNTH-Import/tarball/${shaAuto}`) {
      res.writeHead(200, { 'Content-Type': 'application/gzip', 'Content-Length': String(tarAuto.length) });
      return res.end(tarAuto);
    }
    res.writeHead(404);
    res.end('{}');
  });

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const apiBaseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    // Launch WITHOUT clicking anything — auto-updater timer fires after 250ms, checks GitHub, downloads & stages automatically!
    const run1 = await launchElectronInstance({ dataDir, apiBaseUrl, disableAutoTimer: false, startupDelayMs: 250 });
    try {
      await run1.cdp.waitFor(
        'auto update banner with countdown appears with zero clicks',
        `document.querySelector('#update-ready-banner') !== null && document.querySelector('#update-ready-banner').textContent.includes('f00d444')`,
      );
      // Typing into login username must immediately cancel the auto-restart countdown (never interrupt typing!)
      await run1.cdp.evalJs(`
        const u = document.querySelector('#login-username');
        u.value = 'admin';
        u.dispatchEvent(new Event('input', { bubbles: true }));
      `);
      await run1.cdp.waitFor(
        'countdown cancelled on user typing',
        `!document.querySelector('#update-ready-banner')?.textContent?.includes('Tự động khởi động lại')`,
      );
      const btnText = await run1.cdp.evalJs(`return document.querySelector('#login-update-btn')?.textContent || '';`);
      assert.ok(btnText.includes('f00d444'));
      assert.deepEqual(run1.cdp.getExceptions(), []);
    } finally {
      await run1.stop();
    }

    // Next launch boots straight into the automatically downloaded commit f00d444!
    const run2 = await launchElectronInstance({ dataDir, apiBaseUrl, disableAutoTimer: true });
    try {
      const info = await run2.cdp.evalJs(`
        const title = document.querySelector('.login-title');
        const st = await window.hdcStudio.getUpdateState();
        return {
          attr: title?.getAttribute('data-auto-commit') || '',
          version: st.updateState.currentBuild.version,
          shortSha: st.updateState.currentBuild.shortSha,
        };
      `);
      assert.equal(info.attr, 'f00d444');
      assert.equal(info.version, '1.1.0');
      assert.equal(info.shortSha, 'f00d444');
      assert.deepEqual(run2.cdp.getExceptions(), []);
    } finally {
      await run2.stop();
    }
  } finally {
    server.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('Real Electron E2E: broken renderer app.js (blank screen) does NOT confirm boot and auto-rolls back on next launch', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hdc-upd-ui-crash-e2e-'));
  const shaBrokenUi = 'bad0000111122223333444455556666777788889';
  const origPkg = JSON.parse(fs.readFileSync(path.join(APP_ROOT, 'package.json'), 'utf8'));

  const tarBrokenUi = packRealAppTarGz(`the-failure-guy-ChessNTH-Import-${shaBrokenUi.slice(0, 7)}`, {
    'package.json': JSON.stringify({ ...origPkg, version: '1.9.9' }, null, 2),
    'src/renderer/app.js': 'const SYNTAX_ERROR_BROKEN_UI = {{{;\n',
  });

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname === '/repos/the-failure-guy/ChessNTH-Import/commits/main') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(
        JSON.stringify({
          sha: shaBrokenUi,
          commit: {
            message: 'chore: broken renderer syntax error',
            author: { name: 'dev', date: '2026-12-04T10:30:00Z' },
            committer: { name: 'dev', date: '2026-12-04T10:30:00Z' },
          },
        }),
      );
    }
    if (url.pathname === `/repos/the-failure-guy/ChessNTH-Import/tarball/${shaBrokenUi}`) {
      res.writeHead(200, { 'Content-Type': 'application/gzip', 'Content-Length': String(tarBrokenUi.length) });
      return res.end(tarBrokenUi);
    }
    res.writeHead(404);
    res.end('{}');
  });

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const apiBaseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    // Run 1: Stage broken-UI commit via Update Modal
    const run1 = await launchElectronInstance({ dataDir, apiBaseUrl, disableAutoTimer: true });
    try {
      await run1.cdp.evalJs(`document.querySelector('#login-update-btn').click();`);
      await run1.cdp.waitFor('modal ready', `document.querySelector('#upd-btn-check') !== null`);
      await run1.cdp.evalJs(`document.querySelector('#upd-btn-check').click();`);
      await run1.cdp.waitFor('broken UI commit found', `document.querySelector('#upd-btn-apply') !== null`);
      await run1.cdp.evalJs(`document.querySelector('#upd-btn-apply').click();`);
      await run1.cdp.waitFor('broken UI commit staged', `document.querySelector('#upd-btn-restart') !== null`);
    } finally {
      await run1.stop();
    }

    // Run 2: Boot broken-UI commit -> index.html fires did-finish-load, but app.js fails to parse ->
    // app:renderer-ready MUST NEVER be called, so pendingBootSha MUST remain armed on disk!
    const appTarget = process.env.HDC_TEST_APP_PATH || '.';
    const brokenProc = spawn(
      'xvfb-run',
      ['-a', ELECTRON_BIN, appTarget, '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage'],
      {
        cwd: APP_ROOT,
        detached: true,
        env: {
          ...process.env,
          HDC_STUDIO_DATA_DIR: dataDir,
          HDC_GITHUB_API_BASE: apiBaseUrl,
          HDC_DISABLE_AUTO_UPDATE_TIMER: '1',
          ELECTRON_DISABLE_SECURITY_WARNINGS: '1',
        },
        stdio: 'ignore',
      },
    );
    await sleep(2200);
    try {
      process.kill(-brokenProc.pid, 'SIGTERM');
    } catch {}
    await sleep(400);
    try {
      process.kill(-brokenProc.pid, 'SIGKILL');
    } catch {}

    const diskAfterBrokenBoot = JSON.parse(fs.readFileSync(path.join(dataDir, 'updates', 'state.json'), 'utf8'));
    assert.equal(
      diskAfterBrokenBoot.pendingBootSha,
      shaBrokenUi,
      'Blank-screen renderer syntax error must NOT clear pendingBootSha!',
    );

    // Run 3: Relaunch Electron -> MUST automatically roll back to bundled and display rollback banner!
    const run3 = await launchElectronInstance({ dataDir, apiBaseUrl, disableAutoTimer: true });
    try {
      await run3.cdp.waitFor('rollback banner shown after blank-screen recovery', `document.querySelector('#update-rollback-banner') !== null`);
      const info = await run3.cdp.evalJs(`
        const st = await window.hdcStudio.getUpdateState();
        return {
          isOverlay: st.updateState.isOverlay,
          fromShortSha: st.updateState.rollbackNotice?.fromShortSha || '',
          reason: st.updateState.rollbackNotice?.reason || '',
          hasLoginTitle: Boolean(document.querySelector('.login-title')),
        };
      `);
      assert.equal(info.isOverlay, false);
      assert.equal(info.fromShortSha, 'bad0000');
      assert.equal(info.reason, 'crash_on_boot');
      assert.equal(info.hasLoginTitle, true);
      assert.deepEqual(run3.cdp.getExceptions(), []);
    } finally {
      await run3.stop();
    }
  } finally {
    server.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('Real Electron E2E: login auto-restart countdown failure shows danger toast and stops retrying', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hdc-upd-autorestart-fail-e2e-'));
  const shaBase = '1234567890abcdef1234567890abcdef12345678';
  const shaNext = 'abcdef1234567890abcdef1234567890abcdef12';

  const origPkg = JSON.parse(fs.readFileSync(path.join(APP_ROOT, 'package.json'), 'utf8'));
  const origRuntime = fs.readFileSync(path.join(APP_ROOT, 'src', 'main', 'runtime.cjs'), 'utf8');
  const failingRelaunchNeedle = '    relaunchApp: () => {';
  assert.ok(origRuntime.includes(failingRelaunchNeedle), 'runtime.cjs must contain relaunchApp hook');
  const failingRuntime = origRuntime.replace(
    failingRelaunchNeedle,
    `    relaunchApp: () => {\n      throw new Error('Simulated relaunch failure');`,
  );

  // Boot an overlay where ONLY runtime.cjs throws inside relaunchApp(); src/renderer/app.js is 100% unmodified production code!
  const tarBase = packRealAppTarGz(`the-failure-guy-ChessNTH-Import-${shaBase.slice(0, 7)}`, {
    'package.json': JSON.stringify({ ...origPkg, version: '1.0.0' }, null, 2),
    'src/main/runtime.cjs': failingRuntime,
  });
  const tarNext = packRealAppTarGz(`the-failure-guy-ChessNTH-Import-${shaNext.slice(0, 7)}`, {
    'package.json': JSON.stringify({ ...origPkg, version: '1.0.1' }, null, 2),
  });

  const baseDir = bootstrap.getCommitDir(dataDir, shaBase);
  await extractTarGzBuffer(tarBase, baseDir, { stripComponents: 1, filter: isRuntimeAppEntry });
  bootstrap.writeUpdateStateAtomic(dataDir, {
    schemaVersion: 1,
    activeCommitSha: shaBase,
    activeShortSha: shaBase.slice(0, 7),
    activeVersion: '1.0.0',
    activeCommitMessage: 'base overlay for relaunch failure test',
    activeCommitDate: '2026-12-04T09:00:00Z',
    activeRepository: 'the-failure-guy/ChessNTH-Import',
    activeBranch: 'main',
    appliedAt: new Date(Date.now() + 60000).toISOString(),
    previousCommitSha: '',
    pendingBootSha: '',
    verifiedCommitSha: shaBase,
    baseBundledSha: '',
    baseBundledBuiltAt: '',
    baseBundledVersion: '',
    failedShas: {},
  });

  let forceCommit500 = false;
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname === '/repos/the-failure-guy/ChessNTH-Import/commits/main') {
      if (forceCommit500) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ message: 'Internal Server Error' }));
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(
        JSON.stringify({
          sha: shaNext,
          commit: {
            message: 'feat: trigger auto-restart error toast',
            author: { name: 'dev', date: '2026-12-04T11:00:00Z' },
            committer: { name: 'dev', date: '2026-12-04T11:00:00Z' },
          },
        }),
      );
    }
    if (url.pathname === `/repos/the-failure-guy/ChessNTH-Import/tarball/${shaNext}`) {
      res.writeHead(200, { 'Content-Type': 'application/gzip', 'Content-Length': String(tarNext.length) });
      return res.end(tarNext);
    }
    res.writeHead(404);
    res.end('{}');
  });

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const apiBaseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    const run = await launchElectronInstance({ dataDir, apiBaseUrl, disableAutoTimer: false, startupDelayMs: 150 });
    try {
      // 1. Wait for auto-restart countdown banner to appear on login screen
      await run.cdp.waitFor(
        'auto-restart countdown starts on login screen',
        `document.querySelector('#update-ready-banner')?.textContent?.includes('Tự động khởi động lại sau')`,
      );

      // 1b. Transitioning updateState away from 'ready' (e.g. to 'error') MUST cancel the active countdown timer
      forceCommit500 = true;
      await run.cdp.evalJs(`await window.hdcStudio.checkForUpdates('vi');`);
      await run.cdp.waitFor('ready banner cleared on error state', `document.querySelector('#update-ready-banner') === null`);
      await sleep(5400);
      const leakedToasts = await run.cdp.evalJs(`return document.querySelectorAll('#toast-container .toast-danger').length;`);
      assert.equal(leakedToasts, 0, 'Active auto-restart countdown MUST be cancelled when updateState leaves ready state');

      // 1c. Recovering back to 'ready' re-schedules a fresh countdown
      forceCommit500 = false;
      await run.cdp.evalJs(`await window.hdcStudio.checkForUpdates('vi');`);
      await run.cdp.waitFor(
        'auto-restart countdown re-scheduled when back in ready state',
        `document.querySelector('#update-ready-banner')?.textContent?.includes('Tự động khởi động lại sau')`,
      );

      // 2. Let the 5-second countdown expire -> restartToApplyUpdate returns { ok: false, error: 'Simulated relaunch failure' } -> danger toast appears!
      await run.cdp.waitFor(
        'danger toast shown when login auto-restart fails',
        `[...document.querySelectorAll('#toast-container .toast-danger')].some(el => el.textContent.includes('Simulated relaunch failure'))`,
        12000,
      );

      // 3. Countdown text must be cleared and must NOT re-schedule
      const afterFail = await run.cdp.evalJs(`
        return {
          bannerText: document.querySelector('#update-ready-banner')?.textContent || '',
          laterLabel: document.querySelector('#btn-banner-later')?.textContent?.trim() || '',
        };
      `);
      assert.equal(afterFail.bannerText.includes('Tự động khởi động lại'), false, 'Countdown text must clear after failed auto-restart');
      assert.equal(afterFail.laterLabel, 'Để sau', 'Later button must revert from Cancel to Later');

      await sleep(1400);
      const stillNotCounting = await run.cdp.evalJs(
        `return !(document.querySelector('#update-ready-banner')?.textContent || '').includes('Tự động khởi động lại');`,
      );
      assert.equal(stillNotCounting, true, 'Auto-restart countdown must NOT restart after failing once');

      // 4. Clicking manual "Restart Now" on the banner when IPC fails must also show a danger toast cleanly
      await run.cdp.evalJs(`
        document.getElementById('toast-container').innerHTML = '';
        document.getElementById('btn-banner-restart').click();
      `);
      await run.cdp.waitFor(
        'manual banner restart failure shows danger toast',
        `[...document.querySelectorAll('#toast-container .toast-danger')].some(el => el.textContent.includes('Simulated relaunch failure'))`,
      );

      assert.deepEqual(run.cdp.getExceptions(), [], 'Renderer must have zero uncaught exceptions on restart failure');
    } finally {
      await run.stop();
    }
  } finally {
    server.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

/**
 * End-to-End GUI test running the ACTUAL Electron application under xvfb-run
 * against a LIVE ChessNTH web server, driving the real Chromium renderer via CDP.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CHESSNTH_DIR = path.resolve('/home/zader/Documents/NTH/ChessNTH');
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

/** Minimal zero-dependency RFC 6455 WebSocket client for Chrome DevTools Protocol. */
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

    async function waitFor(label, conditionExpr, timeoutMs = 12000) {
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
            const p = pending.get(msg.id);
            pending.delete(msg.id);
            if (msg.error) p.rej(new Error(msg.error.message || JSON.stringify(msg.error)));
            else p.res(msg.result);
          } else if (msg.method === 'Runtime.exceptionThrown') {
            exceptions.push(msg.params?.exceptionDetails?.exception?.description || msg.params?.exceptionDetails?.text || 'Uncaught exception');
          }
        }
      }
    }

    socket.on('connect', () => {
      socket.write(
        `GET ${url.pathname}${url.search} HTTP/1.1\r\nHost: ${url.host}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\n\r\n`,
      );
    });
    socket.on('data', chunk => {
      buffer = Buffer.concat([buffer, chunk]);
      if (!upgraded) {
        const idx = buffer.indexOf('\r\n\r\n');
        if (idx === -1) return;
        const head = buffer.subarray(0, idx).toString('utf8');
        if (!head.startsWith('HTTP/1.1 101')) {
          reject(new Error(`WebSocket upgrade failed: ${head}`));
          socket.destroy();
          return;
        }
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
  for (let i = 0; i < 80; i++) {
    try {
      if ((await fetch(`${baseUrl}/api/engine/levels`)).ok) return { baseUrl, proc };
    } catch {}
    await sleep(150);
  }
  proc.kill();
  throw new Error('ChessNTH server did not start');
}

test('Real Electron E2E: admin-only login, create & push exercise + puzzle, browse web repo, logout', async () => {
  const { baseUrl, proc: webProc } = await startChessNthServer();
  const cdpPort = await getFreePort();
  const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hdc-studio-e2e-'));
  // the ChessBase picker scans only this folder: one database of 5 games (46-byte records after the header)
  const cbScanDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hdc-cbscan-e2e-'));
  fs.mkdirSync(path.join(cbScanDir, 'ChessBase'));
  fs.writeFileSync(path.join(cbScanDir, 'ChessBase', 'E2E Mega.cbh'), Buffer.alloc(46 * 6));
  fs.writeFileSync(path.join(cbScanDir, 'ChessBase', 'E2E Mega.cbg'), Buffer.alloc(26));

  // Create a regular non-admin user to verify the Electron login screen blocks them
  const stamp = Date.now() % 100000;
  const nonAdminUser = `nonadmin${stamp}`;
  await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      username: nonAdminUser,
      email: `${nonAdminUser}@example.com`,
      password: 'password123',
      confirmPassword: 'password123',
      fullName: 'Regular Student',
    }),
  });

  const appTarget = process.env.HDC_TEST_APP_PATH || '.';
  const electronProc = spawn(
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
        HDC_STUDIO_DATA_DIR: tmpDataDir,
        HDC_CHESSBASE_SCAN_ROOTS: cbScanDir,
        ELECTRON_DISABLE_SECURITY_WARNINGS: '1',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );

  let electronLogs = '';
  electronProc.stdout.on('data', d => {
    electronLogs += String(d);
  });
  electronProc.stderr.on('data', d => {
    electronLogs += String(d);
  });

  let cdp = null;
  try {
    // Wait for CDP target of our app://studio page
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
      await sleep(150);
    }
    assert.ok(targetWs, `Electron renderer CDP target did not appear. Logs:\n${electronLogs}`);

    cdp = await connectCdp(targetWs);
    // Every push of exercises first asks for the destination folder: accept what it proposes
    const snapPd = async name => {
      if (!process.env.E2E_SCREENSHOT_DIR) return;
      const shot = await cdp.send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(path.join(process.env.E2E_SCREENSHOT_DIR, `${name}.png`), Buffer.from(shot.data, 'base64'));
    };
    const confirmPushDest = async () => {
      await cdp.waitFor('push destination dialog', `document.getElementById('pd-confirm') && !document.getElementById('pd-confirm').disabled`);
      await cdp.evalJs(`document.getElementById('pd-confirm').click();`);
    };

    // 1. Login form appears with Admin-only notice
    await cdp.waitFor('admin login form', `document.getElementById('admin-login-form')`);

    // 2. Non-admin account is REJECTED in Electron UI
    await cdp.evalJs(`
      document.getElementById('login-server').value = ${JSON.stringify(baseUrl)};
      document.getElementById('login-username').value = ${JSON.stringify(nonAdminUser)};
      document.getElementById('login-password').value = 'password123';
      document.getElementById('btn-login-submit').click();
    `);
    await cdp.waitFor('non-admin rejection error', `document.getElementById('login-error')`);
    const nonAdminErr = await cdp.evalJs(`return document.getElementById('login-error').textContent.trim();`);
    assert.match(nonAdminErr, /Quản trị viên|Admin/i);

    // 3. Admin login succeeds and mounts Studio + Chessground board
    await cdp.evalJs(`
      document.getElementById('login-server').value = ${JSON.stringify(baseUrl)};
      document.getElementById('login-username').value = 'admin';
      document.getElementById('login-password').value = 'admin123';
      document.getElementById('btn-login-submit').click();
    `);
    await cdp.waitFor('studio workspace and chessboard', `document.querySelector('#studio-cg-board cg-board') && document.getElementById('ex-push-btn')`);

    // 4. Create and push a Simulation Exercise from Electron UI -> verify on live ChessNTH server
    const exTitle = `E2E Back Rank Mate ${stamp}`;
    await cdp.evalJs(`
      const fenEl = document.getElementById('studio-fen-input');
      fenEl.value = '6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1';
      fenEl.dispatchEvent(new Event('change', { bubbles: true }));

      const titleEl = document.getElementById('ex-title-vi');
      titleEl.value = ${JSON.stringify(exTitle)};
      titleEl.dispatchEvent(new Event('input', { bubbles: true }));

      const movesEl = document.getElementById('ex-moves-input');
      movesEl.value = 'Ra8#';
      movesEl.dispatchEvent(new Event('input', { bubbles: true }));

      document.getElementById('ex-strict-line').click();
      document.querySelector('input[name="ex-goal"][value="moves"]').click();
    `);
    await cdp.waitFor('max moves input enabled', `!document.getElementById('ex-max-moves').disabled`);
    await cdp.evalJs(`
      const maxEl = document.getElementById('ex-max-moves');
      maxEl.value = '1';
      maxEl.dispatchEvent(new Event('input', { bubbles: true }));
      document.getElementById('ex-push-btn').click();
    `);
    await confirmPushDest();
    await cdp.waitFor('exercise title cleared after upload', `document.getElementById('ex-title-vi').value === ''`);

    // Verify exercise was actually pushed to ChessNTH server (without creating a new admin session yet; check via web repo tab first!)
    await cdp.evalJs(`document.querySelector('[data-nav-tab="repo"]').click();`);
    await cdp.waitFor('library shown', `document.getElementById('lib-search')`);
    // the library opens at the root: search finds the exercise in any folder
    await cdp.evalJs(`
      const s = document.getElementById('lib-search');
      s.value = ${JSON.stringify(exTitle)};
      s.dispatchEvent(new Event('input', { bubbles: true }));
    `);
    await cdp.waitFor(
      'uploaded exercise visible in Web Repo tab',
      `[...document.querySelectorAll('.lib-item')].some(r => r.innerText.includes(${JSON.stringify(exTitle)}))`,
    );

    // 4b. "Sửa" on the uploaded exercise opens it in the Studio; update its title and push the update back to web
    const updatedExTitle = `E2E Back Rank Updated ${stamp}`;
    await cdp.evalJs(`
      const row = [...document.querySelectorAll('.lib-item')].find(r => r.innerText.includes(${JSON.stringify(exTitle)}));
      row.querySelector('[data-edit-item]').click();
    `);
    await cdp.waitFor('exercise loaded in edit mode', `document.getElementById('ex-title-vi')?.value === ${JSON.stringify(exTitle)}`);
    await cdp.evalJs(`
      const titleEl = document.getElementById('ex-title-vi');
      titleEl.value = ${JSON.stringify(updatedExTitle)};
      titleEl.dispatchEvent(new Event('input', { bubbles: true }));
      document.getElementById('ex-push-btn').click();
    `);
    await confirmPushDest();
    await cdp.waitFor('update toast shown', `document.getElementById('toast-container').innerText.includes('cập nhật')`);

    // 4c. Kho: new folder, move an exercise into it (folder picker), rename, move limit, move back, delete
    const lxFolder = `E2E Kho Mate in 3 ${stamp}`;
    const lxRenamed = `E2E Kho Renamed Ex ${stamp}`;
    const libRow = name => `[...document.querySelectorAll('.lib-item')].find(r => r.innerText.includes(${JSON.stringify(name)}))`;
    const libFolder = name => `[...document.querySelectorAll('.lib-folder')].find(r => r.innerText.includes(${JSON.stringify(name)}))`;
    // E2E_SCREENSHOT_DIR=<dir> saves screenshots of the library for a visual check
    const snap = async name => {
      if (!process.env.E2E_SCREENSHOT_DIR) return;
      const shot = await cdp.send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(path.join(process.env.E2E_SCREENSHOT_DIR, `${name}.png`), Buffer.from(shot.data, 'base64'));
    };
    const setSearch = async text => {
      await cdp.evalJs(`
        const s = document.getElementById('lib-search');
        s.value = ${JSON.stringify(text)};
        s.dispatchEvent(new Event('input', { bubbles: true }));
      `);
    };
    const answerPrompt = async (label, value) => {
      await cdp.waitFor(label, `document.getElementById('modal-prompt-input')`);
      await cdp.evalJs(`
        document.getElementById('modal-prompt-input').value = ${JSON.stringify(value)};
        document.getElementById('modal-prompt-form').requestSubmit();
      `);
    };
    // "⋯" menu of an entry, then one of its items
    const pickMenu = async (rowExpr, menuSel, label) => {
      await cdp.evalJs(`${rowExpr}.querySelector(${JSON.stringify(menuSel)}).click();`);
      await cdp.waitFor(`menu item ${label}`, `[...document.querySelectorAll('.lib-menu-item')].find(b => b.innerText.includes(${JSON.stringify(label)}))`);
      await cdp.evalJs(`[...document.querySelectorAll('.lib-menu-item')].find(b => b.innerText.includes(${JSON.stringify(label)})).click();`);
    };
    const pickFolderAndConfirm = async (label, folderName) => {
      await cdp.waitFor(`${label} picker`, `document.getElementById('pd-confirm') && !document.getElementById('pd-confirm').disabled`);
      await cdp.evalJs(
        folderName === ''
          ? `document.querySelector('.pd-row [data-pick=""]').click();`
          : `[...document.querySelectorAll('.pd-row')].find(r => r.innerText.includes(${JSON.stringify(folderName)})).querySelector('[data-pick]').click();`,
      );
      await cdp.evalJs(`document.getElementById('pd-confirm').click();`);
    };

    await cdp.evalJs(`document.querySelector('[data-nav-tab="repo"]').click();`);
    await cdp.waitFor('library back', `document.getElementById('lib-new-folder')`);
    await setSearch('');
    await cdp.evalJs(`document.getElementById('lib-new-folder').click();`);
    await answerPrompt('new folder name box', lxFolder);
    await cdp.waitFor('folder card shown', libFolder(lxFolder));
    // move the exercise into the folder with "⋯" > Di chuyển...
    await setSearch(updatedExTitle);
    await cdp.waitFor('exercise found by search', libRow(updatedExTitle));
    await snap('kho-search');
    await pickMenu(libRow(updatedExTitle), '[data-item-menu]', 'Di chuyển');
    await snap('kho-move-picker');
    await pickFolderAndConfirm('move', lxFolder);
    await cdp.waitFor('moved toast', `document.getElementById('toast-container').innerText.includes('Đã chuyển')`);
    await setSearch('');
    await cdp.waitFor('folder listed again', libFolder(lxFolder));
    await cdp.evalJs(`${libFolder(lxFolder)}.querySelector('[data-go]').click();`);
    await cdp.waitFor('inside new folder', `document.querySelector('.lib-crumb.current')?.innerText.includes(${JSON.stringify(lxFolder)}) && ${libRow(updatedExTitle)}`);
    await snap('kho-folder');
    // rename (title only, the position stays)
    await pickMenu(libRow(updatedExTitle), '[data-item-menu]', 'Đổi tên');
    await answerPrompt('exercise rename box', lxRenamed);
    await cdp.waitFor('exercise renamed in library', libRow(lxRenamed));
    // a website login (separate channel) must not log the Studio app out: the app keeps working below
    const webLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'admin123' }),
    }).then(r => r.json());
    const lxServer = await fetch(`${baseUrl}/api/library`, { headers: { Authorization: `Bearer ${webLogin.token}` } }).then(r => r.json());
    const lxFolderObj = lxServer.library.folders.find(f => f.name === lxFolder);
    const lxExObj = lxServer.library.exercises.find(e => e.question?.vi === lxRenamed);
    assert.ok(lxFolderObj, 'library folder exists on the web');
    assert.equal(lxExObj?.folderId, lxFolderObj.id, 'moving put the exercise into the folder on the web');
    assert.ok(String(lxExObj?.fen).startsWith('6k1/5ppp/8/8/8/8/5PPP/R5K1 w'), 'rename keeps the position');
    // "Giới hạn số nước": "Mate in 3" pre-fills 3 and sets it on the exercises inside
    const lxOrigMax = lxExObj.maxMoves ?? null;
    const lxMaxOf = async () =>
      (await fetch(`${baseUrl}/api/library`, { headers: { Authorization: `Bearer ${webLogin.token}` } }).then(r => r.json())).library.exercises.find(
        e => e.id === lxExObj.id,
      )?.maxMoves ?? null;
    await cdp.evalJs(`document.querySelector('.lib-crumb[data-go=""]').click();`);
    await cdp.waitFor('back at the root', libFolder(lxFolder));
    await pickMenu(libFolder(lxFolder), '[data-folder-menu]', 'Giới hạn số nước');
    await cdp.waitFor('move limit dialog', `document.querySelector('#ml-form .ml-input')`);
    assert.equal(await cdp.evalJs(`return document.querySelector('#ml-form .ml-input').value;`), '3', '"Mate in 3" pre-fills 3 moves');
    assert.equal(await cdp.evalJs(`return document.querySelector('[data-ml-count="0"]').innerText;`), '1 bài');
    await snap('kho-move-limit');
    await cdp.evalJs(`document.querySelector('#ml-form').requestSubmit();`);
    await cdp.waitFor('move limit applied', `document.getElementById('toast-container').innerText.includes('Đã cập nhật giới hạn số nước')`);
    assert.equal(await lxMaxOf(), 3, 'every exercise in the folder now has a 3-move limit');
    // the toolbar button lists every folder here; only the ticked ones change: restore the old limit
    await cdp.evalJs(`document.getElementById('lib-move-limits').click();`);
    await cdp.waitFor('move limits for the folders here', `[...document.querySelectorAll('.ml-row')].some(r => r.innerText.includes(${JSON.stringify(lxFolder)}))`);
    await cdp.evalJs(`
      const rows = [...document.querySelectorAll('.ml-row')];
      rows.forEach(r => { const on = r.querySelector('[data-ml-on]'); if (on) on.checked = false; });
      const mine = rows.find(r => r.innerText.includes(${JSON.stringify(lxFolder)}));
      mine.querySelector('[data-ml-on]').checked = true;
      mine.querySelector('.ml-input').value = ${JSON.stringify(lxOrigMax ? String(lxOrigMax) : '')};
      document.querySelector('#ml-form').requestSubmit();
    `);
    for (let i = 0; i < 40 && (await lxMaxOf()) !== lxOrigMax; i += 1) await sleep(150);
    assert.equal(await lxMaxOf(), lxOrigMax, 'move limit restored');
    // rename back, move back to the root, delete the (now empty) folder
    await cdp.evalJs(`${libFolder(lxFolder)}.querySelector('[data-go]').click();`);
    await cdp.waitFor('inside folder again', libRow(lxRenamed));
    await pickMenu(libRow(lxRenamed), '[data-item-menu]', 'Đổi tên');
    await answerPrompt('exercise rename box again', updatedExTitle);
    await cdp.waitFor('exercise renamed back', libRow(updatedExTitle));
    await pickMenu(libRow(updatedExTitle), '[data-item-menu]', 'Di chuyển');
    await pickFolderAndConfirm('move back', '');
    await cdp.waitFor('folder empty again', `document.querySelector('.lib-empty') && !${libRow(updatedExTitle)}`);
    await cdp.evalJs(`document.querySelector('.lib-crumb[data-go=""]').click();`);
    await cdp.waitFor('exercise back at the root', libRow(updatedExTitle));
    await pickMenu(libFolder(lxFolder), '[data-folder-menu]', 'Xóa');
    await cdp.waitFor('delete confirm dialog', `document.querySelector('.modal-overlay .btn-danger')`);
    await cdp.evalJs(`document.querySelector('.modal-overlay .btn-danger').click();`);
    await cdp.waitFor('folder deleted', `!${libFolder(lxFolder)} && document.getElementById('toast-container').innerText.includes('Đã xóa')`);
    // Curriculum: drop a PDF from the computer (upload), rename it, delete it
    const lxDoc = `E2E Giao trinh ${stamp}`;
    await cdp.evalJs(`document.querySelector('[data-repo-sub="curriculum"]').click();`);
    await cdp.waitFor('curriculum open', `document.querySelector('.lib-h')?.innerText.toUpperCase().includes('TÀI LIỆU')`);
    await cdp.evalJs(`
      const pdf = '%PDF-1.4\\n1 0 obj<</Type/Catalog>>endobj\\ntrailer<</Root 1 0 R>>\\n%%EOF';
      const dt = new DataTransfer();
      dt.items.add(new File([pdf], 'e2e-${stamp}.pdf', { type: 'application/pdf' }));
      const target = document.querySelector('.lib-scroll');
      target.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }));
      target.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
    `);
    await cdp.waitFor('dropped PDF uploaded', libRow(`e2e-${stamp}`), 20000);
    await snap('kho-curriculum');
    await pickMenu(libRow(`e2e-${stamp}`), '[data-item-menu]', 'Đổi tên');
    await answerPrompt('document rename box', lxDoc);
    await cdp.waitFor('document renamed', libRow(lxDoc));
    const docOnWeb = (
      await fetch(`${baseUrl}/api/library`, { headers: { Authorization: `Bearer ${webLogin.token}` } }).then(r => r.json())
    ).library.documents.find(d => d.title === lxDoc);
    assert.equal(docOnWeb?.fileName, `e2e-${stamp}.pdf`, 'dropped PDF stored on the web under its new title');
    await pickMenu(libRow(lxDoc), '[data-item-menu]', 'Xóa');
    await cdp.waitFor('document delete confirm', `document.querySelector('.modal-overlay .btn-danger')`);
    await cdp.evalJs(`document.querySelector('.modal-overlay .btn-danger').click();`);
    await cdp.waitFor('document deleted', `!${libRow(lxDoc)}`);
    await cdp.evalJs(`document.querySelector('[data-repo-sub="exercises"]').click();`);

    await cdp.evalJs(`document.querySelector('[data-nav-tab="studio-exercise"]').click();`);
    await cdp.waitFor('back in exercise studio after explorer', `document.getElementById('btn-open-pgn')`);
    // "Mở từ kho web" in the Studio: pick a web exercise and edit it right here
    await cdp.evalJs(`document.getElementById('ex-open-library').click();`);
    await cdp.waitFor('exercise picker lists the web exercise', `[...document.querySelectorAll('.lp-row')].some(r => r.innerText.includes(${JSON.stringify(updatedExTitle)}))`);
    await cdp.evalJs(`
      const s = document.getElementById('lp-search');
      s.value = ${JSON.stringify(updatedExTitle)};
      s.dispatchEvent(new Event('input', { bubbles: true }));
    `);
    await snap('open-from-library');
    await cdp.evalJs(`[...document.querySelectorAll('.lp-row')].find(r => r.innerText.includes(${JSON.stringify(updatedExTitle)})).querySelector('[data-edit-ex]').click();`);
    await cdp.waitFor(
      'picked exercise loaded for editing',
      `document.getElementById('ex-title-vi')?.value === ${JSON.stringify(updatedExTitle)} && document.getElementById('ex-new-mode') && !document.querySelector('.modal-overlay')`,
    );
    await cdp.evalJs(`document.getElementById('ex-new-mode').click();`);
    await cdp.waitFor('back to a new exercise', `document.getElementById('ex-title-vi')?.value === '' && !document.getElementById('ex-new-mode')`);

    // 5. Open PGN Importer modal, parse Scholar's Mate, extract as Puzzle, enter Test-Solve mode, then create & push puzzle!
    await cdp.evalJs(`document.getElementById('btn-open-pgn').click();`);
    await cdp.waitFor('PGN modal open', `document.getElementById('pgn-textarea')`);
    // "Mở ChessBase": the picker lists the databases the scan finds; Esc closes only the picker
    await cdp.evalJs(`document.getElementById('pgn-open-cbh').click();`);
    await cdp.waitFor(
      'ChessBase picker lists the scanned database',
      `[...document.querySelectorAll('.cbp-item')].some(r => r.innerText.includes('E2E Mega') && r.innerText.includes('5')) && document.getElementById('cbp-status').innerText.includes('Đã quét xong')`,
    );
    assert.equal(await cdp.evalJs(`return document.getElementById('cbp-open').disabled;`), false, 'the found database is selected');
    await cdp.evalJs(`(document.activeElement || document.body).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));`);
    await cdp.waitFor('picker closed, PGN modal still open', `!document.querySelector('.cbp') && document.getElementById('pgn-textarea')`);
    await cdp.evalJs(`
      document.getElementById('pgn-textarea').value = '1. e4 e5 2. Bc4 Nc6 3. Qh5 Nf6 4. Qxf7# 1-0';
      document.getElementById('pgn-parse-btn').click();
    `);
    await cdp.waitFor('PGN parsed moves shown', `document.querySelector('[data-pgn-ply="6"]')`);
    await cdp.evalJs(`
      document.querySelector('[data-pgn-ply="6"]').click();
      document.getElementById('pgn-use-puzzle').click();
    `);
    await cdp.waitFor('PGN loaded into Puzzle Studio', `document.getElementById('pz-moves-input')?.value === 'g8f6 h5f7'`);
    // Switch to Test-Solve mode ("3. Chơi thử") and verify interactive test banner appears
    await cdp.evalJs(`document.querySelector('[data-board-mode="test"]').click();`);
    await cdp.waitFor('test solve banner shown', `document.querySelector('[data-board-mode="test"].active') && document.getElementById('btn-test-restart')`);
    // Switch back to setup to create our verified puzzle
    await cdp.evalJs(`document.querySelector('[data-board-mode="setup"]').click();`);
    await cdp.waitFor('back in setup mode', `document.getElementById('studio-fen-input')`);

    const puzzleMateFen = '6k1/4pppp/8/8/8/8/5PPP/R5K1 b - - 0 1';
    await cdp.evalJs(`
      const fenEl = document.getElementById('studio-fen-input');
      fenEl.value = ${JSON.stringify(puzzleMateFen)};
      fenEl.dispatchEvent(new Event('change', { bubbles: true }));

      const movesEl = document.getElementById('pz-moves-input');
      movesEl.value = 'g8f8 a1a8';
      movesEl.dispatchEvent(new Event('input', { bubbles: true }));

      document.getElementById('pz-sync-board').click();
    `);
    await cdp.waitFor('board switched to record mode', `document.querySelector('[data-board-mode="record"].active')`);
    await cdp.evalJs(`
      document.getElementById('pz-auto-themes').click();
      const ratingEl = document.getElementById('pz-rating-input');
      ratingEl.value = '1180';
      ratingEl.dispatchEvent(new Event('input', { bubbles: true }));
      document.getElementById('pz-push-btn').click();
    `);
    await cdp.waitFor('puzzle moves cleared after upload', `document.getElementById('pz-moves-input').value === ''`);
    // "Mở từ kho web" for puzzles: the pushed puzzle opens for editing
    await cdp.evalJs(`document.getElementById('pz-open-library').click();`);
    await cdp.waitFor('puzzle picker lists puzzles', `document.querySelector('.lp-row [data-edit-pz]')`);
    await cdp.evalJs(`document.querySelector('.lp-row [data-edit-pz]').click();`);
    await cdp.waitFor('picked puzzle loaded for editing', `document.getElementById('pz-new-mode') && document.getElementById('pz-moves-input').value !== '' && !document.querySelector('.modal-overlay')`);
    await cdp.evalJs(`document.getElementById('pz-new-mode').click();`);
    await cdp.waitFor('back to a new puzzle', `!document.getElementById('pz-new-mode') && document.getElementById('pz-moves-input').value === ''`);
    const toastText = await cdp.evalJs(`return document.getElementById('toast-container').innerText;`);
    const idMatch = toastText.match(/#([0-9A-Za-z]{5,8})/);
    assert.ok(idMatch, `Expected uploaded puzzle ID in toast, got: ${toastText}`);
    const createdPuzzleId = idMatch[1];

    // 5b. Test Queue & Batch Import tab (save a draft and push via Queue)
    await cdp.evalJs(`document.querySelector('[data-nav-tab="queue"]').click();`);
    await cdp.waitFor('queue panel loaded', `document.getElementById('q-batch-import')`);
    await cdp.evalJs(`document.getElementById('q-batch-import').click();`);
    await cdp.waitFor('batch import modal', `document.getElementById('batch-textarea')`);
    const batchExTitle = `Batch Queue Ex ${stamp}`;
    await cdp.evalJs(`
      const ta = document.getElementById('batch-textarea');
      ta.value = '6k1/4pppp/8/8/8/8/5PPP/R5K1 w - - 0 1 | ' + ${JSON.stringify(batchExTitle)} + ' | Ra8# | 1 | strict';
      document.getElementById('batch-confirm').click();
    `);
    await cdp.waitFor('batch item added to queue', `document.body.innerText.includes(${JSON.stringify(batchExTitle)})`);
    // "Đẩy tất cả": the destination dialog makes a new folder and the exercise goes into it
    const pushDestFolder = `E2E Push Dest ${stamp}`;
    await cdp.evalJs(`document.getElementById('q-push-all').click();`);
    await cdp.waitFor('push destination dialog', `document.getElementById('pd-confirm') && !document.getElementById('pd-confirm').disabled`);
    await cdp.evalJs(`
      const input = document.getElementById('pd-new-name');
      input.value = ${JSON.stringify(pushDestFolder)};
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    `);
    await cdp.waitFor(
      'new folder selected as destination',
      `!document.getElementById('pd-new-name').value && document.querySelector('.pd-row.selected')?.innerText.includes(${JSON.stringify(pushDestFolder)}) && document.getElementById('pd-target').innerText.includes(${JSON.stringify(pushDestFolder)})`,
    );
    await snapPd('push-destination');
    await cdp.evalJs(`document.getElementById('pd-confirm').click();`);
    await cdp.waitFor('batch item uploaded', `document.querySelector('.badge-success') && document.body.innerText.includes('1 đã đẩy')`);

    // 5c. Edit pending Exercise & Puzzle Queue drafts in Studio and push directly -> Queue drafts must be marked 'uploaded'
    const draftExOrigTitle = `Queue Draft Ex ${stamp}`;
    const draftExEditedTitle = `Queue Draft Ex DirectPush ${stamp}`;
    await cdp.evalJs(`document.getElementById('q-batch-import').click();`);
    await cdp.waitFor('batch import modal for exercise draft', `document.getElementById('batch-textarea')`);
    await cdp.evalJs(`
      const ta = document.getElementById('batch-textarea');
      ta.value = '6k1/4pppp/8/8/8/8/5PPP/R5K1 w - - 0 1 | ' + ${JSON.stringify(draftExOrigTitle)} + ' | Ra8# | 1 | strict';
      document.getElementById('batch-confirm').click();
    `);
    await cdp.waitFor(
      'exercise draft added to queue as pending',
      `document.body.innerText.includes(${JSON.stringify(draftExOrigTitle)}) && document.body.innerText.includes('1 chờ đẩy')`,
    );
    await cdp.evalJs(`
      const row = [...document.querySelectorAll('.item-row')].find(r => r.innerText.includes(${JSON.stringify(draftExOrigTitle)}));
      row.querySelector('[data-q-edit]').click();
    `);
    await cdp.waitFor('exercise draft loaded in Studio', `document.getElementById('ex-title-vi')?.value === ${JSON.stringify(draftExOrigTitle)}`);
    await cdp.evalJs(`
      const titleEl = document.getElementById('ex-title-vi');
      titleEl.value = ${JSON.stringify(draftExEditedTitle)};
      titleEl.dispatchEvent(new Event('input', { bubbles: true }));
      document.getElementById('ex-push-btn').click();
    `);
    await confirmPushDest();
    await cdp.waitFor('edited exercise draft cleared after direct push', `document.getElementById('ex-title-vi').value === ''`);

    await cdp.evalJs(`document.querySelector('[data-nav-tab="queue"]').click();`);
    await cdp.waitFor('exercise draft marked uploaded in Queue', `document.body.innerText.includes('2 đã đẩy') && document.body.innerText.includes('0 chờ đẩy')`);
    const exDraftCheck = await cdp.evalJs(`
      const rows = [...document.querySelectorAll('.item-row')];
      const row = rows.find(r => r.innerText.includes(${JSON.stringify(draftExEditedTitle)}));
      const badges = row ? [...row.querySelectorAll('.badge-success')].map(el => el.textContent.trim()) : [];
      const draftsRes = await window.hdcStudio.getDrafts();
      const persisted = (draftsRes.items || []).find(d => d.titleVi === ${JSON.stringify(draftExEditedTitle)});
      return {
        rowFound: Boolean(row),
        badges,
        hasPushBtn: Boolean(row?.querySelector('[data-q-push]')),
        pushAllDisabled: Boolean(document.getElementById('q-push-all')?.disabled),
        persistedStatus: persisted?.status || '',
        persistedRemoteId: persisted?.remoteId || '',
      };
    `);
    assert.equal(exDraftCheck.rowFound, true, 'Queue row must reflect edited exercise draft');
    assert.ok(exDraftCheck.badges.some(b => /Đã đẩy #/.test(b)), `Expected uploaded badge on exercise draft, got: ${JSON.stringify(exDraftCheck.badges)}`);
    assert.equal(exDraftCheck.hasPushBtn, false, 'Uploaded exercise draft must not expose Push button');
    assert.equal(exDraftCheck.pushAllDisabled, true, 'Upload All button must be disabled when 0 drafts are pending');
    assert.equal(exDraftCheck.persistedStatus, 'uploaded');
    assert.ok(exDraftCheck.persistedRemoteId, 'Persisted exercise draft must record remoteId');

    // Same direct-push-from-Studio verification for a Puzzle Queue draft
    await cdp.evalJs(`document.getElementById('q-batch-import').click();`);
    await cdp.waitFor('batch import modal for puzzle draft', `document.getElementById('batch-kind')`);
    await cdp.evalJs(`
      const kindSel = document.getElementById('batch-kind');
      kindSel.value = 'puzzle';
      kindSel.dispatchEvent(new Event('change', { bubbles: true }));
      const ta = document.getElementById('batch-textarea');
      ta.value = '6k1/4pppp/8/8/8/8/5PPP/R5K1 b - - 0 1 | g8f8 a1a8 | 1320 | mateIn1';
      document.getElementById('batch-confirm').click();
    `);
    await cdp.waitFor(
      'puzzle draft added to queue as pending',
      `document.body.innerText.includes('Elo 1320') && document.body.innerText.includes('1 chờ đẩy')`,
    );
    await cdp.evalJs(`
      const row = [...document.querySelectorAll('.item-row')].find(r => r.innerText.includes('Elo 1320'));
      row.querySelector('[data-q-edit]').click();
    `);
    await cdp.waitFor(
      'puzzle draft loaded in Studio',
      `document.getElementById('pz-rating-input')?.value === '1320' && document.getElementById('pz-moves-input')?.value === 'g8f8 a1a8'`,
    );
    await cdp.evalJs(`
      const ratingEl = document.getElementById('pz-rating-input');
      ratingEl.value = '1360';
      ratingEl.dispatchEvent(new Event('input', { bubbles: true }));
      document.getElementById('pz-push-btn').click();
    `);
    await cdp.waitFor('edited puzzle draft cleared after direct push', `document.getElementById('pz-moves-input').value === ''`);
    await cdp.evalJs(`document.querySelector('[data-nav-tab="queue"]').click();`);
    await cdp.waitFor('puzzle draft marked uploaded in Queue', `document.body.innerText.includes('3 đã đẩy') && document.body.innerText.includes('0 chờ đẩy')`);
    const pzDraftCheck = await cdp.evalJs(`
      const rows = [...document.querySelectorAll('.item-row')];
      const row = rows.find(r => r.innerText.includes('Elo 1360'));
      const badges = row ? [...row.querySelectorAll('.badge-success')].map(el => el.textContent.trim()) : [];
      const draftsRes = await window.hdcStudio.getDrafts();
      const persisted = (draftsRes.items || []).find(d => d.kind === 'puzzle' && Number(d.rating) === 1360);
      return {
        rowFound: Boolean(row),
        badges,
        hasPushBtn: Boolean(row?.querySelector('[data-q-push]')),
        pushAllDisabled: Boolean(document.getElementById('q-push-all')?.disabled),
        persistedStatus: persisted?.status || '',
        persistedRemoteId: persisted?.remoteId || '',
      };
    `);
    assert.equal(pzDraftCheck.rowFound, true, 'Queue row must reflect edited puzzle draft');
    assert.ok(pzDraftCheck.badges.some(b => /Đã đẩy #/.test(b)), `Expected uploaded badge on puzzle draft, got: ${JSON.stringify(pzDraftCheck.badges)}`);
    assert.equal(pzDraftCheck.hasPushBtn, false, 'Uploaded puzzle draft must not expose Push button');
    assert.equal(pzDraftCheck.pushAllDisabled, true, 'Upload All button must be disabled when 0 drafts are pending');
    assert.equal(pzDraftCheck.persistedStatus, 'uploaded');
    assert.ok(pzDraftCheck.persistedRemoteId, 'Persisted puzzle draft must record remoteId');

    // 5d. JSON-imported incomplete puzzle draft (string moves/themes + only 1 move -> 'Thiếu thông tin')
    //     must render without crashing Queue, and fixing + pushing in Studio must mark it 'uploaded' and clear the warning!
    await cdp.evalJs(`document.getElementById('q-batch-import').click();`);
    await cdp.waitFor('batch import modal for incomplete JSON puzzle', `document.getElementById('batch-textarea')`);
    await cdp.evalJs(`
      const ta = document.getElementById('batch-textarea');
      ta.value = JSON.stringify([{
        kind: 'puzzle',
        fen: '6k1/4pppp/8/8/8/8/5PPP/R5K1 b - - 0 1',
        moves: 'g8f8',
        rating: 1410,
        themes: 'mateIn1',
      }]);
      document.getElementById('batch-confirm').click();
    `);
    await cdp.waitFor(
      'incomplete JSON puzzle draft shown with warning in Queue',
      `document.body.innerText.includes('Elo 1410') && document.body.innerText.includes('Thiếu thông tin')`,
    );
    await cdp.evalJs(`
      const row = [...document.querySelectorAll('.item-row')].find(r => r.innerText.includes('Elo 1410'));
      row.querySelector('[data-q-edit]').click();
    `);
    await cdp.waitFor('incomplete puzzle draft loaded in Studio', `document.getElementById('pz-rating-input')?.value === '1410'`);
    await cdp.evalJs(`
      const movesEl = document.getElementById('pz-moves-input');
      movesEl.value = 'g8f8 a1a8';
      movesEl.dispatchEvent(new Event('input', { bubbles: true }));
      document.getElementById('pz-push-btn').click();
    `);
    await cdp.waitFor('fixed puzzle draft cleared after direct push', `document.getElementById('pz-moves-input').value === ''`);
    await cdp.evalJs(`document.querySelector('[data-nav-tab="queue"]').click();`);
    await cdp.waitFor('fixed puzzle draft marked uploaded with no incomplete badge', `document.body.innerText.includes('4 đã đẩy') && document.body.innerText.includes('0 chờ đẩy')`);
    const fixedIncompleteCheck = await cdp.evalJs(`
      const row = [...document.querySelectorAll('.item-row')].find(r => r.innerText.includes('Elo 1410'));
      return {
        rowFound: Boolean(row),
        hasWarningBadge: Boolean(row?.querySelector('.badge-warning')),
        hasUploadedBadge: [...(row?.querySelectorAll('.badge-success') || [])].some(el => /Đã đẩy #/.test(el.textContent.trim())),
      };
    `);
    assert.equal(fixedIncompleteCheck.rowFound, true);
    assert.equal(fixedIncompleteCheck.hasWarningBadge, false, 'Stale validation warning must disappear after fixing & pushing draft');
    assert.equal(fixedIncompleteCheck.hasUploadedBadge, true);

    // 5e. Editing an already-uploaded Queue exercise draft must open in edit mode (reusing remoteId as editingId)
    //     and UPDATE the existing web exercise instead of creating a duplicate!
    const draftExReEditedTitle = `Queue Draft Ex ReEdited ${stamp}`;
    await cdp.evalJs(`
      const row = [...document.querySelectorAll('.item-row')].find(r => r.innerText.includes(${JSON.stringify(draftExEditedTitle)}));
      row.querySelector('[data-q-edit]').click();
    `);
    await cdp.waitFor(
      'uploaded exercise draft opened in Studio edit mode',
      `document.getElementById('ex-title-vi')?.value === ${JSON.stringify(draftExEditedTitle)} && document.getElementById('ex-push-btn')?.textContent?.includes('Cập nhật')`,
    );
    await cdp.evalJs(`
      const titleEl = document.getElementById('ex-title-vi');
      titleEl.value = ${JSON.stringify(draftExReEditedTitle)};
      titleEl.dispatchEvent(new Event('input', { bubbles: true }));
      document.getElementById('ex-push-btn').click();
    `);
    await confirmPushDest();
    await cdp.waitFor('re-edited draft updated on web', `document.getElementById('toast-container').innerText.includes('cập nhật')`);
    await cdp.evalJs(`document.querySelector('[data-nav-tab="queue"]').click();`);
    await cdp.waitFor('re-edited draft title synced in Queue', `document.body.innerText.includes(${JSON.stringify(draftExReEditedTitle)})`);

    // 6. Logout returns to Admin Login screen
    await cdp.evalJs(`document.getElementById('btn-logout').click();`);
    await cdp.waitFor('returned to login screen', `document.getElementById('admin-login-form')`);

    // 7. Verify ALL uploaded items (Edited Studio Exercise, Batch Queue Exercise, and Studio Puzzle) exist in ChessNTH backend!
    const verifyLogin = await fetch(`${baseUrl}/api/auth/admin-login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'admin123' }),
    });
    const { token } = await verifyLogin.json();
    const libRes = await fetch(`${baseUrl}/api/library`, { headers: { Authorization: `Bearer ${token}` } });
    const libData = await libRes.json();
    const uploadedEx = libData.library.exercises.find(e => e.question?.vi === updatedExTitle);
    assert.ok(uploadedEx, 'Updated exercise created via Electron GUI must exist in ChessNTH /api/library');
    assert.equal(uploadedEx.maxMoves, 1);
    assert.equal(uploadedEx.strictLine, true);
    assert.deepEqual(uploadedEx.acceptedMoves, ['a1a8']);

    const uploadedBatchEx = libData.library.exercises.find(e => e.question?.vi === batchExTitle);
    const pushDestObj = libData.library.folders.find(f => f.name === pushDestFolder && f.section === 'exercises');
    assert.ok(pushDestObj, 'folder made in the push dialog exists on the web');
    assert.equal(uploadedBatchEx?.folderId, pushDestObj.id, '"Đẩy tất cả" put the exercise into the chosen folder');
    assert.ok(uploadedBatchEx, 'Exercise pushed via Batch Upload Queue must exist in ChessNTH /api/library');

    const uploadedDirectDraftEx = libData.library.exercises.find(e => e.id === exDraftCheck.persistedRemoteId);
    assert.ok(uploadedDirectDraftEx, 'Queue exercise draft edited & pushed directly from Studio must exist in ChessNTH /api/library');
    assert.equal(uploadedDirectDraftEx.question?.vi, draftExReEditedTitle, 'Re-editing an uploaded Queue draft must update the same remote exercise');
    const duplicateDirectDraftEx = libData.library.exercises.filter(e => e.question?.vi === draftExEditedTitle || e.question?.vi === draftExReEditedTitle);
    assert.equal(duplicateDirectDraftEx.length, 1, 'Re-editing an uploaded Queue draft must not create a duplicate on the web server');

    const pzRes = await fetch(`${baseUrl}/api/library/puzzles/${encodeURIComponent(createdPuzzleId)}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(pzRes.status, 200, 'Puzzle created via Electron GUI must be retrievable by ID');
    const pzData = await pzRes.json();
    assert.equal(pzData.puzzle.rating, 1180);
    assert.equal(pzData.puzzle.fen, puzzleMateFen);
    assert.ok(pzData.puzzle.themes.includes('mateIn1'), `Expected auto-suggested mateIn1 theme, got ${JSON.stringify(pzData.puzzle.themes)}`);

    const directDraftPzRes = await fetch(`${baseUrl}/api/library/puzzles/${encodeURIComponent(pzDraftCheck.persistedRemoteId)}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(directDraftPzRes.status, 200, 'Queue puzzle draft edited & pushed directly from Studio must be retrievable by ID');
    const directDraftPzData = await directDraftPzRes.json();
    assert.equal(directDraftPzData.puzzle.rating, 1360);

    assert.deepEqual(cdp.getExceptions(), [], 'Renderer must have zero uncaught exceptions');
  } finally {
    try {
      cdp?.close();
    } catch {}
    try {
      process.kill(-electronProc.pid, 'SIGKILL');
    } catch {
      try {
        electronProc.kill('SIGKILL');
      } catch {}
    }
    try {
      webProc.kill('SIGKILL');
    } catch {}
    fs.rmSync(tmpDataDir, { recursive: true, force: true });
    fs.rmSync(cbScanDir, { recursive: true, force: true });
  }
});

test('Real Electron E2E (deep interactions): pointer board setup, promo Escape recovery, SAN puzzle live preview, teacher owner sync, learn protection, restart restore & 401 eviction', async () => {
  const { baseUrl, proc: webProc } = await startChessNthServer();
  const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hdc-studio-e2e-deep-'));
  const appTarget = process.env.HDC_TEST_APP_PATH || '.';

  // Prepare a teacher account with a dedicated folder in ChessNTH
  const stamp = Date.now() % 100000;
  const regT = await (
    await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: `teach${stamp}`,
        email: `teach${stamp}@example.com`,
        password: 'password123',
        confirmPassword: 'password123',
        fullName: 'Giáo viên E2E',
      }),
    })
  ).json();
  const seedAdmin = await (
    await fetch(`${baseUrl}/api/auth/admin-login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'admin123' }),
    })
  ).json();
  await fetch(`${baseUrl}/api/users/${encodeURIComponent(regT.user.id)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${seedAdmin.token}` },
    body: JSON.stringify({ role: 'teacher' }),
  });
  await fetch(`${baseUrl}/api/library/folders?owner=${encodeURIComponent(regT.user.id)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${seedAdmin.token}` },
    body: JSON.stringify({ name: `Kho GV ${stamp}`, section: 'exercises', parentId: '' }),
  });

  async function launchElectron() {
    const cdpPort = await getFreePort();
    const proc = spawn(
      'xvfb-run',
      ['-a', ELECTRON_BIN, appTarget, '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', `--remote-debugging-port=${cdpPort}`],
      {
        cwd: APP_ROOT,
        detached: true,
        env: {
          ...process.env,
          HDC_STUDIO_DATA_DIR: tmpDataDir,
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
    let ws = '';
    for (let i = 0; i < 100; i++) {
      try {
        const res = await fetch(`http://127.0.0.1:${cdpPort}/json/list`);
        if (res.ok) {
          const list = await res.json();
          const page = list.find(t => t.type === 'page' && String(t.url || '').startsWith('app://'));
          if (page?.webSocketDebuggerUrl) {
            ws = page.webSocketDebuggerUrl;
            break;
          }
        }
      } catch {}
      await sleep(150);
    }
    assert.ok(ws, `Electron did not expose CDP target. Logs:\n${logs}`);
    const cdp = await connectCdp(ws);
    return {
      proc,
      cdp,
      kill: () => {
        try {
          cdp.close();
        } catch {}
        try {
          process.kill(-proc.pid, 'SIGKILL');
        } catch {
          try {
            proc.kill('SIGKILL');
          } catch {}
        }
      },
    };
  }

  let run1 = null;
  let run2 = null;
  try {
    run1 = await launchElectron();
    const { cdp } = run1;
    await cdp.waitFor('login form', `document.getElementById('admin-login-form')`);

    // 1. Login with rememberSession checked
    await cdp.evalJs(`
      document.getElementById('login-server').value = ${JSON.stringify(baseUrl)};
      document.getElementById('login-username').value = 'admin';
      document.getElementById('login-password').value = 'admin123';
      document.getElementById('login-remember').checked = true;
      document.getElementById('btn-login-submit').click();
    `);
    await cdp.waitFor(
      'workspace and teacher owner loaded',
      `document.querySelector('#studio-cg-board cg-board') && document.querySelector('#ex-owner-select option[value=${JSON.stringify(regT.user.id)}]')`,
    );

    // 2. Interactive pointer Setup tests: palette drag -> stamp -> toggle off -> right-click erase -> drag off-board
    await cdp.evalJs(`document.getElementById('btn-preset-clear').click();`);
    await sleep(120);
    const geom = await cdp.evalJs(`
      const btn = document.querySelector('.palette-btn[data-piece-color="white"][data-piece-role="queen"]');
      const br = document.querySelector('#studio-cg-board cg-board').getBoundingClientRect();
      const pr = btn.getBoundingClientRect();
      const sqW = br.width / 8, sqH = br.height / 8;
      return {
        palette: { x: pr.left + pr.width / 2, y: pr.top + pr.height / 2 },
        e4: { x: br.left + 4.5 * sqW, y: br.top + 4.5 * sqH },
        d4: { x: br.left + 3.5 * sqW, y: br.top + 4.5 * sqH },
        offBoard: { x: br.left - 30, y: br.top + 10 },
      };
    `);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: geom.palette.x, y: geom.palette.y, button: 'left', clickCount: 1 });
    await sleep(30);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: geom.e4.x, y: geom.e4.y, button: 'left', buttons: 1 });
    await sleep(30);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: geom.e4.x, y: geom.e4.y, button: 'left', clickCount: 1 });
    await sleep(120);
    assert.equal(await cdp.evalJs(`return document.getElementById('studio-fen-input').value;`), '8/8/8/8/4Q3/8/8/8 w - - 0 1');

    // Stamp second queen on d4
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: geom.d4.x, y: geom.d4.y, button: 'left', clickCount: 1 });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: geom.d4.x, y: geom.d4.y, button: 'left', clickCount: 1 });
    await sleep(120);
    assert.equal(await cdp.evalJs(`return document.getElementById('studio-fen-input').value;`), '8/8/8/8/3QQ3/8/8/8 w - - 0 1');

    // Toggle brush OFF by clicking active palette button
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: geom.palette.x, y: geom.palette.y, button: 'left', clickCount: 1 });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: geom.palette.x, y: geom.palette.y, button: 'left', clickCount: 1 });
    await sleep(120);
    assert.equal(await cdp.evalJs(`return Boolean(document.querySelector('.palette-btn.active'));`), false);

    // Right-click e4 to erase
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: geom.e4.x, y: geom.e4.y, button: 'right', clickCount: 1 });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: geom.e4.x, y: geom.e4.y, button: 'right', clickCount: 1 });
    await sleep(120);
    assert.equal(await cdp.evalJs(`return document.getElementById('studio-fen-input').value;`), '8/8/8/8/3Q4/8/8/8 w - - 0 1');

    // Drag d4 off board to delete
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: geom.d4.x, y: geom.d4.y, button: 'left', clickCount: 1 });
    await sleep(30);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: geom.offBoard.x, y: geom.offBoard.y, button: 'left', buttons: 1 });
    await sleep(30);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: geom.offBoard.x, y: geom.offBoard.y, button: 'left', clickCount: 1 });
    await sleep(120);
    assert.equal(await cdp.evalJs(`return document.getElementById('studio-fen-input').value;`), '8/8/8/8/8/8/8/8 w - - 0 1');

    // 3. Promotion modal Escape recovery + subsequent successful underpromotion recording
    await cdp.evalJs(`
      const fenEl = document.getElementById('studio-fen-input');
      fenEl.value = '6k1/4P3/8/8/8/8/8/4K3 w - - 0 1';
      fenEl.dispatchEvent(new Event('change', { bubbles: true }));
      document.querySelector('[data-board-mode="record"]').click();
    `);
    await cdp.waitFor('record mode', `document.querySelector('[data-board-mode="record"].active')`);
    const promoGeom = await cdp.evalJs(`
      const br = document.querySelector('#studio-cg-board cg-board').getBoundingClientRect();
      const sqW = br.width / 8, sqH = br.height / 8;
      return {
        e7: { x: br.left + 4.5 * sqW, y: br.top + 1.5 * sqH },
        e8: { x: br.left + 4.5 * sqW, y: br.top + 0.5 * sqH },
      };
    `);
    // Drag e7->e8 then press Escape: pawn must snap back to e7 and board remains playable
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: promoGeom.e7.x, y: promoGeom.e7.y, button: 'left', clickCount: 1 });
    await sleep(30);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: promoGeom.e8.x, y: promoGeom.e8.y, button: 'left', buttons: 1 });
    await sleep(30);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: promoGeom.e8.x, y: promoGeom.e8.y, button: 'left', clickCount: 1 });
    await cdp.waitFor('promo modal open', `document.querySelector('.promo-grid')`);
    await cdp.evalJs(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));`);
    await sleep(150);
    assert.equal(await cdp.evalJs(`return Boolean(document.querySelector('.modal-overlay'));`), false);
    assert.equal(await cdp.evalJs(`return document.querySelectorAll('.move-chip').length;`), 0);
    // Drag e7->e8 again and pick Knight -> must record e7e8n!
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: promoGeom.e7.x, y: promoGeom.e7.y, button: 'left', clickCount: 1 });
    await sleep(30);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: promoGeom.e8.x, y: promoGeom.e8.y, button: 'left', buttons: 1 });
    await sleep(30);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: promoGeom.e8.x, y: promoGeom.e8.y, button: 'left', clickCount: 1 });
    await cdp.waitFor('promo modal reopened', `document.querySelector('[data-promo="knight"]')`);
    await cdp.evalJs(`document.querySelector('[data-promo="knight"]').click();`);
    await cdp.waitFor('knight promotion recorded', `document.querySelector('.move-chip[title="e7e8n"]')`);

    // 4. Right-click erasing the promoting pawn in Setup clears the now-illegal recorded move
    await cdp.evalJs(`document.querySelector('[data-board-mode="setup"]').click();`);
    await cdp.waitFor('setup mode', `document.getElementById('studio-fen-input')`);
    const setupE7 = await cdp.evalJs(`
      const br = document.querySelector('#studio-cg-board cg-board').getBoundingClientRect();
      const sqW = br.width / 8, sqH = br.height / 8;
      return { x: br.left + 4.5 * sqW, y: br.top + 1.5 * sqH };
    `);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: setupE7.x, y: setupE7.y, button: 'right', clickCount: 1 });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: setupE7.x, y: setupE7.y, button: 'right', clickCount: 1 });
    await sleep(150);
    assert.equal(await cdp.evalJs(`return document.getElementById('ex-moves-input').value;`), '');

    // 5. Puzzle Studio live SAN input + Auto-Suggest Themes + Test-Solve alternative checkmate
    await cdp.evalJs(`document.querySelector('[data-nav-tab="studio-puzzle"]').click();`);
    await cdp.waitFor('puzzle studio', `document.getElementById('pz-moves-input')`);
    // Position with two mate-in-1 moves for White after Black plays Kf8: Ra8# and Rb8#
    await cdp.evalJs(`
      const fenEl = document.getElementById('studio-fen-input');
      fenEl.value = '6k1/4pppp/8/8/8/8/1R3PPP/R5K1 b - - 0 1';
      fenEl.dispatchEvent(new Event('change', { bubbles: true }));
      const mEl = document.getElementById('pz-moves-input');
      mEl.value = '1... Kf8 2. Ra8#';
      mEl.dispatchEvent(new Event('input', { bubbles: true }));
    `);
    await cdp.waitFor('live SAN badge updated', `document.getElementById('pz-badge-opp')?.textContent.includes('Vf8') && document.getElementById('pz-moves-hint')?.textContent.includes('Hợp lệ')`);
    await cdp.evalJs(`document.getElementById('pz-auto-themes').click();`);
    await cdp.waitFor('auto themes applied from SAN', `document.getElementById('pz-selected-themes').innerText.includes('Chiếu hết trong 1 nước')`);
    await cdp.evalJs(`document.getElementById('pz-sync-board').click();`);
    await cdp.waitFor('synced to record', `document.querySelector('[data-board-mode="record"].active')`);
    await cdp.evalJs(`document.querySelector('[data-board-mode="test"]').click();`);
    await cdp.waitFor('test mode active', `document.getElementById('btn-test-restart')`);
    // Play alternative mate Rb8# (b2->b8) in Test mode (White is at bottom, solver is White)
    const mateGeom = await cdp.evalJs(`
      const br = document.querySelector('#studio-cg-board cg-board').getBoundingClientRect();
      const sqW = br.width / 8, sqH = br.height / 8;
      return {
        b2: { x: br.left + 1.5 * sqW, y: br.top + 6.5 * sqH },
        b8: { x: br.left + 1.5 * sqW, y: br.top + 0.5 * sqH },
      };
    `);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: mateGeom.b2.x, y: mateGeom.b2.y, button: 'left', clickCount: 1 });
    await sleep(30);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: mateGeom.b8.x, y: mateGeom.b8.y, button: 'left', buttons: 1 });
    await sleep(30);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: mateGeom.b8.x, y: mateGeom.b8.y, button: 'left', clickCount: 1 });
    await cdp.waitFor('alternative checkmate accepted', `document.querySelector('.banner-success')?.textContent.includes('Xb8#')`);

    // 6. Teacher library owner stays synchronized between Exercise Studio & Web Repo, AND learn exercises have no Edit button
    await cdp.evalJs(`document.querySelector('[data-nav-tab="studio-exercise"]').click();`);
    await cdp.waitFor('back in exercise studio', `document.getElementById('ex-owner-select')`);
    await cdp.evalJs(`
      const sel = document.getElementById('ex-owner-select');
      sel.value = ${JSON.stringify(regT.user.id)};
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    `);
    await cdp.waitFor('teacher folder visible in studio', `document.getElementById('ex-folder-select').innerText.includes(${JSON.stringify(`Kho GV ${stamp}`)})`);
    await cdp.evalJs(`document.querySelector('[data-nav-tab="repo"]').click();`);
    await cdp.waitFor('repo tab synced to teacher owner', `document.getElementById('lib-owner')?.value === ${JSON.stringify(regT.user.id)} && document.body.innerText.includes(${JSON.stringify(`Kho GV ${stamp}`)})`);

    // Switch back to Admin shared library and check "Học cờ bằng cách chơi" learn exercise protection
    await cdp.evalJs(`
      const sel = document.getElementById('lib-owner');
      sel.value = '';
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    `);
    await cdp.waitFor('admin library loaded with learn folder', `document.body.innerText.includes('Học cờ bằng cách chơi')`);
    await cdp.evalJs(`
      const search = document.getElementById('lib-search');
      search.value = 'libe_lichess_learn_';
      search.dispatchEvent(new Event('input', { bubbles: true }));
    `);
    await cdp.waitFor('learn exercise row shown', `[...document.querySelectorAll('.lib-item')].some(r => r.innerText.includes('Học cờ'))`);
    const learnHasEditBtn = await cdp.evalJs(`
      const row = [...document.querySelectorAll('.lib-item')].find(r => r.innerText.includes('Học cờ'));
      return Boolean(row.querySelector('[data-edit-item]') || row.querySelector('[data-item-menu]'));
    `);
    assert.equal(learnHasEditBtn, false, 'Learn exercises must NOT expose Edit in Studio / Rename');

    assert.deepEqual(cdp.getExceptions(), [], 'First Electron run must have zero uncaught exceptions');

    // 7. Kill Electron & restart against the SAME dataDir -> session auto-restores straight to workspace!
    run1.kill();
    run1 = null;
    await sleep(300);

    run2 = await launchElectron();
    await run2.cdp.waitFor('session auto-restored after restart', `document.querySelector('#studio-cg-board cg-board') && document.getElementById('btn-logout')`, 15000);

    // 8. Concurrent login 401 eviction mid-session -> external admin login kicks out desktop session cleanly
    await fetch(`${baseUrl}/api/auth/admin-login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'admin123' }),
    });
    await run2.cdp.evalJs(`document.querySelector('[data-nav-tab="repo"]').click();`);
    await run2.cdp.waitFor('repo tab in restored session', `document.getElementById('lib-refresh')`);
    await run2.cdp.evalJs(`document.getElementById('lib-refresh').click();`);
    await run2.cdp.waitFor('evicted to login screen on 401', `document.getElementById('admin-login-form') && document.getElementById('login-error')`);
    const evictText = await run2.cdp.evalJs(`return document.getElementById('login-error').textContent.trim();`);
    assert.ok(evictText.length > 0, 'Eviction error banner must be displayed');
    assert.deepEqual(run2.cdp.getExceptions(), [], 'Second Electron run must have zero uncaught exceptions');
  } finally {
    run1?.kill();
    run2?.kill();
    try {
      webProc.kill('SIGKILL');
    } catch {}
    fs.rmSync(tmpDataDir, { recursive: true, force: true });
  }
});

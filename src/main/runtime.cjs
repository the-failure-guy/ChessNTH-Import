'use strict';

/**
 * HuuDuyChess Studio main runtime module.
 * Loaded either from the bundled app or from a verified GitHub commit update overlay.
 */
const fs = require('node:fs');
const path = require('node:path');
const { app, BrowserWindow, Menu, dialog, ipcMain, nativeImage, protocol, safeStorage, shell } = require('electron');

const MAX_OPEN_TEXT_BYTES = 20 * 1024 * 1024;
const MAX_CHESSBASE_FILE_BYTES = 1024 * 1024 * 1024;
// The web server reads JSON bodies up to 25 MB: a base64 file of 18 MB fits
const MAX_UPLOAD_DOCUMENT_BYTES = 18 * 1024 * 1024;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

function handleIpc(channel, listener) {
  try {
    ipcMain.removeHandler(channel);
  } catch {}
  ipcMain.handle(channel, listener);
}

async function startRuntime({
  bundledRoot,
  activeRoot,
  dataDir,
  isOverlay = false,
  currentBuild = null,
  bundledBuild = null,
  rollbackNotice = null,
  confirmBootSuccess = null,
} = {}) {
  const APP_ROOT = activeRoot || path.resolve(__dirname, '..', '..');

  let mainWindow = null;
  let api = null;
  let storage = null;
  let updater = null;
  let bootConfirmed = false;

  // Active in-memory admin session
  let activeSession = {
    serverUrl: '',
    token: '',
    user: null,
    expiresAt: null,
  };

  function clearActiveSession(clearDisk = true) {
    activeSession = { serverUrl: '', token: '', user: null, expiresAt: null };
    if (clearDisk && storage) storage.clearSession();
  }

  function serializeError(err) {
    return {
      ok: false,
      error: err?.message || 'Unexpected error',
      status: Number(err?.status) || 0,
      code: String(err?.code || ''),
      superseded: Boolean(err?.superseded),
    };
  }

  function requireActiveAdminSession(lang = 'vi') {
    if (!activeSession.token || !activeSession.serverUrl || activeSession.user?.role !== 'admin') {
      const err = new Error(
        lang === 'en'
          ? 'Please log in with an Administrator account.'
          : 'Vui lòng đăng nhập bằng tài khoản Quản trị viên (Admin).',
      );
      err.status = 401;
      err.code = 'auth_required';
      throw err;
    }
    return activeSession;
  }

  async function runIpc(handler) {
    try {
      const data = await handler();
      return { ok: true, ...data };
    } catch (err) {
      if (err?.status === 401) {
        clearActiveSession(true);
      }
      return serializeError(err);
    }
  }

  function pushUpdateState(state) {
    if (mainWindow && !mainWindow.isDestroyed() && mainWindow.webContents && !mainWindow.webContents.isDestroyed()) {
      try {
        mainWindow.webContents.send('updater:status', state);
      } catch {}
    }
  }

  function registerAppProtocol() {
    try {
      protocol.unhandle('app');
    } catch {}
    protocol.handle('app', async req => {
      let relPath;
      try {
        const url = new URL(req.url);
        relPath = decodeURIComponent(url.pathname || '/');
      } catch {
        return new Response('Bad Request', { status: 400 });
      }
      if (relPath === '/' || relPath === '') relPath = '/src/renderer/index.html';
      const resolved = path.resolve(APP_ROOT, relPath.replace(/^\/+/, ''));
      const normalizedRoot = APP_ROOT.endsWith(path.sep) ? APP_ROOT : APP_ROOT + path.sep;
      if (resolved !== APP_ROOT && !resolved.startsWith(normalizedRoot)) {
        return new Response('Forbidden', { status: 403 });
      }
      try {
        const content = await fs.promises.readFile(resolved);
        const ext = path.extname(resolved).toLowerCase();
        return new Response(content, {
          status: 200,
          headers: {
            'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
            'Cache-Control': 'no-store',
          },
        });
      } catch {
        return new Response('Not Found', { status: 404 });
      }
    });
  }

  function registerIpcHandlers() {
    handleIpc('app:get-init-state', () =>
      runIpc(async () => {
        const config = storage.getConfig();
        const saved = storage.getSession();
        return {
          version: currentBuild?.version || app.getVersion(),
          platform: process.platform,
          config,
          hasSavedSession: Boolean(saved?.token && saved?.serverUrl),
          buildInfo: currentBuild,
          updateState: updater ? updater.getPublicState() : null,
        };
      }),
    );

    handleIpc('app:renderer-ready', () =>
      runIpc(async () => {
        if (!bootConfirmed) {
          bootConfirmed = true;
          if (typeof confirmBootSuccess === 'function') {
            confirmBootSuccess();
          }
        }
        return { confirmed: true };
      }),
    );

    handleIpc('app:save-config', (_event, patch) =>
      runIpc(async () => {
        const config = storage.saveConfig(patch);
        return { config };
      }),
    );

    /* --- GitHub Auto-Updater --- */
    handleIpc('updater:get-state', () =>
      runIpc(async () => ({ updateState: updater.getPublicState() })),
    );

    handleIpc('updater:check', (_event, args) =>
      runIpc(async () => {
        const { lang = 'vi' } = args || {};
        const updateState = await updater.checkForUpdates({ background: false, lang });
        return { updateState };
      }),
    );

    handleIpc('updater:download-and-apply', (_event, args) =>
      runIpc(async () => {
        const { lang = 'vi', preferredStrategy = '' } = args || {};
        const updateState = await updater.downloadAndApplyUpdate({ background: false, lang, preferredStrategy });
        return { updateState };
      }),
    );

    handleIpc('updater:restart-to-apply', (_event, args) =>
      runIpc(async () => {
        const { lang = 'vi' } = args || {};
        return updater.restartToApply({ lang });
      }),
    );

    handleIpc('updater:rollback', () =>
      runIpc(async () => ({ updateState: updater.rollbackToBundled() })),
    );

    handleIpc('updater:save-settings', (_event, args) =>
      runIpc(async () => {
        const updateState = updater.saveSettings(args || {});
        return { updateState, config: storage.getConfig() };
      }),
    );

    handleIpc('updater:clear-token', () =>
      runIpc(async () => ({ updateState: updater.clearToken() })),
    );

    /* --- Auth (Admin-only) --- */
    handleIpc('auth:ping', (_event, args) =>
      runIpc(async () => {
        const { serverUrl, lang } = args || {};
        const res = await api.pingServer(serverUrl, lang);
        return res;
      }),
    );

    handleIpc('auth:login', (_event, args) =>
      runIpc(async () => {
        const { serverUrl, username, password, rememberSession, lang } = args || {};
        const result = await api.adminLogin({ serverUrl, username, password, lang });
        activeSession = {
          serverUrl: result.serverUrl,
          token: result.token,
          user: result.user,
          expiresAt: result.expiresAt,
        };
        const config = storage.saveConfig({
          serverUrl: result.serverUrl,
          rememberSession: rememberSession !== false,
        });
        if (rememberSession !== false) {
          storage.saveSession({
            serverUrl: result.serverUrl,
            token: result.token,
            username: result.user.username,
            expiresAt: result.expiresAt,
          });
        } else {
          storage.clearSession();
        }
        return {
          user: result.user,
          serverUrl: result.serverUrl,
          hadActiveSession: result.hadActiveSession,
          message: result.message,
          config,
        };
      }),
    );

    handleIpc('auth:restore', (_event, args) =>
      runIpc(async () => {
        const { lang } = args || {};
        const saved = storage.getSession();
        if (!saved) return { authenticated: false };
        const check = await api.verifyAdminSession({
          serverUrl: saved.serverUrl,
          token: saved.token,
          lang,
        });
        if (!check.authenticated) {
          clearActiveSession(true);
          return {
            authenticated: false,
            expired: Boolean(check.expired),
            superseded: Boolean(check.superseded),
            adminOnlyRejected: Boolean(check.adminOnlyRejected),
            error: check.error || null,
          };
        }
        activeSession = {
          serverUrl: check.serverUrl,
          token: check.token,
          user: check.user,
          expiresAt: check.expiresAt,
        };
        storage.saveSession({
          serverUrl: check.serverUrl,
          token: check.token,
          username: check.user.username,
          expiresAt: check.expiresAt,
        });
        return {
          authenticated: true,
          serverUrl: check.serverUrl,
          user: check.user,
        };
      }),
    );

    handleIpc('auth:logout', (_event, args) =>
      runIpc(async () => {
        const { lang } = args || {};
        const prev = { ...activeSession };
        clearActiveSession(true);
        if (prev.serverUrl && prev.token) {
          await api.logout({ serverUrl: prev.serverUrl, token: prev.token, lang });
        }
        return { loggedOut: true };
      }),
    );

    /* --- Exercise library --- */
    handleIpc('library:get', (_event, { owner = '', lang = 'vi' }) =>
      runIpc(async () => {
        const sess = requireActiveAdminSession(lang);
        const data = await api.getLibrary({ serverUrl: sess.serverUrl, token: sess.token, owner, lang });
        return { library: data.library, owner: data.owner };
      }),
    );

    handleIpc('library:owners', (_event, { lang = 'vi' }) =>
      runIpc(async () => {
        const sess = requireActiveAdminSession(lang);
        const data = await api.getLibraryOwners({ serverUrl: sess.serverUrl, token: sess.token, lang });
        return { owners: data.owners || [] };
      }),
    );

    handleIpc('library:folder-create', (_event, { owner = '', name, parentId = '', section = 'exercises', lang = 'vi' }) =>
      runIpc(async () => {
        const sess = requireActiveAdminSession(lang);
        const data = await api.createLibraryFolder({
          serverUrl: sess.serverUrl,
          token: sess.token,
          owner,
          name,
          parentId,
          section,
          lang,
        });
        return { folder: data.folder, library: data.library, owner: data.owner };
      }),
    );

    handleIpc('library:folder-update', (_event, { owner = '', folderId, name, parentId, lang = 'vi' }) =>
      runIpc(async () => {
        const sess = requireActiveAdminSession(lang);
        const data = await api.updateLibraryFolder({
          serverUrl: sess.serverUrl,
          token: sess.token,
          owner,
          folderId,
          name,
          parentId,
          lang,
        });
        return { folder: data.folder, library: data.library, owner: data.owner };
      }),
    );

    handleIpc('library:folder-delete', (_event, { owner = '', folderId, lang = 'vi' }) =>
      runIpc(async () => {
        const sess = requireActiveAdminSession(lang);
        const data = await api.deleteLibraryFolder({
          serverUrl: sess.serverUrl,
          token: sess.token,
          owner,
          folderId,
          lang,
        });
        return { library: data.library, owner: data.owner };
      }),
    );

    handleIpc('library:exercise-create', (_event, { owner = '', payload, lang = 'vi' }) =>
      runIpc(async () => {
        const sess = requireActiveAdminSession(lang);
        const data = await api.createLibraryExercise({
          serverUrl: sess.serverUrl,
          token: sess.token,
          owner,
          payload,
          lang,
        });
        return { exercise: data.exercise, library: data.library, owner: data.owner };
      }),
    );

    handleIpc('library:exercise-update', (_event, { owner = '', exerciseId, payload, lang = 'vi' }) =>
      runIpc(async () => {
        const sess = requireActiveAdminSession(lang);
        const data = await api.updateLibraryExercise({
          serverUrl: sess.serverUrl,
          token: sess.token,
          owner,
          exerciseId,
          payload,
          lang,
        });
        return { exercise: data.exercise, library: data.library, owner: data.owner };
      }),
    );

    handleIpc('library:exercise-delete', (_event, { owner = '', exerciseId, lang = 'vi' }) =>
      runIpc(async () => {
        const sess = requireActiveAdminSession(lang);
        const data = await api.deleteLibraryExercise({
          serverUrl: sess.serverUrl,
          token: sess.token,
          owner,
          exerciseId,
          lang,
        });
        return { library: data.library, owner: data.owner };
      }),
    );

    /* --- Library explorer: rename, bulk move/delete, curriculum documents --- */
    handleIpc('library:exercise-rename', (_event, { owner = '', exerciseId, questionVi, questionEn = '', lang = 'vi' }) =>
      runIpc(async () => {
        const sess = requireActiveAdminSession(lang);
        const data = await api.renameLibraryExercise({
          serverUrl: sess.serverUrl,
          token: sess.token,
          owner,
          exerciseId,
          questionVi,
          questionEn,
          lang,
        });
        return { exercise: data.exercise, library: data.library, owner: data.owner };
      }),
    );

    handleIpc('library:bulk', (_event, { owner = '', action, section, folderIds, itemIds, targetFolderId = '', lang = 'vi' }) =>
      runIpc(async () => {
        const sess = requireActiveAdminSession(lang);
        const data = await api.bulkLibraryChange({
          serverUrl: sess.serverUrl,
          token: sess.token,
          owner,
          action,
          section,
          folderIds,
          itemIds,
          targetFolderId,
          lang,
        });
        return { library: data.library, owner: data.owner, deleted: data.deleted, moved: data.moved };
      }),
    );

    // Move limit for a whole exercises folder (e.g. "Mate in 3" -> 3); empty maxMoves clears it
    handleIpc('library:folder-max-moves', (_event, { owner = '', folderId, maxMoves = null, includeSubfolders = true, lang = 'vi' }) =>
      runIpc(async () => {
        const sess = requireActiveAdminSession(lang);
        const data = await api.setLibraryFolderMaxMoves({
          serverUrl: sess.serverUrl,
          token: sess.token,
          owner,
          folderId: String(folderId || ''),
          maxMoves,
          includeSubfolders,
          lang,
        });
        return { library: data.library, owner: data.owner, updated: data.updated, maxMoves: data.maxMoves ?? null };
      }),
    );

    // Uploads Word / PDF files: `files` ([{ fileName, contentBase64 }], e.g. dropped in the explorer),
    // or, without them, the files picked in an open dialog
    handleIpc('library:document-upload', (_event, { owner = '', folderId = '', files, title, lang = 'vi' }) =>
      runIpc(async () => {
        const sess = requireActiveAdminSession(lang);
        let list = Array.isArray(files) ? files : null;
        if (!list) {
          const picked = await dialog.showOpenDialog(mainWindow, {
            title: title || 'Upload documents',
            properties: ['openFile', 'multiSelections'],
            filters: [
              { name: 'Word / PDF', extensions: ['pdf', 'docx', 'doc'] },
              { name: 'All Files', extensions: ['*'] },
            ],
          });
          if (picked.canceled || !picked.filePaths.length) return { canceled: true };
          list = [];
          for (const filePath of picked.filePaths) {
            const stat = await fs.promises.stat(filePath);
            if (stat.size > MAX_UPLOAD_DOCUMENT_BYTES) {
              throw new Error(
                lang === 'en'
                  ? `${path.basename(filePath)} is too large (maximum 18 MB).`
                  : `File ${path.basename(filePath)} quá lớn (tối đa 18 MB).`,
              );
            }
            list.push({ fileName: path.basename(filePath), contentBase64: (await fs.promises.readFile(filePath)).toString('base64') });
          }
        }
        let data = null;
        const uploaded = [];
        for (const file of list) {
          if (Buffer.byteLength(String(file?.contentBase64 || ''), 'base64') > MAX_UPLOAD_DOCUMENT_BYTES) {
            throw new Error(
              lang === 'en' ? `${file.fileName} is too large (maximum 18 MB).` : `File ${file.fileName} quá lớn (tối đa 18 MB).`,
            );
          }
          data = await api.uploadLibraryDocument({
            serverUrl: sess.serverUrl,
            token: sess.token,
            owner,
            folderId,
            fileName: String(file.fileName || ''),
            contentBase64: String(file.contentBase64 || ''),
            lang,
          });
          uploaded.push(data.document);
        }
        return { canceled: false, uploaded, library: data?.library, owner: data?.owner };
      }),
    );

    handleIpc('library:document-update', (_event, { owner = '', documentId, title, folderId, lang = 'vi' }) =>
      runIpc(async () => {
        const sess = requireActiveAdminSession(lang);
        const data = await api.updateLibraryDocument({
          serverUrl: sess.serverUrl,
          token: sess.token,
          owner,
          documentId,
          title,
          folderId,
          lang,
        });
        return { document: data.document, library: data.library, owner: data.owner };
      }),
    );

    handleIpc('library:document-delete', (_event, { owner = '', documentId, lang = 'vi' }) =>
      runIpc(async () => {
        const sess = requireActiveAdminSession(lang);
        const data = await api.deleteLibraryDocument({ serverUrl: sess.serverUrl, token: sess.token, owner, documentId, lang });
        return { library: data.library, owner: data.owner };
      }),
    );

    // Opens a document with the computer's default app (downloaded to a temp folder),
    // or with saveAs, saves it where the user picks
    handleIpc('library:document-open', (_event, { owner = '', documentId, fileName = '', saveAs = false, lang = 'vi' }) =>
      runIpc(async () => {
        const sess = requireActiveAdminSession(lang);
        const safeName = path.basename(String(fileName || 'document.pdf')).replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_') || 'document.pdf';
        // the library only holds Word / PDF: never hand anything else to the system's default app
        if (!/\.(pdf|docx?)$/i.test(safeName)) {
          throw new Error(lang === 'en' ? 'Only Word / PDF documents can be opened.' : 'Chỉ mở được tài liệu Word / PDF.');
        }
        let target;
        if (saveAs) {
          const result = await dialog.showSaveDialog(mainWindow, { defaultPath: safeName });
          if (result.canceled || !result.filePath) return { canceled: true };
          target = result.filePath;
        } else {
          const dir = path.join(app.getPath('temp'), 'huuduychess-studio-docs', String(documentId).replace(/[^\w-]/g, '_'));
          await fs.promises.mkdir(dir, { recursive: true });
          target = path.join(dir, safeName);
        }
        const bytes = await api.downloadLibraryDocument({ serverUrl: sess.serverUrl, token: sess.token, owner, documentId, lang });
        await fs.promises.writeFile(target, bytes);
        if (!saveAs) {
          const openErr = await shell.openPath(target);
          if (openErr) throw new Error(openErr);
        }
        return { canceled: false, fileName: path.basename(target) };
      }),
    );

    /* --- Puzzle library --- */
    handleIpc('puzzles:overview', (_event, { lang = 'vi' }) =>
      runIpc(async () => {
        const sess = requireActiveAdminSession(lang);
        const data = await api.getPuzzlesOverview({ serverUrl: sess.serverUrl, token: sess.token, lang });
        return { overview: data };
      }),
    );

    handleIpc('puzzles:list', (_event, { theme = '', after = '', limit = 30, lang = 'vi' }) =>
      runIpc(async () => {
        const sess = requireActiveAdminSession(lang);
        const data = await api.listLibraryPuzzles({
          serverUrl: sess.serverUrl,
          token: sess.token,
          theme,
          after,
          limit,
          lang,
        });
        return data;
      }),
    );

    handleIpc('puzzles:get', (_event, { puzzleId, lang = 'vi' }) =>
      runIpc(async () => {
        const sess = requireActiveAdminSession(lang);
        const data = await api.getLibraryPuzzle({ serverUrl: sess.serverUrl, token: sess.token, puzzleId, lang });
        return data;
      }),
    );

    handleIpc('puzzles:create', (_event, { payload, lang = 'vi' }) =>
      runIpc(async () => {
        const sess = requireActiveAdminSession(lang);
        const data = await api.createLibraryPuzzle({ serverUrl: sess.serverUrl, token: sess.token, payload, lang });
        return data;
      }),
    );

    handleIpc('puzzles:update', (_event, { puzzleId, payload, lang = 'vi' }) =>
      runIpc(async () => {
        const sess = requireActiveAdminSession(lang);
        const data = await api.updateLibraryPuzzle({
          serverUrl: sess.serverUrl,
          token: sess.token,
          puzzleId,
          payload,
          lang,
        });
        return data;
      }),
    );

    handleIpc('puzzles:delete', (_event, { puzzleId, lang = 'vi' }) =>
      runIpc(async () => {
        const sess = requireActiveAdminSession(lang);
        const data = await api.deleteLibraryPuzzle({ serverUrl: sess.serverUrl, token: sess.token, puzzleId, lang });
        return data;
      }),
    );

    /* --- Admin Stockfish hints --- */
    handleIpc('engine:hints', (_event, { fen, sideToMove, lang = 'vi' }) =>
      runIpc(async () => {
        const sess = requireActiveAdminSession(lang);
        const data = await api.getEngineHints({ serverUrl: sess.serverUrl, token: sess.token, fen, sideToMove, lang });
        return data;
      }),
    );

    /* --- Local drafts & file dialogs --- */
    handleIpc('drafts:get', () =>
      runIpc(async () => ({ items: storage.getDrafts() })),
    );

    handleIpc('drafts:save', (_event, items) =>
      runIpc(async () => ({ items: storage.saveDrafts(items) })),
    );

    handleIpc('dialog:open-text', (_event, args) =>
      runIpc(async () => {
        const { title, filters } = args || {};
        const result = await dialog.showOpenDialog(mainWindow, {
          title: title || 'Open file',
          properties: ['openFile'],
          filters: Array.isArray(filters)
            ? filters
            : [
                { name: 'Chess & Data Files', extensions: ['pgn', 'txt', 'csv', 'json', 'fen'] },
                { name: 'All Files', extensions: ['*'] },
              ],
        });
        if (result.canceled || !result.filePaths.length) return { canceled: true };
        const filePath = result.filePaths[0];
        const stat = await fs.promises.stat(filePath);
        if (stat.size > MAX_OPEN_TEXT_BYTES) {
          throw new Error('File is too large (maximum supported size is 20 MB).');
        }
        const raw = await fs.promises.readFile(filePath, 'utf8');
        const content = raw.replace(/^\uFEFF/, '');
        return { canceled: false, fileName: path.basename(filePath), content };
      }),
    );

    /* --- ChessBase databases (.cbh + .cbg + .cbp + .cbt) --- */
    // The database last opened, so the renderer can read further pages or switch the text encoding
    let chessBasePath = '';

    // Scan of every drive for databases: results are cached in chessbase-index.json, so the
    // picker shows the last list at once while a fresh scan runs; progress goes to the renderer
    const chessBaseIndexPath = path.join(dataDir, 'chessbase-index.json');
    let chessBaseScan = null; // { controller, promise }

    function readChessBaseIndex() {
      try {
        const saved = JSON.parse(fs.readFileSync(chessBaseIndexPath, 'utf8'));
        return {
          scannedAt: saved.scannedAt || null,
          items: Array.isArray(saved.items) ? saved.items : [],
          recent: Array.isArray(saved.recent) ? saved.recent : [],
        };
      } catch {
        return { scannedAt: null, items: [], recent: [] };
      }
    }

    function writeChessBaseIndex(next) {
      try {
        const tmp = `${chessBaseIndexPath}.${process.pid}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify(next));
        fs.renameSync(tmp, chessBaseIndexPath);
      } catch {}
    }

    function rememberRecentChessBase(cbhPath) {
      const index = readChessBaseIndex();
      index.recent = [cbhPath, ...index.recent.filter(p => p !== cbhPath)].slice(0, 10);
      writeChessBaseIndex(index);
    }

    function sendScanEvent(payload) {
      if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed()) {
        try {
          mainWindow.webContents.send('chessbase:scan-event', payload);
        } catch {}
      }
    }

    async function startChessBaseScan() {
      if (chessBaseScan) return;
      const { scanForChessBase, defaultScanRoots } = await import('./chessbaseScanner.mjs');
      const controller = new AbortController();
      // HDC_CHESSBASE_SCAN_ROOTS (folders joined by the path delimiter) limits the scan, for tests
      const envRoots = String(process.env.HDC_CHESSBASE_SCAN_ROOTS || '')
        .split(path.delimiter)
        .filter(Boolean);
      const roots = envRoots.length ? envRoots : defaultScanRoots();
      sendScanEvent({ type: 'start', roots });
      const promise = scanForChessBase({
        roots,
        signal: controller.signal,
        onFound: item => sendScanEvent({ type: 'found', item }),
        onProgress: progress => sendScanEvent({ type: 'progress', ...progress }),
      })
        .then(result => {
          const index = readChessBaseIndex();
          const scannedAt = new Date().toISOString();
          // a stopped scan only adds what it found; a full one replaces the list
          const items = result.canceled
            ? [...new Map([...index.items, ...result.items].map(item => [item.path, item])).values()]
            : result.items;
          writeChessBaseIndex({ ...index, scannedAt: result.canceled ? index.scannedAt : scannedAt, items });
          sendScanEvent({ type: 'done', canceled: result.canceled, scannedDirs: result.scannedDirs, items, scannedAt });
        })
        .catch(err => sendScanEvent({ type: 'done', error: err?.message || String(err), items: readChessBaseIndex().items }))
        .finally(() => {
          chessBaseScan = null;
        });
      chessBaseScan = { controller, promise };
    }

    // Returns the cached list at once and starts a scan (unless one is running)
    handleIpc('chessbase:scan', (_event, { start = true } = {}) =>
      runIpc(async () => {
        const index = readChessBaseIndex();
        // a list saved by an older version: classify what ChessBase itself would not list
        const { chessBaseHiddenReason } = await import('./chessbaseScanner.mjs');
        index.items = index.items.map(item =>
          item.hidden === undefined ? { ...item, hidden: chessBaseHiddenReason(item, process.platform, path.parse(String(item.path || '')).root) } : item,
        );
        if (start) await startChessBaseScan();
        return { ...index, scanning: Boolean(chessBaseScan) };
      }),
    );

    handleIpc('chessbase:scan-cancel', () =>
      runIpc(async () => {
        chessBaseScan?.controller.abort();
        return {};
      }),
    );

    async function readChessBaseFiles(cbhPath, lang) {
      const dir = path.dirname(cbhPath);
      const stem = path.basename(cbhPath, path.extname(cbhPath));
      const entries = await fs.promises.readdir(dir);
      // companion files share the name; match the extension case-insensitively (Windows databases copied to Linux)
      const find = ext =>
        entries.find(name => name.toLowerCase() === `${stem}.${ext}`.toLowerCase()) ||
        entries.find(name => name.toLowerCase().startsWith(stem.toLowerCase() + '.') && name.toLowerCase().endsWith(`.${ext}`));
      const read = async ext => {
        const name = find(ext);
        if (!name) return null;
        const full = path.join(dir, name);
        const stat = await fs.promises.stat(full);
        if (stat.size > MAX_CHESSBASE_FILE_BYTES) {
          throw new Error(
            lang === 'en'
              ? `${name} is too large (maximum ${Math.round(MAX_CHESSBASE_FILE_BYTES / 1048576)} MB).`
              : `File ${name} quá lớn (tối đa ${Math.round(MAX_CHESSBASE_FILE_BYTES / 1048576)} MB).`,
          );
        }
        return new Uint8Array(await fs.promises.readFile(full));
      };
      const files = { cbh: await read('cbh'), cbg: await read('cbg'), cbp: await read('cbp'), cbt: await read('cbt') };
      if (!files.cbh || !files.cbg) {
        throw new Error(
          lang === 'en'
            ? `A ChessBase database needs both ${stem}.cbh and ${stem}.cbg in the same folder.`
            : `Database ChessBase cần cả 2 file ${stem}.cbh và ${stem}.cbg trong cùng thư mục.`,
        );
      }
      return { files, name: stem };
    }

    handleIpc('chessbase:open', (_event, args) =>
      runIpc(async () => {
        const { title, lang = 'vi', encoding, start = 1, limit = 5000, reuse = false, filePath = '' } = args || {};
        let cbhPath = reuse ? chessBasePath : '';
        // a database picked from the scanned list
        if (!cbhPath && filePath) {
          cbhPath = String(filePath);
          const ext = path.extname(cbhPath).toLowerCase();
          if (ext === '.cbv' || ext === '.cbz') {
            throw new Error(
              lang === 'en'
                ? 'This is a compressed ChessBase archive (.cbv/.cbz). Unpack it in ChessBase first (File > Archive > Unpack), then open the .cbh file.'
                : 'Đây là file nén ChessBase (.cbv/.cbz). Hãy giải nén trong ChessBase trước (File > Archive > Unpack) rồi mở file .cbh.',
            );
          }
          if (!path.isAbsolute(cbhPath) || ext !== '.cbh') {
            throw new Error(lang === 'en' ? 'Please choose a ChessBase .cbh file.' : 'Vui lòng chọn file ChessBase .cbh.');
          }
          if (!fs.existsSync(cbhPath)) {
            throw new Error(
              lang === 'en'
                ? `${cbhPath} no longer exists (moved or deleted). Scan again to refresh the list.`
                : `Không còn file ${cbhPath} (đã chuyển hoặc xóa). Hãy quét lại để cập nhật danh sách.`,
            );
          }
        }
        if (!cbhPath) {
          const result = await dialog.showOpenDialog(mainWindow, {
            title: title || 'Open ChessBase database',
            properties: ['openFile'],
            filters: [
              { name: 'ChessBase (.cbh)', extensions: ['cbh', 'CBH'] },
              { name: 'All Files', extensions: ['*'] },
            ],
          });
          if (result.canceled || !result.filePaths.length) return { canceled: true };
          cbhPath = result.filePaths[0];
          const ext = path.extname(cbhPath).toLowerCase();
          if (ext === '.cbv' || ext === '.cbz') {
            throw new Error(
              lang === 'en'
                ? 'This is a compressed ChessBase archive (.cbv/.cbz). Unpack it in ChessBase first (File > Archive > Unpack), then open the .cbh file.'
                : 'Đây là file nén ChessBase (.cbv/.cbz). Hãy giải nén trong ChessBase trước (File > Archive > Unpack) rồi mở file .cbh.',
            );
          }
          if (!['.cbh', '.cbg', '.cbp', '.cbt', '.cba'].includes(ext)) {
            throw new Error(lang === 'en' ? 'Please choose a ChessBase .cbh file.' : 'Vui lòng chọn file ChessBase .cbh.');
          }
        }
        const { files, name } = await readChessBaseFiles(cbhPath, lang);
        const { readChessBaseDatabase } = await import('../shared/chessbase.mjs');
        const res = readChessBaseDatabase(files, { encoding, start, limit });
        if (chessBasePath !== cbhPath) rememberRecentChessBase(cbhPath);
        chessBasePath = cbhPath;
        return {
          filePath: cbhPath,
          canceled: false,
          fileName: `${name}.cbh`,
          total: res.total,
          count: res.games.length,
          start,
          nextStart: res.nextStart,
          skipped: res.skipped,
          pgn: res.pgn,
          games: res.games.map(g => ({
            number: g.number,
            headers: g.headers,
            startFen: g.startFen,
            mainLine: g.mainLine,
            mainLineSan: g.mainLineSan,
            warning: g.warning,
          })),
        };
      }),
    );

    handleIpc('dialog:save-text', (_event, args) =>
      runIpc(async () => {
        const { title, defaultPath, content, filters } = args || {};
        const result = await dialog.showSaveDialog(mainWindow, {
          title: title || 'Save file',
          defaultPath: defaultPath || 'huuduychess-drafts.json',
          filters: Array.isArray(filters)
            ? filters
            : [
                { name: 'JSON', extensions: ['json'] },
                { name: 'All Files', extensions: ['*'] },
              ],
        });
        if (result.canceled || !result.filePath) return { canceled: true };
        await fs.promises.writeFile(result.filePath, String(content || ''), 'utf8');
        return { canceled: false, fileName: path.basename(result.filePath) };
      }),
    );
  }

  function loadWindowIcon() {
    try {
      const pngPath = path.join(APP_ROOT, 'assets', 'icon.png');
      if (fs.existsSync(pngPath)) {
        const img = nativeImage.createFromBuffer(fs.readFileSync(pngPath));
        if (!img.isEmpty()) return img;
      }
    } catch {}
    return undefined;
  }

  function createWindow() {
    mainWindow = new BrowserWindow({
      width: 1380,
      height: 880,
      minWidth: 1040,
      minHeight: 700,
      title: 'HuuDuyChess Studio — Admin',
      icon: loadWindowIcon(),
      backgroundColor: '#0a1f44',
      show: false,
      webPreferences: {
        preload: path.join(APP_ROOT, 'src', 'main', 'preload.cjs'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        devTools: process.argv.includes('--dev') || process.env.HDC_DEV === '1',
      },
    });

    if (!process.argv.includes('--dev') && process.env.HDC_DEV !== '1') {
      Menu.setApplicationMenu(null);
    }

    mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    mainWindow.webContents.on('will-navigate', (event, targetUrl) => {
      if (!targetUrl.startsWith('app://')) {
        event.preventDefault();
      }
    });

    mainWindow.once('ready-to-show', () => {
      mainWindow.show();
    });

    mainWindow.on('closed', () => {
      mainWindow = null;
    });

    mainWindow.loadURL('app://studio/src/renderer/index.html');
  }

  api = await import('./apiClient.mjs');
  const { createStorage } = await import('./storage.mjs');
  const { createUpdater } = await import('./updater.mjs');

  storage = createStorage(dataDir, {
    safeStorage,
    defaultGithubRepo: currentBuild?.repository || bundledBuild?.repository || '',
    defaultGithubBranch: currentBuild?.branch || bundledBuild?.branch || 'main',
  });

  const portableExePath = String(process.env.PORTABLE_EXECUTABLE_FILE || '').trim();
  const appImagePath = String(process.env.APPIMAGE || '').trim();

  updater = createUpdater({
    bundledRoot: bundledRoot || APP_ROOT,
    activeRoot: APP_ROOT,
    dataDir,
    storage,
    currentBuild,
    bundledBuild,
    isOverlay,
    rollbackNotice,
    isPackaged: app.isPackaged,
    platform: process.platform,
    portableExePath,
    execPath: process.execPath,
    relaunchApp: () => {
      try {
        app.releaseSingleInstanceLock();
      } catch {}
      if (portableExePath) {
        app.relaunch({ execPath: portableExePath, args: [] });
      } else if (appImagePath) {
        app.relaunch({ execPath: appImagePath, args: [] });
      } else {
        app.relaunch();
      }
    },
    exitApp: code => {
      try {
        app.releaseSingleInstanceLock();
      } catch {}
      app.exit(code);
    },
    onStateChange: pushUpdateState,
  });

  registerAppProtocol();
  registerIpcHandlers();
  createWindow();
  updater.startAutoPolling();

  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });

  app.on('before-quit', () => {
    if (updater) updater.stopAutoPolling();
  });
}

module.exports = { startRuntime };

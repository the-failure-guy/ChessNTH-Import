'use strict';

/**
 * HuuDuyChess Studio main runtime module.
 * Loaded either from the bundled app or from a verified GitHub commit update overlay.
 */
const fs = require('node:fs');
const path = require('node:path');
const { app, BrowserWindow, Menu, dialog, ipcMain, nativeImage, protocol, safeStorage } = require('electron');

const MAX_OPEN_TEXT_BYTES = 20 * 1024 * 1024;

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

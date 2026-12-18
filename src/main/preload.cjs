'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('hdcStudio', {
  // App & settings
  getInitState: () => ipcRenderer.invoke('app:get-init-state'),
  confirmRendererReady: () => ipcRenderer.invoke('app:renderer-ready'),
  saveConfig: patch => ipcRenderer.invoke('app:save-config', patch),

  // GitHub commit auto-updater
  getUpdateState: () => ipcRenderer.invoke('updater:get-state'),
  checkForUpdates: lang => ipcRenderer.invoke('updater:check', { lang }),
  downloadAndApplyUpdate: opts => ipcRenderer.invoke('updater:download-and-apply', opts || {}),
  restartToApplyUpdate: lang => ipcRenderer.invoke('updater:restart-to-apply', { lang }),
  rollbackUpdate: () => ipcRenderer.invoke('updater:rollback'),
  saveUpdateSettings: payload => ipcRenderer.invoke('updater:save-settings', payload || {}),
  clearGithubToken: () => ipcRenderer.invoke('updater:clear-token'),
  onUpdateStatus: callback => {
    if (typeof callback !== 'function') return () => {};
    const handler = (_event, state) => callback(state);
    ipcRenderer.on('updater:status', handler);
    return () => ipcRenderer.removeListener('updater:status', handler);
  },

  // Auth (Admin-only)
  pingServer: (serverUrl, lang) => ipcRenderer.invoke('auth:ping', { serverUrl, lang }),
  login: payload => ipcRenderer.invoke('auth:login', payload),
  restoreSession: lang => ipcRenderer.invoke('auth:restore', { lang }),
  logout: lang => ipcRenderer.invoke('auth:logout', { lang }),

  // Exercise library
  getLibrary: opts => ipcRenderer.invoke('library:get', opts || {}),
  getLibraryOwners: opts => ipcRenderer.invoke('library:owners', opts || {}),
  createFolder: payload => ipcRenderer.invoke('library:folder-create', payload),
  updateFolder: payload => ipcRenderer.invoke('library:folder-update', payload),
  deleteFolder: payload => ipcRenderer.invoke('library:folder-delete', payload),
  createExercise: payload => ipcRenderer.invoke('library:exercise-create', payload),
  updateExercise: payload => ipcRenderer.invoke('library:exercise-update', payload),
  deleteExercise: payload => ipcRenderer.invoke('library:exercise-delete', payload),
  renameExercise: payload => ipcRenderer.invoke('library:exercise-rename', payload),
  bulkLibraryChange: payload => ipcRenderer.invoke('library:bulk', payload),
  setFolderMaxMoves: payload => ipcRenderer.invoke('library:folder-max-moves', payload),
  uploadDocuments: payload => ipcRenderer.invoke('library:document-upload', payload),
  updateDocument: payload => ipcRenderer.invoke('library:document-update', payload),
  deleteDocument: payload => ipcRenderer.invoke('library:document-delete', payload),
  openDocument: payload => ipcRenderer.invoke('library:document-open', payload),

  // Puzzle library
  getPuzzlesOverview: opts => ipcRenderer.invoke('puzzles:overview', opts || {}),
  listPuzzles: opts => ipcRenderer.invoke('puzzles:list', opts || {}),
  getPuzzle: opts => ipcRenderer.invoke('puzzles:get', opts || {}),
  createPuzzle: payload => ipcRenderer.invoke('puzzles:create', payload),
  updatePuzzle: payload => ipcRenderer.invoke('puzzles:update', payload),
  deletePuzzle: payload => ipcRenderer.invoke('puzzles:delete', payload),

  // Admin Stockfish hints
  getEngineHints: payload => ipcRenderer.invoke('engine:hints', payload),

  // Local drafts & native files
  getDrafts: () => ipcRenderer.invoke('drafts:get'),
  saveDrafts: items => ipcRenderer.invoke('drafts:save', items),
  openTextFile: opts => ipcRenderer.invoke('dialog:open-text', opts || {}),
  // ChessBase database (.cbh): { reuse, start, limit, encoding } -> games + PGN
  openChessBase: opts => ipcRenderer.invoke('chessbase:open', opts || {}),
  scanChessBase: opts => ipcRenderer.invoke('chessbase:scan', opts || {}),
  cancelChessBaseScan: () => ipcRenderer.invoke('chessbase:scan-cancel'),
  onChessBaseScan: callback => {
    if (typeof callback !== 'function') return () => {};
    const handler = (_event, payload) => callback(payload);
    ipcRenderer.on('chessbase:scan-event', handler);
    return () => ipcRenderer.removeListener('chessbase:scan-event', handler);
  },
  saveTextFile: opts => ipcRenderer.invoke('dialog:save-text', opts || {}),

  // Lecture videos from curriculum documents
  lecture: {
    loadDocument: opts => ipcRenderer.invoke('lecture:load-document', opts || {}),
    buildScript: opts => ipcRenderer.invoke('lecture:build-script', opts || {}),
    cancelScript: () => ipcRenderer.invoke('lecture:cancel-script'),
    onScriptProgress: callback => {
      if (typeof callback !== 'function') return () => {};
      const handler = (_event, payload) => callback(payload);
      ipcRenderer.on('lecture:script-progress', handler);
      return () => ipcRenderer.removeListener('lecture:script-progress', handler);
    },
    aiStatus: () => ipcRenderer.invoke('lecture:ai-status'),
    saveAiKey: opts => ipcRenderer.invoke('lecture:ai-save-key', opts || {}),
    clearAiKey: () => ipcRenderer.invoke('lecture:ai-clear-key'),
    speech: opts => ipcRenderer.invoke('lecture:tts', opts || {}),
    outputDir: () => ipcRenderer.invoke('lecture:output-dir'),
    chooseOutputDir: opts => ipcRenderer.invoke('lecture:choose-output-dir', opts || {}),
    videoBegin: opts => ipcRenderer.invoke('lecture:video-begin', opts || {}),
    videoChunk: opts => ipcRenderer.invoke('lecture:video-chunk', opts || {}),
    videoFinish: opts => ipcRenderer.invoke('lecture:video-finish', opts || {}),
    videoAbort: opts => ipcRenderer.invoke('lecture:video-abort', opts || {}),
    reveal: opts => ipcRenderer.invoke('lecture:reveal', opts || {}),
    setRecording: on => ipcRenderer.invoke('lecture:recording', { on: Boolean(on) }),
  },
});

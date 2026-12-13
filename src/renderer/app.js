/**
 * HuuDuyChess Studio (Windows Admin Desktop App) — Main Renderer Controller.
 */
import { INITIAL_FEN, parseMoveText, parsePuzzleMovesLine } from '../shared/chessLogic.mjs';
import { getLang, getNotation, setLang, setNotation, tr } from '../shared/i18n.mjs';
import { createBoardStudio } from './boardEditor.js';
import { createExercisePanel } from './exercisePanel.js';
import { pickExerciseFromLibrary, pickPuzzleFromLibrary } from './libraryPicker.js';
import { createPuzzlePanel } from './puzzlePanel.js';
import { createQueuePanel } from './queuePanel.js';
import { createRepoBrowser } from './repoBrowser.js';
import { ICONS, escapeHtml, showToast } from './uiUtils.js';
import { createUpdateModalController } from './updateModal.js';

const rootEl = document.getElementById('app-root');

const appState = {
  initializing: true,
  config: {
    serverUrl: 'http://localhost:3000',
    recentServers: ['http://localhost:3000'],
    lang: 'vi',
    theme: 'light',
    boardTheme: 'blue',
    rememberSession: true,
  },
  session: null, // { user, serverUrl }
  loginError: '',
  loginNotice: '',
  pingStatus: null, // { ok, text }
  activeTab: 'studio-exercise', // 'studio-exercise' | 'studio-puzzle' | 'queue' | 'repo'
  library: { folders: [], documents: [], exercises: [] },
  libraryOwner: '',
  owners: [],
  drafts: [],
  updateState: null,
  updateBannerDismissedSha: '',
  rollbackBannerDismissed: false,
  autoRestartCancelledSha: '',
  autoRestartTargetSha: '',
  autoRestartSecondsLeft: 0,
  autoRestartTimer: null,
  loginSubmitting: false,
  studioSnapshots: {
    exercise: { startFen: INITIAL_FEN, recordedMoves: [], boardMode: 'setup', viewIndex: 0, orientation: null },
    puzzle: { startFen: INITIAL_FEN, recordedMoves: [], boardMode: 'setup', viewIndex: 0, orientation: null },
  },
};

function cancelAutoRestartCountdown(markCancelledSha = '') {
  if (appState.autoRestartTimer) {
    clearInterval(appState.autoRestartTimer);
    appState.autoRestartTimer = null;
  }
  appState.autoRestartSecondsLeft = 0;
  appState.autoRestartTargetSha = '';
  if (markCancelledSha) {
    appState.autoRestartCancelledSha = markCancelledSha;
  }
}

function getUpdateBtnDescriptor(st) {
  const status = st?.status || 'idle';
  const cur = st?.currentBuild || {};
  const remoteSha = st?.remoteCommit?.shortSha || '';
  const stagedSha = st?.stagedUpdate?.shortSha || '';

  if (status === 'checking') {
    return { cls: 'upd-pill-busy', icon: ICONS.refresh, label: tr('Đang kiểm tra...', 'Checking...') };
  }
  if (status === 'downloading') {
    const pct = st?.progress?.percent;
    return {
      cls: 'upd-pill-busy',
      icon: ICONS.download,
      label: pct !== null && pct !== undefined ? tr(`Đang tải ${pct}%`, `Downloading ${pct}%`) : tr('Đang tải...', 'Downloading...'),
    };
  }
  if (status === 'extracting') {
    return { cls: 'upd-pill-busy', icon: ICONS.refresh, label: tr('Đang cài...', 'Applying...') };
  }
  if (status === 'ready') {
    return {
      cls: 'upd-pill-ready',
      icon: ICONS.check,
      label: tr(`Khởi động lại (${stagedSha || 'mới'})`, `Restart (${stagedSha || 'new'})`),
    };
  }
  if (status === 'available') {
    return {
      cls: 'upd-pill-available',
      icon: ICONS.download,
      label: tr(`Cập nhật ${remoteSha}`, `Update ${remoteSha}`),
    };
  }
  if (status === 'building') {
    return { cls: 'upd-pill-available', icon: ICONS.gitCommit, label: tr('Đang build .exe', 'Building .exe') };
  }
  const verLabel = cur.shortSha ? `v${cur.version || '1.0.0'} · ${cur.shortSha}` : `v${cur.version || '1.0.0'}`;
  return { cls: '', icon: ICONS.gitCommit, label: verLabel };
}

function renderUpdateBannerHtml(st) {
  if (!st) return '';
  const isReady = st.status === 'ready' && st.stagedUpdate;
  if (isReady) {
    const shaKey = st.stagedUpdate.commitSha || st.stagedUpdate.kind || 'ready';
    if (appState.updateBannerDismissedSha !== shaKey) {
      const isRollback = st.stagedUpdate.kind === 'rollback';
      const countdownNote =
        appState.autoRestartSecondsLeft > 0
          ? tr(
              ` Tự động khởi động lại sau ${appState.autoRestartSecondsLeft}s...`,
              ` Auto-restarting in ${appState.autoRestartSecondsLeft}s...`,
            )
          : '';
      const text = isRollback
        ? tr(
            'Đã chuẩn bị quay về bản gốc cài đặt. Khởi động lại ứng dụng để áp dụng.',
            'Rollback to bundled version is ready. Restart the app to apply.',
          )
        : tr(
            `Đã tải xong bản cập nhật mới từ commit ${st.stagedUpdate.shortSha || ''}${st.stagedUpdate.commitMessage ? ` ("${st.stagedUpdate.commitMessage}")` : ''}.${countdownNote}`,
            `Downloaded update from commit ${st.stagedUpdate.shortSha || ''}${st.stagedUpdate.commitMessage ? ` ("${st.stagedUpdate.commitMessage}")` : ''}.${countdownNote}`,
          );
      return `
        <div class="update-banner update-banner-ready" id="update-ready-banner">
          <div class="update-banner-text">${ICONS.check} <span>${escapeHtml(text)}</span></div>
          <div class="update-banner-actions">
            <button type="button" class="btn btn-xs btn-success" id="btn-banner-restart">
              ${escapeHtml(tr('Khởi động lại ngay', 'Restart Now'))}
            </button>
            <button type="button" class="btn btn-xs btn-outline" id="btn-banner-later">
              ${escapeHtml(appState.autoRestartSecondsLeft > 0 ? tr('Hủy đếm ngược', 'Cancel') : tr('Để sau', 'Later'))}
            </button>
          </div>
        </div>
      `;
    }
  }

  if (st.rollbackNotice && !appState.rollbackBannerDismissed) {
    return `
      <div class="update-banner update-banner-warning" id="update-rollback-banner">
        <div class="update-banner-text">
          <span>${escapeHtml(
            tr(
              `Đã tự động quay về phiên bản an toàn vì commit ${st.rollbackNotice.fromShortSha || ''} gặp lỗi khi khởi động.`,
              `Automatically rolled back to a safe version because commit ${st.rollbackNotice.fromShortSha || ''} failed on startup.`,
            ),
          )}</span>
        </div>
        <div class="update-banner-actions">
          <button type="button" class="btn btn-xs btn-outline" id="btn-banner-dismiss-rollback">
            ${escapeHtml(tr('Đã hiểu', 'Dismiss'))}
          </button>
        </div>
      </div>
    `;
  }

  return '';
}

function syncUpdateChrome() {
  const st = appState.updateState;
  const desc = getUpdateBtnDescriptor(st);

  for (const id of ['btn-app-update', 'login-update-btn']) {
    const btn = document.getElementById(id);
    if (!btn) continue;
    btn.classList.remove('upd-pill-busy', 'upd-pill-ready', 'upd-pill-available');
    if (desc.cls) btn.classList.add(desc.cls);
    btn.innerHTML = `${desc.icon} <span>${escapeHtml(desc.label)}</span>`;
  }

  const slot = document.getElementById('update-banner-slot');
  if (slot) {
    slot.innerHTML = renderUpdateBannerHtml(st);
    slot.querySelector('#btn-banner-restart')?.addEventListener('click', async () => {
      cancelAutoRestartCountdown(st?.stagedUpdate?.commitSha || '');
      syncUpdateChrome();
      try {
        const res = await window.hdcStudio.restartToApplyUpdate(getLang());
        if (!res?.ok) {
          showToast(
            res?.error || tr('Không thể khởi động lại ứng dụng để áp dụng bản cập nhật.', 'Failed to restart the app to apply the update.'),
            'danger',
          );
        }
      } catch (err) {
        showToast(
          err?.message || tr('Không thể khởi động lại ứng dụng để áp dụng bản cập nhật.', 'Failed to restart the app to apply the update.'),
          'danger',
        );
      }
    });
    slot.querySelector('#btn-banner-later')?.addEventListener('click', () => {
      const shaKey = st?.stagedUpdate?.commitSha || st?.stagedUpdate?.kind || 'ready';
      if (appState.autoRestartSecondsLeft > 0) {
        cancelAutoRestartCountdown(shaKey);
        syncUpdateChrome();
      } else {
        appState.updateBannerDismissedSha = shaKey;
        syncUpdateChrome();
      }
    });
    slot.querySelector('#btn-banner-dismiss-rollback')?.addEventListener('click', () => {
      appState.rollbackBannerDismissed = true;
      syncUpdateChrome();
    });
  }

  if (updateModal.isOpen()) {
    updateModal.refresh();
  }
}

function isLoginFormInUse() {
  if (appState.loginSubmitting) return true;
  const userEl = document.getElementById('login-username');
  const passEl = document.getElementById('login-password');
  return Boolean((userEl && userEl.value.trim()) || (passEl && passEl.value));
}

function maybeScheduleLoginAutoRestart(st) {
  if (!st || appState.initializing || appState.session || updateModal.isOpen() || isLoginFormInUse()) {
    if (appState.autoRestartTimer) {
      cancelAutoRestartCountdown();
    }
    return;
  }
  const canAutoRestart =
    st.status === 'ready' &&
    st.autoTriggered &&
    st.stagedUpdate?.kind === 'commit-bundle' &&
    st.stagedUpdate?.commitSha &&
    appState.autoRestartCancelledSha !== st.stagedUpdate.commitSha;

  if (!canAutoRestart) {
    if (appState.autoRestartTimer) {
      cancelAutoRestartCountdown();
    }
    return;
  }

  const targetSha = st.stagedUpdate.commitSha;
  if (appState.autoRestartTimer) {
    if (appState.autoRestartTargetSha === targetSha) return;
    cancelAutoRestartCountdown();
  }

  appState.autoRestartTargetSha = targetSha;
  appState.autoRestartSecondsLeft = 5;
  syncUpdateChrome();
  appState.autoRestartTimer = setInterval(async () => {
    const curSt = appState.updateState;
    const stillReady =
      curSt?.status === 'ready' &&
      curSt?.autoTriggered &&
      curSt?.stagedUpdate?.kind === 'commit-bundle' &&
      curSt?.stagedUpdate?.commitSha === targetSha;
    if (!stillReady) {
      cancelAutoRestartCountdown();
      syncUpdateChrome();
      return;
    }
    if (appState.initializing || appState.session || updateModal.isOpen() || isLoginFormInUse()) {
      cancelAutoRestartCountdown(targetSha);
      syncUpdateChrome();
      return;
    }
    appState.autoRestartSecondsLeft -= 1;
    if (appState.autoRestartSecondsLeft <= 0) {
      cancelAutoRestartCountdown(targetSha);
      syncUpdateChrome();
      try {
        const res = await window.hdcStudio.restartToApplyUpdate(getLang());
        if (!res?.ok) {
          showToast(
            res?.error || tr('Không thể khởi động lại ứng dụng để áp dụng bản cập nhật.', 'Failed to restart the app to apply the update.'),
            'danger',
          );
        }
      } catch (err) {
        showToast(
          err?.message || tr('Không thể khởi động lại ứng dụng để áp dụng bản cập nhật.', 'Failed to restart the app to apply the update.'),
          'danger',
        );
      }
      return;
    }
    syncUpdateChrome();
  }, 1000);
}

function handleUpdateState(nextState) {
  if (!nextState) return;
  appState.updateState = nextState;
  maybeScheduleLoginAutoRestart(nextState);
  syncUpdateChrome();
}

const updateModal = createUpdateModalController({
  getState: () => appState.updateState,
  onStateUpdate: handleUpdateState,
});

function saveCurrentStudioSnapshot() {
  if (appState.activeTab === 'studio-exercise') {
    const s = boardStudio.getState();
    appState.studioSnapshots.exercise = {
      startFen: s.startFen,
      recordedMoves: s.recordedMoves,
      boardMode: s.boardMode,
      viewIndex: s.viewIndex,
      orientation: s.orientation,
    };
  } else if (appState.activeTab === 'studio-puzzle') {
    const s = boardStudio.getState();
    appState.studioSnapshots.puzzle = {
      startFen: s.startFen,
      recordedMoves: s.recordedMoves,
      boardMode: s.boardMode,
      viewIndex: s.viewIndex,
      orientation: s.orientation,
    };
  }
}

function applyThemeClasses() {
  document.documentElement.dataset.theme = appState.config.theme === 'dark' ? 'dark' : 'light';
  document.body.classList.toggle('board-theme-blue', appState.config.boardTheme !== 'brown');
  document.body.classList.toggle('board-theme-brown', appState.config.boardTheme === 'brown');
}

function handleSessionExpired(reason) {
  appState.session = null;
  appState.loginError =
    reason ||
    tr(
      'Phiên đăng nhập Quản trị viên đã hết hạn hoặc bị đăng xuất từ thiết bị khác. Vui lòng đăng nhập lại.',
      'Administrator session expired or logged in elsewhere. Please sign in again.',
    );
  appState.loginNotice = '';
  render();
}

async function refreshLibrary(owner = appState.libraryOwner, preloadedLibrary = null) {
  appState.libraryOwner = owner || '';
  if (preloadedLibrary) {
    appState.library = preloadedLibrary;
    exercisePanel.refresh();
    repoBrowser.refresh();
    return;
  }
  const res = await window.hdcStudio.getLibrary({ owner: appState.libraryOwner, lang: getLang() });
  if (!res.ok) {
    if (res.status === 401) return handleSessionExpired(res.error);
    showToast(res.error, 'danger');
    return;
  }
  appState.library = res.library || { folders: [], documents: [], exercises: [] };
  exercisePanel.refresh();
  repoBrowser.refresh();
}

async function refreshOwners() {
  const res = await window.hdcStudio.getLibraryOwners({ lang: getLang() });
  if (res.ok) {
    appState.owners = res.owners || [];
    exercisePanel.refresh();
    repoBrowser.refresh();
  }
}

async function loadDrafts() {
  const res = await window.hdcStudio.getDrafts();
  if (res.ok) {
    appState.drafts = Array.isArray(res.items) ? res.items : [];
  }
}

async function saveDrafts(nextList) {
  appState.drafts = Array.isArray(nextList) ? nextList : [];
  await window.hdcStudio.saveDrafts(appState.drafts);
  updateQueueBadge();
}

async function markDraftUploaded(draftId, remoteId = '', updatedDraft = null) {
  if (!draftId) return;
  let changed = false;
  const next = appState.drafts.map(d => {
    if (d.draftId !== draftId) return d;
    changed = true;
    return {
      ...d,
      ...(updatedDraft && typeof updatedDraft === 'object' ? updatedDraft : {}),
      draftId: d.draftId,
      status: 'uploaded',
      remoteId: remoteId || d.remoteId || d.editingId || '',
      error: '',
      uploadedAt: new Date().toISOString(),
    };
  });
  if (changed) {
    await saveDrafts(next);
    if (appState.activeTab === 'queue') queuePanel.refresh();
  }
}

function updateQueueBadge() {
  const badge = document.getElementById('nav-queue-count');
  if (!badge) return;
  const pending = appState.drafts.filter(d => d.status !== 'uploaded').length;
  badge.textContent = String(pending);
  badge.style.display = pending > 0 ? '' : 'none';
}

const boardStudio = createBoardStudio({
  onStateChange: () => {
    saveCurrentStudioSnapshot();
    if (appState.activeTab === 'studio-exercise') exercisePanel.syncFromBoard();
    else if (appState.activeTab === 'studio-puzzle') puzzlePanel.syncFromBoard();
  },
  onPgnImport: payload => {
    if (!payload) return;
    if (payload.kind === 'puzzle') {
      appState.studioSnapshots.puzzle = {
        startFen: payload.fen || INITIAL_FEN,
        recordedMoves: payload.moves || [],
        boardMode: (payload.moves || []).length ? 'record' : 'setup',
        viewIndex: (payload.moves || []).length,
        orientation: null,
      };
      appState.activeTab = 'studio-puzzle';
      renderWorkspace();
      if (payload.themes?.length) puzzlePanel.setThemes(payload.themes);
      puzzlePanel.syncFromBoard();
      showToast(tr('Đã nạp thế cờ và lời giải từ PGN vào Studio Thử thách.', 'Loaded position & moves from PGN into Challenge Studio.'), 'success');
    } else {
      appState.studioSnapshots.exercise = {
        startFen: payload.fen || INITIAL_FEN,
        recordedMoves: payload.moves || [],
        boardMode: (payload.moves || []).length ? 'record' : 'setup',
        viewIndex: (payload.moves || []).length,
        orientation: null,
      };
      appState.activeTab = 'studio-exercise';
      renderWorkspace();
      if (payload.title) exercisePanel.setTitle(payload.title);
      exercisePanel.syncFromBoard();
      showToast(tr('Đã nạp thế cờ từ PGN vào Studio Bài tập.', 'Loaded position from PGN into Exercise Studio.'), 'success');
    }
  },
  onSessionExpired: handleSessionExpired,
});

/* ---------------------------------------------------------------------------
   Opening web exercises / puzzles in the Studio (from the Kho page or "Mở từ kho web")
   --------------------------------------------------------------------------- */
async function openExerciseInStudio(ex, { owner = '', duplicate = false } = {}) {
  if (owner !== appState.libraryOwner) {
    await refreshLibrary(owner);
    if (!appState.session) return;
  }
  const moves =
    Array.isArray(ex.lineMoves) && ex.lineMoves.length > 0
      ? ex.lineMoves
      : Array.isArray(ex.acceptedMoves) && ex.acceptedMoves.length === 1
        ? ex.acceptedMoves
        : [];
  appState.studioSnapshots.exercise = {
    startFen: ex.fen || INITIAL_FEN,
    recordedMoves: moves,
    boardMode: moves.length ? 'record' : 'setup',
    viewIndex: moves.length,
    orientation: null,
  };
  appState.activeTab = 'studio-exercise';
  renderWorkspace();
  exercisePanel.loadExercise(ex, { editingId: duplicate ? null : ex.id, owner, hasBoardLine: moves.length > 0 });
  showToast(
    duplicate
      ? tr('Đã nhân bản bài tập vào Studio.', 'Duplicated exercise into Studio.')
      : tr('Đã mở bài tập vào Studio để chỉnh sửa.', 'Loaded exercise into Studio for editing.'),
    'info',
  );
}

function openPuzzleInStudio(pz, { duplicate = false } = {}) {
  const moves = Array.isArray(pz.moves) ? pz.moves : String(pz.moves || '').trim().split(/\s+/).filter(Boolean);
  appState.studioSnapshots.puzzle = {
    startFen: pz.fen || INITIAL_FEN,
    recordedMoves: moves,
    boardMode: moves.length ? 'record' : 'setup',
    viewIndex: moves.length,
    orientation: null,
  };
  appState.activeTab = 'studio-puzzle';
  renderWorkspace();
  puzzlePanel.loadPuzzle(pz, { editingId: duplicate ? null : pz.id });
  showToast(
    duplicate
      ? tr(`Đã nhân bản thử thách #${pz.id} vào Studio.`, `Duplicated challenge #${pz.id} into Studio.`)
      : tr(`Đã mở thử thách #${pz.id} vào Studio để chỉnh sửa.`, `Loaded challenge #${pz.id} into Studio for editing.`),
    'info',
  );
}

async function openFromLibrary(kind) {
  if (kind === 'puzzle') {
    const picked = await pickPuzzleFromLibrary({ onSessionExpired: handleSessionExpired });
    if (picked) openPuzzleInStudio(picked.pz, { duplicate: picked.duplicate });
    return;
  }
  const picked = await pickExerciseFromLibrary({ owners: appState.owners, owner: appState.libraryOwner, onSessionExpired: handleSessionExpired });
  if (picked) await openExerciseInStudio(picked.ex, { owner: picked.owner, duplicate: picked.duplicate });
}

const exercisePanel = createExercisePanel({
  getBoardState: () => boardStudio.getState(),
  onOpenFromLibrary: () => openFromLibrary('exercise'),
  setBoardMoves: moves => boardStudio.setRecordedMoves(moves),
  getLibraryState: () => ({ library: appState.library, owner: appState.libraryOwner, owners: appState.owners }),
  onRefreshLibrary: refreshLibrary,
  onAddToQueue: async draft => {
    const id = draft.draftId || `draft_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const next = [...appState.drafts.filter(d => d.draftId !== id), { ...draft, draftId: id, status: 'pending', error: '' }];
    await saveDrafts(next);
    showToast(tr('Đã lưu bài tập vào Hàng đợi tải lên.', 'Saved exercise to Upload Queue.'), 'success');
  },
  onDraftUploaded: markDraftUploaded,
  onResetStudio: () => {
    const emptySnap = { startFen: INITIAL_FEN, recordedMoves: [], boardMode: 'setup', viewIndex: 0, orientation: null };
    appState.studioSnapshots.exercise = emptySnap;
    if (appState.activeTab === 'studio-exercise') {
      boardStudio.setPosition(INITIAL_FEN, [], { keepMode: false });
    }
  },
  onSessionExpired: handleSessionExpired,
});

const puzzlePanel = createPuzzlePanel({
  getBoardState: () => boardStudio.getState(),
  onOpenFromLibrary: () => openFromLibrary('puzzle'),
  setBoardMoves: moves => boardStudio.setRecordedMoves(moves),
  onRefreshPuzzles: async () => repoBrowser.refreshPuzzles(),
  onAddToQueue: async draft => {
    const id = draft.draftId || `draft_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const next = [...appState.drafts.filter(d => d.draftId !== id), { ...draft, draftId: id, status: 'pending', error: '' }];
    await saveDrafts(next);
    showToast(tr('Đã lưu thử thách vào Hàng đợi tải lên.', 'Saved challenge to Upload Queue.'), 'success');
  },
  onDraftUploaded: markDraftUploaded,
  onResetStudio: () => {
    const emptySnap = { startFen: INITIAL_FEN, recordedMoves: [], boardMode: 'setup', viewIndex: 0, orientation: null };
    appState.studioSnapshots.puzzle = emptySnap;
    if (appState.activeTab === 'studio-puzzle') {
      boardStudio.setPosition(INITIAL_FEN, [], { keepMode: false });
    }
  },
  onSessionExpired: handleSessionExpired,
});

const queuePanel = createQueuePanel({
  getDrafts: () => appState.drafts,
  setDrafts: saveDrafts,
  getLibraryState: () => ({ library: appState.library, owner: appState.libraryOwner, owners: appState.owners }),
  onEditDraftInStudio: async item => {
    const resolvedEditingId = item.editingId || (item.status === 'uploaded' ? item.remoteId || null : null);
    if (item.kind === 'puzzle') {
      const parsedPz = parsePuzzleMovesLine(item.fen || INITIAL_FEN, item.moves || [], getLang(), { allowEnd: true });
      const moves = parsedPz.ok ? parsedPz.ucis : Array.isArray(item.moves) ? item.moves : [];
      appState.studioSnapshots.puzzle = {
        startFen: item.fen || INITIAL_FEN,
        recordedMoves: moves,
        boardMode: moves.length ? 'record' : 'setup',
        viewIndex: moves.length,
        orientation: null,
      };
      appState.activeTab = 'studio-puzzle';
      renderWorkspace();
      puzzlePanel.loadPuzzle({ ...item, moves }, { editingId: resolvedEditingId, draftId: item.draftId });
    } else {
      const targetOwner = item.owner || '';
      if (targetOwner !== appState.libraryOwner) {
        await refreshLibrary(targetOwner);
        if (!appState.session) return;
      }
      let moves = Array.isArray(item.recordedMoves) ? item.recordedMoves : [];
      if (!moves.length && typeof item.acceptedMoves === 'string' && item.acceptedMoves.trim()) {
        const parsedEx = parseMoveText(item.fen || INITIAL_FEN, item.acceptedMoves, getLang());
        if (parsedEx.ok && parsedEx.mode === 'line' && parsedEx.lineMoves.length) {
          moves = parsedEx.lineMoves;
        }
      }
      appState.studioSnapshots.exercise = {
        startFen: item.fen || INITIAL_FEN,
        recordedMoves: moves,
        boardMode: moves.length ? 'record' : 'setup',
        viewIndex: moves.length,
        orientation: null,
      };
      appState.activeTab = 'studio-exercise';
      renderWorkspace();
      exercisePanel.loadExercise(item, {
        editingId: resolvedEditingId,
        draftId: item.draftId,
        owner: targetOwner,
        hasBoardLine: moves.length > 0,
      });
    }
  },
  onAfterPush: async (kind, owner) => {
    if (kind === 'puzzle') repoBrowser.refreshPuzzles();
    else await refreshLibrary(owner !== undefined && owner !== null ? owner : appState.libraryOwner);
  },
  onLibraryUpdated: (owner, library) => refreshLibrary(owner, library),
  onSessionExpired: handleSessionExpired,
});

const repoBrowser = createRepoBrowser({
  getLibraryState: () => ({ library: appState.library, owner: appState.libraryOwner, owners: appState.owners }),
  onRefreshLibrary: refreshLibrary,
  onOpenExerciseInStudio: openExerciseInStudio,
  onNewExerciseInFolder: async (folderId = '', owner = appState.libraryOwner) => {
    if (owner !== appState.libraryOwner) {
      await refreshLibrary(owner);
      if (!appState.session) return;
    }
    appState.studioSnapshots.exercise = { startFen: INITIAL_FEN, recordedMoves: [], boardMode: 'setup', viewIndex: 0, orientation: null };
    appState.activeTab = 'studio-exercise';
    renderWorkspace();
    exercisePanel.startNewInFolder(folderId);
    const folder = (appState.library?.folders || []).find(f => f.id === folderId);
    showToast(
      folder
        ? tr(`Bài tập mới sẽ được lưu vào thư mục "${folder.name}".`, `The new exercise will be saved to "${folder.name}".`)
        : tr('Bài tập mới sẽ được lưu vào thư mục gốc của Kho bài tập.', 'The new exercise will be saved to the library root.'),
      'info',
    );
  },
  onOpenPuzzleInStudio: openPuzzleInStudio,
  onSessionExpired: handleSessionExpired,
});

/* ---------------------------------------------------------------------------
   Login Screen (Strictly Admin-only)
   --------------------------------------------------------------------------- */
function renderLoginScreen() {
  boardStudio.unmount();
  exercisePanel.unmount();
  puzzlePanel.unmount();
  queuePanel.unmount();
  repoBrowser.unmount();

  const recentServers = appState.config.recentServers || ['http://localhost:3000'];
  const updDesc = getUpdateBtnDescriptor(appState.updateState);

  rootEl.innerHTML = `
    <div class="login-shell">
      <div class="login-topbar">
        <button type="button" class="btn btn-sm btn-ghost ${updDesc.cls}" id="login-update-btn" title="${escapeHtml(tr('Kiểm tra & tự động cập nhật từ GitHub', 'Check & auto-update from GitHub'))}">
          ${updDesc.icon} <span>${escapeHtml(updDesc.label)}</span>
        </button>
        <button type="button" class="btn btn-sm btn-ghost" id="login-theme-toggle">
          ${escapeHtml(appState.config.theme === 'dark' ? tr('Giao diện sáng', 'Light Mode') : tr('Giao diện tối', 'Dark Mode'))}
        </button>
        <button type="button" class="btn btn-sm btn-ghost" id="login-lang-toggle">
          ${getLang() === 'en' ? 'VI' : 'EN'}
        </button>
      </div>

      <div id="update-banner-slot" class="login-update-banner-slot"></div>

      <div class="login-card">
        <div class="login-brand">
          <img src="../../assets/icon.svg" alt="HuuDuyChess Studio" />
          <div>
            <h1 class="login-title">HuuDuyChess Studio</h1>
            <p class="login-subtitle">${escapeHtml(tr('Ứng dụng tạo bài tập & thử thách mô phỏng ván cờ', 'Windows Studio for Chess Exercises & Challenges'))}</p>
          </div>
        </div>

        <div class="admin-only-pill">
          ${ICONS.shield}
          <span>${escapeHtml(tr('Chỉ tài khoản Quản trị viên (Admin) được phép đăng nhập', 'Administrator (Admin) accounts only'))}</span>
        </div>

        ${appState.loginNotice ? `<div class="banner banner-info">${escapeHtml(appState.loginNotice)}</div>` : ''}
        ${appState.loginError ? `<div class="banner banner-danger" id="login-error">${escapeHtml(appState.loginError)}</div>` : ''}

        <form id="admin-login-form" novalidate>
          <div class="field-group">
            <label class="field-label" for="login-server">${escapeHtml(tr('Địa chỉ máy chủ web ChessNTH:', 'ChessNTH Web Server URL:'))}</label>
            <div class="server-input-row">
              <input type="text" id="login-server" class="input mono" list="recent-servers-list" value="${escapeHtml(appState.config.serverUrl || 'http://localhost:3000')}" placeholder="http://localhost:3000" required />
              <datalist id="recent-servers-list">
                ${recentServers.map(s => `<option value="${escapeHtml(s)}"></option>`).join('')}
              </datalist>
              <button type="button" class="btn btn-sm btn-outline" id="btn-ping-server">${escapeHtml(tr('Kiểm tra', 'Test'))}</button>
            </div>
            <div id="ping-status" class="ping-status ${appState.pingStatus ? (appState.pingStatus.ok ? 'ok' : 'err') : ''}">
              ${appState.pingStatus ? escapeHtml(appState.pingStatus.text) : ''}
            </div>
          </div>

          <div class="field-group">
            <label class="field-label" for="login-username">${escapeHtml(tr('Tên đăng nhập Admin:', 'Admin Username:'))}</label>
            <input type="text" id="login-username" class="input" placeholder="admin" autocomplete="username" required />
          </div>

          <div class="field-group">
            <label class="field-label" for="login-password">${escapeHtml(tr('Mật khẩu:', 'Password:'))}</label>
            <input type="password" id="login-password" class="input" placeholder="••••••••" autocomplete="current-password" required />
          </div>

          <div class="field-group">
            <label class="check-row">
              <input type="checkbox" id="login-remember" ${appState.config.rememberSession ? 'checked' : ''} />
              <span>${escapeHtml(tr('Ghi nhớ phiên đăng nhập trên máy tính này', 'Remember session on this computer'))}</span>
            </label>
          </div>

          <button type="submit" class="btn btn-primary login-submit" id="btn-login-submit">
            ${escapeHtml(tr('Đăng nhập Quản trị viên', 'Sign In as Administrator'))}
          </button>
        </form>
      </div>
    </div>
  `;

  rootEl.querySelector('#login-update-btn')?.addEventListener('click', () => {
    cancelAutoRestartCountdown(appState.updateState?.stagedUpdate?.commitSha || '');
    syncUpdateChrome();
    updateModal.open();
  });

  rootEl.querySelector('#login-lang-toggle')?.addEventListener('click', async () => {
    const nextLang = getLang() === 'en' ? 'vi' : 'en';
    setLang(nextLang);
    appState.config.lang = nextLang;
    await window.hdcStudio.saveConfig({ lang: nextLang });
    render();
  });

  rootEl.querySelector('#login-theme-toggle')?.addEventListener('click', async () => {
    const nextTheme = appState.config.theme === 'dark' ? 'light' : 'dark';
    appState.config.theme = nextTheme;
    applyThemeClasses();
    await window.hdcStudio.saveConfig({ theme: nextTheme });
    render();
  });

  const serverInput = rootEl.querySelector('#login-server');
  const pingBtn = rootEl.querySelector('#btn-ping-server');
  const pingStatusEl = rootEl.querySelector('#ping-status');

  pingBtn?.addEventListener('click', async () => {
    const url = serverInput.value.trim();
    pingBtn.disabled = true;
    pingStatusEl.className = 'ping-status';
    pingStatusEl.textContent = tr('Đang kiểm tra kết nối...', 'Checking connection...');
    const res = await window.hdcStudio.pingServer(url, getLang());
    pingBtn.disabled = false;
    if (res.ok) {
      appState.pingStatus = {
        ok: true,
        text: tr(`Kết nối thành công tới ${res.serverUrl} (${res.latencyMs}ms)`, `Connected to ${res.serverUrl} (${res.latencyMs}ms)`),
      };
      serverInput.value = res.serverUrl;
    } else {
      appState.pingStatus = { ok: false, text: res.error };
    }
    pingStatusEl.className = `ping-status ${appState.pingStatus.ok ? 'ok' : 'err'}`;
    pingStatusEl.textContent = appState.pingStatus.text;
  });

  const form = rootEl.querySelector('#admin-login-form');
  const submitBtn = rootEl.querySelector('#btn-login-submit');
  const cancelOnInput = () => {
    if (appState.autoRestartSecondsLeft > 0) {
      cancelAutoRestartCountdown(appState.updateState?.stagedUpdate?.commitSha || '');
      syncUpdateChrome();
    }
  };
  rootEl.querySelector('#login-username')?.addEventListener('input', cancelOnInput);
  rootEl.querySelector('#login-password')?.addEventListener('input', cancelOnInput);

  form?.addEventListener('submit', async e => {
    e.preventDefault();
    cancelAutoRestartCountdown(appState.updateState?.stagedUpdate?.commitSha || '');
    appState.loginSubmitting = true;
    appState.loginError = '';
    const serverUrl = serverInput.value.trim();
    const username = rootEl.querySelector('#login-username').value.trim();
    const password = rootEl.querySelector('#login-password').value;
    const rememberSession = Boolean(rootEl.querySelector('#login-remember').checked);

    submitBtn.disabled = true;
    submitBtn.textContent = tr('Đang xác thực Admin...', 'Authenticating Admin...');

    const res = await window.hdcStudio.login({
      serverUrl,
      username,
      password,
      rememberSession,
      lang: getLang(),
    });
    appState.loginSubmitting = false;
    if (!res.ok) {
      appState.loginError = res.error;
      render();
      rootEl.querySelector('#login-server').value = serverUrl;
      rootEl.querySelector('#login-username').value = username;
      return;
    }
    if (res.config) appState.config = res.config;
    appState.session = { user: res.user, serverUrl: res.serverUrl };
    appState.loginError = '';
    appState.loginNotice = '';
    if (res.message) showToast(res.message, 'info', 4000);
    await enterWorkspace();
  });

  syncUpdateChrome();
  rootEl.querySelector('#login-username')?.focus();
}

/* ---------------------------------------------------------------------------
   Authenticated Admin Workspace
   --------------------------------------------------------------------------- */
async function enterWorkspace() {
  cancelAutoRestartCountdown();
  renderWorkspace();
  await Promise.all([refreshLibrary(''), refreshOwners(), loadDrafts()]);
  updateQueueBadge();
  if (appState.activeTab === 'queue') queuePanel.refresh();
  if (appState.activeTab === 'repo') repoBrowser.refresh();
}

function renderWorkspace() {
  const user = appState.session?.user;
  const serverDisplay = String(appState.session?.serverUrl || '').replace(/^https?:\/\//, '');
  const pendingCount = appState.drafts.filter(d => d.status !== 'uploaded').length;

  const navTab = (key, label, extra = '') =>
    `<button type="button" role="tab" class="nav-tab ${appState.activeTab === key ? 'active' : ''}" aria-selected="${appState.activeTab === key}" data-nav-tab="${key}">${escapeHtml(label)}${extra}</button>`;
  const upd = getUpdateBtnDescriptor(appState.updateState);
  rootEl.innerHTML = `
    <header class="app-header">
      <div class="header-left">
        <div class="brand-chip">
          <img src="../../assets/icon.svg" alt="" />
          <span>HuuDuyChess Studio</span>
        </div>
        <nav class="nav-tabs" role="tablist" aria-label="${escapeHtml(tr('Chức năng', 'Sections'))}">
          ${navTab('studio-exercise', tr('Bài tập', 'Exercise'))}
          ${navTab('studio-puzzle', tr('Thử thách', 'Challenge'))}
          ${navTab(
            'queue',
            tr('Hàng đợi', 'Queue'),
            `<span class="tab-count" id="nav-queue-count" style="${pendingCount > 0 ? '' : 'display:none;'}">${pendingCount}</span>`,
          )}
          ${navTab('repo', tr('Kho', 'Library'))}
        </nav>
      </div>
      <div class="header-right">
        <span class="server-badge" title="${escapeHtml(appState.session?.serverUrl || '')}">
          <span class="status-dot"></span>
          <span>${escapeHtml(serverDisplay)}</span>
        </span>
        <span class="header-user">${escapeHtml(user?.username || 'admin')}</span>
        <button type="button" class="btn btn-sm btn-ghost ${upd.cls}" id="btn-app-update" title="${escapeHtml(tr('Tự động cập nhật theo commit GitHub', 'GitHub Commit Auto-Update'))}">
          ${upd.icon} <span>${escapeHtml(upd.label)}</span>
        </button>
        <div class="hdr-menu">
          <button type="button" class="icon-btn" id="btn-settings" aria-haspopup="menu" aria-expanded="false" aria-label="${escapeHtml(tr('Cài đặt', 'Settings'))}" title="${escapeHtml(tr('Cài đặt', 'Settings'))}">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16"/></svg>
          </button>
          <div class="hdr-menu-pop" id="hdr-menu-pop" role="menu" hidden>
            <button type="button" role="menuitem" class="hdr-menu-item" id="btn-board-theme">
              <span>${escapeHtml(tr('Màu bàn cờ', 'Board color'))}</span><span class="hdr-menu-val">${escapeHtml(appState.config.boardTheme === 'brown' ? tr('Gỗ', 'Wood') : tr('Xanh', 'Blue'))}</span>
            </button>
            <button type="button" role="menuitem" class="hdr-menu-item" id="btn-app-theme">
              <span>${escapeHtml(tr('Giao diện', 'Appearance'))}</span><span class="hdr-menu-val">${escapeHtml(appState.config.theme === 'dark' ? tr('Tối', 'Dark') : tr('Sáng', 'Light'))}</span>
            </button>
            <button type="button" role="menuitem" class="hdr-menu-item" id="btn-app-lang">
              <span>${escapeHtml(tr('Ngôn ngữ', 'Language'))}</span><span class="hdr-menu-val">${getLang() === 'en' ? 'English' : 'Tiếng Việt'}</span>
            </button>
            <button type="button" role="menuitem" class="hdr-menu-item" id="btn-notation">
              <span>${escapeHtml(tr('Ký hiệu nước đi', 'Move notation'))}</span><span class="hdr-menu-val">${getNotation() === 'vi' ? 'V H X T M' : 'K Q R B N'}</span>
            </button>
            <div class="hdr-menu-sep"></div>
            <button type="button" role="menuitem" class="hdr-menu-item danger" id="btn-logout">${ICONS.logout} <span>${escapeHtml(tr('Đăng xuất', 'Sign out'))}</span></button>
          </div>
        </div>
      </div>
    </header>
    <div id="update-banner-slot"></div>
    <main class="app-body" id="workspace-body"></main>
  `;

  rootEl.querySelectorAll('[data-nav-tab]').forEach(btn => {
    btn.addEventListener('click', () => {
      const next = btn.dataset.navTab;
      if (next === appState.activeTab) return;
      saveCurrentStudioSnapshot();
      appState.activeTab = next;
      renderWorkspace();
    });
  });

  rootEl.querySelector('#btn-app-update')?.addEventListener('click', () => {
    updateModal.open();
  });

  // settings menu (board color, light / dark, language, sign out)
  const menuBtn = rootEl.querySelector('#btn-settings');
  const menuPop = rootEl.querySelector('#hdr-menu-pop');
  const closeMenu = () => {
    menuPop.hidden = true;
    menuBtn.setAttribute('aria-expanded', 'false');
    document.removeEventListener('mousedown', onMenuOutside, true);
  };
  const onMenuOutside = e => {
    if (!menuPop.contains(e.target) && !menuBtn.contains(e.target)) closeMenu();
  };
  menuBtn?.addEventListener('click', () => {
    if (!menuPop.hidden) return closeMenu();
    menuPop.hidden = false;
    menuBtn.setAttribute('aria-expanded', 'true');
    document.addEventListener('mousedown', onMenuOutside, true);
    menuPop.querySelector('button')?.focus();
  });
  menuPop?.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      closeMenu();
      menuBtn.focus();
    }
  });

  rootEl.querySelector('#btn-board-theme')?.addEventListener('click', async () => {
    saveCurrentStudioSnapshot();
    appState.config.boardTheme = appState.config.boardTheme === 'brown' ? 'blue' : 'brown';
    applyThemeClasses();
    await window.hdcStudio.saveConfig({ boardTheme: appState.config.boardTheme });
    renderWorkspace();
  });

  rootEl.querySelector('#btn-app-theme')?.addEventListener('click', async () => {
    saveCurrentStudioSnapshot();
    appState.config.theme = appState.config.theme === 'dark' ? 'light' : 'dark';
    applyThemeClasses();
    await window.hdcStudio.saveConfig({ theme: appState.config.theme });
    renderWorkspace();
  });

  // move letters, as the website's "Ký hiệu nước đi": Vietnamese V H X T M or English K Q R B N
  rootEl.querySelector('#btn-notation')?.addEventListener('click', async () => {
    saveCurrentStudioSnapshot();
    const next = getNotation() === 'vi' ? 'en' : 'vi';
    setNotation(next);
    appState.config.notation = next;
    await window.hdcStudio.saveConfig({ notation: next });
    renderWorkspace();
  });

  rootEl.querySelector('#btn-app-lang')?.addEventListener('click', async () => {
    saveCurrentStudioSnapshot();
    const nextLang = getLang() === 'en' ? 'vi' : 'en';
    setLang(nextLang);
    appState.config.lang = nextLang;
    await window.hdcStudio.saveConfig({ lang: nextLang });
    renderWorkspace();
  });

  rootEl.querySelector('#btn-logout')?.addEventListener('click', async () => {
    await window.hdcStudio.logout(getLang());
    appState.session = null;
    appState.loginError = '';
    appState.loginNotice = tr('Bạn đã đăng xuất khỏi tài khoản Quản trị viên.', 'You have signed out.');
    render();
  });

  syncUpdateChrome();
  mountActiveTab();
}

function mountActiveTab() {
  const body = document.getElementById('workspace-body');
  if (!body) return;

  boardStudio.unmount();
  exercisePanel.unmount();
  puzzlePanel.unmount();
  queuePanel.unmount();
  repoBrowser.unmount();

  if (appState.activeTab === 'studio-exercise' || appState.activeTab === 'studio-puzzle') {
    body.innerHTML = `
      <div class="studio-grid">
        <div id="studio-board-host" style="min-height:0;"></div>
        <div id="studio-form-host" style="min-height:0;"></div>
      </div>
    `;
    const isPuzzle = appState.activeTab === 'studio-puzzle';
    const snap = isPuzzle ? appState.studioSnapshots.puzzle : appState.studioSnapshots.exercise;
    boardStudio.mount(body.querySelector('#studio-board-host'));
    boardStudio.setKind(isPuzzle ? 'puzzle' : 'exercise');
    boardStudio.setPosition(snap.startFen, snap.recordedMoves, {
      keepMode: true,
      silent: true,
      viewIndex: snap.viewIndex,
      orientation: snap.orientation,
    });
    if (snap.boardMode && snap.boardMode !== boardStudio.getState().boardMode) {
      boardStudio.switchBoardMode(snap.boardMode, { silent: true });
    }
    if (isPuzzle) {
      puzzlePanel.mount(body.querySelector('#studio-form-host'));
    } else {
      exercisePanel.mount(body.querySelector('#studio-form-host'));
    }
  } else if (appState.activeTab === 'queue') {
    queuePanel.mount(body);
  } else if (appState.activeTab === 'repo') {
    repoBrowser.mount(body);
  }
}

function render() {
  if (appState.initializing) {
    rootEl.innerHTML = `
      <div class="login-shell">
        <div class="login-card" style="text-align:center;">
          <img src="../../assets/icon.svg" alt="" style="width:56px;height:56px;margin-bottom:12px;" />
          <h2 style="margin:0 0 6px;">HuuDuyChess Studio</h2>
          <p class="field-hint">${escapeHtml(tr('Đang kiểm tra phiên đăng nhập Quản trị viên...', 'Verifying Administrator session...'))}</p>
        </div>
      </div>
    `;
    return;
  }
  if (!appState.session || appState.session.user?.role !== 'admin') {
    renderLoginScreen();
  } else {
    renderWorkspace();
  }
}

/* ---------------------------------------------------------------------------
   Bootstrap
   --------------------------------------------------------------------------- */
async function bootstrap() {
  render();
  if (typeof window.hdcStudio.onUpdateStatus === 'function') {
    window.hdcStudio.onUpdateStatus(nextState => handleUpdateState(nextState));
  }
  const init = await window.hdcStudio.getInitState();
  if (init.ok && init.config) {
    appState.config = { ...appState.config, ...init.config };
    setLang(appState.config.lang || 'vi');
    setNotation(appState.config.notation || '');
  }
  if (init.ok && init.updateState) {
    appState.updateState = init.updateState;
  }
  applyThemeClasses();

  if (init.ok && init.hasSavedSession && appState.config.rememberSession) {
    const restored = await window.hdcStudio.restoreSession(getLang());
    if (restored.ok && restored.authenticated && restored.user?.role === 'admin') {
      appState.session = { user: restored.user, serverUrl: restored.serverUrl };
      appState.initializing = false;
      await enterWorkspace();
      if (typeof window.hdcStudio.confirmRendererReady === 'function') {
        window.hdcStudio.confirmRendererReady().catch(() => {});
      }
      return;
    }
    if (!restored.ok && restored.error) {
      appState.loginNotice = restored.error;
    } else if (restored.ok && restored.adminOnlyRejected) {
      appState.loginError = restored.error || tr('Tài khoản này không còn quyền Quản trị viên (Admin).', 'This account no longer has Administrator permissions.');
    } else if (restored.ok && restored.superseded) {
      appState.loginNotice = restored.error || tr('Phiên cũ đã bị thay thế do đăng nhập từ nơi khác.', 'Previous session was superseded.');
    } else if (restored.ok && restored.expired) {
      appState.loginNotice = tr('Phiên đăng nhập trước đã hết hạn. Vui lòng đăng nhập lại.', 'Previous session expired. Please sign in again.');
    }
  }

  appState.initializing = false;
  render();
  if (typeof window.hdcStudio.confirmRendererReady === 'function') {
    window.hdcStudio.confirmRendererReady().catch(() => {});
  }
  maybeScheduleLoginAutoRestart(appState.updateState);
}

bootstrap();

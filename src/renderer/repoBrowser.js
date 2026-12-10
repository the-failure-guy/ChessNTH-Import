/**
 * Web Repository Browser Panel:
 * Browse, search, manage folders, delete, and open items into the Studio to edit visually
 * for BOTH ChessNTH's "Kho bài tập" (/api/library/...) and "Kho câu đố" (/api/library/puzzles).
 */
import { getLang, pick, tr } from '../shared/i18n.mjs';
import { EDITABLE_THEME_CATEGORIES, PUZZLE_THEMES } from '../shared/puzzleThemes.mjs';
import {
  ICONS,
  confirmModal,
  escapeHtml,
  promptInputModal,
  renderMiniBoardHtml,
  showToast,
} from './uiUtils.js';

export function createRepoBrowser({
  getLibraryState,
  onRefreshLibrary,
  onOpenExerciseInStudio,
  onOpenPuzzleInStudio,
  onSessionExpired,
}) {
  let rootEl = null;
  let subTab = 'exercises'; // 'exercises' | 'puzzles'

  // Exercise library browser state (owner comes from single source of truth in getLibraryState().owner)
  let exFolderId = '';
  let exSearch = '';
  const activeOwner = () => getLibraryState().owner || '';

  // Puzzle bank browser state
  let pzTheme = ''; // '' = categories root, 'all' = all puzzles, or theme key
  let pzGroup = ''; // group key when browsing a category
  let pzOverview = null;
  let pzItems = [];
  let pzNext = '';
  let pzLoading = false;
  let pzError = '';
  let pzSearchId = '';
  let pzReqSeq = 0;

  async function loadPuzzleOverview() {
    const res = await window.hdcStudio.getPuzzlesOverview({ lang: getLang() });
    if (!res.ok) {
      if (res.status === 401) {
        onSessionExpired?.(res.error);
        return;
      }
      pzError = res.error;
    } else {
      pzOverview = res.overview;
    }
    render();
  }

  async function loadPuzzlePage(reset = true) {
    if (!pzTheme) return;
    const seq = ++pzReqSeq;
    pzLoading = true;
    pzError = '';
    if (reset) {
      pzItems = [];
      pzNext = '';
    }
    render();
    const res = await window.hdcStudio.listPuzzles({
      theme: pzTheme === 'all' ? '' : pzTheme,
      after: reset ? '' : pzNext,
      limit: 30,
      lang: getLang(),
    });
    if (seq !== pzReqSeq) return;
    pzLoading = false;
    if (!res.ok) {
      if (res.status === 401) {
        onSessionExpired?.(res.error);
        return;
      }
      pzError = res.error;
    } else {
      pzItems = reset ? res.puzzles || [] : pzItems.concat(res.puzzles || []);
      pzNext = res.next || '';
    }
    render();
  }

  async function openPuzzleById(id) {
    const clean = String(id || '').trim();
    if (!/^[0-9A-Za-z]{1,8}$/.test(clean)) {
      showToast(tr('Mã câu đố không hợp lệ (VD: 008D5).', 'Invalid puzzle ID (e.g. 008D5).'), 'warning');
      return;
    }
    const res = await window.hdcStudio.getPuzzle({ puzzleId: clean, lang: getLang() });
    if (!res.ok) {
      if (res.status === 401) {
        onSessionExpired?.(res.error);
        return;
      }
      showToast(res.error, 'danger');
      return;
    }
    onOpenPuzzleInStudio?.(res.puzzle, { duplicate: false });
  }

  function folderBreadcrumb(folders, currentId) {
    const byId = new Map((folders || []).map(f => [f.id, f]));
    const chain = [];
    let cur = byId.get(currentId);
    while (cur && chain.length < 20) {
      chain.unshift(cur);
      cur = cur.parentId ? byId.get(cur.parentId) : null;
    }
    return chain;
  }

  function renderExercisesRepo() {
    const libState = getLibraryState();
    const lib = libState.library || { folders: [], exercises: [] };
    const currentOwner = libState.owner || '';
    const owners = libState.owners || [];
    const exFolders = (lib.folders || []).filter(f => f.section === 'exercises');
    if (exFolderId && !exFolders.some(f => f.id === exFolderId)) {
      exFolderId = '';
    }
    const exItems = lib.exercises || [];
    const crumbs = folderBreadcrumb(exFolders, exFolderId);
    const searchLower = exSearch.trim().toLowerCase();

    const visibleFolders = searchLower
      ? []
      : exFolders
          .filter(f => (f.parentId || '') === exFolderId)
          .sort((a, b) => a.name.localeCompare(b.name, 'vi', { numeric: true, sensitivity: 'base' }));

    const visibleExercises = exItems.filter(ex => {
      if (searchLower) {
        const title = `${ex.question?.vi || ''} ${ex.question?.en || ''} ${ex.id || ''}`.toLowerCase();
        return title.includes(searchLower);
      }
      return (ex.folderId || '') === exFolderId;
    });

    return `
      <div class="toolbar-bar">
        <div class="toolbar-group">
          <select id="repo-owner-select" class="select" style="width:auto;min-width:210px;height:32px;padding:4px 8px;">
            <option value="" ${!currentOwner ? 'selected' : ''}>${escapeHtml(tr('Kho chung (Quản trị viên)', 'Shared Admin Library'))}</option>
            ${owners
              .map(
                o =>
                  `<option value="${escapeHtml(o.id)}" ${currentOwner === o.id ? 'selected' : ''}>${escapeHtml(o.fullName || o.username)} (@${escapeHtml(o.username)})</option>`,
              )
              .join('')}
          </select>
          <div class="breadcrumb">
            <button type="button" class="crumb-btn" data-open-ex-folder="">${escapeHtml(tr('Kho bài tập', 'Exercise Library'))}</button>
            ${crumbs
              .map(
                c =>
                  `<span class="crumb-sep">/</span><button type="button" class="crumb-btn" data-open-ex-folder="${escapeHtml(c.id)}">${escapeHtml(c.name)}</button>`,
              )
              .join('')}
          </div>
        </div>
        <div class="toolbar-group">
          <input type="text" id="repo-ex-search" class="input" value="${escapeHtml(exSearch)}" placeholder="${escapeHtml(tr('Tìm bài tập...', 'Search exercises...'))}" style="width:200px;height:30px;padding:4px 8px;" />
          <button type="button" class="btn btn-sm btn-outline" id="repo-new-folder">${ICONS.folderPlus} ${escapeHtml(tr('Tạo thư mục', 'New Folder'))}</button>
          <button type="button" class="btn btn-sm btn-outline" id="repo-refresh-ex">${ICONS.refresh} ${escapeHtml(tr('Tải lại', 'Refresh'))}</button>
        </div>
      </div>

      <div class="panel-card" style="flex:1;">
        <div class="panel-scroll">
          <div class="item-list">
            ${visibleFolders
              .map(f => {
                const subCount = exItems.filter(e => e.folderId === f.id).length;
                return `
                  <div class="item-row folder-row" data-open-ex-folder="${escapeHtml(f.id)}">
                    <div class="item-row-main">
                      <span class="folder-icon-box">${ICONS.folder}</span>
                      <div class="item-row-text">
                        <div class="item-row-title">${escapeHtml(f.name)}</div>
                        <div class="item-row-meta">${escapeHtml(tr(`${subCount} bài tập trực tiếp`, `${subCount} direct exercise(s)`))}</div>
                      </div>
                    </div>
                    <div class="item-row-actions">
                      <button type="button" class="btn btn-xs btn-outline" data-rename-folder="${escapeHtml(f.id)}">${escapeHtml(tr('Đổi tên', 'Rename'))}</button>
                      <button type="button" class="btn btn-xs btn-outline" data-delete-folder="${escapeHtml(f.id)}">${ICONS.trash}</button>
                    </div>
                  </div>
                `;
              })
              .join('')}

            ${visibleExercises
              .map(ex => {
                const isLearn = ex.type === 'learn';
                const title = pick(ex.question, ex.id);
                const metaParts = isLearn
                  ? [
                      tr('Học cờ bằng cách chơi', 'Learn by playing'),
                      pick(ex.learn?.stage?.title),
                      ex.learn?.levelNumber
                        ? tr(
                            `Phần ${ex.learn.levelNumber}/${ex.learn.levelCount || ex.learn.levelNumber}`,
                            `Part ${ex.learn.levelNumber}/${ex.learn.levelCount || ex.learn.levelNumber}`,
                          )
                        : '',
                      ex.id,
                    ].filter(Boolean)
                  : [
                      ex.playMode === 'two_players' ? tr('Tự do 2 phe', '2-Player') : 'Stockfish',
                      ex.maxMoves ? tr(`Giới hạn ${ex.maxMoves} nước`, `Limit ${ex.maxMoves} moves`) : tr('Tới khi chiếu', 'Until check'),
                      ex.strictLine ? tr('Đúng đường đi', 'Strict line') : '',
                      ex.id,
                    ].filter(Boolean);
                return `
                  <div class="item-row">
                    <div class="item-row-main">
                      ${renderMiniBoardHtml(ex.fen)}
                      <div class="item-row-text">
                        <div class="item-row-title">
                          <span>${escapeHtml(title)}</span>
                          ${isLearn ? `<span class="badge badge-neutral">${escapeHtml(tr('Học cờ', 'Learn'))}</span>` : ''}
                        </div>
                        <div class="item-row-meta">${escapeHtml(metaParts.join(' · '))}</div>
                      </div>
                    </div>
                    <div class="item-row-actions">
                      ${
                        isLearn
                          ? ''
                          : `
                            <button type="button" class="btn btn-xs btn-primary" data-edit-ex="${escapeHtml(ex.id)}">${ICONS.edit} ${escapeHtml(tr('Sửa trong Studio', 'Edit in Studio'))}</button>
                            <button type="button" class="btn btn-xs btn-outline" data-dup-ex="${escapeHtml(ex.id)}">${ICONS.copy}</button>
                          `
                      }
                      <button type="button" class="btn btn-xs btn-outline" data-del-ex="${escapeHtml(ex.id)}">${ICONS.trash}</button>
                    </div>
                  </div>
                `;
              })
              .join('')}

            ${
              !visibleFolders.length && !visibleExercises.length
                ? `<div class="empty-state">${escapeHtml(tr('Thư mục này chưa có bài tập nào.', 'No exercises in this folder yet.'))}</div>`
                : ''
            }
          </div>
        </div>
      </div>
    `;
  }

  function renderPuzzlesRepo() {
    const counts = pzOverview?.themes || {};
    const total = pzOverview?.total ?? null;
    const fmt = n => (n === null || n === undefined ? '' : Number(n).toLocaleString(getLang() === 'en' ? 'en-US' : 'vi-VN'));

    const groupObj = pzGroup ? EDITABLE_THEME_CATEGORIES.find(g => g.key === pzGroup) : null;
    const themeTitle = pzTheme === 'all' ? tr('Tất cả câu đố', 'All Puzzles') : PUZZLE_THEMES[pzTheme] ? pick(PUZZLE_THEMES[pzTheme].name) : pzTheme;

    let bodyHtml = '';
    if (!pzTheme && !pzGroup) {
      bodyHtml = `
        <div class="item-list">
          <div class="item-row folder-row" data-open-pz-theme="all">
            <div class="item-row-main">
              <span class="folder-icon-box">${ICONS.folder}</span>
              <div class="item-row-text">
                <div class="item-row-title">${escapeHtml(tr('Tất cả câu đố', 'All Puzzles'))}</div>
                <div class="item-row-meta">${escapeHtml(total !== null ? tr(`${fmt(total)} câu đố`, `${fmt(total)} puzzles`) : '...')}</div>
              </div>
            </div>
          </div>
          ${EDITABLE_THEME_CATEGORIES.map(
            g => `
            <div class="item-row folder-row" data-open-pz-group="${escapeHtml(g.key)}">
              <div class="item-row-main">
                <span class="folder-icon-box">${ICONS.folder}</span>
                <div class="item-row-text">
                  <div class="item-row-title">${escapeHtml(pick(g.name))}</div>
                  <div class="item-row-meta">${escapeHtml(tr(`${g.themes.length} chủ đề`, `${g.themes.length} themes`))}</div>
                </div>
              </div>
            </div>
          `,
          ).join('')}
        </div>
      `;
    } else if (!pzTheme && groupObj) {
      bodyHtml = `
        <div class="item-list">
          ${groupObj.themes
            .filter(k => PUZZLE_THEMES[k])
            .map(
              k => `
            <div class="item-row folder-row" data-open-pz-theme="${escapeHtml(k)}">
              <div class="item-row-main">
                <span class="folder-icon-box">${ICONS.folder}</span>
                <div class="item-row-text">
                  <div class="item-row-title">${escapeHtml(pick(PUZZLE_THEMES[k].name))}</div>
                  <div class="item-row-meta">${escapeHtml(
                    counts[k] !== undefined ? tr(`${fmt(counts[k])} câu đố`, `${fmt(counts[k])} puzzles`) : pick(PUZZLE_THEMES[k].desc),
                  )}</div>
                </div>
              </div>
            </div>
          `,
            )
            .join('')}
        </div>
      `;
    } else {
      bodyHtml = `
        ${pzError ? `<div class="banner banner-danger">${escapeHtml(pzError)}</div>` : ''}
        <div class="item-list">
          ${pzItems
            .map((pz, idx) => {
              const movesArr = Array.isArray(pz.moves) ? pz.moves : String(pz.moves || '').trim().split(/\s+/).filter(Boolean);
              const firstMove = movesArr[0] || '';
              const tags = (pz.themes || [])
                .filter(t => PUZZLE_THEMES[t])
                .slice(0, 4)
                .map(t => pick(PUZZLE_THEMES[t].name));
              return `
                <div class="item-row">
                  <div class="item-row-main">
                    ${renderMiniBoardHtml(pz.fen, { afterFirstMove: firstMove })}
                    <div class="item-row-text">
                      <div class="item-row-title">
                        <span>${escapeHtml(tr(`Câu ${idx + 1}`, `Puzzle ${idx + 1}`))}</span>
                        <span class="badge badge-neutral">#${escapeHtml(pz.id)}</span>
                        <span class="badge badge-primary">Elo ${escapeHtml(pz.rating)}</span>
                      </div>
                      <div class="item-row-meta">${escapeHtml([movesArr.join(' '), ...tags].join(' · '))}</div>
                    </div>
                  </div>
                  <div class="item-row-actions">
                    <button type="button" class="btn btn-xs btn-primary" data-edit-pz="${escapeHtml(pz.id)}">${ICONS.edit} ${escapeHtml(tr('Sửa trong Studio', 'Edit in Studio'))}</button>
                    <button type="button" class="btn btn-xs btn-outline" data-dup-pz="${escapeHtml(pz.id)}">${ICONS.copy}</button>
                    <button type="button" class="btn btn-xs btn-outline" data-del-pz="${escapeHtml(pz.id)}">${ICONS.trash}</button>
                  </div>
                </div>
              `;
            })
            .join('')}
        </div>
        ${
          !pzItems.length && !pzLoading && !pzError
            ? `<div class="empty-state">${escapeHtml(tr('Chưa có câu đố nào trong chủ đề này.', 'No puzzles in this theme yet.'))}</div>`
            : ''
        }
        <div style="text-align:center;margin-top:12px;">
          ${
            pzLoading
              ? `<span class="field-hint">${escapeHtml(tr('Đang tải câu đố...', 'Loading puzzles...'))}</span>`
              : pzNext
                ? `<button type="button" class="btn btn-sm btn-outline" id="repo-pz-more">${escapeHtml(tr('Tải thêm', 'Load more'))}</button>`
                : ''
          }
        </div>
      `;
    }

    return `
      <div class="toolbar-bar">
        <div class="toolbar-group">
          <div class="breadcrumb">
            <button type="button" class="crumb-btn" id="pz-crumb-root">${escapeHtml(tr('Kho câu đố', 'Puzzle Library'))}</button>
            ${
              groupObj
                ? `<span class="crumb-sep">/</span><button type="button" class="crumb-btn" data-open-pz-group="${escapeHtml(groupObj.key)}">${escapeHtml(pick(groupObj.name))}</button>`
                : ''
            }
            ${
              pzTheme
                ? `<span class="crumb-sep">/</span><span style="font-weight:700;">${escapeHtml(themeTitle)}</span>`
                : ''
            }
          </div>
        </div>
        <div class="toolbar-group">
          <form id="repo-pz-id-form" style="display:flex;gap:6px;">
            <input type="text" id="repo-pz-id-input" class="input mono" value="${escapeHtml(pzSearchId)}" maxlength="8" placeholder="${escapeHtml(tr('Mở theo mã (vd 008D5)', 'Open by ID (e.g. 008D5)'))}" style="width:170px;height:30px;padding:4px 8px;" />
            <button type="submit" class="btn btn-sm btn-outline">${escapeHtml(tr('Mở', 'Open'))}</button>
          </form>
          <button type="button" class="btn btn-sm btn-outline" id="repo-refresh-pz">${ICONS.refresh} ${escapeHtml(tr('Tải lại', 'Refresh'))}</button>
        </div>
      </div>

      <div class="panel-card" style="flex:1;">
        <div class="panel-scroll">${bodyHtml}</div>
      </div>
    `;
  }

  function render() {
    if (!rootEl) return;
    const lib = getLibraryState().library || { exercises: [] };

    rootEl.innerHTML = `
      <div class="page-shell">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;">
          <div class="subtab-bar">
            <button type="button" class="subtab-btn ${subTab === 'exercises' ? 'active' : ''}" data-repo-sub="exercises">
              ${escapeHtml(tr(`Kho Bài tập trên Web (${(lib.exercises || []).length})`, `Web Exercise Library (${(lib.exercises || []).length})`))}
            </button>
            <button type="button" class="subtab-btn ${subTab === 'puzzles' ? 'active' : ''}" data-repo-sub="puzzles">
              ${escapeHtml(tr('Kho Câu đố trên Web', 'Web Puzzle Library'))}
            </button>
          </div>
        </div>
        ${subTab === 'exercises' ? renderExercisesRepo() : renderPuzzlesRepo()}
      </div>
    `;

    rootEl.querySelectorAll('[data-repo-sub]').forEach(btn => {
      btn.addEventListener('click', () => {
        subTab = btn.dataset.repoSub;
        render();
        if (subTab === 'puzzles' && !pzOverview) loadPuzzleOverview();
      });
    });

    if (subTab === 'exercises') {
      rootEl.querySelector('#repo-owner-select')?.addEventListener('change', async e => {
        const nextOwner = e.target.value || '';
        exFolderId = '';
        await onRefreshLibrary?.(nextOwner);
        render();
      });
      rootEl.querySelectorAll('[data-open-ex-folder]').forEach(el => {
        el.addEventListener('click', e => {
          if (e.target.closest('button[data-rename-folder], button[data-delete-folder]')) return;
          exFolderId = el.dataset.openExFolder || '';
          exSearch = '';
          render();
        });
      });
      rootEl.querySelector('#repo-ex-search')?.addEventListener('input', e => {
        exSearch = e.target.value;
        const pos = e.target.selectionStart;
        render();
        const input = rootEl.querySelector('#repo-ex-search');
        if (input) {
          input.focus();
          input.setSelectionRange(pos, pos);
        }
      });
      rootEl.querySelector('#repo-refresh-ex')?.addEventListener('click', async () => {
        await onRefreshLibrary?.(activeOwner());
        showToast(tr('Đã làm mới Kho bài tập.', 'Refreshed Exercise Library.'), 'success', 1800);
        render();
      });
      rootEl.querySelector('#repo-new-folder')?.addEventListener('click', async () => {
        const owner = activeOwner();
        const name = await promptInputModal({
          title: tr('Tạo thư mục trong Kho bài tập', 'Create Folder in Exercise Library'),
          label: tr('Tên thư mục:', 'Folder name:'),
          placeholder: tr('VD: Đòn chiến thuật ghim', 'e.g. Pin Tactics'),
          confirmLabel: tr('Tạo', 'Create'),
        });
        if (!name) return;
        const res = await window.hdcStudio.createFolder({
          owner,
          section: 'exercises',
          parentId: exFolderId,
          name,
          lang: getLang(),
        });
        if (!res.ok) {
          if (res.status === 401) return onSessionExpired?.(res.error);
          return showToast(res.error, 'danger');
        }
        await onRefreshLibrary?.(owner, res.library);
        showToast(tr(`Đã tạo thư mục "${name}".`, `Created folder "${name}".`), 'success');
        render();
      });
      rootEl.querySelectorAll('[data-rename-folder]').forEach(btn => {
        btn.addEventListener('click', async () => {
          const owner = activeOwner();
          const folder = (getLibraryState().library?.folders || []).find(f => f.id === btn.dataset.renameFolder);
          if (!folder) return;
          const nextName = await promptInputModal({
            title: tr('Đổi tên thư mục', 'Rename Folder'),
            label: tr('Tên mới:', 'New name:'),
            defaultValue: folder.name,
            confirmLabel: tr('Lưu', 'Save'),
          });
          if (!nextName || nextName === folder.name) return;
          const res = await window.hdcStudio.updateFolder({
            owner,
            folderId: folder.id,
            name: nextName,
            lang: getLang(),
          });
          if (!res.ok) {
            if (res.status === 401) return onSessionExpired?.(res.error);
            return showToast(res.error, 'danger');
          }
          await onRefreshLibrary?.(owner, res.library);
          render();
        });
      });
      rootEl.querySelectorAll('[data-delete-folder]').forEach(btn => {
        btn.addEventListener('click', async () => {
          const owner = activeOwner();
          const folder = (getLibraryState().library?.folders || []).find(f => f.id === btn.dataset.deleteFolder);
          if (!folder) return;
          const ok = await confirmModal({
            title: tr('Xóa thư mục trên web?', 'Delete web folder?'),
            message: tr(
              `Xóa thư mục "${folder.name}" và toàn bộ bài tập bên trong khỏi kho web?`,
              `Delete folder "${folder.name}" and all exercises inside from the web library?`,
            ),
            confirmLabel: tr('Xóa', 'Delete'),
            danger: true,
          });
          if (!ok) return;
          const res = await window.hdcStudio.deleteFolder({ owner, folderId: folder.id, lang: getLang() });
          if (!res.ok) {
            if (res.status === 401) return onSessionExpired?.(res.error);
            return showToast(res.error, 'danger');
          }
          await onRefreshLibrary?.(owner, res.library);
          showToast(tr('Đã xóa thư mục.', 'Folder deleted.'), 'success');
          render();
        });
      });
      const exById = id => (getLibraryState().library?.exercises || []).find(e => e.id === id);
      rootEl.querySelectorAll('[data-edit-ex]').forEach(btn => {
        btn.addEventListener('click', () => {
          const ex = exById(btn.dataset.editEx);
          if (ex && ex.type !== 'learn') onOpenExerciseInStudio?.(ex, { owner: activeOwner(), duplicate: false });
        });
      });
      rootEl.querySelectorAll('[data-dup-ex]').forEach(btn => {
        btn.addEventListener('click', () => {
          const ex = exById(btn.dataset.dupEx);
          if (ex && ex.type !== 'learn') onOpenExerciseInStudio?.(ex, { owner: activeOwner(), duplicate: true });
        });
      });
      rootEl.querySelectorAll('[data-del-ex]').forEach(btn => {
        btn.addEventListener('click', async () => {
          const owner = activeOwner();
          const ex = exById(btn.dataset.delEx);
          if (!ex) return;
          const ok = await confirmModal({
            title: tr('Xóa bài tập trên web?', 'Delete web exercise?'),
            message: tr(`Xóa "${pick(ex.question, ex.id)}" khỏi kho web?`, `Delete "${pick(ex.question, ex.id)}" from the web library?`),
            confirmLabel: tr('Xóa', 'Delete'),
            danger: true,
          });
          if (!ok) return;
          const res = await window.hdcStudio.deleteExercise({ owner, exerciseId: ex.id, lang: getLang() });
          if (!res.ok) {
            if (res.status === 401) return onSessionExpired?.(res.error);
            return showToast(res.error, 'danger');
          }
          await onRefreshLibrary?.(owner, res.library);
          showToast(tr('Đã xóa bài tập khỏi kho web.', 'Exercise deleted from web library.'), 'success');
          render();
        });
      });
    } else {
      rootEl.querySelector('#pz-crumb-root')?.addEventListener('click', () => {
        pzReqSeq += 1;
        pzLoading = false;
        pzGroup = '';
        pzTheme = '';
        pzItems = [];
        pzNext = '';
        render();
      });
      rootEl.querySelectorAll('[data-open-pz-group]').forEach(el => {
        el.addEventListener('click', () => {
          pzReqSeq += 1;
          pzLoading = false;
          pzGroup = el.dataset.openPzGroup;
          pzTheme = '';
          pzItems = [];
          pzNext = '';
          render();
        });
      });
      rootEl.querySelectorAll('[data-open-pz-theme]').forEach(el => {
        el.addEventListener('click', () => {
          pzTheme = el.dataset.openPzTheme;
          loadPuzzlePage(true);
        });
      });
      rootEl.querySelector('#repo-pz-more')?.addEventListener('click', () => loadPuzzlePage(false));
      rootEl.querySelector('#repo-refresh-pz')?.addEventListener('click', () => {
        loadPuzzleOverview();
        if (pzTheme) loadPuzzlePage(true);
      });
      rootEl.querySelector('#repo-pz-id-form')?.addEventListener('submit', e => {
        e.preventDefault();
        pzSearchId = rootEl.querySelector('#repo-pz-id-input')?.value || '';
        openPuzzleById(pzSearchId);
      });
      const pzById = id => pzItems.find(p => p.id === id);
      rootEl.querySelectorAll('[data-edit-pz]').forEach(btn => {
        btn.addEventListener('click', () => {
          const pz = pzById(btn.dataset.editPz);
          if (pz) onOpenPuzzleInStudio?.(pz, { duplicate: false });
        });
      });
      rootEl.querySelectorAll('[data-dup-pz]').forEach(btn => {
        btn.addEventListener('click', () => {
          const pz = pzById(btn.dataset.dupPz);
          if (pz) onOpenPuzzleInStudio?.(pz, { duplicate: true });
        });
      });
      rootEl.querySelectorAll('[data-del-pz]').forEach(btn => {
        btn.addEventListener('click', async () => {
          const pz = pzById(btn.dataset.delPz);
          if (!pz) return;
          const ok = await confirmModal({
            title: tr('Xóa câu đố trên web?', 'Delete web puzzle?'),
            message: tr(
              `Xóa câu đố #${pz.id} khỏi kho câu đố trên web?`,
              `Delete puzzle #${pz.id} from the web puzzle bank?`,
            ),
            confirmLabel: tr('Xóa', 'Delete'),
            danger: true,
          });
          if (!ok) return;
          const res = await window.hdcStudio.deletePuzzle({ puzzleId: pz.id, lang: getLang() });
          if (!res.ok) {
            if (res.status === 401) return onSessionExpired?.(res.error);
            return showToast(res.error, 'danger');
          }
          pzItems = pzItems.filter(p => p.id !== pz.id);
          loadPuzzleOverview();
          showToast(tr(`Đã xóa câu đố #${pz.id}.`, `Deleted puzzle #${pz.id}.`), 'success');
          render();
        });
      });
    }
  }

  return {
    mount(el) {
      rootEl = el;
      render();
      if (subTab === 'puzzles' && !pzOverview) loadPuzzleOverview();
    },
    unmount() {
      rootEl = null;
    },
    refreshPuzzles() {
      loadPuzzleOverview();
      if (pzTheme) loadPuzzlePage(true);
    },
    refresh() {
      render();
    },
  };
}

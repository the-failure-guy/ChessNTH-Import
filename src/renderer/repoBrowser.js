/**
 * "Kho" page: the web library in three tabs.
 * - Bài tập / Giáo trình: libraryView.js (folders as cards, entries as a list).
 * - Thử thách (/api/library/puzzles): browse by theme, open by ID, edit in the Studio, delete.
 */
import { formatSanLine } from '../shared/chessLogic.mjs';
import { getLang, localizeSan, pick, tr } from '../shared/i18n.mjs';
import { EDITABLE_THEME_CATEGORIES, PUZZLE_THEMES } from '../shared/puzzleThemes.mjs';
import { createLibraryView } from './libraryView.js';
import { confirmModal, escapeHtml, renderMiniBoardHtml, showToast } from './uiUtils.js';

const FOLDER_ICON =
  '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>';

export function createRepoBrowser({
  getLibraryState,
  onRefreshLibrary,
  onOpenExerciseInStudio,
  onOpenPuzzleInStudio,
  onNewExerciseInFolder,
  onSessionExpired,
}) {
  let rootEl = null;
  let subTab = 'exercises'; // 'exercises' | 'curriculum' | 'puzzles'

  const views = {
    exercises: createLibraryView({ section: 'exercises', getLibraryState, onRefreshLibrary, onOpenExerciseInStudio, onNewExerciseInFolder, onSessionExpired }),
    curriculum: createLibraryView({ section: 'curriculum', getLibraryState, onRefreshLibrary, onOpenExerciseInStudio, onNewExerciseInFolder, onSessionExpired }),
  };
  const unmountViews = () => Object.values(views).forEach(v => v.unmount());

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
    if (subTab === 'puzzles') renderPuzzles();
    renderTabs();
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
    renderPuzzles();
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
    renderPuzzles();
  }

  async function openPuzzleById(id) {
    const clean = String(id || '').trim();
    if (!/^[0-9A-Za-z]{1,8}$/.test(clean)) {
      showToast(tr('Mã thử thách không hợp lệ (VD: 008D5).', 'Invalid challenge ID (e.g. 008D5).'), 'warning');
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

  const fmt = n => (n === null || n === undefined ? '' : Number(n).toLocaleString(getLang() === 'en' ? 'en-US' : 'vi-VN'));

  const folderCard = (attrs, name, meta) => `
    <div class="lib-folder">
      <button type="button" class="lib-folder-open" ${attrs}>
        <span class="lib-folder-icon">${FOLDER_ICON}</span>
        <span class="lib-folder-text"><span class="lib-folder-name">${escapeHtml(name)}</span><span class="lib-folder-meta">${escapeHtml(meta)}</span></span>
      </button>
    </div>`;

  function puzzlesHtml() {
    const counts = pzOverview?.themes || {};
    const total = pzOverview?.total ?? null;
    const groupObj = pzGroup ? EDITABLE_THEME_CATEGORIES.find(g => g.key === pzGroup) : null;
    const themeTitle = pzTheme === 'all' ? tr('Tất cả thử thách', 'All challenges') : PUZZLE_THEMES[pzTheme] ? pick(PUZZLE_THEMES[pzTheme].name) : pzTheme;

    let body = '';
    if (!pzTheme && !pzGroup) {
      body = `
        <section class="lib-section">
          <h3 class="lib-h">${escapeHtml(tr('Nhóm chủ đề', 'Theme groups'))}</h3>
          <div class="lib-folders">
            ${folderCard('data-open-pz-theme="all"', tr('Tất cả thử thách', 'All challenges'), total !== null ? tr(`${fmt(total)} thử thách`, `${fmt(total)} challenges`) : '...')}
            ${EDITABLE_THEME_CATEGORIES.map(g =>
              folderCard(`data-open-pz-group="${escapeHtml(g.key)}"`, pick(g.name), tr(`${g.themes.length} chủ đề`, `${g.themes.length} themes`)),
            ).join('')}
          </div>
        </section>`;
    } else if (!pzTheme && groupObj) {
      body = `
        <section class="lib-section">
          <h3 class="lib-h">${escapeHtml(tr('Chủ đề', 'Themes'))}</h3>
          <div class="lib-folders">
            ${groupObj.themes
              .filter(k => PUZZLE_THEMES[k])
              .map(k =>
                folderCard(
                  `data-open-pz-theme="${escapeHtml(k)}"`,
                  pick(PUZZLE_THEMES[k].name),
                  counts[k] !== undefined ? tr(`${fmt(counts[k])} thử thách`, `${fmt(counts[k])} challenges`) : pick(PUZZLE_THEMES[k].desc),
                ),
              )
              .join('')}
          </div>
        </section>`;
    } else {
      body = `
        ${pzError ? `<div class="banner banner-danger">${escapeHtml(pzError)}</div>` : ''}
        <section class="lib-section">
          <h3 class="lib-h">${escapeHtml(themeTitle)}</h3>
          ${
            !pzItems.length && !pzLoading && !pzError
              ? `<div class="lib-empty">${escapeHtml(tr('Chưa có thử thách nào trong chủ đề này.', 'No challenges in this theme yet.'))}</div>`
              : `<div class="lib-table" role="table">
                   <div class="lib-tr lib-thead" role="row">
                     <span role="columnheader">${escapeHtml(tr('Thử thách', 'Challenge'))}</span>
                     <span role="columnheader">Elo</span>
                     <span role="columnheader">${escapeHtml(tr('Chủ đề', 'Themes'))}</span>
                     <span role="columnheader">${escapeHtml(tr('Mã', 'ID'))}</span>
                     <span role="columnheader" class="lib-th-actions">${escapeHtml(tr('Thao tác', 'Actions'))}</span>
                   </div>
                   ${pzItems
                     .map((pz, idx) => {
                       const movesArr = Array.isArray(pz.moves) ? pz.moves : String(pz.moves || '').trim().split(/\s+/).filter(Boolean);
                       const tags = (pz.themes || [])
                         .filter(t => PUZZLE_THEMES[t])
                         .slice(0, 3)
                         .map(t => pick(PUZZLE_THEMES[t].name));
                       return `
                         <div class="lib-tr lib-item" role="row">
                           <span role="cell" class="lib-cell-name">
                             ${renderMiniBoardHtml(pz.fen, { afterFirstMove: movesArr[0] || '' })}
                             <span class="lib-name-text">
                               <span class="lib-item-name">${escapeHtml(tr(`Câu ${idx + 1}`, `Challenge ${idx + 1}`))}</span>
                               <span class="lib-item-line">${escapeHtml(localizeSan(formatSanLine(pz.fen, movesArr) || movesArr.join(' ')))}</span>
                             </span>
                           </span>
                           <span role="cell"><span class="lib-badge limit">Elo ${escapeHtml(pz.rating)}</span></span>
                           <span role="cell" class="lib-muted">${escapeHtml(tags.join(', '))}</span>
                           <span role="cell" class="lib-muted">#${escapeHtml(pz.id)}</span>
                           <span role="cell" class="lib-cell-actions">
                             <button type="button" class="btn btn-sm btn-outline" data-edit-pz="${escapeHtml(pz.id)}">${escapeHtml(tr('Sửa', 'Edit'))}</button>
                             <button type="button" class="btn btn-sm btn-ghost" data-dup-pz="${escapeHtml(pz.id)}">${escapeHtml(tr('Nhân bản', 'Duplicate'))}</button>
                             <button type="button" class="btn btn-sm btn-ghost danger-text" data-del-pz="${escapeHtml(pz.id)}">${escapeHtml(tr('Xóa', 'Delete'))}</button>
                           </span>
                         </div>`;
                     })
                     .join('')}
                 </div>`
          }
          <div class="lib-more-row">
            ${
              pzLoading
                ? `<span class="field-hint">${escapeHtml(tr('Đang tải thử thách...', 'Loading challenges...'))}</span>`
                : pzNext
                  ? `<button type="button" class="btn btn-outline" id="repo-pz-more">${escapeHtml(tr('Tải thêm', 'Load more'))}</button>`
                  : ''
            }
          </div>
        </section>`;
    }

    return `
      <div class="lib-bar">
        <nav class="lib-crumbs" aria-label="${escapeHtml(tr('Vị trí', 'Location'))}">
          <button type="button" class="lib-crumb${pzTheme || groupObj ? '' : ' current'}" id="pz-crumb-root">${escapeHtml(tr('Thử thách', 'Challenges'))}</button>
          ${groupObj ? `<span class="lib-crumb-sep" aria-hidden="true">/</span><button type="button" class="lib-crumb${pzTheme ? '' : ' current'}" data-open-pz-group="${escapeHtml(groupObj.key)}">${escapeHtml(pick(groupObj.name))}</button>` : ''}
          ${pzTheme ? `<span class="lib-crumb-sep" aria-hidden="true">/</span><span class="lib-crumb current">${escapeHtml(themeTitle)}</span>` : ''}
        </nav>
        <div class="lib-actions">
          <form id="repo-pz-id-form" class="lib-inline-form">
            <input type="text" id="repo-pz-id-input" class="input mono" value="${escapeHtml(pzSearchId)}" maxlength="8" placeholder="${escapeHtml(tr('Mở theo mã (vd 008D5)', 'Open by ID (e.g. 008D5)'))}" />
            <button type="submit" class="btn btn-outline">${escapeHtml(tr('Mở', 'Open'))}</button>
          </form>
          <button type="button" class="btn btn-outline" id="repo-refresh-pz">${escapeHtml(tr('Tải lại', 'Refresh'))}</button>
        </div>
      </div>
      <div class="lib-scroll">${body}</div>
    `;
  }

  function renderPuzzles() {
    const host = rootEl?.querySelector('#repo-host');
    if (!host || subTab !== 'puzzles') return;
    host.innerHTML = puzzlesHtml();
    host.querySelector('#pz-crumb-root')?.addEventListener('click', () => {
      pzReqSeq += 1;
      pzLoading = false;
      pzGroup = '';
      pzTheme = '';
      pzItems = [];
      pzNext = '';
      renderPuzzles();
    });
    host.querySelectorAll('[data-open-pz-group]').forEach(el =>
      el.addEventListener('click', () => {
        pzReqSeq += 1;
        pzLoading = false;
        pzGroup = el.dataset.openPzGroup;
        pzTheme = '';
        pzItems = [];
        pzNext = '';
        renderPuzzles();
      }),
    );
    host.querySelectorAll('[data-open-pz-theme]').forEach(el =>
      el.addEventListener('click', () => {
        pzTheme = el.dataset.openPzTheme;
        loadPuzzlePage(true);
      }),
    );
    host.querySelector('#repo-pz-more')?.addEventListener('click', () => loadPuzzlePage(false));
    host.querySelector('#repo-refresh-pz')?.addEventListener('click', () => {
      loadPuzzleOverview();
      if (pzTheme) loadPuzzlePage(true);
    });
    host.querySelector('#repo-pz-id-form')?.addEventListener('submit', e => {
      e.preventDefault();
      pzSearchId = host.querySelector('#repo-pz-id-input')?.value || '';
      openPuzzleById(pzSearchId);
    });
    const pzById = id => pzItems.find(p => p.id === id);
    host.querySelectorAll('[data-edit-pz]').forEach(btn =>
      btn.addEventListener('click', () => {
        const pz = pzById(btn.dataset.editPz);
        if (pz) onOpenPuzzleInStudio?.(pz, { duplicate: false });
      }),
    );
    host.querySelectorAll('[data-dup-pz]').forEach(btn =>
      btn.addEventListener('click', () => {
        const pz = pzById(btn.dataset.dupPz);
        if (pz) onOpenPuzzleInStudio?.(pz, { duplicate: true });
      }),
    );
    host.querySelectorAll('[data-del-pz]').forEach(btn =>
      btn.addEventListener('click', async () => {
        const pz = pzById(btn.dataset.delPz);
        if (!pz) return;
        const ok = await confirmModal({
          title: tr('Xóa thử thách trên web?', 'Delete web challenge?'),
          message: tr(`Xóa thử thách #${pz.id} khỏi kho thử thách trên web?`, `Delete challenge #${pz.id} from the web challenge bank?`),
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
        showToast(tr(`Đã xóa thử thách #${pz.id}.`, `Deleted challenge #${pz.id}.`), 'success');
        renderPuzzles();
      }),
    );
  }

  function tabCounts() {
    const lib = getLibraryState().library || {};
    return {
      exercises: (lib.exercises || []).length,
      curriculum: (lib.documents || []).length,
      puzzles: pzOverview?.total ?? null,
    };
  }

  function renderTabs() {
    const bar = rootEl?.querySelector('#repo-tabs');
    if (!bar) return;
    const n = tabCounts();
    const tab = (key, label, count) => `
      <button type="button" role="tab" class="seg-btn ${subTab === key ? 'active' : ''}" aria-selected="${subTab === key}" data-repo-sub="${key}">
        ${escapeHtml(label)}${count !== null && count !== undefined ? ` <span class="seg-count">${escapeHtml(fmt(count))}</span>` : ''}
      </button>`;
    bar.innerHTML = tab('exercises', tr('Bài tập', 'Exercises'), n.exercises) + tab('curriculum', tr('Giáo trình', 'Curriculum'), n.curriculum) + tab('puzzles', tr('Thử thách', 'Challenges'), n.puzzles);
  }

  function mountTab() {
    unmountViews();
    const host = rootEl.querySelector('#repo-host');
    host.innerHTML = '';
    host.className = 'repo-host';
    if (subTab === 'puzzles') {
      renderPuzzles();
      if (!pzOverview) loadPuzzleOverview();
    } else {
      views[subTab].mount(host);
    }
  }

  function render() {
    if (!rootEl) return;
    unmountViews();
    const { owner = '', owners = [] } = getLibraryState();
    rootEl.innerHTML = `
      <div class="page">
        <div class="page-head">
          <div>
            <h1 class="page-title">${escapeHtml(tr('Kho trên web', 'Web library'))}</h1>
            <p class="page-sub">${escapeHtml(tr('Bài tập, giáo trình và thử thách đang có trên trang web.', 'Exercises, curriculum and challenges on the website.'))}</p>
          </div>
          <div class="page-actions">
            <label class="page-head-field" ${subTab === 'puzzles' ? 'hidden' : ''}>
              <span class="sr-only">${escapeHtml(tr('Kho', 'Library'))}</span>
              <select id="lib-owner" class="select">
                <option value="" ${!owner ? 'selected' : ''}>${escapeHtml(tr('Kho chung (Quản trị viên)', 'Shared Admin Library'))}</option>
                ${owners.map(o => `<option value="${escapeHtml(o.id)}" ${owner === o.id ? 'selected' : ''}>${escapeHtml(o.fullName || o.username)} (@${escapeHtml(o.username)})</option>`).join('')}
              </select>
            </label>
            <button type="button" class="btn btn-outline" id="lib-refresh">${escapeHtml(tr('Tải lại', 'Refresh'))}</button>
          </div>
        </div>
        <div class="seg" id="repo-tabs" role="tablist" aria-label="${escapeHtml(tr('Loại nội dung', 'Content type'))}"></div>
        <div id="repo-host" class="repo-host"></div>
      </div>
    `;
    renderTabs();
    rootEl.querySelector('#repo-tabs').addEventListener('click', e => {
      const btn = e.target.closest('[data-repo-sub]');
      if (!btn || btn.dataset.repoSub === subTab) return;
      subTab = btn.dataset.repoSub;
      rootEl.querySelector('.page-head-field').hidden = subTab === 'puzzles';
      renderTabs();
      mountTab();
    });
    rootEl.querySelector('#lib-refresh').addEventListener('click', async () => {
      if (subTab === 'puzzles') {
        loadPuzzleOverview();
        if (pzTheme) loadPuzzlePage(true);
        return;
      }
      await onRefreshLibrary?.(getLibraryState().owner || '');
    });
    rootEl.querySelector('#lib-owner').addEventListener('change', async e => {
      await onRefreshLibrary?.(e.target.value || '');
      views.exercises.goTo('');
      views.curriculum.goTo('');
    });
    mountTab();
  }

  return {
    mount(el) {
      rootEl = el;
      render();
    },
    unmount() {
      unmountViews();
      rootEl = null;
    },
    refreshPuzzles() {
      loadPuzzleOverview();
      if (pzTheme) loadPuzzlePage(true);
    },
    refresh() {
      if (!rootEl) return;
      // redraw in place: keeps the open folder and the search box
      const sel = rootEl.querySelector('#lib-owner');
      const { owner = '', owners = [] } = getLibraryState();
      if (sel && sel.options.length !== owners.length + 1) {
        sel.innerHTML = `<option value="">${escapeHtml(tr('Kho chung (Quản trị viên)', 'Shared Admin Library'))}</option>${owners
          .map(o => `<option value="${escapeHtml(o.id)}">${escapeHtml(o.fullName || o.username)} (@${escapeHtml(o.username)})</option>`)
          .join('')}`;
      }
      if (sel) sel.value = owner;
      renderTabs();
      if (subTab !== 'puzzles') views[subTab].refresh();
    },
  };
}

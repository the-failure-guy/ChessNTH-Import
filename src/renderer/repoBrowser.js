/**
 * Web Repository Browser Panel:
 * - "Kho giáo trình & bài tập" (/api/library/...): a file explorer (libraryExplorer.js).
 * - "Kho câu đố" (/api/library/puzzles): browse by theme, open by ID, edit in the Studio, delete.
 */
import { getLang, pick, tr } from '../shared/i18n.mjs';
import { EDITABLE_THEME_CATEGORIES, PUZZLE_THEMES } from '../shared/puzzleThemes.mjs';
import { createLibraryExplorer } from './libraryExplorer.js';
import { ICONS, confirmModal, escapeHtml, renderMiniBoardHtml, showToast } from './uiUtils.js';

export function createRepoBrowser({
  getLibraryState,
  onRefreshLibrary,
  onOpenExerciseInStudio,
  onOpenPuzzleInStudio,
  onNewExerciseInFolder,
  onSessionExpired,
}) {
  let rootEl = null;
  let subTab = 'exercises'; // 'exercises' (the library explorer) | 'puzzles'

  // The curriculum & exercise library (owner comes from the single source of truth in getLibraryState().owner)
  const explorer = createLibraryExplorer({
    getLibraryState,
    onRefreshLibrary,
    onOpenExerciseInStudio,
    onNewExerciseInFolder,
    onSessionExpired,
  });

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
    const lib = getLibraryState().library || { documents: [], exercises: [] };
    const libCount = (lib.documents || []).length + (lib.exercises || []).length;
    explorer.unmount();

    rootEl.innerHTML = `
      <div class="page-shell">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;">
          <div class="subtab-bar">
            <button type="button" class="subtab-btn ${subTab === 'exercises' ? 'active' : ''}" data-repo-sub="exercises">
              ${escapeHtml(tr(`Kho Giáo trình & Bài tập (${libCount})`, `Curriculum & Exercise Library (${libCount})`))}
            </button>
            <button type="button" class="subtab-btn ${subTab === 'puzzles' ? 'active' : ''}" data-repo-sub="puzzles">
              ${escapeHtml(tr('Kho Câu đố trên Web', 'Web Puzzle Library'))}
            </button>
          </div>
        </div>
        ${subTab === 'exercises' ? '<div class="lx-host"></div>' : renderPuzzlesRepo()}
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
      explorer.mount(rootEl.querySelector('.lx-host'));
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
      explorer.unmount();
      rootEl = null;
    },
    refreshPuzzles() {
      loadPuzzleOverview();
      if (pzTheme) loadPuzzlePage(true);
    },
    refresh() {
      // the explorer redraws itself in place, so a library refresh keeps its focus and scroll
      if (rootEl && subTab === 'exercises' && rootEl.querySelector('.lx-host')) {
        const tabBtn = rootEl.querySelector('[data-repo-sub="exercises"]');
        const lib = getLibraryState().library || {};
        const n = (lib.documents || []).length + (lib.exercises || []).length;
        if (tabBtn) tabBtn.textContent = tr(`Kho Giáo trình & Bài tập (${n})`, `Curriculum & Exercise Library (${n})`);
        explorer.refresh();
        return;
      }
      render();
    },
  };
}

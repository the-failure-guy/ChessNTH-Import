/**
 * "Mở từ kho web": pick an exercise or a puzzle already on the website and edit it in the Studio.
 *
 * pickExerciseFromLibrary(...) resolves { ex, owner, duplicate } or null.
 * pickPuzzleFromLibrary() resolves { pz, duplicate } or null.
 */
import { UCI_RE, formatSanLine } from '../shared/chessLogic.mjs';
import { getLang, localizeSan, pick, tr } from '../shared/i18n.mjs';
import { PUZZLE_THEMES } from '../shared/puzzleThemes.mjs';
import { escapeHtml, openModal, renderMiniBoardHtml, showToast } from './uiUtils.js';

const LIMIT = 80;

const fold = text =>
  String(text || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase();

const SEARCH_ICON =
  '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>';

function answerLine(ex) {
  const raw = String(ex.acceptedMoves || '').trim();
  if (!raw) return '';
  const tokens = raw.split(/\s+/).filter(Boolean);
  return localizeSan(tokens.every(t => UCI_RE.test(t)) ? formatSanLine(ex.fen, tokens) || raw : raw);
}

/**
 * @param {object} opts
 * @param {Array}  [opts.owners]  teachers' libraries [{ id, username, fullName }]
 * @param {string} [opts.owner]   library at first ('' = shared admin library)
 * @param {Function} [opts.onSessionExpired]
 */
export function pickExerciseFromLibrary({ owners = [], owner: initialOwner = '', onSessionExpired } = {}) {
  return new Promise(resolve => {
    let settled = false;
    const settle = v => {
      if (settled) return;
      settled = true;
      resolve(v);
    };
    let owner = initialOwner || '';
    let library = null;
    let query = '';

    openModal({
      title: tr('Mở bài tập từ kho web', 'Open an exercise from the web library'),
      width: 760,
      bodyHtml: `
        <div class="lp">
          <div class="lp-bar">
            <label class="lib-search lp-search">${SEARCH_ICON}<input type="search" id="lp-search" placeholder="${escapeHtml(tr('Tìm theo tên bài, thư mục hoặc mã...', 'Search by title, folder or ID...'))}" autocomplete="off" /></label>
            ${
              owners.length
                ? `<select id="lp-owner" class="select lp-owner" aria-label="${escapeHtml(tr('Kho', 'Library'))}">
                     <option value="">${escapeHtml(tr('Kho chung (Quản trị viên)', 'Shared Admin Library'))}</option>
                     ${owners.map(o => `<option value="${escapeHtml(o.id)}">${escapeHtml(`${o.fullName || o.username} (@${o.username})`)}</option>`).join('')}
                   </select>`
                : ''
            }
          </div>
          <div class="lp-status" id="lp-status"></div>
          <div class="lp-list" id="lp-list"></div>
        </div>`,
      onClose: () => settle(null),
      onMount: (body, close) => {
        const list = body.querySelector('#lp-list');
        const status = body.querySelector('#lp-status');
        const ownerSel = body.querySelector('#lp-owner');
        if (ownerSel) ownerSel.value = owner;

        const render = () => {
          if (!library) {
            list.innerHTML = `<div class="pd-empty">${escapeHtml(tr('Đang tải kho bài tập...', 'Loading the library...'))}</div>`;
            status.textContent = '';
            return;
          }
          const folders = library.folders || [];
          const byId = new Map(folders.map(f => [f.id, f]));
          const pathOf = id => {
            const names = [];
            let cur = byId.get(id);
            while (cur && names.length < 40) {
              names.unshift(cur.name);
              cur = cur.parentId ? byId.get(cur.parentId) : null;
            }
            return [tr('Bài tập', 'Exercises'), ...names].join(' / ');
          };
          const q = fold(query.trim());
          const all = (library.exercises || []).filter(ex => ex.type !== 'learn');
          const rows = all
            .map(ex => ({ ex, name: pick(ex.question, ex.id), path: pathOf(ex.folderId || '') }))
            .filter(r => !q || fold(`${r.name} ${r.path} ${r.ex.id}`).includes(q))
            .sort((a, b) => String(b.ex.updatedAt || b.ex.createdAt || '').localeCompare(String(a.ex.updatedAt || a.ex.createdAt || '')));
          status.textContent = q
            ? tr(`${rows.length} bài khớp "${query.trim()}"`, `${rows.length} match(es) for "${query.trim()}"`)
            : tr(`${all.length} bài tập · mới sửa gần đây trước`, `${all.length} exercises · most recently edited first`);
          list.innerHTML = rows.length
            ? rows
                .slice(0, LIMIT)
                .map(
                  ({ ex, name, path }) => `
                  <div class="lp-row" data-ex-id="${escapeHtml(ex.id)}">
                    ${renderMiniBoardHtml(ex.fen)}
                    <div class="lp-text">
                      <div class="lp-name">${escapeHtml(name)}</div>
                      <div class="lp-meta">${escapeHtml([path, answerLine(ex)].filter(Boolean).join(' · '))}</div>
                    </div>
                    <span class="lib-badge ${ex.maxMoves ? 'limit' : 'mate'}">${escapeHtml(ex.maxMoves ? tr(`${ex.maxMoves} nước`, `${ex.maxMoves} moves`) : tr('Chiếu hết', 'Checkmate'))}</span>
                    <div class="lp-actions">
                      <button type="button" class="btn btn-sm btn-ghost" data-dup-ex="${escapeHtml(ex.id)}">${escapeHtml(tr('Nhân bản', 'Duplicate'))}</button>
                      <button type="button" class="btn btn-sm btn-primary" data-edit-ex="${escapeHtml(ex.id)}">${escapeHtml(tr('Sửa', 'Edit'))}</button>
                    </div>
                  </div>`,
                )
                .join('') +
              (rows.length > LIMIT
                ? `<div class="pd-empty small">${escapeHtml(tr(`Còn ${rows.length - LIMIT} bài nữa: gõ thêm để lọc.`, `${rows.length - LIMIT} more: type to narrow down.`))}</div>`
                : '')
            : `<div class="pd-empty">${escapeHtml(q ? tr('Không có bài nào khớp.', 'No matches.') : tr('Kho này chưa có bài tập.', 'This library has no exercises yet.'))}</div>`;
        };

        const load = async () => {
          library = null;
          render();
          const res = await window.hdcStudio.getLibrary({ owner, lang: getLang() });
          if (!res?.ok) {
            if (res?.status === 401) {
              close();
              onSessionExpired?.(res.error);
              return;
            }
            showToast(res?.error || tr('Không tải được kho.', 'Could not load the library.'), 'danger');
            library = { folders: [], exercises: [] };
          } else {
            library = res.library || { folders: [], exercises: [] };
          }
          render();
        };

        list.addEventListener('click', e => {
          const btn = e.target.closest('[data-edit-ex], [data-dup-ex]');
          if (!btn) return;
          const id = btn.dataset.editEx || btn.dataset.dupEx;
          const ex = (library?.exercises || []).find(x => x.id === id);
          if (!ex) return;
          settle({ ex, owner, duplicate: Boolean(btn.dataset.dupEx) });
          close();
        });
        list.addEventListener('dblclick', e => {
          const row = e.target.closest('[data-ex-id]');
          if (!row || e.target.closest('button')) return;
          const ex = (library?.exercises || []).find(x => x.id === row.dataset.exId);
          if (!ex) return;
          settle({ ex, owner, duplicate: false });
          close();
        });
        body.querySelector('#lp-search').addEventListener('input', e => {
          query = e.target.value;
          render();
        });
        ownerSel?.addEventListener('change', () => {
          owner = ownerSel.value;
          load();
        });
        load();
        body.querySelector('#lp-search').focus();
      },
    });
  });
}

export function pickPuzzleFromLibrary({ onSessionExpired } = {}) {
  return new Promise(resolve => {
    let settled = false;
    const settle = v => {
      if (settled) return;
      settled = true;
      resolve(v);
    };
    let items = [];
    let next = '';
    let loading = false;

    openModal({
      title: tr('Mở thử thách từ kho web', 'Open a challenge from the web library'),
      width: 760,
      bodyHtml: `
        <div class="lp">
          <form class="lp-bar" id="lp-id-form">
            <input type="text" id="lp-id" class="input mono lp-id" maxlength="8" placeholder="${escapeHtml(tr('Mã thử thách (vd 008D5)', 'Challenge ID (e.g. 008D5)'))}" autocomplete="off" />
            <button type="submit" class="btn btn-primary">${escapeHtml(tr('Mở theo mã', 'Open by ID'))}</button>
          </form>
          <div class="lp-status" id="lp-status"></div>
          <div class="lp-list" id="lp-list"></div>
          <div class="lib-more-row" id="lp-more-row"></div>
        </div>`,
      onClose: () => settle(null),
      onMount: (body, close) => {
        const list = body.querySelector('#lp-list');
        const status = body.querySelector('#lp-status');
        const moreRow = body.querySelector('#lp-more-row');

        const fail = res => {
          if (res?.status === 401) {
            close();
            onSessionExpired?.(res.error);
            return;
          }
          showToast(res?.error || tr('Không tải được thử thách.', 'Could not load challenges.'), 'danger');
        };

        const render = () => {
          status.textContent = tr(`${items.length} thử thách trong kho`, `${items.length} challenges shown`);
          list.innerHTML = items.length
            ? items
                .map(pz => {
                  const moves = Array.isArray(pz.moves) ? pz.moves : String(pz.moves || '').trim().split(/\s+/).filter(Boolean);
                  const tags = (pz.themes || [])
                    .filter(t => PUZZLE_THEMES[t])
                    .slice(0, 3)
                    .map(t => pick(PUZZLE_THEMES[t].name));
                  return `
                    <div class="lp-row" data-pz-id="${escapeHtml(pz.id)}">
                      ${renderMiniBoardHtml(pz.fen, { afterFirstMove: moves[0] || '' })}
                      <div class="lp-text">
                        <div class="lp-name">#${escapeHtml(pz.id)}</div>
                        <div class="lp-meta">${escapeHtml([localizeSan(formatSanLine(pz.fen, moves) || moves.join(' ')), tags.join(', ')].filter(Boolean).join(' · '))}</div>
                      </div>
                      <span class="lib-badge limit">Elo ${escapeHtml(pz.rating)}</span>
                      <div class="lp-actions">
                        <button type="button" class="btn btn-sm btn-ghost" data-dup-pz="${escapeHtml(pz.id)}">${escapeHtml(tr('Nhân bản', 'Duplicate'))}</button>
                        <button type="button" class="btn btn-sm btn-primary" data-edit-pz="${escapeHtml(pz.id)}">${escapeHtml(tr('Sửa', 'Edit'))}</button>
                      </div>
                    </div>`;
                })
                .join('')
            : `<div class="pd-empty">${escapeHtml(loading ? tr('Đang tải thử thách...', 'Loading challenges...') : tr('Kho chưa có thử thách.', 'No challenges yet.'))}</div>`;
          moreRow.innerHTML = next && !loading ? `<button type="button" class="btn btn-outline" id="lp-more">${escapeHtml(tr('Tải thêm', 'Load more'))}</button>` : '';
        };

        const loadPage = async () => {
          loading = true;
          render();
          const res = await window.hdcStudio.listPuzzles({ theme: '', after: next, limit: 30, lang: getLang() });
          loading = false;
          if (!res?.ok) {
            fail(res);
            render();
            return;
          }
          items = items.concat(res.puzzles || []);
          next = res.next || '';
          render();
        };

        const choose = (pz, duplicate) => {
          settle({ pz, duplicate });
          close();
        };

        list.addEventListener('click', e => {
          const btn = e.target.closest('[data-edit-pz], [data-dup-pz]');
          if (!btn) return;
          const pz = items.find(p => p.id === (btn.dataset.editPz || btn.dataset.dupPz));
          if (pz) choose(pz, Boolean(btn.dataset.dupPz));
        });
        list.addEventListener('dblclick', e => {
          const row = e.target.closest('[data-pz-id]');
          if (!row || e.target.closest('button')) return;
          const pz = items.find(p => p.id === row.dataset.pzId);
          if (pz) choose(pz, false);
        });
        moreRow.addEventListener('click', e => {
          if (e.target.closest('#lp-more')) loadPage();
        });
        body.querySelector('#lp-id-form').addEventListener('submit', async e => {
          e.preventDefault();
          const id = body.querySelector('#lp-id').value.trim();
          if (!/^[0-9A-Za-z]{1,8}$/.test(id)) {
            showToast(tr('Mã thử thách không hợp lệ (VD: 008D5).', 'Invalid challenge ID (e.g. 008D5).'), 'warning');
            return;
          }
          const res = await window.hdcStudio.getPuzzle({ puzzleId: id, lang: getLang() });
          if (!res?.ok) return fail(res);
          choose(res.puzzle, false);
        });
        loadPage();
        body.querySelector('#lp-id').focus();
      },
    });
  });
}

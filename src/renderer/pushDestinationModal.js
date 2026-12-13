/**
 * Folder picker of the web library, as a plain list: the folders of one place, one picked
 * (radio), "›" opens a folder to go deeper, the path on top goes back, and a box below makes a
 * new folder right there. Used before pushing exercises ("Đẩy lên kho") and to move entries.
 *
 * pickLibraryFolder(...) resolves { owner, folderId, keepOwn } or null when cancelled.
 * chooseExerciseDestination(...) is the push question built on it.
 */
import { getLang, tr } from '../shared/i18n.mjs';
import { escapeHtml, openModal, showToast } from './uiUtils.js';

const LAST_KEY = 'hdc-push-destination';

/** The push destination used last time ({ owner, folderId }), to pre-select it. */
export function lastPushDestination() {
  try {
    const saved = JSON.parse(localStorage.getItem(LAST_KEY) || 'null');
    return saved && typeof saved === 'object' ? { owner: String(saved.owner || ''), folderId: String(saved.folderId || '') } : null;
  } catch {
    return null;
  }
}

function rememberDestination(owner, folderId) {
  try {
    localStorage.setItem(LAST_KEY, JSON.stringify({ owner, folderId }));
  } catch {}
}

const FOLDER_ICON =
  '<svg class="pd-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>';

const sectionRootLabel = section => (section === 'curriculum' ? tr('Giáo trình', 'Curriculum') : tr('Bài tập', 'Exercises'));

/**
 * @param {object} opts
 * @param {string} opts.title
 * @param {string} [opts.intro]          line under the title
 * @param {string} [opts.section]        'exercises' | 'curriculum'
 * @param {string} [opts.confirmLabel]
 * @param {string} [opts.targetLabel]    "Đẩy vào" / "Chuyển tới"
 * @param {Array}  [opts.owners]         teachers' libraries [{ id, username, fullName }]
 * @param {string} [opts.owner]          library at first ('' = shared admin library)
 * @param {boolean}[opts.lockOwner]
 * @param {string} [opts.folderId]       folder picked at first
 * @param {Array}  [opts.excludeIds]     folders that cannot be picked or entered (and their subfolders)
 * @param {boolean}[opts.canKeepOwn]     offer "keep each exercise's own folder"
 * @param {string} [opts.note]           warning line above the buttons
 * @param {Function} [opts.onLibraryChanged] (owner, library) after a folder is created
 */
export function pickLibraryFolder({
  title,
  intro = '',
  section = 'exercises',
  confirmLabel = tr('Chọn', 'Choose'),
  targetLabel = tr('Chọn', 'Target'),
  owners = [],
  owner: initialOwner = '',
  lockOwner = false,
  folderId: initialFolderId = '',
  excludeIds = [],
  canKeepOwn = false,
  note = '',
  onLibraryChanged,
} = {}) {
  return new Promise(resolve => {
    let settled = false;
    const settle = value => {
      if (settled) return;
      settled = true;
      resolve(value);
    };

    let owner = initialOwner || '';
    let folderId = initialFolderId || ''; // picked
    let browseId = ''; // the place whose folders are listed
    let folders = [];
    let items = [];
    let loading = true;
    let keepOwn = false;
    const itemsKey = section === 'curriculum' ? 'documents' : 'exercises';

    openModal({
      title,
      width: 600,
      bodyHtml: `
        <form id="pd-form" class="pd">
          ${intro ? `<p class="pd-intro">${escapeHtml(intro)}</p>` : ''}
          ${
            owners.length
              ? `<label class="field-group pd-owner">
                   <span class="field-label">${escapeHtml(tr('Kho', 'Library'))}</span>
                   <select id="pd-owner" class="select" ${lockOwner ? 'disabled' : ''}>
                     <option value="">${escapeHtml(tr('Kho chung (Quản trị viên)', 'Shared Admin Library'))}</option>
                     ${owners.map(o => `<option value="${escapeHtml(o.id)}">${escapeHtml(`${o.fullName || o.username} (@${o.username})`)}</option>`).join('')}
                   </select>
                 </label>`
              : ''
          }
          <div class="pd-head">
            <span class="field-label">${escapeHtml(tr('Thư mục', 'Folder'))}</span>
            <nav class="pd-crumbs" id="pd-crumbs" aria-label="${escapeHtml(tr('Vị trí thư mục', 'Folder path'))}"></nav>
          </div>
          <div class="pd-box" id="pd-box">
            <div class="pd-list" id="pd-list" role="radiogroup" aria-label="${escapeHtml(tr('Thư mục đích', 'Target folder'))}"></div>
            <div class="pd-new">
              <input type="text" id="pd-new-name" class="input" maxlength="120" autocomplete="off" />
              <button type="button" class="btn btn-outline" id="pd-new-ok">${escapeHtml(tr('Tạo thư mục', 'Create folder'))}</button>
            </div>
          </div>
          ${
            canKeepOwn
              ? `<label class="check-row pd-keep"><input type="checkbox" id="pd-keep" /> ${escapeHtml(
                  tr('Giữ thư mục riêng đã đặt cho từng bài', "Keep each exercise's own folder"),
                )}</label>`
              : ''
          }
          ${note ? `<p class="pd-note">${escapeHtml(note)}</p>` : ''}
          <div class="pd-foot">
            <span class="pd-target" id="pd-target"></span>
            <button type="button" class="btn btn-outline" id="pd-cancel">${escapeHtml(tr('Hủy', 'Cancel'))}</button>
            <button type="submit" class="btn btn-primary" id="pd-confirm">${escapeHtml(confirmLabel)}</button>
          </div>
        </form>
      `,
      onClose: () => settle(null),
      onMount: (body, close) => {
        const list = body.querySelector('#pd-list');
        const crumbs = body.querySelector('#pd-crumbs');
        const targetEl = body.querySelector('#pd-target');
        const ownerSel = body.querySelector('#pd-owner');
        const keepBox = body.querySelector('#pd-keep');
        const confirmBtn = body.querySelector('#pd-confirm');
        const newName = body.querySelector('#pd-new-name');
        const newBtn = body.querySelector('#pd-new-ok');
        if (ownerSel) ownerSel.value = owner;

        const byId = id => folders.find(f => f.id === id) || null;
        const blocked = new Set();
        const children = parentId =>
          folders
            .filter(f => (f.parentId || '') === (parentId || '') && !blocked.has(f.id))
            .sort((a, b) => a.name.localeCompare(b.name, 'vi', { sensitivity: 'base', numeric: true }));
        const countIn = id => items.filter(e => (e.folderId || '') === id).length;
        const chain = id => {
          const out = [];
          let cur = byId(id);
          while (cur && out.length < 40) {
            out.unshift(cur);
            cur = cur.parentId ? byId(cur.parentId) : null;
          }
          return out;
        };
        const pathOf = id => [sectionRootLabel(section), ...chain(id).map(f => f.name)].join(' / ');
        const nameOf = id => (id ? byId(id)?.name || '' : sectionRootLabel(section));
        const ownerLabel = () => {
          if (!owners.length) return '';
          if (!owner) return tr('Kho chung', 'Shared library');
          const o = owners.find(x => x.id === owner);
          return o ? o.fullName || o.username : owner;
        };

        const markBlocked = () => {
          blocked.clear();
          const stack = [...excludeIds];
          while (stack.length) {
            const id = stack.pop();
            if (blocked.has(id)) continue;
            blocked.add(id);
            folders.filter(f => f.parentId === id).forEach(f => stack.push(f.id));
          }
        };

        const row = (id, label, count, { here = false, canOpen = false } = {}) => `
          <div class="pd-row${folderId === id ? ' selected' : ''}" data-folder="${escapeHtml(id)}">
            <button type="button" class="pd-pick" role="radio" aria-checked="${folderId === id}" data-pick="${escapeHtml(id)}">
              <span class="pd-radio" aria-hidden="true"></span>
              ${FOLDER_ICON}
              <span class="pd-name">${escapeHtml(label)}${here ? ` <span class="pd-here">${escapeHtml(tr('(thư mục này)', '(this folder)'))}</span>` : ''}</span>
              <span class="pd-count">${escapeHtml(count ? tr(`${count} mục`, `${count} item(s)`) : '')}</span>
            </button>
            ${
              canOpen
                ? `<button type="button" class="pd-enter" data-enter="${escapeHtml(id)}" aria-label="${escapeHtml(tr(`Mở ${label}`, `Open ${label}`))}" title="${escapeHtml(tr('Mở thư mục', 'Open folder'))}">
                     <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>
                   </button>`
                : '<span class="pd-enter-gap"></span>'
            }
          </div>`;

        const render = () => {
          if (browseId && (!byId(browseId) || blocked.has(browseId))) browseId = '';
          crumbs.innerHTML = [
            `<button type="button" class="pd-crumb" data-crumb="">${escapeHtml(sectionRootLabel(section))}</button>`,
            ...chain(browseId).map(f => `<span aria-hidden="true">/</span><button type="button" class="pd-crumb" data-crumb="${escapeHtml(f.id)}">${escapeHtml(f.name)}</button>`),
          ].join('');
          if (loading) {
            list.innerHTML = `<div class="pd-empty">${escapeHtml(tr('Đang tải thư mục...', 'Loading folders...'))}</div>`;
          } else {
            const kids = children(browseId);
            list.innerHTML =
              row(browseId, nameOf(browseId), countIn(browseId), { here: true }) +
              kids.map(f => row(f.id, f.name, countIn(f.id) + children(f.id).length, { canOpen: true })).join('') +
              (kids.length ? '' : `<div class="pd-empty small">${escapeHtml(tr('Chưa có thư mục con.', 'No subfolders yet.'))}</div>`);
          }
          newName.placeholder = tr(`Tên thư mục mới trong "${nameOf(browseId)}"`, `New folder in "${nameOf(browseId)}"`);
          const where = [ownerLabel(), pathOf(folderId)].filter(Boolean).join(' › ');
          targetEl.innerHTML = keepOwn
            ? escapeHtml(tr('Mỗi bài vào thư mục riêng đã đặt trước đó.', 'Each exercise goes to its own folder.'))
            : `${escapeHtml(targetLabel)} <strong>${escapeHtml(where)}</strong>`;
          body.querySelector('#pd-box').classList.toggle('is-off', keepOwn);
          confirmBtn.disabled = loading;
          newBtn.disabled = loading || keepOwn;
          newName.disabled = loading || keepOwn;
        };

        const load = async () => {
          loading = true;
          render();
          const res = await window.hdcStudio.getLibrary({ owner, lang: getLang() });
          loading = false;
          if (!res?.ok) {
            showToast(res?.error || tr('Không tải được kho.', 'Could not load the library.'), 'danger');
            folders = [];
            items = [];
          } else {
            folders = (res.library?.folders || []).filter(f => (f.section || 'exercises') === section);
            items = res.library?.[itemsKey] || [];
          }
          markBlocked();
          if (folderId && (!byId(folderId) || blocked.has(folderId))) folderId = '';
          // open the place that holds the picked folder
          browseId = folderId ? byId(folderId)?.parentId || '' : '';
          render();
        };

        const createFolder = async () => {
          const name = newName.value.trim();
          if (!name) {
            newName.focus();
            return;
          }
          newBtn.disabled = true;
          const res = await window.hdcStudio.createFolder({ owner, section, parentId: browseId, name, lang: getLang() });
          if (!res?.ok) {
            newBtn.disabled = false;
            showToast(res?.error || tr('Không tạo được thư mục.', 'Could not create the folder.'), 'danger');
            return;
          }
          folders = (res.library?.folders || []).filter(f => (f.section || 'exercises') === section);
          items = res.library?.[itemsKey] || items;
          markBlocked();
          const created = res.folder || folders.find(f => f.name === name && (f.parentId || '') === browseId);
          if (created) folderId = created.id;
          newName.value = '';
          showToast(tr(`Đã tạo thư mục "${name}".`, `Created folder "${name}".`), 'success');
          await onLibraryChanged?.(owner, res.library);
          render();
        };

        list.addEventListener('click', e => {
          const enter = e.target.closest('[data-enter]');
          if (enter) {
            browseId = enter.dataset.enter;
            folderId = browseId;
            return render();
          }
          const pickBtn = e.target.closest('[data-pick]');
          if (!pickBtn) return;
          folderId = pickBtn.dataset.pick;
          render();
        });
        list.addEventListener('dblclick', e => {
          const pickBtn = e.target.closest('[data-pick]');
          if (!pickBtn || pickBtn.dataset.pick === browseId) return;
          browseId = pickBtn.dataset.pick;
          folderId = browseId;
          render();
        });
        crumbs.addEventListener('click', e => {
          const c = e.target.closest('[data-crumb]');
          if (!c) return;
          browseId = c.dataset.crumb;
          folderId = browseId;
          render();
        });
        newName.addEventListener('keydown', e => {
          if (e.key === 'Enter') {
            e.preventDefault();
            createFolder();
          }
        });
        newBtn.addEventListener('click', createFolder);
        ownerSel?.addEventListener('change', () => {
          owner = ownerSel.value;
          folderId = '';
          load();
        });
        keepBox?.addEventListener('change', () => {
          keepOwn = keepBox.checked;
          render();
        });
        body.querySelector('#pd-cancel').addEventListener('click', () => {
          settle(null);
          close();
        });
        body.querySelector('#pd-form').addEventListener('submit', e => {
          e.preventDefault();
          if (loading) return;
          settle({ owner, folderId, keepOwn });
          close();
        });

        load().then(() => confirmBtn.focus());
      },
    });
  });
}

/**
 * Asked before exercises are pushed: which library and folder they go to.
 * Resolves { owner, folderId, keepOwn } or null.
 */
export async function chooseExerciseDestination({
  exerciseCount,
  puzzleCount = 0,
  updateCount = 0,
  canKeepOwn = false,
  owners = [],
  owner = '',
  folderId = '',
  lockOwner = false,
  onLibraryChanged,
} = {}) {
  const total = exerciseCount + puzzleCount;
  const dest = await pickLibraryFolder({
    title: total > 1 ? tr(`Đẩy ${total} mục lên kho`, `Push ${total} items`) : tr('Đẩy lên kho', 'Push to the library'),
    intro: [
      tr(`${exerciseCount} bài tập`, `${exerciseCount} exercise(s)`),
      puzzleCount ? tr(`${puzzleCount} thử thách (vào Kho thử thách)`, `${puzzleCount} challenge(s) (to the challenge bank)`) : '',
    ]
      .filter(Boolean)
      .join(' · '),
    section: 'exercises',
    confirmLabel: tr('Đẩy lên', 'Push'),
    targetLabel: tr('Đẩy vào', 'Push to'),
    owners,
    owner,
    lockOwner,
    folderId,
    canKeepOwn,
    note: updateCount
      ? tr(
          `${updateCount} bài đã có trên web sẽ được cập nhật và chuyển vào thư mục này.`,
          `${updateCount} exercise(s) already on the web will be updated and moved here.`,
        )
      : '',
    onLibraryChanged,
  });
  if (dest && !dest.keepOwn) rememberDestination(dest.owner, dest.folderId);
  return dest;
}

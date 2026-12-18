/**
 * The web library ("Kho") for one section — exercises or curriculum documents — as a plain page:
 * a folder path, a search box, the folders of the current place as an even grid of cards, and the
 * entries as a simple list. Every action sits on the entry: its main button (Sửa / Mở) and a "⋯"
 * menu (rename, move, move limit, delete...). Word / PDF files dropped on the curriculum upload.
 */
import { openLectureStudio } from './lectureStudio.js';
import { UCI_RE, formatSanLine } from '../shared/chessLogic.mjs';
import { getLang, localizeSan, pick, tr } from '../shared/i18n.mjs';
import { pickLibraryFolder } from './pushDestinationModal.js';
import { confirmModal, escapeHtml, exerciseGoalBadge, openModal, promptInputModal, renderMiniBoardHtml, showToast } from './uiUtils.js';

const MAX_DROP_BYTES = 18 * 1024 * 1024;
const PAGE_SIZE = 60;

const IC = {
  folder:
    '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>',
  more: '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg>',
  search:
    '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>',
  doc: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h6"/></svg>',
};

/**
 * The move limit a folder name asks for: "Mate in 3", "mate-in-4", "M5", "Chiếu hết 3 nước",
 * "Chiếu hết sau 2 nước" -> 3, 4, 5, 3, 2; 0 when the name says nothing about it.
 */
export function moveLimitFromFolderName(name) {
  const text = String(name || '').normalize('NFC');
  const patterns = [
    /\bmate[\s_-]*in[\s_-]*(\d{1,3})\b/i,
    /\bm(\d{1,2})\b/i,
    /chi[eế]u\s*h[eế]t\s*(?:sau|trong)?\s*(\d{1,3})\s*n[uư][oớ]c/i,
    /(\d{1,3})\s*n[uư][oớ]c\s*chi[eế]u\s*h[eế]t/i,
  ];
  for (const re of patterns) {
    const m = text.match(re);
    const n = m ? Number(m[1]) : 0;
    if (Number.isInteger(n) && n >= 1 && n <= 100) return n;
  }
  return 0;
}

function formatDate(value) {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString(getLang() === 'en' ? 'en-GB' : 'vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

function formatSize(bytes) {
  const n = Number(bytes) || 0;
  if (!n) return '';
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
  return `${(n / 1048576).toFixed(1)} MB`;
}

const fold = text =>
  String(text || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase();

function readFileAsBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || '').replace(/^data:[^,]*,/, ''));
    reader.onerror = () => reject(reader.error || new Error('read failed'));
    reader.readAsDataURL(file);
  });
}

export function createLibraryView({
  section, // 'exercises' | 'curriculum'
  getLibraryState,
  onRefreshLibrary,
  onOpenExerciseInStudio,
  onNewExerciseInFolder,
  onSessionExpired,
}) {
  let rootEl = null;
  let folderId = '';
  let search = '';
  let shown = PAGE_SIZE;
  let busy = false;
  let menuEl = null;
  const itemsKey = section === 'curriculum' ? 'documents' : 'exercises';
  const rootLabel = section === 'curriculum' ? tr('Giáo trình', 'Curriculum') : tr('Bài tập', 'Exercises');

  const owner = () => getLibraryState().owner || '';
  const lib = () => {
    const l = getLibraryState().library || {};
    return {
      folders: (l.folders || []).filter(f => (f.section || 'exercises') === section),
      items: l[itemsKey] || [],
    };
  };
  const folderById = id => lib().folders.find(f => f.id === id) || null;
  const childFolders = parentId =>
    lib()
      .folders.filter(f => (f.parentId || '') === (parentId || ''))
      .sort((a, b) => a.name.localeCompare(b.name, 'vi', { sensitivity: 'base', numeric: true }));
  const subtreeIds = id => {
    const out = new Set([id]);
    const all = lib().folders;
    let grew = true;
    while (grew) {
      grew = false;
      for (const f of all) {
        if (f.parentId && out.has(f.parentId) && !out.has(f.id)) {
          out.add(f.id);
          grew = true;
        }
      }
    }
    return out;
  };
  const chain = id => {
    const out = [];
    let cur = folderById(id);
    while (cur && out.length < 40) {
      out.unshift(cur);
      cur = cur.parentId ? folderById(cur.parentId) : null;
    }
    return out;
  };
  const itemName = it => (section === 'curriculum' ? it.title || it.fileName || it.id : pick(it.question, it.id));
  const isLearn = it => section === 'exercises' && it.type === 'learn';

  /* ---------------------------------------------------------------- actions */

  function check(res) {
    if (res?.ok) return true;
    if (res?.status === 401) {
      onSessionExpired?.(res.error);
      return false;
    }
    showToast(res?.error || tr('Thao tác thất bại.', 'The action failed.'), 'danger', 5000);
    return false;
  }

  async function run(fn) {
    if (busy) {
      showToast(tr('Đang xử lý thao tác trước, vui lòng chờ...', 'Still working on the previous action...'), 'info', 1800);
      return;
    }
    busy = true;
    rootEl?.classList.add('is-busy');
    try {
      await fn();
    } finally {
      busy = false;
      rootEl?.classList.remove('is-busy');
    }
  }

  const applyLibrary = async res => {
    if (res?.library) await onRefreshLibrary?.(owner(), res.library);
  };

  function go(id) {
    folderId = id || '';
    search = '';
    shown = PAGE_SIZE;
    render();
    rootEl?.querySelector('.lib-scroll')?.scrollTo(0, 0);
  }

  async function newFolder(parentId = folderId) {
    const name = await promptInputModal({
      title: tr('Thư mục mới', 'New folder'),
      label: tr('Tên thư mục', 'Folder name'),
      placeholder: section === 'curriculum' ? tr('VD: Cấp độ Căn bản', 'e.g. Beginner level') : tr('VD: Mate in 3', 'e.g. Mate in 3'),
      confirmLabel: tr('Tạo thư mục', 'Create folder'),
    });
    if (!name) return;
    await run(async () => {
      const res = await window.hdcStudio.createFolder({ owner: owner(), section, parentId, name, lang: getLang() });
      if (!check(res)) return;
      await applyLibrary(res);
      showToast(tr(`Đã tạo thư mục "${name}".`, `Created folder "${name}".`), 'success');
    });
  }

  async function rename(kind, obj) {
    const current = kind === 'folder' ? obj.name : itemName(obj);
    const name = await promptInputModal({
      title: tr('Đổi tên', 'Rename'),
      label: kind === 'folder' ? tr('Tên thư mục', 'Folder name') : section === 'curriculum' ? tr('Tên tài liệu', 'Document title') : tr('Tên bài tập', 'Exercise title'),
      defaultValue: current,
      confirmLabel: tr('Lưu', 'Save'),
    });
    if (!name || name === current) return;
    await run(async () => {
      let res;
      if (kind === 'folder') {
        res = await window.hdcStudio.updateFolder({ owner: owner(), folderId: obj.id, name, lang: getLang() });
      } else if (section === 'curriculum') {
        res = await window.hdcStudio.updateDocument({ owner: owner(), documentId: obj.id, title: name, lang: getLang() });
      } else {
        const q = obj.question || {};
        // keep a separate English title; follow the Vietnamese one when they were the same
        const en = q.en && q.en !== q.vi ? q.en : name;
        res = await window.hdcStudio.renameExercise({ owner: owner(), exerciseId: obj.id, questionVi: name, questionEn: en, lang: getLang() });
        if (res?.ok && res.exercise && res.exercise.question?.vi !== name && pick(res.exercise.question) !== name) {
          await applyLibrary(res);
          showToast(
            tr(
              'Máy chủ web chưa hỗ trợ đổi tên nhanh bài tập. Hãy cập nhật web ChessNTH, hoặc đổi tên bằng "Sửa".',
              'The web server does not support quick exercise renames yet. Update ChessNTH, or rename via "Edit".',
            ),
            'warning',
            6500,
          );
          return;
        }
      }
      if (!check(res)) return;
      await applyLibrary(res);
      showToast(tr(`Đã đổi tên thành "${name}".`, `Renamed to "${name}".`), 'success');
    });
  }

  async function move(kind, obj) {
    const name = kind === 'folder' ? obj.name : itemName(obj);
    const dest = await pickLibraryFolder({
      title: tr(`Di chuyển "${name}"`, `Move "${name}"`),
      section,
      confirmLabel: tr('Chuyển tới đây', 'Move here'),
      targetLabel: tr('Chuyển tới', 'Move to'),
      owner: owner(),
      folderId: kind === 'folder' ? obj.parentId || '' : obj.folderId || '',
      excludeIds: kind === 'folder' ? [obj.id] : [],
      onLibraryChanged: (o, library) => (o === owner() ? onRefreshLibrary?.(o, library) : null),
    });
    if (!dest) return;
    const from = kind === 'folder' ? obj.parentId || '' : obj.folderId || '';
    if (dest.folderId === from) return;
    await run(async () => {
      const res = await window.hdcStudio.bulkLibraryChange({
        owner: owner(),
        action: 'move',
        section,
        folderIds: kind === 'folder' ? [obj.id] : [],
        itemIds: kind === 'folder' ? [] : [obj.id],
        targetFolderId: dest.folderId,
        lang: getLang(),
      });
      if (!check(res)) return;
      await applyLibrary(res);
      const where = dest.folderId ? folderById(dest.folderId)?.name || '' : rootLabel;
      showToast(tr(`Đã chuyển "${name}" tới "${where}".`, `Moved "${name}" to "${where}".`), 'success');
    });
  }

  async function remove(kind, obj) {
    const name = kind === 'folder' ? obj.name : itemName(obj);
    let inside = 0;
    if (kind === 'folder') {
      const ids = subtreeIds(obj.id);
      inside = lib().items.filter(it => ids.has(it.folderId)).length + ids.size - 1;
    }
    const ok = await confirmModal({
      title: tr('Xóa khỏi kho trên web?', 'Delete from the web library?'),
      message: tr(
        `Xóa vĩnh viễn "${name}"${inside ? ` cùng ${inside} mục bên trong` : ''}? Không thể hoàn tác.`,
        `Permanently delete "${name}"${inside ? ` and ${inside} item(s) inside` : ''}? This cannot be undone.`,
      ),
      confirmLabel: tr('Xóa', 'Delete'),
      danger: true,
    });
    if (!ok) return;
    await run(async () => {
      const res = await window.hdcStudio.bulkLibraryChange({
        owner: owner(),
        action: 'delete',
        section,
        folderIds: kind === 'folder' ? [obj.id] : [],
        itemIds: kind === 'folder' ? [] : [obj.id],
        lang: getLang(),
      });
      if (!check(res)) return;
      if (kind === 'folder' && subtreeIds(obj.id).has(folderId)) folderId = obj.parentId || '';
      await applyLibrary(res);
      showToast(tr(`Đã xóa "${name}".`, `Deleted "${name}".`), 'success');
    });
  }

  async function openDocument(doc, saveAs) {
    await run(async () => {
      const res = await window.hdcStudio.openDocument({
        owner: owner(),
        documentId: doc.id,
        fileName: doc.fileName || `${itemName(doc)}.pdf`,
        saveAs,
        lang: getLang(),
      });
      if (!check(res) || res.canceled) return;
      if (saveAs) showToast(tr(`Đã lưu ${res.fileName}.`, `Saved ${res.fileName}.`), 'success');
    });
  }

  async function uploadDocuments(files = null, target = folderId) {
    await run(async () => {
      const res = await window.hdcStudio.uploadDocuments({
        owner: owner(),
        folderId: target,
        files: files || undefined,
        title: tr('Tải tài liệu lên Giáo trình', 'Upload documents to Curriculum'),
        lang: getLang(),
      });
      if (!check(res) || res.canceled) return;
      await applyLibrary(res);
      const n = (res.uploaded || []).length;
      showToast(tr(`Đã tải lên ${n} tài liệu.`, `Uploaded ${n} document(s).`), 'success');
    });
  }

  async function uploadDropped(fileList) {
    const files = [...fileList];
    const ok = files.filter(f => /\.(pdf|docx?)$/i.test(f.name));
    if (!ok.length) {
      showToast(tr('Chỉ nhận file Word (.doc, .docx) hoặc PDF (.pdf).', 'Only Word (.doc, .docx) or PDF (.pdf) files are accepted.'), 'warning');
      return;
    }
    const tooBig = ok.find(f => f.size > MAX_DROP_BYTES);
    if (tooBig) {
      showToast(tr(`File ${tooBig.name} quá lớn (tối đa 18 MB).`, `${tooBig.name} is too large (maximum 18 MB).`), 'warning');
      return;
    }
    const payload = [];
    for (const f of ok) payload.push({ fileName: f.name, contentBase64: await readFileAsBase64(f) });
    await uploadDocuments(payload, folderId);
    if (ok.length < files.length) {
      showToast(tr(`Bỏ qua ${files.length - ok.length} file không phải Word / PDF.`, `Skipped ${files.length - ok.length} non Word / PDF file(s).`), 'warning');
    }
  }

  /** Exercises in a folder and, with includeSubfolders, all of its subfolders. */
  const exercisesUnder = (id, includeSubfolders = true) => {
    const ids = includeSubfolders ? subtreeIds(id) : new Set([id]);
    return lib().items.filter(e => ids.has(e.folderId || ''));
  };

  /**
   * "Giới hạn số nước" for exercise folders. One folder: that folder. From the toolbar: every folder
   * of the current place, ticked when its name gives a number ("Mate in 3" -> 3). Only ticked rows
   * change; a blank number means "until checkmate".
   */
  function editMoveLimits(folders) {
    if (!folders.length) {
      showToast(tr('Ở đây chưa có thư mục nào.', 'There are no folders here.'), 'info');
      return;
    }
    const rows = folders.map(f => {
      const fromName = moveLimitFromFolderName(f.name);
      const limits = [...new Set(exercisesUnder(f.id).map(e => Number(e.maxMoves) || 0))];
      const value = fromName || (limits.length === 1 && limits[0] ? limits[0] : '');
      return { ...f, value: value ? String(value) : '', on: folders.length === 1 || Boolean(fromName), depth: chain(f.id).length };
    });
    openModal({
      title: folders.length === 1 ? tr(`Giới hạn số nước – ${folders[0].name}`, `Move limit – ${folders[0].name}`) : tr('Giới hạn số nước theo thư mục', 'Move limits by folder'),
      width: 560,
      bodyHtml: `
        <form id="ml-form" class="ml">
          <p class="ml-hint">${escapeHtml(
            tr(
              'Mọi bài tập trong thư mục được chọn sẽ dùng số nước này (học sinh phải chiếu hết trong số nước đó). Để trống = đánh đến khi chiếu hết.',
              'Every exercise in a ticked folder gets this limit (students must mate within that many moves). Blank = until checkmate.',
            ),
          )}</p>
          <div class="ml-list">
            ${rows
              .map(
                (r, i) => `
                <div class="ml-row">
                  <label class="ml-name">
                    <input type="checkbox" data-ml-on="${i}" ${r.on ? 'checked' : ''} ${folders.length === 1 ? 'hidden' : ''} />
                    ${IC.folder}<span>${escapeHtml(r.name)}</span>
                  </label>
                  <span class="ml-count" data-ml-count="${i}"></span>
                  <input type="number" class="input ml-input" data-ml-index="${i}" min="1" max="100" step="1" value="${escapeHtml(r.value)}"
                    placeholder="${escapeHtml(tr('Chiếu hết', 'Mate'))}" aria-label="${escapeHtml(tr(`Số nước cho ${r.name}`, `Moves for ${r.name}`))}" />
                </div>`,
              )
              .join('')}
          </div>
          <label class="check-row"><input type="checkbox" id="ml-sub" checked /> ${escapeHtml(tr('Áp dụng cho cả thư mục con', 'Include subfolders'))}</label>
          <div class="modal-actions">
            <button type="button" class="btn btn-outline" id="ml-cancel">${escapeHtml(tr('Hủy', 'Cancel'))}</button>
            <button type="submit" class="btn btn-primary">${escapeHtml(tr('Áp dụng', 'Apply'))}</button>
          </div>
        </form>`,
      onMount: (body, close) => {
        const sub = body.querySelector('#ml-sub');
        const counts = () =>
          rows.forEach((r, i) => {
            body.querySelector(`[data-ml-count="${i}"]`).textContent = tr(`${exercisesUnder(r.id, sub.checked).length} bài`, `${exercisesUnder(r.id, sub.checked).length}`);
          });
        counts();
        sub.addEventListener('change', counts);
        body.querySelectorAll('.ml-input').forEach(input =>
          input.addEventListener('input', () => {
            const on = body.querySelector(`[data-ml-on="${input.dataset.mlIndex}"]`);
            if (on) on.checked = true;
          }),
        );
        body.querySelector('#ml-cancel').addEventListener('click', close);
        body.querySelector('#ml-form').addEventListener('submit', async e => {
          e.preventDefault();
          const plan = [];
          for (const [i, r] of rows.entries()) {
            if (!body.querySelector(`[data-ml-on="${i}"]`).checked) continue;
            const input = body.querySelector(`[data-ml-index="${i}"]`);
            const raw = input.value.trim();
            const n = raw === '' ? null : Number(raw);
            if (n !== null && !(Number.isInteger(n) && n >= 1 && n <= 100)) {
              showToast(tr('Giới hạn số nước đi phải là số nguyên từ 1 đến 100.', 'Move limit must be a whole number from 1 to 100.'), 'warning');
              input.focus();
              return;
            }
            plan.push({ ...r, maxMoves: n });
          }
          if (!plan.length) {
            showToast(tr('Hãy chọn ít nhất một thư mục.', 'Tick at least one folder.'), 'info');
            return;
          }
          const includeSubfolders = sub.checked;
          close();
          plan.sort((a, b) => a.depth - b.depth); // parents first, so a subfolder keeps its own number
          await run(async () => {
            const done = [];
            let last = null;
            for (const f of plan) {
              const res = await window.hdcStudio.setFolderMaxMoves({ owner: owner(), folderId: f.id, maxMoves: f.maxMoves, includeSubfolders, lang: getLang() });
              if (!check(res)) break;
              last = res;
              done.push(`${f.name}: ${f.maxMoves ? tr(`${f.maxMoves} nước`, `${f.maxMoves} moves`) : tr('chiếu hết', 'mate')} (${Number(res.updated) || 0})`);
            }
            if (last) await applyLibrary(last);
            if (done.length) showToast(tr(`Đã cập nhật giới hạn số nước — ${done.join('; ')}.`, `Move limits updated — ${done.join('; ')}.`), 'success', 6000);
          });
        });
        const firstOn = rows.findIndex(r => r.on);
        body.querySelector(`[data-ml-index="${Math.max(0, firstOn)}"]`)?.focus();
      },
    });
  }

  /* ------------------------------------------------------------------- menu */

  function closeMenu() {
    menuEl?.remove();
    menuEl = null;
    document.removeEventListener('mousedown', onOutside, true);
    window.removeEventListener('keydown', onMenuKey, true);
  }
  const onOutside = e => {
    if (menuEl && !menuEl.contains(e.target)) closeMenu();
  };
  const onMenuKey = e => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      closeMenu();
    }
  };

  function openMenu(anchor, items) {
    closeMenu();
    menuEl = document.createElement('div');
    menuEl.className = 'lib-menu';
    menuEl.setAttribute('role', 'menu');
    menuEl.innerHTML = items
      .map((it, i) =>
        it === '-'
          ? '<div class="lib-menu-sep"></div>'
          : `<button type="button" role="menuitem" class="lib-menu-item${it.danger ? ' danger' : ''}" data-menu-idx="${i}">${escapeHtml(it.label)}</button>`,
      )
      .join('');
    document.body.appendChild(menuEl);
    const r = anchor.getBoundingClientRect();
    const m = menuEl.getBoundingClientRect();
    menuEl.style.left = `${Math.max(8, Math.min(r.right - m.width, window.innerWidth - m.width - 8))}px`;
    menuEl.style.top = `${r.bottom + 4 + m.height > window.innerHeight ? Math.max(8, r.top - m.height - 4) : r.bottom + 4}px`;
    menuEl.addEventListener('click', e => {
      const btn = e.target.closest('[data-menu-idx]');
      if (!btn) return;
      const item = items[Number(btn.dataset.menuIdx)];
      closeMenu();
      item?.run?.();
    });
    setTimeout(() => {
      document.addEventListener('mousedown', onOutside, true);
      window.addEventListener('keydown', onMenuKey, true);
    });
    menuEl.querySelector('button')?.focus();
  }

  function folderMenu(f) {
    const items = [{ label: tr('Mở', 'Open'), run: () => go(f.id) }];
    if (section === 'exercises') {
      items.push({ label: tr('Tạo bài tập mới ở đây', 'New exercise here'), run: () => onNewExerciseInFolder?.(f.id, owner()) });
      items.push({ label: tr('Giới hạn số nước...', 'Move limit...'), run: () => editMoveLimits([f]) });
    } else {
      items.push({ label: tr('Tải tài liệu lên đây...', 'Upload documents here...'), run: () => uploadDocuments(null, f.id) });
    }
    items.push('-');
    items.push({ label: tr('Đổi tên...', 'Rename...'), run: () => rename('folder', f) });
    items.push({ label: tr('Di chuyển...', 'Move...'), run: () => move('folder', f) });
    items.push('-');
    items.push({ label: tr('Xóa', 'Delete'), danger: true, run: () => remove('folder', f) });
    return items;
  }

  function itemMenu(it) {
    const items = [];
    if (section === 'exercises') {
      items.push({ label: tr('Nhân bản trong Studio', 'Duplicate in Studio'), run: () => onOpenExerciseInStudio?.(it, { owner: owner(), duplicate: true }) });
    } else {
      items.push({ label: tr('Tạo video bài giảng...', 'Make lecture video...'), run: () => openLectureStudio({ libraryDocument: { owner: owner(), documentId: it.id, fileName: it.fileName || `${itemName(it)}.pdf` } }) });
      items.push({ label: tr('Tải về máy...', 'Download...'), run: () => openDocument(it, true) });
    }
    items.push({ label: tr('Đổi tên...', 'Rename...'), run: () => rename('item', it) });
    items.push({ label: tr('Di chuyển...', 'Move...'), run: () => move('item', it) });
    items.push('-');
    items.push({ label: tr('Xóa', 'Delete'), danger: true, run: () => remove('item', it) });
    return items;
  }

  /* ----------------------------------------------------------------- render */

  function itemInfo(it) {
    if (section === 'curriculum') {
      const isPdf = it.fileType === 'pdf' || /\.pdf$/i.test(it.fileName || '');
      return { badge: isPdf ? 'PDF' : 'Word', badgeCls: 'neutral', sub: formatSize(it.fileSize), line: '' };
    }
    if (isLearn(it)) return { badge: tr('Học cờ', 'Learn'), badgeCls: 'neutral', sub: tr('Chỉ sửa trên web', 'Edit on the web'), line: '' };
    const raw = String(it.acceptedMoves || '').trim();
    let line = '';
    if (raw) {
      const tokens = raw.split(/\s+/).filter(Boolean);
      line = localizeSan(tokens.length && tokens.every(t => UCI_RE.test(t)) ? formatSanLine(it.fen, tokens) || raw : raw);
    }
    return {
      badge: exerciseGoalBadge(it).text,
      badgeCls: exerciseGoalBadge(it).cls,
      sub: it.playMode === 'two_players' ? tr('Hai người', '2 players') : 'Stockfish',
      line,
    };
  }

  function render() {
    if (!rootEl) return;
    closeMenu();
    if (folderId && !folderById(folderId)) folderId = '';
    const q = fold(search.trim());
    let folders;
    let items;
    if (q) {
      // search the current folder and everything under it
      const ids = folderId ? subtreeIds(folderId) : null;
      folders = lib().folders.filter(f => (!ids || (ids.has(f.id) && f.id !== folderId)) && fold(f.name).includes(q));
      items = lib().items.filter(it => (!ids || ids.has(it.folderId || '')) && fold(`${itemName(it)} ${it.id}`).includes(q));
    } else {
      folders = childFolders(folderId);
      items = lib().items.filter(it => (it.folderId || '') === folderId);
    }
    items = items.slice().sort((a, b) => itemName(a).localeCompare(itemName(b), 'vi', { sensitivity: 'base', numeric: true }));
    const total = items.length;
    const visible = items.slice(0, shown);
    const crumbs = chain(folderId);
    const here = folderId ? folderById(folderId)?.name : rootLabel;
    const pathOf = f => chain(f.parentId || '').map(x => x.name).join(' / ');

    rootEl.innerHTML = `
      <div class="lib-bar">
        <nav class="lib-crumbs" aria-label="${escapeHtml(tr('Vị trí', 'Location'))}">
          <button type="button" class="lib-crumb${folderId ? '' : ' current'}" data-go="">${escapeHtml(rootLabel)}</button>
          ${crumbs
            .map(
              (f, i) =>
                `<span class="lib-crumb-sep" aria-hidden="true">/</span><button type="button" class="lib-crumb${i === crumbs.length - 1 ? ' current' : ''}" data-go="${escapeHtml(f.id)}">${escapeHtml(f.name)}</button>`,
            )
            .join('')}
        </nav>
        <div class="lib-actions">
          <label class="lib-search">${IC.search}<input type="search" id="lib-search" value="${escapeHtml(search)}" placeholder="${escapeHtml(tr(`Tìm trong ${here}...`, `Search ${here}...`))}" autocomplete="off" /></label>
          ${
            section === 'exercises'
              ? `<button type="button" class="btn btn-outline" id="lib-move-limits">${escapeHtml(tr('Giới hạn số nước', 'Move limits'))}</button>`
              : ''
          }
          ${
            section === 'curriculum'
              ? `<button type="button" class="btn btn-outline" id="lib-lecture-video">${escapeHtml(tr('Tạo video bài giảng', 'Make lecture video'))}</button>`
              : ''
          }
          <button type="button" class="btn btn-outline" id="lib-new-folder">${escapeHtml(tr('Thư mục mới', 'New folder'))}</button>
          ${
            section === 'exercises'
              ? `<button type="button" class="btn btn-primary" id="lib-new-item">${escapeHtml(tr('Bài tập mới', 'New exercise'))}</button>`
              : `<button type="button" class="btn btn-primary" id="lib-new-item">${escapeHtml(tr('Tải tài liệu lên', 'Upload documents'))}</button>`
          }
        </div>
      </div>

      <div class="lib-scroll">
        ${
          folders.length
            ? `<section class="lib-section">
                 <h3 class="lib-h">${escapeHtml(q ? tr(`Thư mục (${folders.length})`, `Folders (${folders.length})`) : tr('Thư mục', 'Folders'))}</h3>
                 <div class="lib-folders">
                   ${folders
                     .map(f => {
                       const n = childFolders(f.id).length + lib().items.filter(it => (it.folderId || '') === f.id).length;
                       const meta = [n ? tr(`${n} mục`, `${n} item(s)`) : tr('Trống', 'Empty'), q && f.parentId ? pathOf(f) : ''].filter(Boolean).join(' · ');
                       return `
                         <div class="lib-folder" data-folder-id="${escapeHtml(f.id)}" data-drop-folder="${escapeHtml(f.id)}">
                           <button type="button" class="lib-folder-open" data-go="${escapeHtml(f.id)}">
                             <span class="lib-folder-icon">${IC.folder}</span>
                             <span class="lib-folder-text"><span class="lib-folder-name">${escapeHtml(f.name)}</span><span class="lib-folder-meta">${escapeHtml(meta)}</span></span>
                           </button>
                           <button type="button" class="lib-more" data-folder-menu="${escapeHtml(f.id)}" aria-label="${escapeHtml(tr(`Thao tác với ${f.name}`, `Actions for ${f.name}`))}">${IC.more}</button>
                         </div>`;
                     })
                     .join('')}
                 </div>
               </section>`
            : ''
        }

        <section class="lib-section">
          <h3 class="lib-h">${escapeHtml(
            section === 'curriculum' ? tr(`Tài liệu (${total})`, `Documents (${total})`) : tr(`Bài tập (${total})`, `Exercises (${total})`),
          )}</h3>
          ${
            total === 0
              ? `<div class="lib-empty">${escapeHtml(
                  q
                    ? tr('Không có kết quả phù hợp.', 'No matches.')
                    : section === 'curriculum'
                      ? tr('Chưa có tài liệu ở đây. Bấm "Tải tài liệu lên" hoặc kéo thả file Word / PDF vào đây.', 'No documents here yet. Click "Upload documents" or drop Word / PDF files here.')
                      : tr('Chưa có bài tập ở đây. Bấm "Bài tập mới" để tạo trong Studio.', 'No exercises here yet. Click "New exercise" to make one in the Studio.'),
                )}</div>`
              : `<div class="lib-table" role="table">
                   <div class="lib-tr lib-thead" role="row">
                     <span role="columnheader">${escapeHtml(section === 'curriculum' ? tr('Tài liệu', 'Document') : tr('Tên bài', 'Title'))}</span>
                     <span role="columnheader">${escapeHtml(section === 'curriculum' ? tr('Loại', 'Type') : tr('Mục tiêu', 'Goal'))}</span>
                     <span role="columnheader">${escapeHtml(section === 'curriculum' ? tr('Dung lượng', 'Size') : tr('Đối thủ', 'Opponent'))}</span>
                     <span role="columnheader">${escapeHtml(tr('Cập nhật', 'Updated'))}</span>
                     <span role="columnheader" class="lib-th-actions">${escapeHtml(tr('Thao tác', 'Actions'))}</span>
                   </div>
                   ${visible
                     .map(it => {
                       const info = itemInfo(it);
                       const learn = isLearn(it);
                       return `
                         <div class="lib-tr lib-item" role="row" data-item-id="${escapeHtml(it.id)}">
                           <span role="cell" class="lib-cell-name">
                             ${section === 'exercises' ? renderMiniBoardHtml(it.fen) : `<span class="lib-doc-icon">${IC.doc}</span>`}
                             <span class="lib-name-text">
                               <span class="lib-item-name">${escapeHtml(itemName(it))}</span>
                               ${info.line ? `<span class="lib-item-line">${escapeHtml(info.line)}</span>` : ''}
                               ${q && it.folderId ? `<span class="lib-item-line">${escapeHtml(chain(it.folderId).map(x => x.name).join(' / '))}</span>` : ''}
                             </span>
                           </span>
                           <span role="cell"><span class="lib-badge ${info.badgeCls}">${escapeHtml(info.badge)}</span></span>
                           <span role="cell" class="lib-muted">${escapeHtml(info.sub)}</span>
                           <span role="cell" class="lib-muted">${escapeHtml(formatDate(it.updatedAt || it.uploadedAt || it.createdAt))}</span>
                           <span role="cell" class="lib-cell-actions">
                             ${
                               learn
                                 ? ''
                                 : section === 'exercises'
                                   ? `<button type="button" class="btn btn-sm btn-outline" data-edit-item="${escapeHtml(it.id)}">${escapeHtml(tr('Sửa', 'Edit'))}</button>`
                                   : `<button type="button" class="btn btn-sm btn-outline" data-open-item="${escapeHtml(it.id)}">${escapeHtml(tr('Mở', 'Open'))}</button>`
                             }
                             ${learn ? '' : `<button type="button" class="lib-more" data-item-menu="${escapeHtml(it.id)}" aria-label="${escapeHtml(tr(`Thao tác với ${itemName(it)}`, `Actions for ${itemName(it)}`))}">${IC.more}</button>`}
                           </span>
                         </div>`;
                     })
                     .join('')}
                 </div>
                 ${
                   total > shown
                     ? `<div class="lib-more-row"><button type="button" class="btn btn-outline" id="lib-show-more">${escapeHtml(
                         tr(`Xem thêm (${total - shown} còn lại)`, `Show more (${total - shown} left)`),
                       )}</button></div>`
                     : ''
                 }`
          }
        </section>
      </div>
    `;
  }

  /* ----------------------------------------------------------------- events */

  function onClick(e) {
    const goBtn = e.target.closest('[data-go]');
    if (goBtn) return go(goBtn.dataset.go);
    const fm = e.target.closest('[data-folder-menu]');
    if (fm) {
      const f = folderById(fm.dataset.folderMenu);
      if (f) openMenu(fm, folderMenu(f));
      return;
    }
    const im = e.target.closest('[data-item-menu]');
    if (im) {
      const it = lib().items.find(x => x.id === im.dataset.itemMenu);
      if (it) openMenu(im, itemMenu(it));
      return;
    }
    const edit = e.target.closest('[data-edit-item]');
    if (edit) {
      const it = lib().items.find(x => x.id === edit.dataset.editItem);
      if (it) onOpenExerciseInStudio?.(it, { owner: owner(), duplicate: false });
      return;
    }
    const open = e.target.closest('[data-open-item]');
    if (open) {
      const it = lib().items.find(x => x.id === open.dataset.openItem);
      if (it) openDocument(it, false);
      return;
    }
    if (e.target.closest('#lib-lecture-video')) return void openLectureStudio();
    if (e.target.closest('#lib-new-folder')) return void newFolder();
    if (e.target.closest('#lib-move-limits')) return editMoveLimits(childFolders(folderId));
    if (e.target.closest('#lib-new-item')) {
      if (section === 'exercises') onNewExerciseInFolder?.(folderId, owner());
      else uploadDocuments(null, folderId);
      return;
    }
    if (e.target.closest('#lib-show-more')) {
      shown += PAGE_SIZE;
      render();
    }
  }

  function onDblClick(e) {
    const row = e.target.closest('.lib-item');
    if (!row || e.target.closest('button')) return;
    const it = lib().items.find(x => x.id === row.dataset.itemId);
    if (!it || isLearn(it)) return;
    if (section === 'exercises') onOpenExerciseInStudio?.(it, { owner: owner(), duplicate: false });
    else openDocument(it, false);
  }

  let searchTimer = 0;
  function onInput(e) {
    if (e.target.id !== 'lib-search') return;
    search = e.target.value;
    shown = PAGE_SIZE;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      const pos = e.target.selectionStart;
      render();
      const box = rootEl?.querySelector('#lib-search');
      if (box) {
        box.focus();
        box.setSelectionRange(pos, pos);
      }
    }, 120);
  }

  const hasFiles = e => [...(e.dataTransfer?.types || [])].includes('Files');
  function onDragOver(e) {
    if (section !== 'curriculum' || !hasFiles(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    rootEl.classList.add('is-drop');
  }
  function onDragLeave(e) {
    if (!rootEl.contains(e.relatedTarget)) rootEl.classList.remove('is-drop');
  }
  function onDrop(e) {
    if (section !== 'curriculum' || !hasFiles(e)) return;
    e.preventDefault();
    rootEl.classList.remove('is-drop');
    uploadDropped(e.dataTransfer.files);
  }

  return {
    mount(el) {
      rootEl = el;
      rootEl.classList.add('lib');
      rootEl.addEventListener('click', onClick);
      rootEl.addEventListener('dblclick', onDblClick);
      rootEl.addEventListener('input', onInput);
      rootEl.addEventListener('dragover', onDragOver);
      rootEl.addEventListener('dragleave', onDragLeave);
      rootEl.addEventListener('drop', onDrop);
      render();
    },
    unmount() {
      closeMenu();
      if (rootEl) {
        rootEl.removeEventListener('click', onClick);
        rootEl.removeEventListener('dblclick', onDblClick);
        rootEl.removeEventListener('input', onInput);
        rootEl.removeEventListener('dragover', onDragOver);
        rootEl.removeEventListener('dragleave', onDragLeave);
        rootEl.removeEventListener('drop', onDrop);
      }
      rootEl = null;
    },
    refresh() {
      // keep the search box focused while results update
      const focused = rootEl && document.activeElement?.id === 'lib-search';
      render();
      if (focused) rootEl.querySelector('#lib-search')?.focus();
    },
    /** Opens a folder (e.g. after the owner changes, the root). */
    goTo(id = '') {
      go(id);
    },
  };
}

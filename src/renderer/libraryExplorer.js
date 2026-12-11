/**
 * Library Explorer: the web "Kho giáo trình & bài tập" (/api/library) as a file explorer.
 *
 * - Navigation pane (folder tree), address bar (breadcrumb), Back / Forward / Up, search in the
 *   current folder and its subfolders, Details / Large icons views, sortable columns, preview pane.
 * - Two "drives": Giáo trình (curriculum: Word / PDF documents) and Bài tập (board exercises).
 * - Click, Ctrl+click, Shift+click, Ctrl+A selection; inline rename (F2); Delete; Cut + Paste and
 *   drag & drop to move (POST /api/library/bulk); drop Word / PDF files from the computer to upload.
 * - Right-click context menus and Windows Explorer keyboard shortcuts.
 */
import { UCI_RE, formatSanLine } from '../shared/chessLogic.mjs';
import { getLang, pick, tr } from '../shared/i18n.mjs';
import { ICONS, confirmModal, escapeHtml, openModal, renderMiniBoardHtml, showToast } from './uiUtils.js';

const SECTIONS = ['curriculum', 'exercises'];
const PREFS_KEY = 'hdc-library-explorer';
const DND_TYPE = 'application/x-hdc-library';
const MAX_DROP_BYTES = 18 * 1024 * 1024;

const SVG = {
  back: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/></svg>',
  forward: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><line x1="5" y1="12" x2="19" y2="12"/><polyline points="12 5 19 12 12 19"/></svg>',
  up: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="19" x2="12" y2="5"/><polyline points="5 12 12 5 19 12"/></svg>',
  chevron: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg>',
  search: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.5" y2="16.5"/></svg>',
  folder: '<svg class="ico ico-folder" viewBox="0 0 24 24"><path d="M2 6.5A2.5 2.5 0 0 1 4.5 4h4.4l2.2 2.4h8.4A2.5 2.5 0 0 1 22 8.9v8.6A2.5 2.5 0 0 1 19.5 20h-15A2.5 2.5 0 0 1 2 17.5z" fill="#f6c343"/><path d="M2 9h20v8.5a2.5 2.5 0 0 1-2.5 2.5h-15A2.5 2.5 0 0 1 2 17.5z" fill="#ffd767"/></svg>',
  library: '<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="4" width="20" height="16" rx="2"/><line x1="2" y1="9" x2="22" y2="9"/><circle cx="6" cy="6.5" r=".6" fill="currentColor"/></svg>',
  curriculum: '<svg class="ico ico-section" viewBox="0 0 24 24"><path d="M4 4.5A2.5 2.5 0 0 1 6.5 2H20v17H6.5A2.5 2.5 0 0 0 4 21.5z" fill="#4f8df5"/><path d="M4 21.5A2.5 2.5 0 0 1 6.5 19H20v3H6.5A2.5 2.5 0 0 1 4 21.5z" fill="#c9dcff"/><path d="M8 6h8M8 9.5h6" stroke="#fff" stroke-width="1.6" stroke-linecap="round"/></svg>',
  exercises: '<svg class="ico ico-section" viewBox="0 0 24 24"><rect x="2" y="2" width="20" height="20" rx="3" fill="#7b90bc"/><path d="M2 2h10v10H2zM12 12h10v10H12z" fill="#e9eaed"/><path d="M15.5 4.2a1.6 1.6 0 1 0-2 0L12.8 7h3.4zM12 8.2h4.4M13 8.5l-.6 2.3h3.8L15.6 8.5" fill="#17253d" stroke="#17253d" stroke-width=".6" stroke-linejoin="round"/></svg>',
  pdf: '<svg class="ico" viewBox="0 0 24 24"><path d="M6 2h8.5L20 7.5V20a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z" fill="#e5484d"/><path d="M14.5 2v5.5H20" fill="#ffb4b6"/><text x="12" y="17.2" text-anchor="middle" font-size="5.6" font-weight="700" fill="#fff" font-family="Segoe UI,Arial">PDF</text></svg>',
  word: '<svg class="ico" viewBox="0 0 24 24"><path d="M6 2h8.5L20 7.5V20a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z" fill="#2b6fd6"/><path d="M14.5 2v5.5H20" fill="#a9c8ff"/><text x="12" y="17.4" text-anchor="middle" font-size="7" font-weight="700" fill="#fff" font-family="Segoe UI,Arial">W</text></svg>',
  board: '<svg class="ico" viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="2" fill="#e9eaed" stroke="#7b90bc"/><path d="M3 3h4.5v4.5H3zM12 3h4.5v4.5H12zM7.5 7.5H12V12H7.5zM16.5 7.5H21V12h-4.5zM3 12h4.5v4.5H3zM12 12h4.5v4.5H12zM7.5 16.5H12V21H7.5zM16.5 16.5H21V21h-4.5z" fill="#7b90bc"/></svg>',
  learn: '<svg class="ico" viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="4" fill="#12995a"/><path d="M8 12.5l2.6 2.6L16.5 9" stroke="#fff" stroke-width="2.2" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  details: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/></svg>',
  tiles: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></svg>',
  preview: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><rect x="3" y="4" width="18" height="16" rx="2"/><line x1="14" y1="4" x2="14" y2="20"/></svg>',
  cut: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><line x1="20" y1="4" x2="8.12" y2="15.88"/><line x1="14.47" y1="14.48" x2="20" y2="20"/><line x1="8.12" y1="8.12" x2="12" y2="12"/></svg>',
  paste: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><rect x="8" y="2" width="8" height="4" rx="1"/></svg>',
  rename: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7V5h16v2"/><line x1="12" y1="5" x2="12" y2="19"/><line x1="9" y1="19" x2="15" y2="19"/></svg>',
  plus: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>',
  limit: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2.5M9.5 2.5h5"/></svg>',
  open: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>',
};

const sectionLabel = section =>
  section === 'curriculum' ? tr('Giáo trình', 'Curriculum') : tr('Bài tập', 'Exercises');
const itemsKeyOf = section => (section === 'curriculum' ? 'documents' : 'exercises');
const keyOf = (type, id) => `${type}:${id}`;
const parseKey = key => {
  const i = key.indexOf(':');
  return { type: key.slice(0, i), id: key.slice(i + 1) };
};

function loadPrefs() {
  try {
    return JSON.parse(localStorage.getItem(PREFS_KEY) || '{}') || {};
  } catch {
    return {};
  }
}

function savePrefs(prefs) {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {}
}

function formatDate(value) {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString(getLang() === 'en' ? 'en-GB' : 'vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatSize(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n <= 0) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

function readFileAsBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || '').replace(/^data:[^;]*;base64,/, ''));
    reader.onerror = () => reject(reader.error || new Error('read failed'));
    reader.readAsDataURL(file);
  });
}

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

export function createLibraryExplorer({
  getLibraryState,
  onRefreshLibrary,
  onOpenExerciseInStudio,
  onNewExerciseInFolder,
  onSessionExpired,
}) {
  let rootEl = null;
  const prefs = loadPrefs();

  // Location: { section: '' (library root) | 'curriculum' | 'exercises', folderId: '' (section root) | id }
  let loc = { section: '', folderId: '' };
  let backStack = [];
  let forwardStack = [];
  let selection = new Set();
  let anchorKey = '';
  let focusKey = '';
  let clipboard = null; // { owner, section, folderIds, itemIds }
  let renamingKey = '';
  let search = '';
  let busy = '';
  let menuEl = null;
  let view = prefs.view === 'tiles' ? 'tiles' : 'details';
  let showPreview = prefs.preview !== false;
  let sort = prefs.sort && ['name', 'date', 'type', 'size'].includes(prefs.sort.key) ? prefs.sort : { key: 'name', dir: 1 };
  const expanded = new Set(Array.isArray(prefs.expanded) ? prefs.expanded : ['root', 'section:curriculum', 'section:exercises']);

  const persist = () => savePrefs({ view, preview: showPreview, sort, expanded: [...expanded] });
  const owner = () => getLibraryState().owner || '';
  const lib = () => {
    const l = getLibraryState().library || {};
    return { folders: l.folders || [], documents: l.documents || [], exercises: l.exercises || [] };
  };

  /* ------------------------------------------------------------------ data */

  function folderById(id) {
    return lib().folders.find(f => f.id === id) || null;
  }

  function childFolders(section, parentId) {
    return lib().folders.filter(f => f.section === section && (f.parentId || '') === (parentId || ''));
  }

  function childItems(section, folderId) {
    return lib()[itemsKeyOf(section)].filter(it => (it.folderId || '') === (folderId || ''));
  }

  /** Folder ids of a folder and every folder under it. */
  function subtreeIds(folderId) {
    const out = new Set([folderId]);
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
  }

  function folderChain(folderId) {
    const chain = [];
    let cur = folderById(folderId);
    while (cur && chain.length < 40) {
      chain.unshift(cur);
      cur = cur.parentId ? folderById(cur.parentId) : null;
    }
    return chain;
  }

  function folderPathLabel(section, folderId) {
    return [sectionLabel(section), ...folderChain(folderId).map(f => f.name)].join(' › ');
  }

  /** Turns a folder / document / exercise / section into one display entry. */
  function toEntry(type, obj, section) {
    if (type === 'section') {
      const count = lib().folders.filter(f => f.section === obj).length + lib()[itemsKeyOf(obj)].length;
      return {
        key: keyOf('section', obj),
        type,
        id: obj,
        section: obj,
        name: sectionLabel(obj),
        typeLabel: tr('Ổ thư viện', 'Library drive'),
        date: '',
        sizeLabel: tr(`${count} mục`, `${count} item(s)`),
        sizeValue: count,
        isContainer: true,
      };
    }
    if (type === 'folder') {
      const count = childFolders(obj.section, obj.id).length + childItems(obj.section, obj.id).length;
      return {
        key: keyOf('folder', obj.id),
        type,
        id: obj.id,
        section: obj.section,
        parentId: obj.parentId || '',
        name: obj.name,
        typeLabel: tr('Thư mục', 'Folder'),
        date: obj.createdAt || '',
        sizeLabel: tr(`${count} mục`, `${count} item(s)`),
        sizeValue: count,
        isContainer: true,
        obj,
      };
    }
    if (type === 'doc') {
      const isPdf = obj.fileType === 'pdf' || /\.pdf$/i.test(obj.fileName || '');
      return {
        key: keyOf('doc', obj.id),
        type,
        id: obj.id,
        section: 'curriculum',
        parentId: obj.folderId || '',
        name: obj.title || obj.fileName || obj.id,
        typeLabel: isPdf ? tr('Tài liệu PDF', 'PDF document') : tr('Tài liệu Word', 'Word document'),
        date: obj.uploadedAt || obj.createdAt || '',
        sizeLabel: formatSize(obj.fileSize),
        sizeValue: Number(obj.fileSize) || 0,
        icon: isPdf ? SVG.pdf : SVG.word,
        obj,
      };
    }
    const isLearn = obj.type === 'learn';
    const meta = isLearn
      ? tr('Học cờ bằng cách chơi', 'Learn by playing')
      : [
          obj.playMode === 'two_players' ? tr('Tự do 2 phe', '2-player') : 'Stockfish',
          obj.maxMoves ? tr(`${obj.maxMoves} nước`, `${obj.maxMoves} moves`) : tr('Tới khi chiếu hết', 'Until checkmate'),
        ].join(' · ');
    return {
      key: keyOf('ex', obj.id),
      type: 'ex',
      id: obj.id,
      section: 'exercises',
      parentId: obj.folderId || '',
      name: pick(obj.question, obj.id),
      typeLabel: isLearn ? tr('Bài học cờ', 'Learn exercise') : tr('Bài tập mô phỏng', 'Board exercise'),
      date: obj.updatedAt || obj.createdAt || '',
      sizeLabel: meta,
      sizeValue: obj.maxMoves || 0,
      icon: isLearn ? SVG.learn : SVG.board,
      isLearn,
      obj,
    };
  }

  function sortEntries(list) {
    const dir = sort.dir === -1 ? -1 : 1;
    const cmpName = (a, b) => a.name.localeCompare(b.name, 'vi', { numeric: true, sensitivity: 'base' });
    return [...list].sort((a, b) => {
      // folders first, like Windows Explorer
      if (Boolean(a.isContainer) !== Boolean(b.isContainer)) return a.isContainer ? -1 : 1;
      let c = 0;
      if (sort.key === 'date') c = String(a.date).localeCompare(String(b.date));
      else if (sort.key === 'type') c = a.typeLabel.localeCompare(b.typeLabel, 'vi');
      else if (sort.key === 'size') c = (a.sizeValue || 0) - (b.sizeValue || 0);
      return (c || cmpName(a, b)) * dir;
    });
  }

  /** Entries shown in the content pane, in display order. */
  function visibleEntries() {
    const q = search.trim().toLowerCase();
    if (!loc.section) {
      if (!q) return SECTIONS.map(s => toEntry('section', s));
      return sortEntries(SECTIONS.flatMap(s => searchSection(s, null, q)));
    }
    if (q) return sortEntries(searchSection(loc.section, loc.folderId || null, q));
    return sortEntries([
      ...childFolders(loc.section, loc.folderId).map(f => toEntry('folder', f)),
      ...childItems(loc.section, loc.folderId).map(it => toEntry(loc.section === 'curriculum' ? 'doc' : 'ex', it)),
    ]);
  }

  function searchSection(section, underFolderId, q) {
    const scope = underFolderId ? subtreeIds(underFolderId) : null;
    const inScope = folderId => (scope ? scope.has(folderId || '') && (folderId || '') !== '' : true);
    const folders = lib()
      .folders.filter(f => f.section === section && (scope ? scope.has(f.parentId || '') : true))
      .filter(f => f.id !== underFolderId)
      .map(f => toEntry('folder', f));
    const items = lib()
      [itemsKeyOf(section)].filter(it => (scope ? inScope(it.folderId) : true))
      .map(it => toEntry(section === 'curriculum' ? 'doc' : 'ex', it));
    return [...folders, ...items].filter(e => {
      const extra = e.type === 'doc' ? e.obj.fileName || '' : e.type === 'ex' ? `${e.obj.question?.en || ''} ${e.id}` : '';
      return `${e.name} ${extra}`.toLowerCase().includes(q);
    });
  }

  function selectedEntries() {
    const byKey = new Map(visibleEntries().map(e => [e.key, e]));
    return [...selection].map(k => byKey.get(k)).filter(Boolean);
  }

  /* ------------------------------------------------------------ navigation */

  function sameLoc(a, b) {
    return a.section === b.section && (a.folderId || '') === (b.folderId || '');
  }

  function navigate(next, { record = true } = {}) {
    const target = { section: next.section || '', folderId: next.section ? next.folderId || '' : '' };
    if (target.folderId && !folderById(target.folderId)) target.folderId = '';
    if (sameLoc(target, loc) && !search) return;
    if (record) {
      backStack.push(loc);
      if (backStack.length > 60) backStack.shift();
      forwardStack = [];
    }
    loc = target;
    search = '';
    selection = new Set();
    anchorKey = '';
    focusKey = '';
    renamingKey = '';
    // reveal the folder in the tree
    expanded.add('root');
    if (loc.section) expanded.add(`section:${loc.section}`);
    for (const f of folderChain(loc.folderId).slice(0, -1)) expanded.add(`folder:${f.id}`);
    render();
  }

  function goBack() {
    if (!backStack.length) return;
    forwardStack.push(loc);
    navigate(backStack.pop(), { record: false });
  }

  function goForward() {
    if (!forwardStack.length) return;
    backStack.push(loc);
    navigate(forwardStack.pop(), { record: false });
  }

  function goUp() {
    if (!loc.section) return;
    if (!loc.folderId) return navigate({ section: '', folderId: '' });
    const cur = folderById(loc.folderId);
    navigate({ section: loc.section, folderId: cur?.parentId || '' });
  }

  /* ---------------------------------------------------------------- actions */

  async function runOp(label, fn) {
    if (busy) {
      showToast(tr('Đang xử lý thao tác trước, vui lòng chờ...', 'Still working on the previous action...'), 'info', 1800);
      return null;
    }
    busy = label;
    render();
    try {
      return await fn();
    } finally {
      busy = '';
      render();
    }
  }

  /** Handles an IPC result: false (and a toast) on error. */
  function check(res) {
    if (res?.ok) return true;
    if (res?.status === 401) {
      onSessionExpired?.(res.error);
      return false;
    }
    showToast(res?.error || tr('Thao tác thất bại.', 'The action failed.'), 'danger', 5000);
    return false;
  }

  async function applyLibrary(res) {
    if (res?.library) await onRefreshLibrary?.(owner(), res.library);
  }

  async function refresh() {
    await runOp(tr('Đang tải lại...', 'Refreshing...'), async () => {
      await onRefreshLibrary?.(owner());
    });
  }

  async function openEntry(entry) {
    if (!entry) return;
    if (entry.type === 'section') return navigate({ section: entry.id, folderId: '' });
    if (entry.type === 'folder') return navigate({ section: entry.section, folderId: entry.id });
    if (entry.type === 'ex') {
      if (entry.isLearn) {
        showToast(tr('Bài "Học cờ bằng cách chơi" chỉ sửa được trên web.', '"Learn by playing" exercises can only be edited on the web.'), 'info');
        return;
      }
      return onOpenExerciseInStudio?.(entry.obj, { owner: owner(), duplicate: false });
    }
    if (entry.type === 'doc') return openDocument(entry, false);
  }

  async function openDocument(entry, saveAs) {
    await runOp(saveAs ? tr('Đang tải tài liệu...', 'Downloading...') : tr('Đang mở tài liệu...', 'Opening document...'), async () => {
      const res = await window.hdcStudio.openDocument({
        owner: owner(),
        documentId: entry.id,
        fileName: entry.obj.fileName || `${entry.name}.pdf`,
        saveAs,
        lang: getLang(),
      });
      if (!check(res) || res.canceled) return;
      if (saveAs) showToast(tr(`Đã lưu ${res.fileName}.`, `Saved ${res.fileName}.`), 'success');
    });
  }

  function uniqueFolderName(section, parentId, base) {
    const taken = new Set(childFolders(section, parentId).map(f => f.name.toLowerCase()));
    if (!taken.has(base.toLowerCase())) return base;
    for (let n = 2; n < 1000; n++) {
      const name = `${base} (${n})`;
      if (!taken.has(name.toLowerCase())) return name;
    }
    return `${base} ${Date.now()}`;
  }

  async function newFolder() {
    if (!loc.section) {
      showToast(tr('Hãy mở Giáo trình hoặc Bài tập trước khi tạo thư mục.', 'Open Curriculum or Exercises first to create a folder.'), 'info');
      return;
    }
    const name = uniqueFolderName(loc.section, loc.folderId, tr('Thư mục mới', 'New folder'));
    await runOp(tr('Đang tạo thư mục...', 'Creating folder...'), async () => {
      const res = await window.hdcStudio.createFolder({
        owner: owner(),
        section: loc.section,
        parentId: loc.folderId,
        name,
        lang: getLang(),
      });
      if (!check(res)) return;
      search = '';
      await applyLibrary(res);
      if (res.folder?.id) {
        const key = keyOf('folder', res.folder.id);
        selection = new Set([key]);
        anchorKey = key;
        focusKey = key;
        renamingKey = key; // like Explorer: type the name right away
      }
    });
  }

  async function uploadDocuments(files = null, folderId = loc.folderId) {
    if (loc.section !== 'curriculum' && files === null) {
      showToast(tr('Tài liệu Word / PDF thuộc mục Giáo trình.', 'Word / PDF documents belong in Curriculum.'), 'info');
      return;
    }
    await runOp(tr('Đang tải tài liệu lên...', 'Uploading documents...'), async () => {
      const res = await window.hdcStudio.uploadDocuments({
        owner: owner(),
        folderId,
        files: files || undefined,
        title: tr('Tải tài liệu lên Giáo trình', 'Upload documents to Curriculum'),
        lang: getLang(),
      });
      if (!check(res) || res.canceled) return;
      await applyLibrary(res);
      const n = (res.uploaded || []).length;
      selection = new Set((res.uploaded || []).filter(Boolean).map(d => keyOf('doc', d.id)));
      showToast(tr(`Đã tải lên ${n} tài liệu.`, `Uploaded ${n} document(s).`), 'success');
    });
  }

  async function uploadDroppedFiles(fileList, targetFolderId) {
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
    await uploadDocuments(payload, targetFolderId);
    if (ok.length < files.length) {
      showToast(tr(`Bỏ qua ${files.length - ok.length} file không phải Word / PDF.`, `Skipped ${files.length - ok.length} non Word / PDF file(s).`), 'warning');
    }
  }

  function startRename(entry = selectedEntries()[0]) {
    if (!entry || entry.type === 'section') return;
    if (entry.type === 'ex' && entry.isLearn) {
      showToast(tr('Không đổi tên được bài "Học cờ bằng cách chơi".', '"Learn by playing" exercises cannot be renamed.'), 'info');
      return;
    }
    selection = new Set([entry.key]);
    anchorKey = entry.key;
    focusKey = entry.key;
    renamingKey = entry.key;
    render();
  }

  async function commitRename(key, rawName) {
    if (renamingKey !== key) return;
    renamingKey = '';
    const entry = visibleEntries().find(e => e.key === key);
    const name = String(rawName || '').trim();
    if (!entry || !name || name === entry.name) {
      render();
      return;
    }
    await runOp(tr('Đang đổi tên...', 'Renaming...'), async () => {
      let res;
      if (entry.type === 'folder') {
        res = await window.hdcStudio.updateFolder({ owner: owner(), folderId: entry.id, name, lang: getLang() });
      } else if (entry.type === 'doc') {
        res = await window.hdcStudio.updateDocument({ owner: owner(), documentId: entry.id, title: name, lang: getLang() });
      } else {
        const q = entry.obj.question || {};
        // keep a separate English title; follow the Vietnamese one when they were the same
        const en = q.en && q.en !== q.vi ? q.en : name;
        res = await window.hdcStudio.renameExercise({
          owner: owner(),
          exerciseId: entry.id,
          questionVi: name,
          questionEn: en,
          lang: getLang(),
        });
        if (res?.ok && res.exercise && pick(res.exercise.question) !== name && res.exercise.question?.vi !== name) {
          await applyLibrary(res);
          showToast(
            tr(
              'Máy chủ web chưa hỗ trợ đổi tên nhanh bài tập. Hãy cập nhật web ChessNTH, hoặc đổi tên bằng "Sửa trong Studio".',
              'The web server does not support quick exercise renames yet. Update ChessNTH, or rename via "Edit in Studio".',
            ),
            'warning',
            6500,
          );
          return;
        }
      }
      if (!check(res)) return;
      await applyLibrary(res);
    });
  }

  function cutSelection() {
    const entries = selectedEntries().filter(e => e.type !== 'section');
    if (!entries.length) return;
    const section = entries[0].section;
    if (entries.some(e => e.section !== section)) {
      showToast(tr('Hãy chọn các mục cùng một mục Giáo trình hoặc Bài tập.', 'Select items of one section only.'), 'warning');
      return;
    }
    clipboard = {
      owner: owner(),
      section,
      folderIds: entries.filter(e => e.type === 'folder').map(e => e.id),
      itemIds: entries.filter(e => e.type !== 'folder').map(e => e.id),
    };
    showToast(
      tr(`Đã cắt ${entries.length} mục. Mở thư mục đích rồi bấm Dán (Ctrl+V).`, `Cut ${entries.length} item(s). Open the target folder, then Paste (Ctrl+V).`),
      'info',
      2600,
    );
    render();
  }

  async function paste(targetSection = loc.section, targetFolderId = loc.folderId) {
    if (!clipboard) return;
    if (clipboard.owner !== owner()) {
      showToast(tr('Không thể chuyển giữa các kho khác nhau.', 'Items cannot be moved between different libraries.'), 'warning');
      return;
    }
    const moved = await moveItems(clipboard, targetSection, targetFolderId);
    if (moved) clipboard = null;
    render();
  }

  /** Moves { section, folderIds, itemIds } into a folder (or section root) of the same section. */
  async function moveItems({ section, folderIds = [], itemIds = [] }, targetSection, targetFolderId) {
    if (!targetSection) {
      showToast(tr('Hãy mở một thư mục trong Giáo trình hoặc Bài tập để dán.', 'Open a folder in Curriculum or Exercises to paste into.'), 'info');
      return false;
    }
    if (targetSection !== section) {
      showToast(
        tr('Không thể chuyển giữa Giáo trình và Bài tập.', 'Items cannot be moved between Curriculum and Exercises.'),
        'warning',
      );
      return false;
    }
    const target = targetFolderId || '';
    if (target && folderIds.some(id => subtreeIds(id).has(target))) {
      showToast(
        tr('Không thể chuyển thư mục vào chính nó hoặc thư mục con của nó.', 'A folder cannot be moved into itself or one of its subfolders.'),
        'warning',
      );
      return false;
    }
    // skip what is already there
    const fIds = folderIds.filter(id => (folderById(id)?.parentId || '') !== target);
    const iIds = itemIds.filter(id => (lib()[itemsKeyOf(section)].find(it => it.id === id)?.folderId || '') !== target);
    if (!fIds.length && !iIds.length) return true;
    let ok = false;
    await runOp(tr('Đang di chuyển...', 'Moving...'), async () => {
      const res = await window.hdcStudio.bulkLibraryChange({
        owner: owner(),
        action: 'move',
        section,
        folderIds: fIds,
        itemIds: iIds,
        targetFolderId: target,
        lang: getLang(),
      });
      if (!check(res)) return;
      await applyLibrary(res);
      ok = true;
      const where = target ? folderById(target)?.name || '' : sectionLabel(section);
      showToast(tr(`Đã chuyển ${fIds.length + iIds.length} mục tới "${where}".`, `Moved ${fIds.length + iIds.length} item(s) to "${where}".`), 'success');
    });
    return ok;
  }

  async function deleteSelection() {
    const entries = selectedEntries().filter(e => e.type !== 'section');
    if (!entries.length) return;
    const section = entries[0].section;
    if (entries.some(e => e.section !== section)) {
      showToast(tr('Hãy chọn các mục cùng một mục Giáo trình hoặc Bài tập.', 'Select items of one section only.'), 'warning');
      return;
    }
    const folders = entries.filter(e => e.type === 'folder');
    const nested = folders.reduce((n, f) => {
      const ids = subtreeIds(f.id);
      return n + lib()[itemsKeyOf(section)].filter(it => ids.has(it.folderId)).length + ids.size - 1;
    }, 0);
    const what =
      entries.length === 1
        ? `"${entries[0].name}"`
        : tr(`${entries.length} mục đã chọn`, `${entries.length} selected items`);
    const ok = await confirmModal({
      title: tr('Xóa khỏi kho trên web?', 'Delete from the web library?'),
      message: tr(
        `Xóa vĩnh viễn ${what}${nested ? ` cùng ${nested} mục bên trong các thư mục` : ''}? Không thể hoàn tác.`,
        `Permanently delete ${what}${nested ? ` and ${nested} item(s) inside the folders` : ''}? This cannot be undone.`,
      ),
      confirmLabel: tr('Xóa', 'Delete'),
      danger: true,
    });
    if (!ok) return;
    await runOp(tr('Đang xóa...', 'Deleting...'), async () => {
      const res = await window.hdcStudio.bulkLibraryChange({
        owner: owner(),
        action: 'delete',
        section,
        folderIds: folders.map(e => e.id),
        itemIds: entries.filter(e => e.type !== 'folder').map(e => e.id),
        lang: getLang(),
      });
      if (!check(res)) return;
      selection = new Set();
      await applyLibrary(res);
      showToast(tr(`Đã xóa ${entries.length} mục.`, `Deleted ${entries.length} item(s).`), 'success');
    });
  }

  /** Exercises inside a folder and all of its subfolders. */
  function exercisesUnder(folderId, includeSubfolders = true) {
    const ids = includeSubfolders ? subtreeIds(folderId) : new Set([folderId]);
    return lib().exercises.filter(e => ids.has(e.folderId || ''));
  }

  /**
   * "Giới hạn số nước" for one or more exercise folders: one number per folder, pre-filled from
   * names like "Mate in 3", else from the limit its exercises already share. Blank = until checkmate.
   */
  function editFolderMoveLimits(folderEntries) {
    const folders = folderEntries
      .filter(e => e.type === 'folder' && e.section === 'exercises')
      .map(e => ({ id: e.id, name: e.name, depth: folderChain(e.id).length }));
    if (folders.length === 0) return;
    const initialValue = f => {
      const fromName = moveLimitFromFolderName(f.name);
      if (fromName) return String(fromName);
      const limits = [...new Set(exercisesUnder(f.id).map(e => Number(e.maxMoves) || 0))];
      return limits.length === 1 && limits[0] ? String(limits[0]) : '';
    };
    const rows = folders
      .map(
        (f, i) => `
          <tr>
            <td title="${escapeHtml(folderPathLabel('exercises', f.id))}"><div class="lx-ml-name">${SVG.folder}<span>${escapeHtml(f.name)}</span></div></td>
            <td class="lx-ml-count" data-ml-count="${i}"></td>
            <td><input type="number" class="input lx-ml-input" data-ml-index="${i}" min="1" max="100" step="1" value="${escapeHtml(initialValue(f))}" placeholder="${escapeHtml(tr('Chiếu hết', 'Mate'))}" aria-label="${escapeHtml(tr(`Số nước cho ${f.name}`, `Moves for ${f.name}`))}" /></td>
          </tr>`,
      )
      .join('');
    openModal({
      title: folders.length === 1 ? tr(`Giới hạn số nước – ${folders[0].name}`, `Move limit – ${folders[0].name}`) : tr(`Giới hạn số nước cho ${folders.length} thư mục`, `Move limit for ${folders.length} folders`),
      width: 520,
      bodyHtml: `
        <form id="lx-ml-form" class="lx-ml-form">
          <p class="lx-ml-hint">${escapeHtml(
            tr(
              'Mọi bài tập trong thư mục sẽ dùng giới hạn này (học sinh phải chiếu hết trong số nước đó). Để trống = đánh đến khi chiếu hết, không giới hạn.',
              'Every exercise in the folder gets this limit (students must mate within that many moves). Blank = play until checkmate, no limit.',
            ),
          )}</p>
          <table class="lx-ml-table">
            <thead><tr><th>${escapeHtml(tr('Thư mục', 'Folder'))}</th><th>${escapeHtml(tr('Bài tập', 'Exercises'))}</th><th>${escapeHtml(tr('Số nước', 'Moves'))}</th></tr></thead>
            <tbody>${rows}</tbody>
          </table>
          <label class="lx-ml-sub"><input type="checkbox" id="lx-ml-sub" checked /> ${escapeHtml(tr('Áp dụng cho cả thư mục con', 'Include subfolders'))}</label>
          <div class="modal-actions">
            <button type="button" class="btn btn-outline" id="lx-ml-cancel">${escapeHtml(tr('Hủy', 'Cancel'))}</button>
            <button type="submit" class="btn btn-primary">${escapeHtml(tr('Áp dụng', 'Apply'))}</button>
          </div>
        </form>`,
      onMount: (body, close) => {
        const sub = body.querySelector('#lx-ml-sub');
        const updateCounts = () => {
          folders.forEach((f, i) => {
            const n = exercisesUnder(f.id, sub.checked).length;
            body.querySelector(`[data-ml-count="${i}"]`).textContent = tr(`${n} bài`, `${n}`);
          });
        };
        updateCounts();
        sub.addEventListener('change', updateCounts);
        body.querySelector('#lx-ml-cancel').addEventListener('click', close);
        body.querySelector('#lx-ml-form').addEventListener('submit', async e => {
          e.preventDefault();
          const plan = [];
          for (const [i, f] of folders.entries()) {
            const input = body.querySelector(`[data-ml-index="${i}"]`);
            const raw = input.value.trim();
            const n = raw === '' ? null : Number(raw);
            if (n !== null && !(Number.isInteger(n) && n >= 1 && n <= 100)) {
              showToast(tr('Giới hạn số nước đi phải là số nguyên từ 1 đến 100.', 'Move limit must be a whole number from 1 to 100.'), 'warning');
              input.focus();
              return;
            }
            plan.push({ ...f, maxMoves: n });
          }
          const includeSubfolders = sub.checked;
          close();
          // Parents first, so a selected subfolder keeps its own number
          plan.sort((a, b) => a.depth - b.depth);
          await runOp(tr('Đang đặt giới hạn số nước...', 'Setting move limits...'), async () => {
            const done = [];
            let last = null;
            for (const f of plan) {
              const res = await window.hdcStudio.setFolderMaxMoves({
                owner: owner(),
                folderId: f.id,
                maxMoves: f.maxMoves,
                includeSubfolders,
                lang: getLang(),
              });
              if (!check(res)) break;
              last = res;
              done.push(`${f.name}: ${f.maxMoves ? tr(`${f.maxMoves} nước`, `${f.maxMoves} moves`) : tr('chiếu hết', 'mate')} (${Number(res.updated) || 0})`);
            }
            if (last) await applyLibrary(last);
            if (done.length) showToast(tr(`Đã cập nhật giới hạn số nước — ${done.join('; ')}.`, `Move limits updated — ${done.join('; ')}.`), 'success', 6000);
          });
        });
        body.querySelector('.lx-ml-input')?.focus();
        body.querySelector('.lx-ml-input')?.select();
      },
    });
  }

  async function switchOwner(nextOwner) {
    clipboard = null;
    backStack = [];
    forwardStack = [];
    await runOp(tr('Đang mở kho...', 'Opening library...'), async () => {
      await onRefreshLibrary?.(nextOwner || '');
    });
    navigate({ section: '', folderId: '' }, { record: false });
  }

  /* -------------------------------------------------------------- selection */

  function selectByClick(key, e) {
    const order = visibleEntries().map(x => x.key);
    if (e.shiftKey && anchorKey && order.includes(anchorKey)) {
      const a = order.indexOf(anchorKey);
      const b = order.indexOf(key);
      const range = order.slice(Math.min(a, b), Math.max(a, b) + 1);
      selection = new Set(e.ctrlKey || e.metaKey ? [...selection, ...range] : range);
    } else if (e.ctrlKey || e.metaKey) {
      if (selection.has(key)) selection.delete(key);
      else selection.add(key);
      anchorKey = key;
    } else {
      selection = new Set([key]);
      anchorKey = key;
    }
    focusKey = key;
  }

  function moveFocus(step, extend) {
    const order = visibleEntries().map(x => x.key);
    if (!order.length) return;
    let idx = order.indexOf(focusKey);
    idx = idx < 0 ? (step > 0 ? 0 : order.length - 1) : Math.max(0, Math.min(order.length - 1, idx + step));
    const key = order[idx];
    selectByClick(key, { shiftKey: extend, ctrlKey: false, metaKey: false });
    if (!extend) anchorKey = key;
    render();
    rootEl?.querySelector(`[data-key="${CSS.escape(key)}"]`)?.scrollIntoView({ block: 'nearest' });
  }

  function tilesPerRow() {
    const grid = rootEl?.querySelector('.lx-tiles');
    const first = grid?.querySelector('.lx-tile');
    if (!grid || !first) return 1;
    return Math.max(1, Math.floor(grid.clientWidth / (first.offsetWidth + 10)));
  }

  /* ------------------------------------------------------------ context menu */

  function closeMenu() {
    menuEl?.remove();
    menuEl = null;
  }

  function showMenu(x, y, items) {
    closeMenu();
    menuEl = document.createElement('div');
    menuEl.className = 'lx-menu';
    menuEl.setAttribute('role', 'menu');
    menuEl.innerHTML = items
      .map((it, i) =>
        it === '-'
          ? '<div class="lx-menu-sep"></div>'
          : `<button type="button" class="lx-menu-item${it.danger ? ' danger' : ''}" data-menu-idx="${i}" ${it.disabled ? 'disabled' : ''}>
               <span class="lx-menu-icon">${it.icon || ''}</span><span class="lx-menu-label">${escapeHtml(it.label)}</span><span class="lx-menu-key">${escapeHtml(it.keys || '')}</span>
             </button>`,
      )
      .join('');
    document.body.appendChild(menuEl);
    const rect = menuEl.getBoundingClientRect();
    menuEl.style.left = `${Math.min(x, window.innerWidth - rect.width - 6)}px`;
    menuEl.style.top = `${Math.min(y, window.innerHeight - rect.height - 6)}px`;
    menuEl.addEventListener('click', e => {
      const btn = e.target.closest('[data-menu-idx]');
      if (!btn || btn.disabled) return;
      const item = items[Number(btn.dataset.menuIdx)];
      closeMenu();
      item?.run?.();
    });
    menuEl.addEventListener('contextmenu', e => e.preventDefault());
  }

  function itemMenu(entry) {
    const entries = selectedEntries();
    const multi = entries.length > 1;
    const items = [];
    if (!multi) {
      items.push({ label: entry.type === 'ex' && !entry.isLearn ? tr('Sửa trong Studio', 'Edit in Studio') : tr('Mở', 'Open'), icon: SVG.open, keys: 'Enter', run: () => openEntry(entry) });
      if (entry.type === 'ex' && !entry.isLearn) {
        items.push({ label: tr('Nhân bản trong Studio', 'Duplicate in Studio'), icon: ICONS.copy, run: () => onOpenExerciseInStudio?.(entry.obj, { owner: owner(), duplicate: true }) });
      }
      if (entry.type === 'doc') {
        items.push({ label: tr('Tải về máy...', 'Download...'), icon: ICONS.download, run: () => openDocument(entry, true) });
      }
      if (entry.type === 'folder' && entry.section === 'exercises') {
        items.push({ label: tr('Tạo bài tập mới trong thư mục này', 'New exercise in this folder'), icon: SVG.plus, run: () => onNewExerciseInFolder?.(entry.id, owner()) });
      }
      if (entry.type === 'folder' && entry.section === 'curriculum') {
        items.push({ label: tr('Tải tài liệu lên thư mục này...', 'Upload documents here...'), icon: ICONS.upload, run: () => uploadDocuments(null, entry.id) });
      }
    }
    if (entry.type === 'section') return items;
    const exFolders = entries.filter(e => e.type === 'folder' && e.section === 'exercises');
    if (exFolders.length && exFolders.length === entries.length) {
      items.push({
        label: multi ? tr(`Giới hạn số nước cho ${exFolders.length} thư mục...`, `Move limit for ${exFolders.length} folders...`) : tr('Giới hạn số nước cho cả thư mục...', 'Move limit for whole folder...'),
        icon: SVG.limit,
        run: () => editFolderMoveLimits(exFolders),
      });
    }
    items.push('-');
    items.push({ label: tr('Cắt', 'Cut'), icon: SVG.cut, keys: 'Ctrl+X', run: cutSelection });
    if (!multi && entry.isContainer && clipboard) {
      items.push({ label: tr('Dán vào thư mục này', 'Paste into this folder'), icon: SVG.paste, keys: '', run: () => paste(entry.section, entry.id) });
    }
    if (!multi) items.push({ label: tr('Đổi tên', 'Rename'), icon: SVG.rename, keys: 'F2', disabled: entry.isLearn, run: () => startRename(entry) });
    items.push({ label: multi ? tr(`Xóa ${entries.length} mục`, `Delete ${entries.length} items`) : tr('Xóa', 'Delete'), icon: ICONS.trash, keys: 'Del', danger: true, run: deleteSelection });
    return items;
  }

  function backgroundMenu() {
    const inSection = Boolean(loc.section);
    const items = [
      { label: tr('Thư mục mới', 'New folder'), icon: ICONS.folderPlus, keys: 'Ctrl+Shift+N', disabled: !inSection, run: newFolder },
    ];
    if (loc.section === 'curriculum') items.push({ label: tr('Tải tài liệu lên...', 'Upload documents...'), icon: ICONS.upload, run: () => uploadDocuments() });
    if (loc.section === 'exercises') items.push({ label: tr('Tạo bài tập mới ở đây', 'New exercise here'), icon: SVG.plus, run: () => onNewExerciseInFolder?.(loc.folderId, owner()) });
    items.push({ label: tr('Dán', 'Paste'), icon: SVG.paste, keys: 'Ctrl+V', disabled: !clipboard || !inSection, run: () => paste() });
    items.push('-');
    items.push({ label: tr('Chọn tất cả', 'Select all'), keys: 'Ctrl+A', run: selectAll });
    items.push({ label: view === 'details' ? tr('Xem dạng biểu tượng lớn', 'Large icons view') : tr('Xem dạng chi tiết', 'Details view'), icon: view === 'details' ? SVG.tiles : SVG.details, run: () => setView(view === 'details' ? 'tiles' : 'details') });
    items.push({ label: tr('Làm mới', 'Refresh'), icon: ICONS.refresh, keys: 'F5', run: refresh });
    return items;
  }

  function selectAll() {
    const all = visibleEntries().map(e => e.key);
    selection = new Set(all);
    anchorKey = all[0] || '';
    render();
  }

  function setView(next) {
    view = next;
    persist();
    render();
  }

  /* -------------------------------------------------------------- rendering */

  function renderTree() {
    const o = owner();
    const ownerObj = o ? (getLibraryState().owners || []).find(x => x.id === o) : null;
    const rootLabel = ownerObj ? ownerObj.fullName || ownerObj.username : tr('Kho chung (Quản trị viên)', 'Shared Admin Library');
    const node = ({ key, depth, label, icon, hasChildren, active, dropSection, dropFolder, navSection, navFolder }) => `
      <div class="lx-tree-row ${active ? 'active' : ''}" style="padding-left:${6 + depth * 14}px" data-tree-key="${escapeHtml(key)}"
        data-nav-section="${escapeHtml(navSection)}" data-nav-folder="${escapeHtml(navFolder)}"
        ${dropSection ? `data-drop-section="${escapeHtml(dropSection)}" data-drop-folder="${escapeHtml(dropFolder)}"` : ''}>
        <button type="button" class="lx-twisty ${hasChildren ? '' : 'empty'} ${expanded.has(key) ? 'open' : ''}" data-toggle="${escapeHtml(key)}" tabindex="-1">${hasChildren ? SVG.chevron : ''}</button>
        <span class="lx-tree-icon">${icon}</span>
        <span class="lx-tree-label" title="${escapeHtml(label)}">${escapeHtml(label)}</span>
      </div>`;
    const sortByName = arr => [...arr].sort((a, b) => a.name.localeCompare(b.name, 'vi', { numeric: true, sensitivity: 'base' }));
    const folderNodes = (section, parentId, depth) =>
      sortByName(childFolders(section, parentId))
        .map(f => {
          const key = `folder:${f.id}`;
          const kids = childFolders(section, f.id);
          return (
            node({
              key,
              depth,
              label: f.name,
              icon: SVG.folder,
              hasChildren: kids.length > 0,
              active: loc.section === section && loc.folderId === f.id,
              dropSection: section,
              dropFolder: f.id,
              navSection: section,
              navFolder: f.id,
            }) + (expanded.has(key) && kids.length ? folderNodes(section, f.id, depth + 1) : '')
          );
        })
        .join('');
    let html = node({
      key: 'root',
      depth: 0,
      label: rootLabel,
      icon: SVG.library,
      hasChildren: true,
      active: !loc.section,
      navSection: '',
      navFolder: '',
    });
    if (expanded.has('root')) {
      for (const s of SECTIONS) {
        const key = `section:${s}`;
        html +=
          node({
            key,
            depth: 1,
            label: sectionLabel(s),
            icon: SVG[s],
            hasChildren: childFolders(s, '').length > 0,
            active: loc.section === s && !loc.folderId,
            dropSection: s,
            dropFolder: '',
            navSection: s,
            navFolder: '',
          }) + (expanded.has(key) ? folderNodes(s, '', 2) : '');
      }
    }
    return html;
  }

  function renderAddress() {
    const parts = [
      `<button type="button" class="lx-crumb" data-nav-section="" data-nav-folder="">${SVG.library}<span>${escapeHtml(tr('Kho', 'Library'))}</span></button>`,
    ];
    if (loc.section) {
      parts.push(
        `<span class="lx-crumb-sep">${SVG.chevron}</span><button type="button" class="lx-crumb" data-nav-section="${loc.section}" data-nav-folder="" data-drop-section="${loc.section}" data-drop-folder="">${escapeHtml(sectionLabel(loc.section))}</button>`,
      );
      for (const f of folderChain(loc.folderId)) {
        parts.push(
          `<span class="lx-crumb-sep">${SVG.chevron}</span><button type="button" class="lx-crumb" data-nav-section="${loc.section}" data-nav-folder="${escapeHtml(f.id)}" data-drop-section="${loc.section}" data-drop-folder="${escapeHtml(f.id)}">${escapeHtml(f.name)}</button>`,
        );
      }
    }
    return parts.join('');
  }

  function nameCell(entry, { tile = false } = {}) {
    if (renamingKey === entry.key) {
      return `<input type="text" class="lx-rename-input" data-rename-key="${escapeHtml(entry.key)}" value="${escapeHtml(entry.name)}" maxlength="${entry.type === 'folder' ? 120 : 200}" spellcheck="false" />`;
    }
    return `<span class="lx-name-text" title="${escapeHtml(entry.name)}">${escapeHtml(entry.name)}</span>${
      tile ? '' : search && entry.type !== 'section' ? `<span class="lx-name-path">${escapeHtml(folderPathLabel(entry.section, entry.parentId))}</span>` : ''
    }`;
  }

  function entryIcon(entry, big) {
    if (entry.type === 'section') return SVG[entry.id];
    if (entry.type === 'folder') return SVG.folder;
    if (big && entry.type === 'ex') return renderMiniBoardHtml(entry.obj.fen);
    return entry.icon;
  }

  const isCut = entry =>
    clipboard &&
    clipboard.owner === owner() &&
    (entry.type === 'folder' ? clipboard.folderIds.includes(entry.id) : clipboard.itemIds.includes(entry.id));

  function dropAttrs(entry) {
    if (entry.type === 'section') return `data-drop-section="${entry.id}" data-drop-folder=""`;
    if (entry.type === 'folder') return `data-drop-section="${entry.section}" data-drop-folder="${escapeHtml(entry.id)}"`;
    return '';
  }

  function renderContent(entries) {
    if (!entries.length) {
      const msg = search
        ? tr('Không tìm thấy mục nào khớp.', 'No items match your search.')
        : loc.section === 'curriculum'
          ? tr('Thư mục trống. Kéo thả file Word / PDF vào đây để tải lên.', 'This folder is empty. Drop Word / PDF files here to upload.')
          : tr('Thư mục trống.', 'This folder is empty.');
      return `<div class="lx-empty">${escapeHtml(msg)}</div>`;
    }
    if (view === 'tiles') {
      return `<div class="lx-tiles">${entries
        .map(
          e => `
          <div class="lx-tile ${selection.has(e.key) ? 'selected' : ''} ${focusKey === e.key ? 'focused' : ''} ${isCut(e) ? 'cut' : ''}"
            data-key="${escapeHtml(e.key)}" draggable="${e.type === 'section' || renamingKey === e.key ? 'false' : 'true'}" ${dropAttrs(e)} title="${escapeHtml(`${e.name}\n${e.typeLabel}${e.sizeLabel ? ` · ${e.sizeLabel}` : ''}`)}">
            <div class="lx-tile-icon ${e.type === 'ex' ? 'board' : ''}">${entryIcon(e, true)}</div>
            <div class="lx-tile-name">${nameCell(e, { tile: true })}</div>
          </div>`,
        )
        .join('')}</div>`;
    }
    const arrow = key => (sort.key === key ? `<span class="lx-sort">${sort.dir === 1 ? '▲' : '▼'}</span>` : '');
    return `
      <div class="lx-details" role="grid">
        <div class="lx-row lx-head" role="row">
          <button type="button" class="lx-col lx-col-name" data-sort="name">${escapeHtml(tr('Tên', 'Name'))}${arrow('name')}</button>
          <button type="button" class="lx-col lx-col-date" data-sort="date">${escapeHtml(tr('Ngày sửa đổi', 'Date modified'))}${arrow('date')}</button>
          <button type="button" class="lx-col lx-col-type" data-sort="type">${escapeHtml(tr('Loại', 'Type'))}${arrow('type')}</button>
          <button type="button" class="lx-col lx-col-size" data-sort="size">${escapeHtml(tr('Kích thước / Thông tin', 'Size / Info'))}${arrow('size')}</button>
        </div>
        ${entries
          .map(
            e => `
          <div class="lx-row lx-item ${selection.has(e.key) ? 'selected' : ''} ${focusKey === e.key ? 'focused' : ''} ${isCut(e) ? 'cut' : ''}"
            role="row" data-key="${escapeHtml(e.key)}" draggable="${e.type === 'section' || renamingKey === e.key ? 'false' : 'true'}" ${dropAttrs(e)}>
            <div class="lx-col lx-col-name"><span class="lx-item-icon">${entryIcon(e, false)}</span><span class="lx-name">${nameCell(e)}</span></div>
            <div class="lx-col lx-col-date">${escapeHtml(formatDate(e.date))}</div>
            <div class="lx-col lx-col-type">${escapeHtml(e.typeLabel)}</div>
            <div class="lx-col lx-col-size">${escapeHtml(e.sizeLabel)}</div>
          </div>`,
          )
          .join('')}
      </div>`;
  }

  function renderPreview(entries) {
    const sel = selectedEntries();
    if (sel.length > 1) {
      return `<div class="lx-pv-empty"><strong>${escapeHtml(tr(`${sel.length} mục được chọn`, `${sel.length} items selected`))}</strong></div>`;
    }
    const e = sel[0];
    if (!e) {
      const here = loc.folderId ? folderById(loc.folderId)?.name : loc.section ? sectionLabel(loc.section) : tr('Kho', 'Library');
      return `<div class="lx-pv-empty">${escapeHtml(tr(`Chọn một mục để xem trước. "${here}": ${entries.length} mục.`, `Select an item to preview. "${here}": ${entries.length} item(s).`))}</div>`;
    }
    const row = (label, value, mono = false) =>
      value ? `<div class="lx-pv-row"><span>${escapeHtml(label)}</span><span class="${mono ? 'mono' : ''}">${escapeHtml(value)}</span></div>` : '';
    if (e.type === 'ex') {
      const ex = e.obj;
      // the answer in chess notation: the recorded line, or the accepted moves (UCI on the server)
      const line = Array.isArray(ex.lineMoves) && ex.lineMoves.length ? ex.lineMoves : null;
      const accepted = Array.isArray(ex.acceptedMoves) ? ex.acceptedMoves : [];
      const toSan = uci => (UCI_RE.test(uci) ? formatSanLine(ex.fen, [uci]) || uci : uci);
      const moves = line
        ? formatSanLine(ex.fen, line) || line.join(' ')
        : accepted.length
          ? accepted.map(toSan).join(', ')
          : String(ex.acceptedMoves || '');
      return `
        <div class="lx-pv-board">${renderMiniBoardHtml(ex.fen)}</div>
        <div class="lx-pv-title">${escapeHtml(e.name)}</div>
        ${row(tr('Loại', 'Type'), e.typeLabel)}
        ${e.isLearn ? '' : row(tr('Chế độ', 'Mode'), ex.playMode === 'two_players' ? tr('Tự do 2 phe', '2-player') : tr('Chấm điểm Stockfish', 'Stockfish graded'))}
        ${e.isLearn ? '' : row(tr('Mục tiêu', 'Goal'), ex.maxMoves ? tr(`Giới hạn ${ex.maxMoves} nước`, `${ex.maxMoves}-move limit`) : tr('Đánh đến khi chiếu hết', 'Play until checkmate'))}
        ${ex.strictLine ? row(tr('Đường đi', 'Line'), tr('Chỉ nhận đúng nước', 'Strict line')) : ''}
        ${row(tr('Đáp án', 'Answer'), moves, true)}
        ${row('FEN', ex.fen, true)}
        ${row(tr('Ngày', 'Date'), formatDate(e.date))}
        ${row('ID', ex.id, true)}
        ${
          e.isLearn
            ? ''
            : `<div class="lx-pv-actions">
                <button type="button" class="btn btn-sm btn-primary" data-pv-action="open">${ICONS.edit} ${escapeHtml(tr('Sửa trong Studio', 'Edit in Studio'))}</button>
                <button type="button" class="btn btn-sm btn-outline" data-pv-action="dup">${ICONS.copy} ${escapeHtml(tr('Nhân bản', 'Duplicate'))}</button>
              </div>`
        }`;
    }
    if (e.type === 'doc') {
      return `
        <div class="lx-pv-icon">${e.icon}</div>
        <div class="lx-pv-title">${escapeHtml(e.name)}</div>
        ${row(tr('Tên file', 'File name'), e.obj.fileName)}
        ${row(tr('Loại', 'Type'), e.typeLabel)}
        ${row(tr('Kích thước', 'Size'), e.sizeLabel)}
        ${row(tr('Ngày tải lên', 'Uploaded'), formatDate(e.date))}
        <div class="lx-pv-actions">
          <button type="button" class="btn btn-sm btn-primary" data-pv-action="open">${SVG.open} ${escapeHtml(tr('Mở', 'Open'))}</button>
          <button type="button" class="btn btn-sm btn-outline" data-pv-action="save">${ICONS.download} ${escapeHtml(tr('Tải về', 'Download'))}</button>
        </div>`;
    }
    const sub = e.type === 'section' ? lib().folders.filter(f => f.section === e.id).length : childFolders(e.section, e.id).length;
    return `
      <div class="lx-pv-icon">${e.type === 'section' ? SVG[e.id] : SVG.folder}</div>
      <div class="lx-pv-title">${escapeHtml(e.name)}</div>
      ${row(tr('Loại', 'Type'), e.typeLabel)}
      ${row(tr('Thư mục con', 'Subfolders'), String(sub))}
      ${row(tr('Nội dung', 'Contents'), e.sizeLabel)}
      ${row(tr('Ngày tạo', 'Created'), formatDate(e.date))}`;
  }

  function render() {
    if (!rootEl) return;
    const entries = visibleEntries();
    // drop selections of entries that disappeared
    const keys = new Set(entries.map(e => e.key));
    selection = new Set([...selection].filter(k => keys.has(k)));
    if (renamingKey && !keys.has(renamingKey)) renamingKey = '';
    const sel = selectedEntries();
    const editable = sel.filter(e => e.type !== 'section');
    const libState = getLibraryState();
    const owners = libState.owners || [];
    const curOwner = owner();
    const scrollTop = rootEl.querySelector('.lx-content')?.scrollTop || 0;
    const treeScroll = rootEl.querySelector('.lx-tree')?.scrollTop || 0;
    const here = loc.folderId ? folderById(loc.folderId)?.name : loc.section ? sectionLabel(loc.section) : tr('Kho', 'Library');

    rootEl.innerHTML = `
      <div class="lx ${busy ? 'is-busy' : ''}" tabindex="-1">
        <div class="lx-bar">
          <div class="lx-navbtns">
            <button type="button" class="lx-iconbtn" data-cmd="back" ${backStack.length ? '' : 'disabled'} title="${escapeHtml(tr('Quay lại (Alt+←)', 'Back (Alt+Left)'))}">${SVG.back}</button>
            <button type="button" class="lx-iconbtn" data-cmd="forward" ${forwardStack.length ? '' : 'disabled'} title="${escapeHtml(tr('Tiến tới (Alt+→)', 'Forward (Alt+Right)'))}">${SVG.forward}</button>
            <button type="button" class="lx-iconbtn" data-cmd="up" ${loc.section ? '' : 'disabled'} title="${escapeHtml(tr('Lên một cấp (Alt+↑)', 'Up (Alt+Up)'))}">${SVG.up}</button>
            <button type="button" class="lx-iconbtn" data-cmd="refresh" title="${escapeHtml(tr('Làm mới (F5)', 'Refresh (F5)'))}">${ICONS.refresh}</button>
          </div>
          <div class="lx-address">${renderAddress()}</div>
          <label class="lx-search">${SVG.search}<input type="search" id="lx-search" value="${escapeHtml(search)}" placeholder="${escapeHtml(tr(`Tìm trong ${here}`, `Search ${here}`))}" /></label>
        </div>
        <div class="lx-commands">
          <select id="lx-owner" class="select lx-owner" title="${escapeHtml(tr('Kho đang mở', 'Library'))}">
            <option value="" ${!curOwner ? 'selected' : ''}>${escapeHtml(tr('Kho chung (Quản trị viên)', 'Shared Admin Library'))}</option>
            ${owners.map(o => `<option value="${escapeHtml(o.id)}" ${curOwner === o.id ? 'selected' : ''}>${escapeHtml(o.fullName || o.username)} (@${escapeHtml(o.username)})</option>`).join('')}
          </select>
          <span class="lx-cmd-sep"></span>
          <button type="button" class="lx-cmd" data-cmd="new-folder" ${loc.section ? '' : 'disabled'} title="Ctrl+Shift+N">${ICONS.folderPlus}<span>${escapeHtml(tr('Thư mục mới', 'New folder'))}</span></button>
          ${loc.section === 'curriculum' ? `<button type="button" class="lx-cmd" data-cmd="upload">${ICONS.upload}<span>${escapeHtml(tr('Tải tài liệu lên', 'Upload'))}</span></button>` : ''}
          ${loc.section === 'exercises' ? `<button type="button" class="lx-cmd" data-cmd="new-exercise">${SVG.plus}<span>${escapeHtml(tr('Bài tập mới', 'New exercise'))}</span></button>` : ''}
          <span class="lx-cmd-sep"></span>
          <button type="button" class="lx-cmd" data-cmd="cut" ${editable.length ? '' : 'disabled'} title="Ctrl+X">${SVG.cut}<span>${escapeHtml(tr('Cắt', 'Cut'))}</span></button>
          <button type="button" class="lx-cmd" data-cmd="paste" ${clipboard && loc.section ? '' : 'disabled'} title="Ctrl+V">${SVG.paste}<span>${escapeHtml(tr('Dán', 'Paste'))}</span></button>
          <button type="button" class="lx-cmd" data-cmd="rename" ${editable.length === 1 && !editable[0].isLearn ? '' : 'disabled'} title="F2">${SVG.rename}<span>${escapeHtml(tr('Đổi tên', 'Rename'))}</span></button>
          <button type="button" class="lx-cmd danger" data-cmd="delete" ${editable.length ? '' : 'disabled'} title="Delete">${ICONS.trash}<span>${escapeHtml(tr('Xóa', 'Delete'))}</span></button>
          <span class="lx-spacer"></span>
          <button type="button" class="lx-iconbtn ${view === 'details' ? 'on' : ''}" data-cmd="view-details" title="${escapeHtml(tr('Chi tiết', 'Details'))}">${SVG.details}</button>
          <button type="button" class="lx-iconbtn ${view === 'tiles' ? 'on' : ''}" data-cmd="view-tiles" title="${escapeHtml(tr('Biểu tượng lớn', 'Large icons'))}">${SVG.tiles}</button>
          <button type="button" class="lx-iconbtn ${showPreview ? 'on' : ''}" data-cmd="toggle-preview" title="${escapeHtml(tr('Khung xem trước (Alt+P)', 'Preview pane (Alt+P)'))}">${SVG.preview}</button>
        </div>
        <div class="lx-main ${showPreview ? 'with-preview' : ''}">
          <nav class="lx-tree" aria-label="${escapeHtml(tr('Cây thư mục', 'Folder tree'))}">${renderTree()}</nav>
          <section class="lx-content" data-drop-section="${loc.section}" data-drop-folder="${escapeHtml(loc.folderId)}" data-drop-bg="1">${renderContent(entries)}</section>
          ${showPreview ? `<aside class="lx-preview">${renderPreview(entries)}</aside>` : ''}
        </div>
        <div class="lx-status">
          <span>${escapeHtml(tr(`${entries.length} mục`, `${entries.length} item(s)`))}</span>
          ${sel.length ? `<span>${escapeHtml(tr(`${sel.length} mục được chọn`, `${sel.length} selected`))}</span>` : ''}
          ${clipboard ? `<span>${escapeHtml(tr(`Đã cắt ${clipboard.folderIds.length + clipboard.itemIds.length} mục`, `${clipboard.folderIds.length + clipboard.itemIds.length} item(s) cut`))}</span>` : ''}
          <span class="lx-spacer"></span>
          ${busy ? `<span class="lx-busy">${escapeHtml(busy)}</span>` : `<span class="lx-hint">${escapeHtml(tr('Nhấp đúp để mở · Chuột phải để xem thao tác · Kéo thả để di chuyển', 'Double-click to open · Right-click for actions · Drag to move'))}</span>`}
        </div>
      </div>`;

    const content = rootEl.querySelector('.lx-content');
    if (content) content.scrollTop = scrollTop;
    const tree = rootEl.querySelector('.lx-tree');
    if (tree) tree.scrollTop = treeScroll;
    const input = rootEl.querySelector('.lx-rename-input');
    if (input) {
      input.focus();
      input.select();
    }
  }

  /* --------------------------------------------------------------- events */

  function entryFromEl(el) {
    const key = el?.closest('[data-key]')?.dataset.key;
    if (!key) return null;
    return visibleEntries().find(e => e.key === key) || null;
  }

  function onClick(e) {
    if (e.target.closest('.lx-rename-input')) return;
    const cmd = e.target.closest('[data-cmd]');
    if (cmd && !cmd.disabled) return runCommand(cmd.dataset.cmd);

    const toggle = e.target.closest('[data-toggle]');
    if (toggle) {
      const k = toggle.dataset.toggle;
      if (expanded.has(k)) expanded.delete(k);
      else expanded.add(k);
      persist();
      render();
      return;
    }
    const nav = e.target.closest('[data-nav-section]');
    if (nav && !e.target.closest('[data-key]')) {
      navigate({ section: nav.dataset.navSection, folderId: nav.dataset.navFolder });
      return;
    }
    const sortBtn = e.target.closest('[data-sort]');
    if (sortBtn) {
      const key = sortBtn.dataset.sort;
      sort = sort.key === key ? { key, dir: -sort.dir } : { key, dir: 1 };
      persist();
      render();
      return;
    }
    const pv = e.target.closest('[data-pv-action]');
    if (pv) {
      const sel = selectedEntries()[0];
      if (!sel) return;
      if (pv.dataset.pvAction === 'open') openEntry(sel);
      else if (pv.dataset.pvAction === 'dup') onOpenExerciseInStudio?.(sel.obj, { owner: owner(), duplicate: true });
      else if (pv.dataset.pvAction === 'save') openDocument(sel, true);
      return;
    }
    const entry = entryFromEl(e.target);
    if (entry) {
      if (renamingKey && renamingKey !== entry.key) {
        commitRename(renamingKey, rootEl.querySelector('.lx-rename-input')?.value);
      }
      selectByClick(entry.key, e);
      render();
      return;
    }
    if (e.target.closest('.lx-content')) {
      selection = new Set();
      render();
    }
  }

  function onDblClick(e) {
    if (e.target.closest('.lx-rename-input')) return;
    const entry = entryFromEl(e.target);
    if (entry) openEntry(entry);
  }

  function onContextMenu(e) {
    if (e.target.closest('.lx-rename-input, input, select')) return;
    const inContent = e.target.closest('.lx-content');
    const treeRow = e.target.closest('.lx-tree-row');
    if (!inContent && !treeRow) return;
    e.preventDefault();
    if (treeRow) {
      const section = treeRow.dataset.navSection;
      const folderId = treeRow.dataset.navFolder;
      if (!section) return;
      const items = [{ label: tr('Mở', 'Open'), icon: SVG.open, run: () => navigate({ section, folderId }) }];
      if (clipboard) items.push({ label: tr('Dán vào đây', 'Paste here'), icon: SVG.paste, run: () => paste(section, folderId) });
      showMenu(e.clientX, e.clientY, items);
      return;
    }
    const entry = entryFromEl(e.target);
    if (entry) {
      if (!selection.has(entry.key)) {
        selection = new Set([entry.key]);
        anchorKey = entry.key;
      }
      focusKey = entry.key;
      render();
      showMenu(e.clientX, e.clientY, itemMenu(entry));
    } else {
      selection = new Set();
      render();
      showMenu(e.clientX, e.clientY, backgroundMenu());
    }
  }

  function runCommand(cmd) {
    if (cmd === 'back') return goBack();
    if (cmd === 'forward') return goForward();
    if (cmd === 'up') return goUp();
    if (cmd === 'refresh') return refresh();
    if (cmd === 'new-folder') return newFolder();
    if (cmd === 'upload') return uploadDocuments();
    if (cmd === 'new-exercise') return onNewExerciseInFolder?.(loc.folderId, owner());
    if (cmd === 'cut') return cutSelection();
    if (cmd === 'paste') return paste();
    if (cmd === 'rename') return startRename();
    if (cmd === 'delete') return deleteSelection();
    if (cmd === 'view-details') return setView('details');
    if (cmd === 'view-tiles') return setView('tiles');
    if (cmd === 'toggle-preview') {
      showPreview = !showPreview;
      persist();
      return render();
    }
    return undefined;
  }

  function onInput(e) {
    if (e.target.id === 'lx-search') {
      search = e.target.value;
      selection = new Set();
      const pos = e.target.selectionStart;
      render();
      const input = rootEl.querySelector('#lx-search');
      input?.focus();
      input?.setSelectionRange(pos, pos);
    }
  }

  function onChange(e) {
    if (e.target.id === 'lx-owner') switchOwner(e.target.value);
  }

  function onRenameKey(e) {
    const input = e.target.closest('.lx-rename-input');
    if (!input) return false;
    if (e.key === 'Enter') {
      e.preventDefault();
      commitRename(input.dataset.renameKey, input.value);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      renamingKey = '';
      render();
    }
    e.stopPropagation();
    return true;
  }

  function onFocusOut(e) {
    const input = e.target.closest?.('.lx-rename-input');
    if (input && renamingKey === input.dataset.renameKey) commitRename(input.dataset.renameKey, input.value);
  }

  // Window-level shortcuts, active while the explorer is on screen and no dialog or field has focus
  function onKeyDown(e) {
    if (!rootEl || !rootEl.isConnected) return;
    if (document.querySelector('.modal-backdrop, .modal-overlay')) return;
    if (e.target.closest?.('.lx-rename-input')) return onRenameKey(e);
    const typing = e.target.matches?.('input, textarea, select, [contenteditable="true"]');
    const ctrl = e.ctrlKey || e.metaKey;
    if (e.key === 'Escape') {
      if (menuEl) return closeMenu();
      if (typing && e.target.id === 'lx-search') {
        search = '';
        render();
        return;
      }
      selection = new Set();
      render();
      return;
    }
    if (e.key === 'F5') {
      e.preventDefault();
      refresh();
      return;
    }
    if (e.altKey && e.key === 'ArrowLeft') return (e.preventDefault(), goBack());
    if (e.altKey && e.key === 'ArrowRight') return (e.preventDefault(), goForward());
    if (e.altKey && e.key === 'ArrowUp') return (e.preventDefault(), goUp());
    if (e.altKey && (e.key === 'p' || e.key === 'P')) return (e.preventDefault(), runCommand('toggle-preview'));
    if (ctrl && (e.key === 'f' || e.key === 'F' || e.key === 'e' || e.key === 'E')) {
      e.preventDefault();
      rootEl.querySelector('#lx-search')?.focus();
      return;
    }
    if (typing) return;
    if (ctrl && e.shiftKey && (e.key === 'N' || e.key === 'n')) return (e.preventDefault(), newFolder());
    if (ctrl && (e.key === 'a' || e.key === 'A')) return (e.preventDefault(), selectAll());
    if (ctrl && (e.key === 'x' || e.key === 'X')) return (e.preventDefault(), cutSelection());
    if (ctrl && (e.key === 'v' || e.key === 'V')) return (e.preventDefault(), paste());
    if (e.key === 'F2') return (e.preventDefault(), startRename());
    if (e.key === 'Delete') return (e.preventDefault(), deleteSelection());
    if (e.key === 'Backspace') return (e.preventDefault(), goBack());
    if (e.key === 'Enter') {
      const sel = selectedEntries();
      if (sel.length === 1) {
        e.preventDefault();
        openEntry(sel[0]);
      }
      return;
    }
    const perRow = view === 'tiles' ? tilesPerRow() : 1;
    if (e.key === 'ArrowDown') return (e.preventDefault(), moveFocus(perRow, e.shiftKey));
    if (e.key === 'ArrowUp') return (e.preventDefault(), moveFocus(-perRow, e.shiftKey));
    if (view === 'tiles' && e.key === 'ArrowRight') return (e.preventDefault(), moveFocus(1, e.shiftKey));
    if (view === 'tiles' && e.key === 'ArrowLeft') return (e.preventDefault(), moveFocus(-1, e.shiftKey));
    if (e.key === 'Home') return (e.preventDefault(), moveFocus(-1e6, e.shiftKey));
    if (e.key === 'End') return (e.preventDefault(), moveFocus(1e6, e.shiftKey));
  }

  /* ------------------------------------------------------------ drag & drop */

  let dragPayload = null;

  function onDragStart(e) {
    const entry = entryFromEl(e.target);
    if (!entry || entry.type === 'section') return;
    if (!selection.has(entry.key)) {
      selection = new Set([entry.key]);
      anchorKey = entry.key;
    }
    const entries = selectedEntries().filter(x => x.type !== 'section');
    if (entries.some(x => x.section !== entry.section)) {
      e.preventDefault();
      return;
    }
    dragPayload = {
      section: entry.section,
      folderIds: entries.filter(x => x.type === 'folder').map(x => x.id),
      itemIds: entries.filter(x => x.type !== 'folder').map(x => x.id),
    };
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData(DND_TYPE, JSON.stringify(dragPayload));
    e.dataTransfer.setData('text/plain', entries.map(x => x.name).join('\n'));
    // render after the browser took the drag image
    setTimeout(() => {
      for (const x of entries) rootEl?.querySelector(`[data-key="${CSS.escape(x.key)}"]`)?.classList.add('dragging');
    }, 0);
  }

  function dropTargetOf(e) {
    const el = e.target.closest('[data-drop-section]');
    if (!el) return null;
    return { el, section: el.dataset.dropSection || '', folderId: el.dataset.dropFolder || '', bg: el.dataset.dropBg === '1' };
  }

  function canDrop(target, e) {
    if (!target) return false;
    const hasFiles = [...(e.dataTransfer?.types || [])].includes('Files');
    if (hasFiles && !dragPayload) return target.section === 'curriculum';
    if (!dragPayload || !target.section || target.section !== dragPayload.section) return false;
    if (target.folderId && dragPayload.folderIds.some(id => subtreeIds(id).has(target.folderId))) return false;
    return true;
  }

  function clearDropHighlight() {
    rootEl?.querySelectorAll('.drop-target').forEach(el => el.classList.remove('drop-target'));
  }

  function onDragOver(e) {
    const target = dropTargetOf(e);
    if (!canDrop(target, e)) {
      clearDropHighlight();
      return;
    }
    e.preventDefault();
    e.dataTransfer.dropEffect = dragPayload ? 'move' : 'copy';
    if (!target.el.classList.contains('drop-target')) {
      clearDropHighlight();
      target.el.classList.add('drop-target');
    }
  }

  function onDragLeave(e) {
    if (!rootEl.contains(e.relatedTarget)) clearDropHighlight();
  }

  async function onDrop(e) {
    const target = dropTargetOf(e);
    clearDropHighlight();
    if (!canDrop(target, e)) return;
    e.preventDefault();
    const payload = dragPayload;
    dragPayload = null;
    if (!payload) {
      if (e.dataTransfer.files?.length) await uploadDroppedFiles(e.dataTransfer.files, target.folderId);
      return;
    }
    await moveItems(payload, target.section, target.folderId);
  }

  function onDragEnd() {
    dragPayload = null;
    clearDropHighlight();
    rootEl?.querySelectorAll('.dragging').forEach(el => el.classList.remove('dragging'));
  }

  const onWindowPointer = e => {
    if (menuEl && !menuEl.contains(e.target)) closeMenu();
  };
  const onWindowBlur = () => closeMenu();

  return {
    mount(el) {
      rootEl = el;
      el.addEventListener('click', onClick);
      el.addEventListener('dblclick', onDblClick);
      el.addEventListener('contextmenu', onContextMenu);
      el.addEventListener('input', onInput);
      el.addEventListener('change', onChange);
      el.addEventListener('focusout', onFocusOut);
      el.addEventListener('dragstart', onDragStart);
      el.addEventListener('dragover', onDragOver);
      el.addEventListener('dragleave', onDragLeave);
      el.addEventListener('drop', onDrop);
      el.addEventListener('dragend', onDragEnd);
      window.removeEventListener('keydown', onKeyDown);
      window.addEventListener('keydown', onKeyDown);
      window.removeEventListener('mousedown', onWindowPointer, true);
      window.addEventListener('mousedown', onWindowPointer, true);
      window.removeEventListener('blur', onWindowBlur);
      window.addEventListener('blur', onWindowBlur);
      if (loc.folderId && !folderById(loc.folderId)) loc = { section: loc.section, folderId: '' };
      render();
    },
    unmount() {
      closeMenu();
      rootEl = null;
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('mousedown', onWindowPointer, true);
      window.removeEventListener('blur', onWindowBlur);
    },
    refresh() {
      if (loc.folderId && !folderById(loc.folderId)) loc = { section: loc.section, folderId: '' };
      render();
    },
    /** Opens a folder (e.g. after creating an exercise there). */
    reveal(section, folderId = '') {
      if (SECTIONS.includes(section)) navigate({ section, folderId });
    },
  };
}

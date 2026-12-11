/**
 * Finds ChessBase databases (.cbh, plus .cbv/.cbz archives) on every drive of the computer.
 *
 * Walks the drives with a few parallel readdir workers, never follows symbolic links or
 * junctions, skips system and cache folders, and reports each database as soon as it is found.
 */
import fs from 'node:fs';
import path from 'node:path';

const CBH_RECORD_BYTES = 46;

// Folder names never worth entering (compared lower-case, on every platform)
const SKIP_NAMES = new Set([
  '$recycle.bin',
  'system volume information',
  '$windows.~bt',
  '$windows.~ws',
  '$winreagent',
  '$sysreset',
  'recovery',
  'windows',
  'msocache',
  'config.msi',
  'node_modules',
  '.git',
  '.svn',
  '.hg',
  '.cache',
  'cache',
  'caches',
  'code cache',
  'gpucache',
  '.npm',
  '.pnpm-store',
  '.yarn',
  '.cargo',
  '.rustup',
  '.gradle',
  '.m2',
  '.nuget',
  '__pycache__',
  'site-packages',
  '.trash',
]);

// Whole trees skipped on Linux / macOS (system files, virtual file systems)
const SKIP_POSIX_PATHS = [
  '/proc',
  '/sys',
  '/dev',
  '/run',
  '/snap',
  '/usr',
  '/boot',
  '/etc',
  '/bin',
  '/sbin',
  '/lib',
  '/lib32',
  '/lib64',
  '/libx32',
  '/var/lib',
  '/var/cache',
  '/var/log',
  '/lost+found',
  '/System',
  '/private',
  '/Library/Caches',
  '/Volumes/Recovery',
];

/** The places to search: every drive letter on Windows, the whole file system elsewhere. */
export function defaultScanRoots({ platform = process.platform, exists = fs.existsSync } = {}) {
  if (platform === 'win32') {
    const roots = [];
    // A: and B: are floppy drives: touching them can hang or prompt
    for (let code = 67; code <= 90; code += 1) {
      const root = `${String.fromCharCode(code)}:\\`;
      try {
        if (exists(root)) roots.push(root);
      } catch {}
    }
    return roots;
  }
  const roots = ['/'];
  // removable drives mount under /run/media on some Linux systems (/run itself is skipped)
  if (platform === 'linux' && exists('/run/media')) roots.push('/run/media');
  return roots;
}

function isSkipped(dirPath, name, platform) {
  if (SKIP_NAMES.has(name.toLowerCase())) return true;
  if (platform !== 'win32') {
    return SKIP_POSIX_PATHS.includes(dirPath);
  }
  return false;
}

// Folders whose databases ChessBase does not list: program files, its own temporary and
// settings data, the recycle bin. Compared lower-case against every folder of the path.
const HIDDEN_DIR_NAMES = new Set([
  'appdata',
  'temp',
  'tmp',
  'program files',
  'program files (x86)',
  'programdata',
  'windows',
  '$recycle.bin',
  'recycler',
  'trash',
  '.trash',
  '.local',
  '.wine',
]);

/**
 * Why a found file is not one of the databases ChessBase shows ('' = it is):
 * 'archive' (.cbv / .cbz to unpack), 'incomplete' (no .cbg next to the .cbh), 'empty' (no games),
 * 'system' (in program, temporary or settings folders: ChessBase's own working files).
 */
export function chessBaseHiddenReason(item, platform = process.platform, root = '') {
  if (!item) return 'system';
  if (item.kind === 'archive') return 'archive';
  if (item.complete === false) return 'incomplete';
  if (item.kind === 'cbh' && !item.games) return 'empty';
  const p = platform === 'win32' ? path.win32 : path.posix;
  const dir = String(item.dir || p.dirname(String(item.path || '')));
  // only the folders below the scanned drive count (a test or chosen folder may itself be in /tmp)
  const rel = root ? p.relative(root, dir) : dir;
  const dirs = rel.split(/[\\/]+/).filter(Boolean).map(x => x.toLowerCase());
  if (dirs.some(d => HIDDEN_DIR_NAMES.has(d))) return 'system';
  if (platform !== 'win32' && (root === '/' || !root) && ['var', 'opt'].includes(dirs[0])) return 'system';
  return '';
}

/** Approximate game count from the .cbh size: one 46-byte record per game after the header record. */
export function estimateChessBaseGames(cbhBytes) {
  return Math.max(0, Math.floor(Number(cbhBytes || 0) / CBH_RECORD_BYTES) - 1);
}

/**
 * Scans `roots` for ChessBase databases.
 * onFound(entry) gets { path, name, dir, kind: 'cbh' | 'archive', size, games, modifiedAt, complete, hidden }
 * (hidden: chessBaseHiddenReason, '' for the databases ChessBase lists)
 * as each one is found; onProgress({ dir, scannedDirs, found }) is called at most every 150 ms.
 * Resolves { items, scannedDirs, canceled }.
 */
export async function scanForChessBase({
  roots = defaultScanRoots(),
  platform = process.platform,
  signal,
  onFound,
  onProgress,
  maxDepth = 28,
  workers = 6,
} = {}) {
  const items = [];
  const queue = roots.map(dir => ({ dir, depth: 0, root: dir }));
  const seenRoots = new Set();
  let scannedDirs = 0;
  let lastProgress = 0;
  let active = 0;

  const report = (dir, force = false) => {
    const now = Date.now();
    if (!onProgress || (!force && now - lastProgress < 150)) return;
    lastProgress = now;
    onProgress({ dir, scannedDirs, found: items.length });
  };

  async function visit({ dir, depth, root }) {
    let entries;
    try {
      entries = await fs.promises.readdir(dir, { withFileTypes: true });
    } catch {
      return; // no permission, vanished, not ready (empty card reader)...
    }
    scannedDirs += 1;
    report(dir);
    const lowerNames = new Set(entries.map(e => e.name.toLowerCase()));
    for (const entry of entries) {
      if (signal?.aborted) return;
      if (entry.isSymbolicLink()) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (depth < maxDepth && !isSkipped(full, entry.name, platform)) queue.push({ dir: full, depth: depth + 1, root });
        continue;
      }
      if (!entry.isFile()) continue;
      const ext = path.extname(entry.name).toLowerCase();
      if (ext !== '.cbh' && ext !== '.cbv' && ext !== '.cbz') continue;
      let stat;
      try {
        stat = await fs.promises.stat(full);
      } catch {
        continue;
      }
      const base = entry.name.slice(0, -ext.length);
      const item = {
        path: full,
        name: base,
        dir,
        kind: ext === '.cbh' ? 'cbh' : 'archive',
        size: stat.size,
        games: ext === '.cbh' ? estimateChessBaseGames(stat.size) : null,
        modifiedAt: stat.mtime.toISOString(),
        complete: ext === '.cbh' ? lowerNames.has(`${base.toLowerCase()}.cbg`) : true,
      };
      item.hidden = chessBaseHiddenReason(item, platform, root);
      items.push(item);
      onFound?.(item);
    }
  }

  async function worker() {
    while (!signal?.aborted) {
      const next = queue.pop();
      if (!next) {
        if (active === 0) return;
        await new Promise(r => setTimeout(r, 5));
        continue;
      }
      // '/' and '/run/media' are both roots on Linux: do not walk a tree twice
      if (next.depth === 0) {
        if (seenRoots.has(next.dir)) continue;
        seenRoots.add(next.dir);
      }
      active += 1;
      try {
        await visit(next);
      } finally {
        active -= 1;
      }
    }
  }

  await Promise.all(Array.from({ length: Math.max(1, workers) }, worker));
  report('', true);
  return { items, scannedDirs, canceled: Boolean(signal?.aborted) };
}

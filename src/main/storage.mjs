/**
 * Local persistence for HuuDuyChess Studio (settings, remembered admin session, offline drafts/queue).
 * Uses atomic temp-file writes and optional OS-backed token encryption via Electron safeStorage.
 */
import fs from 'node:fs';
import path from 'node:path';

const DEFAULT_CONFIG = {
  serverUrl: 'http://localhost:3000',
  recentServers: ['http://localhost:3000'],
  lang: 'vi',
  theme: 'light',
  boardTheme: 'blue',
  notation: '', // move letters: 'vi' (V H X T M), 'en' (K Q R B N), '' = follow the language
  rememberSession: true,
  githubRepo: 'the-failure-guy/ChessNTH-Import',
  githubBranch: 'main',
  autoCheckUpdates: true,
  autoApplyUpdates: true,
  updateChannel: 'auto', // 'auto' | 'commit' | 'release'
  // lecture videos made from curriculum documents
  lectureOutputDir: '', // '' = Videos/HuuDuyChess Bài giảng
  lectureCourseName: '',
  lectureMinutes: 'auto', // 'auto' (follows the document) or a number of minutes
  lectureUseAi: false, // the free way (the document's own text) until Claude is chosen
  lectureReview: false, // show the script to edit before the video is made
  lectureResolution: '1080', // '1080' | '720'
};

const VALID_UPDATE_CHANNELS = new Set(['auto', 'commit', 'release']);

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function readJsonSafe(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    const raw = fs.readFileSync(filePath, 'utf8');
    if (!raw.trim()) return fallback;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : fallback;
  } catch {
    return fallback;
  }
}

let writeSeq = 0;

function writeJsonAtomic(filePath, data) {
  ensureDir(path.dirname(filePath));
  const json = JSON.stringify(data, null, 2);
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.${++writeSeq}.tmp`;
  try {
    fs.writeFileSync(tmpPath, json, { encoding: 'utf8', mode: 0o600 });
    try {
      fs.renameSync(tmpPath, filePath);
    } catch (err) {
      // On Windows NTFS, antivirus/indexer can transiently lock target file during rename
      if (err && (err.code === 'EPERM' || err.code === 'EACCES' || err.code === 'EBUSY')) {
        fs.writeFileSync(filePath, json, { encoding: 'utf8', mode: 0o600 });
        try {
          fs.unlinkSync(tmpPath);
        } catch {}
      } else {
        throw err;
      }
    }
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {}
    throw err;
  }
}

export function createStorage(
  baseDir,
  { safeStorage = null, defaultGithubRepo = '', defaultGithubBranch = '' } = {},
) {
  const configPath = path.join(baseDir, 'config.json');
  const sessionPath = path.join(baseDir, 'session.json');
  const draftsPath = path.join(baseDir, 'drafts.json');
  const githubTokenPath = path.join(baseDir, 'github-token.json');
  const claudeKeyPath = path.join(baseDir, 'claude-api-key.json');

  const fallbackRepo = String(defaultGithubRepo || DEFAULT_CONFIG.githubRepo).trim() || DEFAULT_CONFIG.githubRepo;
  const fallbackBranch = String(defaultGithubBranch || DEFAULT_CONFIG.githubBranch).trim() || DEFAULT_CONFIG.githubBranch;

  const canEncrypt = () => {
    try {
      return Boolean(safeStorage && typeof safeStorage.isEncryptionAvailable === 'function' && safeStorage.isEncryptionAvailable());
    } catch {
      return false;
    }
  };

  function getConfig() {
    const saved = readJsonSafe(configPath, {});
    const recent = Array.isArray(saved.recentServers)
      ? [...new Set(saved.recentServers.map(s => String(s || '').trim()).filter(Boolean))].slice(0, 8)
      : [...DEFAULT_CONFIG.recentServers];
    const githubRepo = typeof saved.githubRepo === 'string' && saved.githubRepo.trim() ? saved.githubRepo.trim() : fallbackRepo;
    const githubBranch = typeof saved.githubBranch === 'string' && saved.githubBranch.trim() ? saved.githubBranch.trim() : fallbackBranch;
    const updateChannel = VALID_UPDATE_CHANNELS.has(saved.updateChannel) ? saved.updateChannel : 'auto';
    return {
      ...DEFAULT_CONFIG,
      ...saved,
      lang: saved.lang === 'en' ? 'en' : 'vi',
      theme: saved.theme === 'dark' ? 'dark' : 'light',
      boardTheme: saved.boardTheme === 'brown' ? 'brown' : 'blue',
      notation: saved.notation === 'vi' || saved.notation === 'en' ? saved.notation : '',
      rememberSession: saved.rememberSession !== false,
      recentServers: recent.length ? recent : [...DEFAULT_CONFIG.recentServers],
      githubRepo,
      githubBranch,
      autoCheckUpdates: saved.autoCheckUpdates !== false,
      autoApplyUpdates: saved.autoApplyUpdates !== false,
      updateChannel,
      lectureOutputDir: typeof saved.lectureOutputDir === 'string' ? saved.lectureOutputDir : '',
      lectureCourseName: typeof saved.lectureCourseName === 'string' ? saved.lectureCourseName.slice(0, 80) : '',
      lectureMinutes: Number(saved.lectureMinutes) > 0 ? Math.max(2, Math.min(30, Math.round(Number(saved.lectureMinutes)))) : 'auto',
      lectureUseAi: saved.lectureUseAi === true,
      lectureReview: saved.lectureReview === true,
      lectureResolution: saved.lectureResolution === '720' ? '720' : '1080',
    };
  }

  function saveConfig(patch) {
    const prev = getConfig();
    const next = { ...prev, ...(patch && typeof patch === 'object' ? patch : {}) };
    if (next.serverUrl) {
      const clean = String(next.serverUrl).trim().replace(/\/+$/, '');
      next.serverUrl = clean;
      next.recentServers = [clean, ...(next.recentServers || []).filter(s => s !== clean)].slice(0, 8);
    }
    if (typeof next.githubRepo === 'string') {
      next.githubRepo = next.githubRepo.trim() || fallbackRepo;
    }
    if (typeof next.githubBranch === 'string') {
      next.githubBranch = next.githubBranch.trim() || fallbackBranch;
    }
    if (!VALID_UPDATE_CHANNELS.has(next.updateChannel)) {
      next.updateChannel = 'auto';
    }
    next.autoCheckUpdates = next.autoCheckUpdates !== false;
    next.autoApplyUpdates = next.autoApplyUpdates !== false;
    writeJsonAtomic(configPath, next);
    return getConfig();
  }

  function getSession() {
    const saved = readJsonSafe(sessionPath, null);
    if (!saved || !saved.serverUrl) return null;
    let token = '';
    if (saved.tokenEncrypted && canEncrypt()) {
      try {
        token = safeStorage.decryptString(Buffer.from(saved.tokenEncrypted, 'base64'));
      } catch {
        return null;
      }
    } else if (typeof saved.tokenPlain === 'string') {
      token = saved.tokenPlain;
    }
    if (!token) return null;
    return {
      serverUrl: String(saved.serverUrl),
      token,
      username: String(saved.username || ''),
      expiresAt: saved.expiresAt || null,
    };
  }

  function saveSession(session) {
    if (!session || !session.token || !session.serverUrl) {
      clearSession();
      return;
    }
    const record = {
      serverUrl: String(session.serverUrl),
      username: String(session.username || ''),
      expiresAt: session.expiresAt || null,
      savedAt: new Date().toISOString(),
    };
    if (canEncrypt()) {
      record.tokenEncrypted = safeStorage.encryptString(String(session.token)).toString('base64');
    } else {
      record.tokenPlain = String(session.token);
    }
    writeJsonAtomic(sessionPath, record);
  }

  function clearSession() {
    try {
      if (fs.existsSync(sessionPath)) fs.unlinkSync(sessionPath);
    } catch {}
  }

  function getDrafts() {
    const saved = readJsonSafe(draftsPath, { items: [] });
    return Array.isArray(saved.items) ? saved.items : [];
  }

  function saveDrafts(items) {
    const list = Array.isArray(items) ? items : [];
    writeJsonAtomic(draftsPath, { version: 1, updatedAt: new Date().toISOString(), items: list });
    return list;
  }

  // secrets (GitHub token, Claude API key): encrypted with the OS (safeStorage) when it can
  function readSecret(filePath) {
    const saved = readJsonSafe(filePath, null);
    if (!saved) return '';
    if (saved.tokenEncrypted && canEncrypt()) {
      try {
        return safeStorage.decryptString(Buffer.from(saved.tokenEncrypted, 'base64')).trim();
      } catch {
        return '';
      }
    }
    return typeof saved.tokenPlain === 'string' ? saved.tokenPlain.trim() : '';
  }

  function writeSecret(filePath, value) {
    const clean = String(value || '').trim();
    if (!clean) {
      try {
        if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
      } catch {}
      return false;
    }
    const record = { savedAt: new Date().toISOString() };
    if (canEncrypt()) record.tokenEncrypted = safeStorage.encryptString(clean).toString('base64');
    else record.tokenPlain = clean;
    writeJsonAtomic(filePath, record);
    return true;
  }

  const getClaudeKey = () => readSecret(claudeKeyPath);
  const saveClaudeKey = key => writeSecret(claudeKeyPath, key);
  const clearClaudeKey = () => writeSecret(claudeKeyPath, '');

  function getGithubToken() {
    const saved = readJsonSafe(githubTokenPath, null);
    if (!saved) return '';
    if (saved.tokenEncrypted && canEncrypt()) {
      try {
        return safeStorage.decryptString(Buffer.from(saved.tokenEncrypted, 'base64')).trim();
      } catch {
        return '';
      }
    }
    if (typeof saved.tokenPlain === 'string') {
      return saved.tokenPlain.trim();
    }
    return '';
  }

  function hasGithubToken() {
    return Boolean(getGithubToken());
  }

  function saveGithubToken(token) {
    const clean = String(token || '').trim();
    if (!clean) {
      clearGithubToken();
      return false;
    }
    const record = { savedAt: new Date().toISOString() };
    if (canEncrypt()) {
      record.tokenEncrypted = safeStorage.encryptString(clean).toString('base64');
    } else {
      record.tokenPlain = clean;
    }
    writeJsonAtomic(githubTokenPath, record);
    return true;
  }

  function clearGithubToken() {
    try {
      if (fs.existsSync(githubTokenPath)) fs.unlinkSync(githubTokenPath);
    } catch {}
  }

  return {
    getConfig,
    saveConfig,
    getSession,
    saveSession,
    clearSession,
    getDrafts,
    saveDrafts,
    getGithubToken,
    hasGithubToken,
    saveGithubToken,
    clearGithubToken,
    getClaudeKey,
    saveClaudeKey,
    clearClaudeKey,
  };
}

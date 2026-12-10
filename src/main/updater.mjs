/**
 * GitHub Commit Auto-Updater for HuuDuyChess Studio.
 *
 * Supports two complementary update paths:
 * 1. Instant Direct-Commit Bundle ('commit-bundle'): fetches the latest commit tarball
 *    directly from GitHub, safely extracts runtime files into userData/updates/commits/<sha>/,
 *    verifies integrity & dependency compatibility, and activates it for instant relaunch.
 * 2. Full Windows Binary Release ('binary-nsis' / 'binary-portable'): consumes the rolling
 *    'latest' GitHub Release built by .github/workflows/release-win.yml, verifies SHA-256,
 *    and silently upgrades installed NSIS or Portable Windows executables.
 */
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { extractTarGzFile, isRuntimeAppEntry } from './tarExtract.mjs';

const require = createRequire(import.meta.url);
const bootstrap = require('./updateBootstrap.cjs');

const DEFAULT_API_BASE = 'https://api.github.com';
const MAX_TARBALL_BYTES = 50 * 1024 * 1024; // 50 MB
const MAX_INSTALLER_BYTES = 250 * 1024 * 1024; // 250 MB
const MAX_MANIFEST_BYTES = 512 * 1024; // 512 KB
const DEFAULT_POLL_INTERVAL_MS = 15 * 60 * 1000; // 15 minutes
const DEFAULT_STARTUP_DELAY_MS = 3500;

const msg = (lang, vi, en) => (lang === 'en' ? en : vi);

export function parseGithubRepo(raw, lang = 'vi') {
  const input = String(raw || '').trim();
  if (!input) {
    throw new Error(
      msg(
        lang,
        'Vui lòng nhập GitHub repository (VD: owner/ChessNTH-Import).',
        'Please enter a GitHub repository (e.g. owner/ChessNTH-Import).',
      ),
    );
  }

  let owner = '';
  let repo = '';

  const sshMatch = input.match(/^git@github\.com:([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?$/i);
  if (sshMatch) {
    owner = sshMatch[1];
    repo = sshMatch[2];
  } else if (/^(?:git\+)?https?:\/\//i.test(input) || /^(?:www\.)?github\.com\//i.test(input)) {
    const withScheme = /^(?:git\+)?https?:\/\//i.test(input) ? input.replace(/^git\+/, '') : `https://${input}`;
    let parsed;
    try {
      parsed = new URL(withScheme);
    } catch {
      parsed = null;
    }
    if (!parsed || !/^(?:www\.)?github\.com$/i.test(parsed.hostname)) {
      throw new Error(
        msg(
          lang,
          'URL GitHub không hợp lệ. Hãy nhập dạng owner/repo hoặc https://github.com/owner/repo.',
          'Invalid GitHub URL. Use owner/repo or https://github.com/owner/repo.',
        ),
      );
    }
    const parts = parsed.pathname.replace(/^\/+|\/+$/g, '').split('/');
    if (parts.length >= 2) {
      owner = parts[0];
      repo = parts[1].replace(/\.git$/i, '');
    }
  } else {
    const clean = input.replace(/^\/+|\/+$/g, '').replace(/\.git$/i, '');
    const parts = clean.split('/');
    if (parts.length === 2) {
      owner = parts[0];
      repo = parts[1];
    }
  }

  const validSegment = s => /^[A-Za-z0-9_.-]+$/.test(s) && s !== '.' && s !== '..' && !s.startsWith('.');
  if (!validSegment(owner) || !validSegment(repo)) {
    throw new Error(
      msg(
        lang,
        'Tên GitHub repository không hợp lệ. Định dạng đúng: owner/repo (VD: the-failure-guy/ChessNTH-Import).',
        'Invalid GitHub repository format. Expected owner/repo (e.g. the-failure-guy/ChessNTH-Import).',
      ),
    );
  }

  return {
    owner,
    repo,
    slug: `${owner}/${repo}`,
    webUrl: `https://github.com/${owner}/${repo}`,
  };
}

export function normalizeBranchName(raw) {
  const clean = String(raw || '').trim().replace(/^\/+|\/+$/g, '');
  if (
    !clean ||
    clean.includes('..') ||
    clean.includes('//') ||
    clean.endsWith('.lock') ||
    /[\x00-\x1f\x7f\s~^:?*[\]\\]/.test(clean)
  ) {
    return 'main';
  }
  return clean;
}

function encodeBranchPath(branch) {
  return String(branch || 'main')
    .split('/')
    .map(seg => encodeURIComponent(seg))
    .join('/');
}

function isAllowedDownloadUrl(rawUrl, apiBaseUrl) {
  try {
    const u = new URL(rawUrl);
    if (u.protocol === 'https:') return true;
    const apiParsed = new URL(apiBaseUrl);
    if (
      u.protocol === 'http:' &&
      u.origin === apiParsed.origin &&
      /^(127\.0\.0\.1|localhost)$/i.test(u.hostname)
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

function assertSafeWindowsCmdPath(filePath) {
  const str = String(filePath || '');
  if (!str || /[\r\n"&|<>^%!]/.test(str)) {
    throw new Error('Unsafe characters in installer file path.');
  }
  return str;
}

export function buildWindowsUpdateScript({ kind, pid, installerPath, targetExePath, updateStatePath }) {
  const safeInstaller = assertSafeWindowsCmdPath(installerPath);
  const safeTarget = assertSafeWindowsCmdPath(targetExePath);
  const safeState = assertSafeWindowsCmdPath(updateStatePath);
  const safePid = Number.isInteger(Number(pid)) && Number(pid) > 0 ? Number(pid) : 0;

  // Use ping (not timeout.exe) for delays because timeout fails immediately in detached stdio:ignore cmd.exe.
  const waitLoop = [
    '@echo off',
    'setlocal',
    'chcp 65001 >nul 2>&1',
    'set /a tries=0',
    ':wait_exit',
    `tasklist /FI "PID eq ${safePid}" /NH /FO CSV 2>nul | find "\\"${safePid}\\"" >nul`,
    'if not errorlevel 1 (',
    '  set /a tries+=1',
    '  if %tries% GEQ 60 goto proceed',
    '  ping -n 2 127.0.0.1 >nul',
    '  goto wait_exit',
    ')',
    ':proceed',
  ];

  if (kind === 'binary-portable') {
    // Retry replacing Portable.exe because the outer NSIS portable wrapper may briefly hold a lock while cleaning %TEMP%.
    return [
      ...waitLoop,
      `set "BACKUP=${safeTarget}.bak"`,
      `if exist "%BACKUP%" del /f /q "%BACKUP%" >nul 2>&1`,
      'set /a swap_tries=0',
      ':swap_retry',
      `move /y "${safeTarget}" "%BACKUP%" >nul 2>&1`,
      'if errorlevel 1 (',
      '  set /a swap_tries+=1',
      '  if %swap_tries% GEQ 20 goto cleanup',
      '  ping -n 2 127.0.0.1 >nul',
      '  goto swap_retry',
      ')',
      `move /y "${safeInstaller}" "${safeTarget}" >nul 2>&1`,
      'if errorlevel 1 (',
      `  if exist "%BACKUP%" move /y "%BACKUP%" "${safeTarget}" >nul 2>&1`,
      '  goto cleanup',
      ')',
      `if exist "${safeState}" del /f /q "${safeState}" >nul 2>&1`,
      `if exist "%BACKUP%" del /f /q "%BACKUP%" >nul 2>&1`,
      `start "" "${safeTarget}"`,
      ':cleanup',
      'del /f /q "%~f0" >nul 2>&1',
      '',
    ].join('\r\n');
  }

  // NSIS silent upgrade + clear overlay state only on success + relaunch installed app
  return [
    ...waitLoop,
    `"${safeInstaller}" /S`,
    'if not errorlevel 1 (',
    `  if exist "${safeState}" del /f /q "${safeState}" >nul 2>&1`,
    ')',
    `if exist "${safeTarget}" start "" "${safeTarget}"`,
    `del /f /q "${safeInstaller}" >nul 2>&1`,
    'del /f /q "%~f0" >nul 2>&1',
    '',
  ].join('\r\n');
}

async function fetchWithSafeRedirects(url, { headers = {}, timeoutMs = 120000, apiBaseUrl = DEFAULT_API_BASE, maxRedirects = 5 } = {}) {
  let currentUrl = url;
  let currentHeaders = { ...headers };
  const deadline = Date.now() + timeoutMs;

  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    if (!isAllowedDownloadUrl(currentUrl, apiBaseUrl)) {
      throw new Error('Blocked redirect to disallowed download URL.');
    }
    const remainingMs = Math.max(1000, deadline - Date.now());
    const res = await fetch(currentUrl, {
      method: 'GET',
      headers: currentHeaders,
      redirect: 'manual',
      signal: AbortSignal.timeout(remainingMs),
    });

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location) {
        return res;
      }
      if (hop === maxRedirects) {
        throw new Error('Too many redirects while downloading update.');
      }
      const prevOrigin = new URL(currentUrl).origin;
      const nextUrl = new URL(location, currentUrl).toString();
      if (!isAllowedDownloadUrl(nextUrl, apiBaseUrl)) {
        throw new Error('Blocked unsafe redirect target while downloading update.');
      }
      const nextOrigin = new URL(nextUrl).origin;
      if (nextOrigin !== prevOrigin) {
        const sanitized = {};
        for (const [k, v] of Object.entries(currentHeaders)) {
          if (k.toLowerCase() === 'authorization') continue;
          sanitized[k] = v;
        }
        currentHeaders = sanitized;
      }
      try {
        await res.body?.cancel?.();
      } catch {}
      currentUrl = nextUrl;
      continue;
    }

    return res;
  }

  throw new Error('Too many redirects while downloading update.');
}

async function downloadFileWithProgress(
  url,
  destPath,
  { headers = {}, maxBytes, timeoutMs = 120000, apiBaseUrl = DEFAULT_API_BASE, computeSha256 = false, onProgress } = {},
) {
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  const res = await fetchWithSafeRedirects(url, { headers, timeoutMs, apiBaseUrl });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} while downloading update archive.`);
  }
  const contentLength = Number(res.headers.get('content-length')) || 0;
  if (contentLength > 0 && maxBytes && contentLength > maxBytes) {
    throw new Error(`Update download exceeds maximum allowed size (${maxBytes} bytes).`);
  }
  if (!res.body) {
    throw new Error('Empty response body while downloading update.');
  }

  const hash = computeSha256 ? crypto.createHash('sha256') : null;
  const writer = fs.createWriteStream(destPath);
  const reader = res.body.getReader();
  let bytesDownloaded = 0;
  let lastEmit = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = Buffer.from(value);
      bytesDownloaded += chunk.length;
      if (maxBytes && bytesDownloaded > maxBytes) {
        throw new Error(`Update download exceeded maximum allowed size (${maxBytes} bytes).`);
      }
      if (hash) hash.update(chunk);
      if (!writer.write(chunk)) {
        await new Promise(resolve => writer.once('drain', resolve));
      }
      const now = Date.now();
      if (typeof onProgress === 'function' && (now - lastEmit >= 100 || done)) {
        lastEmit = now;
        const percent = contentLength > 0 ? Math.min(99, Math.round((bytesDownloaded / contentLength) * 100)) : null;
        onProgress({ bytesDownloaded, totalBytes: contentLength, percent });
      }
    }
    await new Promise((resolve, reject) => {
      writer.on('finish', resolve);
      writer.on('error', reject);
      writer.end();
    });
    if (typeof onProgress === 'function') {
      onProgress({ bytesDownloaded, totalBytes: contentLength || bytesDownloaded, percent: 100 });
    }
    return {
      bytesDownloaded,
      sha256: hash ? hash.digest('hex') : '',
    };
  } catch (err) {
    try {
      writer.destroy();
    } catch {}
    try {
      if (fs.existsSync(destPath)) fs.unlinkSync(destPath);
    } catch {}
    throw err;
  }
}

export function pickBinaryAsset(releaseInfo, portableExePath = '') {
  if (!releaseInfo?.assets) return null;
  const isPortable = Boolean(String(portableExePath || '').trim());
  if (isPortable) {
    return releaseInfo.assets.portable
      ? { strategy: 'binary-portable', asset: releaseInfo.assets.portable }
      : null;
  }
  return releaseInfo.assets.nsis
    ? { strategy: 'binary-nsis', asset: releaseInfo.assets.nsis }
    : null;
}

export function createUpdater({
  bundledRoot,
  activeRoot,
  dataDir,
  storage,
  currentBuild,
  bundledBuild,
  isOverlay = false,
  rollbackNotice = null,
  isPackaged = false,
  platform = process.platform,
  portableExePath = process.env.PORTABLE_EXECUTABLE_FILE || '',
  execPath = process.execPath,
  apiBaseUrl = process.env.HDC_GITHUB_API_BASE || DEFAULT_API_BASE,
  pollIntervalMs = DEFAULT_POLL_INTERVAL_MS,
  startupDelayMs = Number(process.env.HDC_UPDATE_STARTUP_DELAY_MS) >= 0 && process.env.HDC_UPDATE_STARTUP_DELAY_MS !== undefined && process.env.HDC_UPDATE_STARTUP_DELAY_MS !== ''
    ? Number(process.env.HDC_UPDATE_STARTUP_DELAY_MS)
    : DEFAULT_STARTUP_DELAY_MS,
  relaunchApp = null,
  exitApp = null,
  onStateChange = null,
} = {}) {
  const normalizedApiBase = String(apiBaseUrl || DEFAULT_API_BASE).replace(/\/+$/, '');
  const normalizedPortableExePath = String(portableExePath || '').trim();
  const normalizedExecPath = String(execPath || '').trim();

  let startupTimer = null;
  let pollTimer = null;
  let activeCheck = null; // { promise, version }
  let activeDownloadPromise = null;
  let settingsVersion = 0;
  let etagCache = { key: '', etag: '', commit: null };
  let releaseEtagCache = { key: '', etag: '', info: null };
  let lastReleaseManifest = null;
  let stagedUpdate = null;

  const state = {
    status: 'idle', // 'idle' | 'checking' | 'up-to-date' | 'available' | 'building' | 'downloading' | 'extracting' | 'ready' | 'error'
    currentBuild: { ...(currentBuild || bootstrap.readBundledBuildInfo(bundledRoot)) },
    bundledBuild: { ...(bundledBuild || bootstrap.readBundledBuildInfo(bundledRoot)) },
    isOverlay: Boolean(isOverlay),
    rollbackNotice: rollbackNotice || null,
    remoteCommit: null,
    releaseInfo: null, // { tag, commitSha, version, hasNsis, hasPortable, manifest }
    recommendedStrategy: 'commit-bundle', // 'commit-bundle' | 'binary-nsis' | 'binary-portable'
    failedPreviously: false,
    progress: null, // { phase, bytesDownloaded, totalBytes, percent }
    stagedUpdate: null, // { kind, commitSha, shortSha, commitMessage, commitDate, version }
    lastCheckedAt: null,
    error: '',
    errorCode: '',
    autoTriggered: false,
  };

  function getSettingsSnapshot() {
    const cfg = storage.getConfig();
    return {
      githubRepo: cfg.githubRepo,
      githubBranch: cfg.githubBranch,
      autoCheckUpdates: cfg.autoCheckUpdates,
      autoApplyUpdates: cfg.autoApplyUpdates,
      updateChannel: cfg.updateChannel,
      hasGithubToken: storage.hasGithubToken(),
    };
  }

  function getPublicState() {
    return {
      status: state.status,
      currentBuild: { ...state.currentBuild },
      bundledBuild: { ...state.bundledBuild },
      isOverlay: state.isOverlay,
      rollbackNotice: state.rollbackNotice ? { ...state.rollbackNotice } : null,
      remoteCommit: state.remoteCommit ? { ...state.remoteCommit } : null,
      releaseInfo: state.releaseInfo
        ? {
            tag: state.releaseInfo.tag,
            commitSha: state.releaseInfo.commitSha,
            shortSha: state.releaseInfo.shortSha,
            version: state.releaseInfo.version,
            hasNsis: Boolean(state.releaseInfo.hasNsis),
            hasPortable: Boolean(state.releaseInfo.hasPortable),
            matchesLatestCommit: Boolean(state.releaseInfo.matchesLatestCommit),
          }
        : null,
      recommendedStrategy: state.recommendedStrategy,
      failedPreviously: state.failedPreviously,
      progress: state.progress ? { ...state.progress } : null,
      stagedUpdate: state.stagedUpdate ? { ...state.stagedUpdate } : null,
      lastCheckedAt: state.lastCheckedAt,
      error: state.error,
      errorCode: state.errorCode,
      autoTriggered: state.autoTriggered,
      settings: getSettingsSnapshot(),
      platform,
      isPackaged: Boolean(isPackaged),
      isPortable: Boolean(normalizedPortableExePath),
    };
  }

  function emitChange() {
    if (typeof onStateChange === 'function') {
      try {
        onStateChange(getPublicState());
      } catch {}
    }
  }

  function buildGithubHeaders(token, extra = {}) {
    const headers = {
      'User-Agent': `HuuDuyChess-Studio/${state.currentBuild.version || '1.0.0'}`,
      Accept: 'application/vnd.github+json',
      ...extra,
    };
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
    return headers;
  }

  function mapGithubHttpError(res, repoSlug, branch, lang) {
    if (res.status === 404) {
      const err = new Error(
        msg(
          lang,
          `Không tìm thấy repository "${repoSlug}" hoặc nhánh "${branch}" trên GitHub. Nếu repo ở chế độ riêng tư (Private), hãy nhập GitHub Token trong phần Cài đặt cập nhật.`,
          `Repository "${repoSlug}" or branch "${branch}" was not found on GitHub. If the repository is private, configure a GitHub Token in Update Settings.`,
        ),
      );
      err.code = 'repo_not_found';
      return err;
    }
    if (res.status === 401) {
      const err = new Error(
        msg(
          lang,
          'GitHub Token không hợp lệ hoặc đã hết hạn. Vui lòng kiểm tra lại Token.',
          'GitHub Token is invalid or expired. Please check your token.',
        ),
      );
      err.code = 'auth_failed';
      return err;
    }
    if (res.status === 403) {
      const remaining = res.headers.get('x-ratelimit-remaining');
      const resetEpoch = Number(res.headers.get('x-ratelimit-reset')) || 0;
      if (remaining === '0') {
        const mins = resetEpoch ? Math.max(1, Math.ceil((resetEpoch * 1000 - Date.now()) / 60000)) : 30;
        const err = new Error(
          msg(
            lang,
            `Đã vượt giới hạn gọi GitHub API (60 lượt/giờ). Hãy thử lại sau khoảng ${mins} phút hoặc thêm GitHub Token để tăng lên 5.000 lượt/giờ.`,
            `GitHub API rate limit exceeded. Try again in ~${mins} min or add a GitHub Token for higher limits.`,
          ),
        );
        err.code = 'rate_limited';
        return err;
      }
      const err = new Error(
        msg(
          lang,
          'Không có quyền truy cập repository trên GitHub (HTTP 403).',
          'Access denied to GitHub repository (HTTP 403).',
        ),
      );
      err.code = 'forbidden';
      return err;
    }
    const err = new Error(
      msg(lang, `Lỗi phản hồi từ GitHub (HTTP ${res.status}).`, `GitHub API error (HTTP ${res.status}).`),
    );
    err.code = `http_${res.status}`;
    return err;
  }

  async function fetchLatestReleaseManifest(repoInfo, token, latestCommitSha, { bypassCache = false } = {}) {
    try {
      const relCacheKey = `${repoInfo.slug}:${Boolean(token)}`;
      const relUrl = `${normalizedApiBase}/repos/${repoInfo.owner}/${repoInfo.repo}/releases/tags/latest`;
      const relHeaders = buildGithubHeaders(
        token,
        !bypassCache && releaseEtagCache.key === relCacheKey && releaseEtagCache.etag
          ? { 'If-None-Match': releaseEtagCache.etag }
          : {},
      );
      const relRes = await fetch(relUrl, {
        method: 'GET',
        headers: relHeaders,
        signal: AbortSignal.timeout(12000),
      });
      if (relRes.status === 304 && releaseEtagCache.key === relCacheKey && releaseEtagCache.etag) {
        const cached = releaseEtagCache.info;
        if (!cached) return null;
        return {
          ...cached,
          matchesLatestCommit: Boolean(cached.commitSha && latestCommitSha && cached.commitSha === latestCommitSha.toLowerCase()),
        };
      }
      if (!relRes.ok) return null;
      const relEtag = relRes.headers.get('etag') || '';
      const relData = await relRes.json();
      const assets = Array.isArray(relData.assets) ? relData.assets : [];
      const manifestAsset = assets.find(a => a && a.name === 'update-manifest.json');
      if (!manifestAsset) {
        if (relEtag) {
          releaseEtagCache = { key: relCacheKey, etag: relEtag, info: null };
        }
        return null;
      }

      // Prefer API asset endpoint when token is present (works on private repos too)
      const manifestUrl =
        token && manifestAsset.url ? manifestAsset.url : manifestAsset.browser_download_url || manifestAsset.url;
      if (!manifestUrl || !isAllowedDownloadUrl(manifestUrl, normalizedApiBase)) return null;

      const manifestHeaders = buildGithubHeaders(token, {
        Accept: token && manifestUrl === manifestAsset.url ? 'application/octet-stream' : 'application/json',
      });
      const mRes = await fetchWithSafeRedirects(manifestUrl, {
        headers: manifestHeaders,
        timeoutMs: 12000,
        apiBaseUrl: normalizedApiBase,
      });
      if (!mRes.ok) return null;
      const text = await mRes.text();
      if (text.length > MAX_MANIFEST_BYTES) return null;
      const manifest = JSON.parse(text);
      if (!manifest || typeof manifest !== 'object') return null;

      // Attach GitHub API asset URLs for private-repo downloads when available
      const enrichAsset = key => {
        const entry = manifest.assets?.[key];
        if (!entry || !entry.name || !/^[A-Za-z0-9._-]+\.exe$/i.test(entry.name)) return null;
        if (!/^[0-9a-f]{64}$/i.test(String(entry.sha256 || ''))) return null;
        const ghAsset = assets.find(a => a && a.name === entry.name);
        return {
          name: entry.name,
          size: Number(entry.size) || Number(ghAsset?.size) || 0,
          sha256: String(entry.sha256).toLowerCase(),
          downloadUrl: entry.downloadUrl || ghAsset?.browser_download_url || '',
          apiAssetUrl: ghAsset?.url || '',
        };
      };

      const nsis = enrichAsset('nsis');
      const portable = enrichAsset('portable');
      const manifestSha = String(manifest.commitSha || '').trim().toLowerCase();

      const info = {
        tag: String(manifest.tag || relData.tag_name || 'latest'),
        commitSha: manifestSha,
        shortSha: manifestSha ? manifestSha.slice(0, 7) : '',
        version: String(manifest.version || ''),
        matchesLatestCommit: Boolean(manifestSha && latestCommitSha && manifestSha === latestCommitSha.toLowerCase()),
        hasNsis: Boolean(nsis),
        hasPortable: Boolean(portable),
        assets: { nsis, portable },
      };
      if (relEtag) {
        releaseEtagCache = { key: relCacheKey, etag: relEtag, info };
      }
      return info;
    } catch {
      return null;
    }
  }

  async function checkForUpdates({ background = false, lang = 'vi', _allowDuringDownload = false } = {}) {
    if (activeDownloadPromise && !_allowDuringDownload) {
      return getPublicState();
    }
    if (background && stagedUpdate?.kind === 'rollback') {
      return getPublicState();
    }
    if (activeCheck) {
      if (activeCheck.version === settingsVersion) {
        return activeCheck.promise;
      }
      // Settings changed while an older check was in flight; wait for it to finish cleanly, then check new settings.
      try {
        await activeCheck.promise;
      } catch {}
      if (activeDownloadPromise && !_allowDuringDownload) return getPublicState();
      if (activeCheck && activeCheck.version === settingsVersion) return activeCheck.promise;
    }

    const myVersion = settingsVersion;
    const isStale = () => myVersion !== settingsVersion;

    const run = async () => {
      const cfg = storage.getConfig();
      const token = storage.getGithubToken();
      let repoInfo;
      try {
        repoInfo = parseGithubRepo(cfg.githubRepo, lang);
      } catch (err) {
        if (isStale()) return getPublicState();
        state.status = 'error';
        state.error = err.message;
        state.errorCode = 'invalid_repo';
        emitChange();
        return getPublicState();
      }

      const branch = normalizeBranchName(cfg.githubBranch);
      const cacheKey = `${repoInfo.slug}@${branch}:${Boolean(token)}`;
      const prevStatus = state.status;

      state.status = 'checking';
      state.error = '';
      state.errorCode = '';
      state.progress = null;
      emitChange();

      try {
        const commitUrl = `${normalizedApiBase}/repos/${repoInfo.owner}/${repoInfo.repo}/commits/${encodeBranchPath(branch)}`;
        const reqHeaders = buildGithubHeaders(
          token,
          etagCache.key === cacheKey && etagCache.etag ? { 'If-None-Match': etagCache.etag } : {},
        );

        let res;
        try {
          res = await fetch(commitUrl, {
            method: 'GET',
            headers: reqHeaders,
            signal: AbortSignal.timeout(15000),
          });
        } catch (netErr) {
          const err = new Error(
            msg(
              lang,
              'Không thể kết nối tới GitHub để kiểm tra bản cập nhật. Hãy kiểm tra kết nối mạng.',
              'Could not reach GitHub to check for updates. Please check your internet connection.',
            ),
          );
          err.code = netErr?.name === 'TimeoutError' ? 'timeout' : 'network_error';
          throw err;
        }

        if (isStale()) return getPublicState();

        let remoteCommit = null;
        if (res.status === 304 && etagCache.key === cacheKey && etagCache.commit) {
          remoteCommit = etagCache.commit;
        } else if (!res.ok) {
          throw mapGithubHttpError(res, repoInfo.slug, branch, lang);
        } else {
          const data = await res.json();
          if (isStale()) return getPublicState();
          const sha = String(data?.sha || '').trim().toLowerCase();
          if (!bootstrap.isValidCommitSha(sha)) {
            throw new Error(msg(lang, 'Phản hồi commit từ GitHub không hợp lệ.', 'Invalid commit payload from GitHub.'));
          }
          const fullMessage = String(data?.commit?.message || '').trim();
          remoteCommit = {
            commitSha: sha,
            shortSha: sha.slice(0, 7),
            branch,
            repository: repoInfo.slug,
            commitMessage: fullMessage.split(/\r?\n/)[0].trim(),
            commitFullMessage: fullMessage,
            commitDate: String(data?.commit?.committer?.date || data?.commit?.author?.date || '').trim(),
            authorName: String(data?.commit?.author?.name || data?.author?.login || '').trim(),
            htmlUrl: String(data?.html_url || `${repoInfo.webUrl}/commit/${sha}`),
            tarballUrl: `${normalizedApiBase}/repos/${repoInfo.owner}/${repoInfo.repo}/tarball/${encodeURIComponent(sha)}`,
          };
          const etag = res.headers.get('etag');
          if (etag) {
            etagCache = { key: cacheKey, etag, commit: remoteCommit };
          }
        }

        state.remoteCommit = remoteCommit;
        state.lastCheckedAt = new Date().toISOString();

        const diskState = bootstrap.readUpdateState(dataDir);
        state.failedPreviously = Boolean(diskState.failedShas && diskState.failedShas[remoteCommit.commitSha]);

        // Already staged and ready to restart into this exact commit? (Skip release API call to save rate limit)
        if (stagedUpdate && stagedUpdate.commitSha === remoteCommit.commitSha) {
          state.status = 'ready';
          emitChange();
          return getPublicState();
        }

        // Already running this exact commit? (Skip release API call to save rate limit)
        if (state.currentBuild.commitSha && state.currentBuild.commitSha.toLowerCase() === remoteCommit.commitSha) {
          state.status = 'up-to-date';
          emitChange();
          return getPublicState();
        }

        // Check GitHub Release manifest only when update channel can use binary releases (uses ETag caching)
        let releaseInfo = null;
        if (cfg.updateChannel !== 'commit') {
          releaseInfo = await fetchLatestReleaseManifest(repoInfo, token, remoteCommit.commitSha);
          if (isStale()) return getPublicState();
        }
        lastReleaseManifest = releaseInfo;
        state.releaseInfo = releaseInfo;

        const binaryChoice = pickBinaryAsset(releaseInfo, normalizedPortableExePath);
        if (cfg.updateChannel === 'release') {
          if (platform === 'win32' && releaseInfo?.matchesLatestCommit && binaryChoice) {
            state.recommendedStrategy = binaryChoice.strategy;
            state.status = 'available';
          } else {
            state.recommendedStrategy = normalizedPortableExePath ? 'binary-portable' : 'binary-nsis';
            state.status = 'building';
          }
        } else {
          state.recommendedStrategy = 'commit-bundle';
          state.status = 'available';
        }

        emitChange();
        return getPublicState();
      } catch (err) {
        if (isStale()) return getPublicState();
        if (background && prevStatus === 'ready') {
          state.status = 'ready';
        } else {
          state.status = 'error';
          state.error = err?.message || msg(lang, 'Không thể kiểm tra cập nhật.', 'Update check failed.');
          state.errorCode = err?.code || 'check_failed';
        }
        emitChange();
        return getPublicState();
      }
    };

    const entry = { version: myVersion, promise: null };
    entry.promise = run().finally(() => {
      if (activeCheck === entry) activeCheck = null;
    });
    activeCheck = entry;
    return entry.promise;
  }

  async function downloadBinaryInstaller({ binaryChoice, remoteCommit, token, lang }) {
    const { strategy, asset } = binaryChoice;
    const downloadUrl = token && asset.apiAssetUrl ? asset.apiAssetUrl : asset.downloadUrl;
    if (!downloadUrl || !isAllowedDownloadUrl(downloadUrl, normalizedApiBase)) {
      throw new Error(msg(lang, 'Đường dẫn tải bộ cài Windows không hợp lệ.', 'Invalid Windows installer download URL.'));
    }

    const installersDir = path.join(bootstrap.getUpdatesRoot(dataDir), 'installers');
    const finalPath = path.join(installersDir, asset.name);
    const partPath = `${finalPath}.${Date.now()}.part`;

    state.status = 'downloading';
    state.progress = { phase: 'downloading', bytesDownloaded: 0, totalBytes: asset.size || 0, percent: 0 };
    emitChange();

    const dlHeaders = buildGithubHeaders(token, {
      Accept: token && downloadUrl === asset.apiAssetUrl ? 'application/octet-stream' : '*/*',
    });

    const dl = await downloadFileWithProgress(downloadUrl, partPath, {
      headers: dlHeaders,
      maxBytes: MAX_INSTALLER_BYTES,
      timeoutMs: 300000,
      apiBaseUrl: normalizedApiBase,
      computeSha256: true,
      onProgress: p => {
        state.progress = { phase: 'downloading', ...p };
        emitChange();
      },
    });

    if (dl.sha256.toLowerCase() !== asset.sha256.toLowerCase()) {
      try {
        if (fs.existsSync(partPath)) fs.unlinkSync(partPath);
      } catch {}
      throw new Error(
        msg(
          lang,
          'Mã kiểm tra SHA-256 của bộ cài Windows không khớp. Đã hủy cài đặt để đảm bảo an toàn.',
          'Windows installer SHA-256 verification failed. Aborted for safety.',
        ),
      );
    }

    fs.mkdirSync(installersDir, { recursive: true });
    try {
      if (fs.existsSync(finalPath)) fs.unlinkSync(finalPath);
    } catch {}
    try {
      fs.renameSync(partPath, finalPath);
    } catch (moveErr) {
      if (moveErr && (moveErr.code === 'EPERM' || moveErr.code === 'EACCES' || moveErr.code === 'EBUSY' || moveErr.code === 'EXDEV')) {
        fs.copyFileSync(partPath, finalPath);
        try {
          fs.unlinkSync(partPath);
        } catch {}
      } else {
        throw moveErr;
      }
    }

    stagedUpdate = {
      kind: strategy,
      commitSha: remoteCommit.commitSha,
      shortSha: remoteCommit.shortSha,
      commitMessage: remoteCommit.commitMessage,
      commitDate: remoteCommit.commitDate,
      version: lastReleaseManifest?.version || state.currentBuild.version,
      installerPath: finalPath,
      fileName: asset.name,
      sha256: asset.sha256,
    };

    state.stagedUpdate = {
      kind: stagedUpdate.kind,
      commitSha: stagedUpdate.commitSha,
      shortSha: stagedUpdate.shortSha,
      commitMessage: stagedUpdate.commitMessage,
      commitDate: stagedUpdate.commitDate,
      version: stagedUpdate.version,
      fileName: stagedUpdate.fileName,
    };
    state.status = 'ready';
    state.progress = { phase: 'ready', bytesDownloaded: dl.bytesDownloaded, totalBytes: dl.bytesDownloaded, percent: 100 };
    emitChange();
    return getPublicState();
  }

  async function downloadCommitBundle({ remoteCommit, token, lang }) {
    const sha = remoteCommit.commitSha;
    const tarballUrl = remoteCommit.tarballUrl;
    if (!tarballUrl || !isAllowedDownloadUrl(tarballUrl, normalizedApiBase)) {
      throw new Error(msg(lang, 'Đường dẫn tải mã nguồn commit không hợp lệ.', 'Invalid commit archive URL.'));
    }

    const updatesRoot = bootstrap.getUpdatesRoot(dataDir);
    const tmpDir = path.join(updatesRoot, 'tmp');
    const tarPath = path.join(tmpDir, `${sha}-${Date.now()}.tar.gz`);
    const stagingDir = path.join(updatesRoot, 'staging', `${sha}-${Date.now()}`);

    state.status = 'downloading';
    state.progress = { phase: 'downloading', bytesDownloaded: 0, totalBytes: 0, percent: null };
    emitChange();

    try {
      const dl = await downloadFileWithProgress(tarballUrl, tarPath, {
        headers: buildGithubHeaders(token, { Accept: 'application/vnd.github+json' }),
        maxBytes: MAX_TARBALL_BYTES,
        timeoutMs: 120000,
        apiBaseUrl: normalizedApiBase,
        onProgress: p => {
          state.progress = { phase: 'downloading', ...p };
          emitChange();
        },
      });

      state.status = 'extracting';
      state.progress = { phase: 'extracting', bytesDownloaded: dl.bytesDownloaded, totalBytes: dl.bytesDownloaded, percent: 100 };
      emitChange();

      await extractTarGzFile(tarPath, stagingDir, {
        stripComponents: 1,
        filter: isRuntimeAppEntry,
      });

      const validation = bootstrap.validateOverlayDir(stagingDir, bundledRoot);
      if (!validation.ok) {
        if (validation.requiresBinaryUpdate) {
          let releaseInfo = lastReleaseManifest;
          let binaryChoice = pickBinaryAsset(releaseInfo, normalizedPortableExePath);
          if ((!releaseInfo?.matchesLatestCommit || !binaryChoice) && remoteCommit.repository) {
            try {
              const repoInfo = parseGithubRepo(remoteCommit.repository, lang);
              releaseInfo = await fetchLatestReleaseManifest(repoInfo, token, sha, { bypassCache: true });
              lastReleaseManifest = releaseInfo;
              state.releaseInfo = releaseInfo;
              binaryChoice = pickBinaryAsset(releaseInfo, normalizedPortableExePath);
            } catch {}
          }
          if (platform === 'win32' && releaseInfo?.matchesLatestCommit && binaryChoice) {
            return await downloadBinaryInstaller({ binaryChoice, remoteCommit, token, lang });
          }
          state.recommendedStrategy = normalizedPortableExePath ? 'binary-portable' : 'binary-nsis';
          state.status = 'building';
          state.error = msg(
            lang,
            'Commit mới có thay đổi thư viện/Electron nên cần cài bộ cài Windows (.exe) từ GitHub Actions. Hãy chờ GitHub Actions đóng gói xong rồi thử lại.',
            'This commit changes runtime dependencies or Electron and requires the Windows (.exe) build from GitHub Actions.',
          );
          state.errorCode = 'binary_update_required';
          state.progress = null;
          emitChange();
          return getPublicState();
        }
        throw new Error(
          msg(
            lang,
            `Gói cập nhật từ commit ${remoteCommit.shortSha} không hợp lệ: ${validation.reason}`,
            `Commit ${remoteCommit.shortSha} update bundle is invalid: ${validation.reason}`,
          ),
        );
      }

      // Stamp exact commit build-info into the extracted overlay
      const nextVersion = String(validation.packageJson?.version || state.currentBuild.version || '1.0.0');
      const appliedAt = new Date().toISOString();
      const overlayBuildInfo = {
        version: nextVersion,
        commitSha: sha,
        shortSha: remoteCommit.shortSha,
        branch: remoteCommit.branch,
        commitMessage: remoteCommit.commitMessage,
        commitDate: remoteCommit.commitDate,
        repository: remoteCommit.repository,
        builtAt: appliedAt,
      };
      const buildInfoFile = path.join(stagingDir, 'src', 'shared', 'build-info.json');
      fs.mkdirSync(path.dirname(buildInfoFile), { recursive: true });
      fs.writeFileSync(buildInfoFile, `${JSON.stringify(overlayBuildInfo, null, 2)}\n`, 'utf8');

      // Move verified staging dir into final commits/<sha> directory (Windows-resilient)
      const targetCommitDir = bootstrap.getCommitDir(dataDir, sha);
      fs.mkdirSync(path.dirname(targetCommitDir), { recursive: true });
      if (fs.existsSync(targetCommitDir)) {
        fs.rmSync(targetCommitDir, { recursive: true, force: true });
      }
      try {
        fs.renameSync(stagingDir, targetCommitDir);
      } catch (moveErr) {
        if (moveErr && (moveErr.code === 'EPERM' || moveErr.code === 'EACCES' || moveErr.code === 'EBUSY' || moveErr.code === 'EXDEV')) {
          fs.cpSync(stagingDir, targetCommitDir, { recursive: true, force: true });
        } else {
          throw moveErr;
        }
      }

      // Persist active commit atomically so the next launch (or restart) boots straight into it.
      // Never point previousCommitSha at an unbooted staged commit, and never delete the currently running overlay!
      const prevDiskState = bootstrap.readUpdateState(dataDir);
      const nextFailedShas = { ...(prevDiskState.failedShas || {}) };
      delete nextFailedShas[sha];

      const runningOverlaySha =
        state.isOverlay && bootstrap.isValidCommitSha(state.currentBuild.commitSha)
          ? state.currentBuild.commitSha.toLowerCase()
          : '';
      const prevActive =
        runningOverlaySha && runningOverlaySha !== sha
          ? runningOverlaySha
          : prevDiskState.verifiedCommitSha && prevDiskState.verifiedCommitSha !== sha
            ? prevDiskState.verifiedCommitSha
            : prevDiskState.previousCommitSha && prevDiskState.previousCommitSha !== sha
              ? prevDiskState.previousCommitSha
              : '';

      const nextDiskState = {
        schemaVersion: 1,
        activeCommitSha: sha,
        activeShortSha: remoteCommit.shortSha,
        activeVersion: nextVersion,
        activeCommitMessage: remoteCommit.commitMessage,
        activeCommitDate: remoteCommit.commitDate,
        activeRepository: remoteCommit.repository,
        activeBranch: remoteCommit.branch,
        appliedAt,
        previousCommitSha: prevActive,
        pendingBootSha: '',
        verifiedCommitSha: '',
        baseBundledSha: state.bundledBuild.commitSha || '',
        baseBundledBuiltAt: state.bundledBuild.builtAt || '',
        baseBundledVersion: state.bundledBuild.version || '',
        failedShas: nextFailedShas,
      };
      bootstrap.writeUpdateStateAtomic(dataDir, nextDiskState);
      bootstrap.pruneOldCommitDirs(dataDir, [sha, prevActive, runningOverlaySha].filter(Boolean));

      stagedUpdate = {
        kind: 'commit-bundle',
        commitSha: sha,
        shortSha: remoteCommit.shortSha,
        commitMessage: remoteCommit.commitMessage,
        commitDate: remoteCommit.commitDate,
        version: nextVersion,
      };
      state.stagedUpdate = { ...stagedUpdate };
      state.failedPreviously = false;
      state.status = 'ready';
      state.error = '';
      state.errorCode = '';
      state.progress = { phase: 'ready', bytesDownloaded: dl.bytesDownloaded, totalBytes: dl.bytesDownloaded, percent: 100 };
      emitChange();
      return getPublicState();
    } finally {
      try {
        if (fs.existsSync(tarPath)) fs.unlinkSync(tarPath);
      } catch {}
      try {
        if (fs.existsSync(stagingDir)) fs.rmSync(stagingDir, { recursive: true, force: true });
      } catch {}
    }
  }

  async function downloadAndApplyUpdate({ lang = 'vi', background = false, preferredStrategy = '' } = {}) {
    if (activeDownloadPromise) {
      return activeDownloadPromise;
    }

    const run = async () => {
      if (activeCheck) {
        try {
          await activeCheck.promise;
        } catch {}
      }
      if (!state.remoteCommit || state.status === 'building' || state.status === 'error') {
        await checkForUpdates({ background, lang, _allowDuringDownload: true });
      }
      if (!state.remoteCommit || state.status === 'error') {
        return getPublicState();
      }
      if (state.status === 'up-to-date') {
        return getPublicState();
      }
      if (stagedUpdate && stagedUpdate.commitSha === state.remoteCommit.commitSha && state.status === 'ready') {
        return getPublicState();
      }

      state.error = '';
      state.errorCode = '';
      state.autoTriggered = Boolean(background);

      const cfg = storage.getConfig();
      const token = storage.getGithubToken();
      const remoteCommit = state.remoteCommit;
      const chosen = preferredStrategy || (cfg.updateChannel === 'release' ? 'release' : state.recommendedStrategy);

      try {
        if (chosen === 'release' || chosen === 'binary-nsis' || chosen === 'binary-portable') {
          const binaryChoice = pickBinaryAsset(lastReleaseManifest, normalizedPortableExePath);
          if (platform !== 'win32') {
            throw new Error(
              msg(
                lang,
                'Bản cài đặt .exe chỉ hỗ trợ trên Windows. Hãy chọn chế độ "Cập nhật nhanh theo commit".',
                'Windows .exe installers are only supported on Windows. Switch to commit update mode instead.',
              ),
            );
          }
          if (!lastReleaseManifest?.matchesLatestCommit || !binaryChoice) {
            state.recommendedStrategy = normalizedPortableExePath ? 'binary-portable' : 'binary-nsis';
            state.status = 'building';
            state.progress = null;
            emitChange();
            return getPublicState();
          }
          return await downloadBinaryInstaller({ binaryChoice, remoteCommit, token, lang });
        }

        return await downloadCommitBundle({ remoteCommit, token, lang });
      } catch (err) {
        state.status = 'error';
        state.progress = null;
        state.error = err?.message || msg(lang, 'Cập nhật thất bại.', 'Failed to apply update.');
        state.errorCode = err?.code || 'apply_failed';
        emitChange();
        return getPublicState();
      }
    };

    activeDownloadPromise = run().finally(() => {
      activeDownloadPromise = null;
    });
    return activeDownloadPromise;
  }

  function restartToApply({ lang = 'vi' } = {}) {
    if (!stagedUpdate) {
      throw new Error(
        msg(lang, 'Chưa có bản cập nhật nào sẵn sàng để khởi động lại.', 'No staged update is ready to apply.'),
      );
    }

    if (stagedUpdate.kind === 'commit-bundle' || stagedUpdate.kind === 'rollback') {
      if (typeof relaunchApp === 'function') {
        relaunchApp();
      }
      if (typeof exitApp === 'function') {
        setTimeout(() => exitApp(0), 120);
      }
      return { restarting: true, kind: stagedUpdate.kind };
    }

    if (stagedUpdate.kind === 'binary-nsis' || stagedUpdate.kind === 'binary-portable') {
      if (platform !== 'win32') {
        throw new Error(
          msg(lang, 'Trình cài đặt .exe chỉ có thể chạy trên Windows.', 'Windows .exe installer can only run on Windows.'),
        );
      }
      if (!stagedUpdate.installerPath || !fs.existsSync(stagedUpdate.installerPath)) {
        throw new Error(
          msg(lang, 'Không tìm thấy file cài đặt đã tải. Vui lòng tải lại.', 'Downloaded installer file is missing. Please re-download.'),
        );
      }
      const targetExe = stagedUpdate.kind === 'binary-portable' ? normalizedPortableExePath : normalizedExecPath;
      if (!targetExe) {
        throw new Error(
          msg(
            lang,
            'Không xác định được đường dẫn file chạy ứng dụng để cập nhật.',
            'Could not determine target executable path for update.',
          ),
        );
      }
      const scriptContent = buildWindowsUpdateScript({
        kind: stagedUpdate.kind,
        pid: process.pid,
        installerPath: stagedUpdate.installerPath,
        targetExePath: targetExe,
        updateStatePath: bootstrap.getUpdateStatePath(dataDir),
      });
      const scriptPath = assertSafeWindowsCmdPath(
        path.join(os.tmpdir(), `hdc-studio-update-${process.pid}-${Date.now()}.cmd`),
      );
      fs.writeFileSync(scriptPath, scriptContent, 'utf8');

      // Wrap scriptPath in double outer quotes with windowsVerbatimArguments so cmd.exe /s
      // preserves spaces in Windows user profile paths (e.g. C:\Users\Huu Duy\AppData\Local\Temp\...).
      const child = spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `""${scriptPath}""`], {
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
        windowsVerbatimArguments: true,
      });
      child.on('error', () => {});
      child.unref();

      if (typeof exitApp === 'function') {
        setTimeout(() => exitApp(0), 120);
      }
      return { restarting: true, kind: stagedUpdate.kind };
    }

    throw new Error('Unknown staged update kind.');
  }

  function rollbackToBundled() {
    // Keep the currently running overlay directory intact until the process restarts cleanly into bundled.
    const runningOverlaySha =
      state.isOverlay && bootstrap.isValidCommitSha(state.currentBuild.commitSha)
        ? state.currentBuild.commitSha.toLowerCase()
        : '';
    bootstrap.clearOverlayToBundled(dataDir, {
      keepShas: runningOverlaySha ? [runningOverlaySha] : [],
    });
    stagedUpdate = {
      kind: 'rollback',
      commitSha: state.bundledBuild.commitSha || '',
      shortSha: state.bundledBuild.shortSha || 'bundled',
      commitMessage: state.bundledBuild.commitMessage || '',
      commitDate: state.bundledBuild.commitDate || '',
      version: state.bundledBuild.version || '1.0.0',
    };
    state.stagedUpdate = { ...stagedUpdate };
    state.status = 'ready';
    state.error = '';
    state.errorCode = '';
    emitChange();
    return getPublicState();
  }

  function saveSettings({ githubRepo, githubBranch, autoCheckUpdates, autoApplyUpdates, updateChannel, githubToken, lang = 'vi' } = {}) {
    const prevCfg = storage.getConfig();
    const patch = {};
    if (githubRepo !== undefined) {
      const parsed = parseGithubRepo(githubRepo, lang);
      patch.githubRepo = parsed.slug;
    }
    if (githubBranch !== undefined) {
      patch.githubBranch = normalizeBranchName(githubBranch);
    }
    if (autoCheckUpdates !== undefined) {
      patch.autoCheckUpdates = Boolean(autoCheckUpdates);
    }
    if (autoApplyUpdates !== undefined) {
      patch.autoApplyUpdates = Boolean(autoApplyUpdates);
    }
    if (updateChannel !== undefined) {
      patch.updateChannel = updateChannel;
    }
    const nextCfg = storage.saveConfig(patch);

    if (typeof githubToken === 'string' && githubToken.trim()) {
      storage.saveGithubToken(githubToken.trim());
    }

    // Invalidate caches and supersede any in-flight check when settings change
    settingsVersion += 1;
    etagCache = { key: '', etag: '', commit: null };
    releaseEtagCache = { key: '', etag: '', info: null };

    const targetChanged =
      nextCfg.githubRepo !== prevCfg.githubRepo ||
      nextCfg.githubBranch !== prevCfg.githubBranch ||
      nextCfg.updateChannel !== prevCfg.updateChannel;
    if (targetChanged) {
      state.remoteCommit = null;
      state.releaseInfo = null;
      lastReleaseManifest = null;
      state.failedPreviously = false;
      state.error = '';
      state.errorCode = '';
      if (!stagedUpdate && !activeDownloadPromise) {
        state.status = 'idle';
      }
    }

    emitChange();
    return getPublicState();
  }

  function clearToken() {
    storage.clearGithubToken();
    settingsVersion += 1;
    etagCache = { key: '', etag: '', commit: null };
    releaseEtagCache = { key: '', etag: '', info: null };
    emitChange();
    return getPublicState();
  }

  async function runBackgroundCycle() {
    const cfg = storage.getConfig();
    if (!cfg.autoCheckUpdates) return;
    if (stagedUpdate?.kind === 'rollback') return;
    const lang = cfg.lang || 'vi';
    const checked = await checkForUpdates({ background: true, lang });
    if (
      checked.status === 'available' &&
      cfg.autoApplyUpdates &&
      !checked.failedPreviously &&
      checked.remoteCommit
    ) {
      await downloadAndApplyUpdate({ background: true, lang });
    }
  }

  function startAutoPolling() {
    stopAutoPolling();
    if (process.env.HDC_DISABLE_AUTO_UPDATE_TIMER === '1') return;

    startupTimer = setTimeout(() => {
      startupTimer = null;
      runBackgroundCycle().catch(() => {});
    }, startupDelayMs);
    if (typeof startupTimer.unref === 'function') startupTimer.unref();

    pollTimer = setInterval(() => {
      runBackgroundCycle().catch(() => {});
    }, pollIntervalMs);
    if (typeof pollTimer.unref === 'function') pollTimer.unref();
  }

  function stopAutoPolling() {
    if (startupTimer) {
      clearTimeout(startupTimer);
      startupTimer = null;
    }
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  }

  return {
    getPublicState,
    checkForUpdates,
    downloadAndApplyUpdate,
    restartToApply,
    rollbackToBundled,
    saveSettings,
    clearToken,
    runBackgroundCycle,
    startAutoPolling,
    stopAutoPolling,
  };
}

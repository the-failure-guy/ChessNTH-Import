'use strict';

/**
 * Synchronous runtime-root resolver and crash-safe rollback guardian for commit-based live updates.
 * Loaded by src/main/main.cjs before booting src/main/runtime.cjs.
 */
const fs = require('node:fs');
const path = require('node:path');

const REQUIRED_OVERLAY_FILES = [
  'package.json',
  'src/main/runtime.cjs',
  'src/main/preload.cjs',
  'src/main/apiClient.mjs',
  'src/main/storage.mjs',
  'src/main/tarExtract.mjs',
  'src/main/updateBootstrap.cjs',
  'src/main/updater.mjs',
  'src/renderer/index.html',
  'src/renderer/app.js',
  'src/shared/chessLogic.mjs',
  'vendor/chessops.js',
  'vendor/chessground.js',
];

let writeSeq = 0;

function readJsonSafe(filePath, fallback = null) {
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

function writeJsonAtomic(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const json = JSON.stringify(data, null, 2);
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.${++writeSeq}.tmp`;
  try {
    fs.writeFileSync(tmpPath, json, { encoding: 'utf8', mode: 0o600 });
    try {
      fs.renameSync(tmpPath, filePath);
    } catch (err) {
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

function getUpdatesRoot(dataDir) {
  return path.join(dataDir, 'updates');
}

function getUpdateStatePath(dataDir) {
  return path.join(getUpdatesRoot(dataDir), 'state.json');
}

function getCommitsRoot(dataDir) {
  return path.join(getUpdatesRoot(dataDir), 'commits');
}

function isValidCommitSha(sha) {
  return typeof sha === 'string' && /^[0-9a-f]{7,40}$/i.test(sha.trim());
}

function getCommitDir(dataDir, commitSha) {
  if (!isValidCommitSha(commitSha)) {
    throw new Error(`Invalid commit SHA: ${commitSha}`);
  }
  return path.join(getCommitsRoot(dataDir), commitSha.trim().toLowerCase());
}

function extractMajorVersion(rangeStr) {
  const match = String(rangeStr || '').match(/(\d+)/);
  return match ? Number(match[1]) : null;
}

function readBundledBuildInfo(bundledRoot) {
  const pkg = readJsonSafe(path.join(bundledRoot, 'package.json'), {}) || {};
  const info = readJsonSafe(path.join(bundledRoot, 'src', 'shared', 'build-info.json'), {}) || {};
  const rawSha = String(info.commitSha || '').trim();
  const commitSha = isValidCommitSha(rawSha) ? rawSha.toLowerCase() : '';
  const pkgRepo = typeof pkg.repository === 'string' ? pkg.repository : pkg.repository?.url || '';
  const fallbackRepo = String(info.repository || pkgRepo || 'the-failure-guy/ChessNTH-Import').trim();
  return {
    version: String(info.version || pkg.version || '1.0.0'),
    commitSha,
    shortSha: commitSha ? commitSha.slice(0, 7) : '',
    branch: String(info.branch || 'main').trim() || 'main',
    commitMessage: String(info.commitMessage || '').trim(),
    commitDate: String(info.commitDate || '').trim(),
    repository: fallbackRepo,
    builtAt: String(info.builtAt || '').trim(),
    source: 'bundled',
  };
}

function readUpdateState(dataDir) {
  const saved = readJsonSafe(getUpdateStatePath(dataDir), {}) || {};
  return {
    schemaVersion: 1,
    activeCommitSha: isValidCommitSha(saved.activeCommitSha) ? saved.activeCommitSha.toLowerCase() : '',
    activeShortSha: String(saved.activeShortSha || ''),
    activeVersion: String(saved.activeVersion || ''),
    activeCommitMessage: String(saved.activeCommitMessage || ''),
    activeCommitDate: String(saved.activeCommitDate || ''),
    activeRepository: String(saved.activeRepository || ''),
    activeBranch: String(saved.activeBranch || ''),
    appliedAt: String(saved.appliedAt || ''),
    previousCommitSha: isValidCommitSha(saved.previousCommitSha) ? saved.previousCommitSha.toLowerCase() : '',
    pendingBootSha: isValidCommitSha(saved.pendingBootSha) ? saved.pendingBootSha.toLowerCase() : '',
    verifiedCommitSha: isValidCommitSha(saved.verifiedCommitSha) ? saved.verifiedCommitSha.toLowerCase() : '',
    baseBundledSha: isValidCommitSha(saved.baseBundledSha) ? saved.baseBundledSha.toLowerCase() : '',
    baseBundledBuiltAt: String(saved.baseBundledBuiltAt || ''),
    baseBundledVersion: String(saved.baseBundledVersion || ''),
    failedShas: saved.failedShas && typeof saved.failedShas === 'object' ? { ...saved.failedShas } : {},
  };
}

function writeUpdateStateAtomic(dataDir, state) {
  writeJsonAtomic(getUpdateStatePath(dataDir), state);
}

function validateOverlayDir(overlayDir, bundledRoot) {
  if (!overlayDir || !fs.existsSync(overlayDir)) {
    return { ok: false, requiresBinaryUpdate: false, reason: 'Update directory does not exist.' };
  }
  for (const rel of REQUIRED_OVERLAY_FILES) {
    const full = path.join(overlayDir, ...rel.split('/'));
    let stat;
    try {
      stat = fs.statSync(full);
    } catch {
      return { ok: false, requiresBinaryUpdate: false, reason: `Missing required file: ${rel}` };
    }
    if (!stat.isFile()) {
      return { ok: false, requiresBinaryUpdate: false, reason: `Required entry is not a file: ${rel}` };
    }
  }

  const overlayPkg = readJsonSafe(path.join(overlayDir, 'package.json'), null);
  if (!overlayPkg || typeof overlayPkg !== 'object') {
    return { ok: false, requiresBinaryUpdate: false, reason: 'Invalid package.json in update bundle.' };
  }

  const bundledPkg = bundledRoot ? readJsonSafe(path.join(bundledRoot, 'package.json'), {}) || {} : {};
  const bundledDeps = bundledPkg.dependencies && typeof bundledPkg.dependencies === 'object' ? bundledPkg.dependencies : {};
  const overlayDeps = overlayPkg.dependencies && typeof overlayPkg.dependencies === 'object' ? overlayPkg.dependencies : {};

  for (const [depName, depVer] of Object.entries(overlayDeps)) {
    if (!(depName in bundledDeps) || bundledDeps[depName] !== depVer) {
      return {
        ok: false,
        requiresBinaryUpdate: true,
        reason: `Commit introduces or changes runtime dependency "${depName}" (${depVer}); full Windows installer update is required.`,
      };
    }
  }

  const bundledElectronMajor = extractMajorVersion(bundledPkg.devDependencies?.electron);
  const overlayElectronMajor = extractMajorVersion(overlayPkg.devDependencies?.electron);
  if (bundledElectronMajor && overlayElectronMajor && bundledElectronMajor !== overlayElectronMajor) {
    return {
      ok: false,
      requiresBinaryUpdate: true,
      reason: `Commit upgrades Electron (${bundledElectronMajor} -> ${overlayElectronMajor}); full Windows installer update is required.`,
    };
  }

  return { ok: true, requiresBinaryUpdate: false, packageJson: overlayPkg };
}

function isOverlaySupersededByBundled(bundledBuild, state) {
  if (!state || !state.activeCommitSha) return false;
  if (bundledBuild.commitSha && bundledBuild.commitSha === state.activeCommitSha) {
    return true;
  }
  if (bundledBuild.commitSha && state.baseBundledSha && bundledBuild.commitSha !== state.baseBundledSha) {
    return true;
  }
  if (bundledBuild.builtAt && state.baseBundledBuiltAt && bundledBuild.builtAt !== state.baseBundledBuiltAt) {
    return true;
  }
  if (bundledBuild.version && state.baseBundledVersion && bundledBuild.version !== state.baseBundledVersion) {
    return true;
  }
  if (bundledBuild.commitSha && !state.baseBundledSha && bundledBuild.builtAt && state.appliedAt) {
    const bTime = Date.parse(bundledBuild.builtAt);
    const aTime = Date.parse(state.appliedAt);
    if (Number.isFinite(bTime) && Number.isFinite(aTime) && bTime > aTime) {
      return true;
    }
  }
  return false;
}

function pruneOldCommitDirs(dataDir, keepShas = []) {
  const commitsRoot = getCommitsRoot(dataDir);
  if (!fs.existsSync(commitsRoot)) return;
  const keepSet = new Set(keepShas.filter(isValidCommitSha).map(s => s.toLowerCase()));
  let entries = [];
  try {
    entries = fs.readdirSync(commitsRoot);
  } catch {
    return;
  }
  for (const name of entries) {
    if (keepSet.has(name.toLowerCase())) continue;
    try {
      fs.rmSync(path.join(commitsRoot, name), { recursive: true, force: true });
    } catch {}
  }
}

function trimFailedShas(failedShas) {
  const entries = Object.entries(failedShas || {});
  if (entries.length <= 10) return failedShas || {};
  entries.sort((a, b) => String(b[1]?.at || '').localeCompare(String(a[1]?.at || '')));
  return Object.fromEntries(entries.slice(0, 10));
}

function rollbackOverlay(dataDir, failedSha, reason = 'boot_error') {
  const state = readUpdateState(dataDir);
  if (isValidCommitSha(failedSha)) {
    const clean = failedSha.toLowerCase();
    state.failedShas[clean] = {
      at: new Date().toISOString(),
      reason: String(reason || 'boot_error').slice(0, 300),
    };
    state.failedShas = trimFailedShas(state.failedShas);
  }
  state.activeCommitSha = '';
  state.activeShortSha = '';
  state.activeVersion = '';
  state.activeCommitMessage = '';
  state.activeCommitDate = '';
  state.appliedAt = '';
  state.pendingBootSha = '';
  state.verifiedCommitSha = '';
  writeUpdateStateAtomic(dataDir, state);
  return state;
}

function clearOverlayToBundled(dataDir, { keepShas = [] } = {}) {
  const state = readUpdateState(dataDir);
  state.activeCommitSha = '';
  state.activeShortSha = '';
  state.activeVersion = '';
  state.activeCommitMessage = '';
  state.activeCommitDate = '';
  state.appliedAt = '';
  state.previousCommitSha = '';
  state.pendingBootSha = '';
  state.verifiedCommitSha = '';
  writeUpdateStateAtomic(dataDir, state);
  pruneOldCommitDirs(dataDir, keepShas);
  return state;
}

function confirmBootSuccess(dataDir, commitSha) {
  if (!isValidCommitSha(commitSha)) return;
  const clean = commitSha.toLowerCase();
  const state = readUpdateState(dataDir);
  let changed = false;
  if (state.pendingBootSha && state.pendingBootSha === clean) {
    state.pendingBootSha = '';
    changed = true;
  }
  if (state.activeCommitSha === clean && state.verifiedCommitSha !== clean) {
    state.verifiedCommitSha = clean;
    changed = true;
  }
  if (changed) {
    writeUpdateStateAtomic(dataDir, state);
  }
}

function resolveRuntimeRoot({ bundledRoot, dataDir, disableOverlay = false }) {
  const bundledBuild = readBundledBuildInfo(bundledRoot);
  const bundledResult = (rollbackNotice = null) => ({
    activeRoot: bundledRoot,
    bundledRoot,
    isOverlay: false,
    currentBuild: bundledBuild,
    bundledBuild,
    rollbackNotice,
  });

  if (disableOverlay || !dataDir) {
    return bundledResult();
  }

  const state = readUpdateState(dataDir);
  if (!state.activeCommitSha) {
    // Safe to clean up any previously-kept rollback commit directories now that we are booting bundled
    pruneOldCommitDirs(dataDir, []);
    return bundledResult();
  }

  // If a newer full Windows .exe installer was installed, drop the stale overlay to prevent downgrading.
  if (isOverlaySupersededByBundled(bundledBuild, state)) {
    clearOverlayToBundled(dataDir);
    return bundledResult();
  }

  let candidateSha = state.activeCommitSha;
  let rollbackNotice = null;

  // Crash-loop guard: if the previous run never reached confirmBootSuccess, roll back automatically.
  if (state.pendingBootSha && state.pendingBootSha === candidateSha) {
    const failedSha = candidateSha;
    state.failedShas[failedSha] = {
      at: new Date().toISOString(),
      reason: 'Application exited before completing startup after update.',
    };
    state.failedShas = trimFailedShas(state.failedShas);

    const prevSha =
      state.previousCommitSha &&
      state.previousCommitSha !== failedSha &&
      !state.failedShas[state.previousCommitSha]
        ? state.previousCommitSha
        : '';

    rollbackNotice = {
      fromSha: failedSha,
      fromShortSha: failedSha.slice(0, 7),
      reason: 'crash_on_boot',
    };

    if (prevSha) {
      const prevDir = getCommitDir(dataDir, prevSha);
      const prevCheck = validateOverlayDir(prevDir, bundledRoot);
      if (prevCheck.ok) {
        const prevInfo = readJsonSafe(path.join(prevDir, 'src', 'shared', 'build-info.json'), {}) || {};
        state.activeCommitSha = prevSha;
        state.activeShortSha = prevSha.slice(0, 7);
        state.activeVersion = String(prevInfo.version || prevCheck.packageJson.version || bundledBuild.version);
        state.activeCommitMessage = String(prevInfo.commitMessage || '');
        state.activeCommitDate = String(prevInfo.commitDate || '');
        state.previousCommitSha = '';
        state.pendingBootSha = prevSha;
        state.verifiedCommitSha = '';
        writeUpdateStateAtomic(dataDir, state);
        return {
          activeRoot: prevDir,
          bundledRoot,
          isOverlay: true,
          bundledBuild,
          rollbackNotice,
          currentBuild: {
            version: state.activeVersion,
            commitSha: prevSha,
            shortSha: prevSha.slice(0, 7),
            branch: state.activeBranch || bundledBuild.branch,
            commitMessage: state.activeCommitMessage,
            commitDate: state.activeCommitDate,
            repository: state.activeRepository || bundledBuild.repository,
            builtAt: state.appliedAt,
            source: 'commit-bundle',
          },
        };
      }
    }

    rollbackOverlay(dataDir, failedSha, 'Application exited before completing startup after update.');
    return bundledResult(rollbackNotice);
  }

  let overlayDir;
  try {
    overlayDir = getCommitDir(dataDir, candidateSha);
  } catch (err) {
    rollbackOverlay(dataDir, candidateSha, err.message);
    return bundledResult({ fromSha: candidateSha, fromShortSha: candidateSha.slice(0, 7), reason: err.message });
  }

  const validation = validateOverlayDir(overlayDir, bundledRoot);
  if (!validation.ok) {
    rollbackOverlay(dataDir, candidateSha, validation.reason);
    return bundledResult({
      fromSha: candidateSha,
      fromShortSha: candidateSha.slice(0, 7),
      reason: validation.reason,
    });
  }

  // Arm the crash-loop guard until this commit completes its first verified UI boot.
  // Once verified, normal early quits or OS reboots will not falsely blacklist a known-good commit.
  if (state.verifiedCommitSha !== candidateSha) {
    state.pendingBootSha = candidateSha;
    writeUpdateStateAtomic(dataDir, state);
  }

  const overlayBuildInfo = readJsonSafe(path.join(overlayDir, 'src', 'shared', 'build-info.json'), {}) || {};
  return {
    activeRoot: overlayDir,
    bundledRoot,
    isOverlay: true,
    bundledBuild,
    rollbackNotice,
    currentBuild: {
      version: String(state.activeVersion || validation.packageJson.version || bundledBuild.version),
      commitSha: candidateSha,
      shortSha: candidateSha.slice(0, 7),
      branch: String(state.activeBranch || overlayBuildInfo.branch || bundledBuild.branch),
      commitMessage: String(state.activeCommitMessage || overlayBuildInfo.commitMessage || ''),
      commitDate: String(state.activeCommitDate || overlayBuildInfo.commitDate || ''),
      repository: String(state.activeRepository || overlayBuildInfo.repository || bundledBuild.repository),
      builtAt: String(state.appliedAt || overlayBuildInfo.builtAt || ''),
      source: 'commit-bundle',
    },
  };
}

module.exports = {
  REQUIRED_OVERLAY_FILES,
  clearOverlayToBundled,
  confirmBootSuccess,
  getCommitDir,
  getCommitsRoot,
  getUpdateStatePath,
  getUpdatesRoot,
  isOverlaySupersededByBundled,
  isValidCommitSha,
  pruneOldCommitDirs,
  readBundledBuildInfo,
  readUpdateState,
  resolveRuntimeRoot,
  rollbackOverlay,
  validateOverlayDir,
  writeUpdateStateAtomic,
};

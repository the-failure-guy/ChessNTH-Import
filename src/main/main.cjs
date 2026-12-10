'use strict';

/**
 * Thin Electron entry bootstrapper for HuuDuyChess Studio.
 * Resolves whether to boot from a verified GitHub commit update overlay or the bundled app,
 * and automatically rolls back to the bundled version if an overlay fails to initialize.
 */
const path = require('node:path');
const { BrowserWindow, app, protocol } = require('electron');
const { confirmBootSuccess, resolveRuntimeRoot, rollbackOverlay } = require('./updateBootstrap.cjs');

const BUNDLED_ROOT = path.resolve(__dirname, '..', '..');

// Must be registered synchronously before app.whenReady()
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'app',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
    },
  },
]);

const customDataDirEnv = (process.env.HDC_STUDIO_DATA_DIR || '').trim();
const hasSingleInstanceLock = customDataDirEnv ? true : app.requestSingleInstanceLock();

if (!hasSingleInstanceLock) {
  app.quit();
} else {
  app.whenReady().then(async () => {
    const dataDir = customDataDirEnv || app.getPath('userData');
    const disableOverlay = process.env.HDC_DISABLE_OVERLAY === '1';

    const resolved = resolveRuntimeRoot({
      bundledRoot: BUNDLED_ROOT,
      dataDir,
      disableOverlay,
    });

    const bootOptions = {
      bundledRoot: BUNDLED_ROOT,
      activeRoot: resolved.activeRoot,
      dataDir,
      isOverlay: resolved.isOverlay,
      currentBuild: resolved.currentBuild,
      bundledBuild: resolved.bundledBuild,
      rollbackNotice: resolved.rollbackNotice,
      confirmBootSuccess: () => {
        if (resolved.isOverlay && resolved.currentBuild?.commitSha) {
          confirmBootSuccess(dataDir, resolved.currentBuild.commitSha);
        }
      },
    };

    try {
      const runtimePath = path.join(resolved.activeRoot, 'src', 'main', 'runtime.cjs');
      const { startRuntime } = require(runtimePath);
      await startRuntime(bootOptions);
    } catch (err) {
      if (!resolved.isOverlay) {
        throw err;
      }
      // Safe automatic rollback to bundled version when a commit overlay fails to start
      const failedSha = resolved.currentBuild?.commitSha || '';
      rollbackOverlay(dataDir, failedSha, err?.message || 'runtime_boot_error');

      for (const win of BrowserWindow.getAllWindows()) {
        try {
          win.destroy();
        } catch {}
      }

      const { startRuntime } = require(path.join(BUNDLED_ROOT, 'src', 'main', 'runtime.cjs'));
      await startRuntime({
        bundledRoot: BUNDLED_ROOT,
        activeRoot: BUNDLED_ROOT,
        dataDir,
        isOverlay: false,
        currentBuild: resolved.bundledBuild,
        bundledBuild: resolved.bundledBuild,
        rollbackNotice: {
          fromSha: failedSha,
          fromShortSha: failedSha ? failedSha.slice(0, 7) : '',
          reason: err?.message || 'runtime_boot_error',
        },
        confirmBootSuccess: null,
      });
    }
  });
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

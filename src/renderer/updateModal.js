/**
 * GitHub Commit Auto-Update Modal for HuuDuyChess Studio.
 * Keeps live update status & progress reactive without disturbing settings form inputs.
 */
import { getLang, tr } from '../shared/i18n.mjs';
import { ICONS, confirmModal, escapeHtml, openModal, showToast } from './uiUtils.js';

function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

function formatDateTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  try {
    return d.toLocaleString(getLang() === 'en' ? 'en-GB' : 'vi-VN', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return d.toISOString();
  }
}

function getStatusMeta(state) {
  const status = state?.status || 'idle';
  switch (status) {
    case 'checking':
      return {
        badgeClass: 'badge-primary',
        label: tr('Đang kiểm tra GitHub...', 'Checking GitHub...'),
        summary: tr('Đang lấy commit mới nhất từ GitHub.', 'Fetching latest commit from GitHub.'),
      };
    case 'up-to-date':
      return {
        badgeClass: 'badge-success',
        label: tr('Đã mới nhất', 'Up to date'),
        summary: tr('Ứng dụng đang chạy đúng commit mới nhất trên GitHub.', 'You are already running the latest commit on GitHub.'),
      };
    case 'available':
      return {
        badgeClass: 'badge-warning',
        label: tr('Có bản cập nhật mới', 'Update available'),
        summary: tr(
          'Phát hiện commit mới hơn trên GitHub. Bấm Cập nhật ngay để tải và cài đặt.',
          'A newer commit is available on GitHub. Click Update Now to download and apply it.',
        ),
      };
    case 'building':
      return {
        badgeClass: 'badge-warning',
        label: tr('Đang chờ bản đóng gói .exe', 'Waiting for .exe build'),
        summary:
          state?.error ||
          tr(
            'Đã phát hiện commit mới trên GitHub — đang chờ GitHub Actions đóng gói xong bộ cài Windows (.exe).',
            'New commit detected on GitHub — waiting for GitHub Actions to finish building the Windows (.exe) installer.',
          ),
      };
    case 'downloading':
      return {
        badgeClass: 'badge-primary',
        label: tr('Đang tải cập nhật...', 'Downloading update...'),
        summary: tr('Đang tải dữ liệu commit mới nhất từ GitHub.', 'Downloading the latest commit package from GitHub.'),
      };
    case 'extracting':
      return {
        badgeClass: 'badge-primary',
        label: tr('Đang giải nén & kiểm tra...', 'Extracting & verifying...'),
        summary: tr('Đang giải nén và kiểm tra tính toàn vẹn của gói cập nhật.', 'Extracting and verifying update package integrity.'),
      };
    case 'ready':
      return {
        badgeClass: 'badge-success',
        label: tr('Sẵn sàng khởi động lại', 'Ready to restart'),
        summary:
          state?.stagedUpdate?.kind === 'rollback'
            ? tr(
                'Đã chuẩn bị quay về bản gốc cài đặt. Khởi động lại ứng dụng để hoàn tất.',
                'Prepared rollback to the bundled version. Restart the app to finish.',
              )
            : tr(
                'Bản cập nhật đã tải xong và sẵn sàng. Khởi động lại ứng dụng để áp dụng ngay.',
                'The update is staged and ready. Restart the app to apply it immediately.',
              ),
      };
    case 'error':
      return {
        badgeClass: 'badge-danger',
        label: tr('Lỗi cập nhật', 'Update error'),
        summary: state?.error || tr('Không thể kiểm tra hoặc tải bản cập nhật.', 'Could not check or apply update.'),
      };
    default:
      return {
        badgeClass: 'badge-neutral',
        label: tr('Chưa kiểm tra', 'Not checked yet'),
        summary: tr(
          'Bấm "Kiểm tra ngay" để tìm commit mới nhất trên GitHub.',
          'Click "Check Now" to check for the latest commit on GitHub.',
        ),
      };
  }
}

export function createUpdateModalController({ getState, onStateUpdate }) {
  let closeActiveModal = null;
  let statusHost = null;
  let tokenStateHost = null;
  let lastRenderedHasToken = null;

  function renderStatusSection() {
    if (!statusHost) return;
    const st = getState();
    if (!st) return;

    const cur = st.currentBuild || {};
    const remote = st.remoteCommit || null;
    const meta = getStatusMeta(st);
    const busy = st.status === 'checking' || st.status === 'downloading' || st.status === 'extracting';
    const showProgress = st.status === 'downloading' || st.status === 'extracting';
    const pct = st.progress?.percent;
    const progressText =
      st.status === 'extracting'
        ? tr('Đang giải nén & kiểm tra tính toàn vẹn...', 'Extracting & verifying integrity...')
        : st.progress
          ? st.progress.totalBytes > 0
            ? `${formatBytes(st.progress.bytesDownloaded)} / ${formatBytes(st.progress.totalBytes)} (${pct ?? 0}%)`
            : `${formatBytes(st.progress.bytesDownloaded)}`
          : '';

    const hasMatchingBinary = Boolean(
      st.releaseInfo?.matchesLatestCommit && (st.isPortable ? st.releaseInfo.hasPortable : st.releaseInfo.hasNsis),
    );
    const strategyLabel =
      st.stagedUpdate?.kind === 'rollback'
        ? tr('Quay về bản gốc cài đặt', 'Rollback to Bundled Version')
        : st.stagedUpdate?.kind === 'binary-nsis' || st.recommendedStrategy === 'binary-nsis'
          ? tr('Bộ cài đặt Windows (.exe NSIS)', 'Windows Installer (.exe NSIS)')
          : st.stagedUpdate?.kind === 'binary-portable' || st.recommendedStrategy === 'binary-portable'
            ? tr('Bản Windows Portable (.exe)', 'Windows Portable (.exe)')
            : tr('Cập nhật trực tiếp theo commit GitHub', 'Direct GitHub Commit Update');

    statusHost.innerHTML = `
      ${
        st.rollbackNotice
          ? `<div class="banner banner-warning">
              ${escapeHtml(
                tr(
                  `Ứng dụng đã tự động quay về phiên bản an toàn vì commit ${st.rollbackNotice.fromShortSha || ''} gặp lỗi khi khởi động.`,
                  `Automatically rolled back to a safe version because commit ${st.rollbackNotice.fromShortSha || ''} failed on startup.`,
                ),
              )}
            </div>`
          : ''
      }

      <div class="upd-cards-grid">
        <div class="upd-card">
          <div class="upd-card-head">
            <span class="upd-card-title">${escapeHtml(tr('Phiên bản đang chạy', 'Installed Version'))}</span>
            <span class="badge ${st.isOverlay ? 'badge-primary' : 'badge-neutral'}">
              ${escapeHtml(st.isOverlay ? tr('Cập nhật theo commit', 'Live Commit') : tr('Bản gốc', 'Bundled'))}
            </span>
          </div>
          <div class="upd-commit-line">
            <strong>v${escapeHtml(cur.version || '1.0.0')}</strong>
            <span class="mono upd-sha">${escapeHtml(cur.shortSha || tr('chưa gắn commit', 'no-commit'))}</span>
            <span class="upd-branch-pill">${escapeHtml(cur.branch || 'main')}</span>
          </div>
          ${
            cur.commitMessage
              ? `<div class="upd-commit-msg" title="${escapeHtml(cur.commitMessage)}">${escapeHtml(cur.commitMessage)}</div>`
              : `<div class="upd-commit-msg muted">${escapeHtml(tr('Chưa có thông tin commit gốc — kiểm tra để đồng bộ theo GitHub.', 'No local commit metadata — check to sync with GitHub.'))}</div>`
          }
          ${cur.commitDate ? `<div class="upd-meta-line">${escapeHtml(formatDateTime(cur.commitDate))}</div>` : ''}
        </div>

        <div class="upd-card">
          <div class="upd-card-head">
            <span class="upd-card-title">${escapeHtml(tr('Commit mới nhất trên GitHub', 'Latest GitHub Commit'))}</span>
            <span class="badge ${meta.badgeClass}" id="upd-status-badge">${escapeHtml(meta.label)}</span>
          </div>
          ${
            remote
              ? `
                <div class="upd-commit-line">
                  <span class="mono upd-sha">${escapeHtml(remote.shortSha)}</span>
                  <span class="upd-branch-pill">${escapeHtml(remote.branch || 'main')}</span>
                  ${remote.authorName ? `<span class="upd-author">${escapeHtml(remote.authorName)}</span>` : ''}
                </div>
                <div class="upd-commit-msg" title="${escapeHtml(remote.commitFullMessage || remote.commitMessage)}">
                  ${escapeHtml(remote.commitMessage || '(no commit message)')}
                </div>
                <div class="upd-meta-line">
                  ${escapeHtml(formatDateTime(remote.commitDate))}
                  ${hasMatchingBinary ? ` · <span class="upd-release-ok">${escapeHtml(tr('Có sẵn file .exe', '.exe release ready'))}</span>` : ''}
                </div>
              `
              : `<div class="upd-commit-msg muted">${escapeHtml(meta.summary)}</div>`
          }
        </div>
      </div>

      ${
        st.status === 'error'
          ? `<div class="banner banner-danger" id="upd-error-banner">${escapeHtml(st.error || meta.summary)}</div>`
          : st.status === 'building'
            ? `<div class="banner banner-warning">${escapeHtml(meta.summary)}</div>`
            : st.failedPreviously && st.status === 'available'
              ? `<div class="banner banner-warning">${escapeHtml(tr('Commit này từng gặp lỗi khi khởi động trước đó nên không tự động cài lại. Bạn có thể bấm "Cập nhật ngay" để thử lại thủ công.', 'This commit previously failed on startup, so auto-apply skipped it. Click "Update Now" to retry manually.'))}</div>`
              : ''
      }

      ${
        showProgress
          ? `
            <div class="upd-progress-wrap">
              <div class="upd-progress-track">
                <div class="upd-progress-fill ${pct === null ? 'indeterminate' : ''}" style="width:${pct === null ? 45 : pct}%;"></div>
              </div>
              <div class="upd-progress-text">${escapeHtml(progressText)}</div>
            </div>
          `
          : ''
      }

      <div class="upd-action-bar">
        <div class="upd-action-left">
          <span class="field-hint">
            ${escapeHtml(tr('Phương thức:', 'Method:'))} <strong>${escapeHtml(strategyLabel)}</strong>
            ${st.lastCheckedAt ? ` · ${escapeHtml(tr('Kiểm tra lúc', 'Checked'))} ${escapeHtml(formatDateTime(st.lastCheckedAt))}` : ''}
          </span>
        </div>
        <div class="upd-action-buttons">
          <button type="button" class="btn btn-sm btn-outline" id="upd-btn-check" ${busy ? 'disabled' : ''}>
            ${ICONS.refresh} ${escapeHtml(tr('Kiểm tra ngay', 'Check Now'))}
          </button>
          ${
            st.status === 'ready'
              ? `<button type="button" class="btn btn-sm btn-success" id="upd-btn-restart">
                  ${ICONS.check} ${escapeHtml(tr('Khởi động lại & Áp dụng', 'Restart & Apply'))}
                </button>`
              : st.status === 'available' || st.status === 'building'
                ? `<button type="button" class="btn btn-sm btn-primary" id="upd-btn-apply" ${busy ? 'disabled' : ''}>
                    ${ICONS.download} ${escapeHtml(tr('Cập nhật ngay', 'Update Now'))}
                  </button>`
                : ''
          }
          ${
            st.isOverlay && st.stagedUpdate?.kind !== 'rollback'
              ? `<button type="button" class="btn btn-sm btn-outline" id="upd-btn-rollback" ${busy ? 'disabled' : ''}>
                  ${escapeHtml(tr('Về bản gốc', 'Rollback'))}
                </button>`
              : ''
          }
        </div>
      </div>
    `;

    statusHost.querySelector('#upd-btn-check')?.addEventListener('click', async () => {
      const res = await window.hdcStudio.checkForUpdates(getLang());
      if (res.ok && res.updateState) {
        onStateUpdate(res.updateState);
        if (res.updateState.status === 'up-to-date') {
          showToast(tr('Bạn đang dùng commit mới nhất trên GitHub.', 'Already on the latest GitHub commit.'), 'success');
        } else if (res.updateState.status === 'available') {
          showToast(
            tr(
              `Tìm thấy commit mới ${res.updateState.remoteCommit?.shortSha || ''} trên GitHub!`,
              `Found new commit ${res.updateState.remoteCommit?.shortSha || ''} on GitHub!`,
            ),
            'info',
          );
        }
      } else if (!res.ok) {
        showToast(res.error, 'danger');
      }
    });

    statusHost.querySelector('#upd-btn-apply')?.addEventListener('click', async () => {
      const res = await window.hdcStudio.downloadAndApplyUpdate({ lang: getLang() });
      if (res.ok && res.updateState) {
        onStateUpdate(res.updateState);
        if (res.updateState.status === 'ready') {
          showToast(
            tr(
              `Đã tải xong bản cập nhật ${res.updateState.stagedUpdate?.shortSha || ''}. Bấm "Khởi động lại & Áp dụng" để hoàn tất.`,
              `Downloaded update ${res.updateState.stagedUpdate?.shortSha || ''}. Click "Restart & Apply" to finish.`,
            ),
            'success',
            5000,
          );
        }
      } else if (!res.ok) {
        showToast(res.error, 'danger');
      }
    });

    statusHost.querySelector('#upd-btn-restart')?.addEventListener('click', async () => {
      try {
        const res = await window.hdcStudio.restartToApplyUpdate(getLang());
        if (!res?.ok) {
          showToast(
            res?.error || tr('Không thể khởi động lại ứng dụng để áp dụng bản cập nhật.', 'Failed to restart the app to apply the update.'),
            'danger',
          );
        }
      } catch (err) {
        showToast(
          err?.message || tr('Không thể khởi động lại ứng dụng để áp dụng bản cập nhật.', 'Failed to restart the app to apply the update.'),
          'danger',
        );
      }
    });

    statusHost.querySelector('#upd-btn-rollback')?.addEventListener('click', async () => {
      const ok = await confirmModal({
        title: tr('Quay về bản gốc cài đặt', 'Rollback to Bundled Version'),
        message: tr(
          'Bạn có muốn gỡ bản cập nhật theo commit hiện tại và quay lại bản gốc ban đầu không? Ứng dụng sẽ sẵn sàng khởi động lại.',
          'Remove the current live commit overlay and revert to the bundled version? The app will prepare to restart.',
        ),
        confirmLabel: tr('Quay về bản gốc', 'Rollback'),
      });
      if (!ok) return;
      const res = await window.hdcStudio.rollbackUpdate();
      if (res.ok && res.updateState) {
        onStateUpdate(res.updateState);
        showToast(tr('Đã chuẩn bị quay về bản gốc. Bấm Khởi động lại để hoàn tất.', 'Rollback ready. Click Restart to finish.'), 'info');
      } else if (!res.ok) {
        showToast(res.error, 'danger');
      }
    });
  }

  function renderTokenIndicator(force = false) {
    if (!tokenStateHost) return;
    const hasToken = Boolean(getState()?.settings?.hasGithubToken);
    if (!force && lastRenderedHasToken === hasToken) return;
    lastRenderedHasToken = hasToken;
    tokenStateHost.innerHTML = hasToken
      ? `
        <span class="badge badge-success">${escapeHtml(tr('Đã lưu mã hóa', 'Saved securely'))}</span>
        <button type="button" class="btn btn-xs btn-outline" id="upd-clear-token">${escapeHtml(tr('Xóa token', 'Clear token'))}</button>
      `
      : `<span class="field-hint">${escapeHtml(tr('Không bắt buộc với repo công khai (Public).', 'Optional for public repositories.'))}</span>`;

    tokenStateHost.querySelector('#upd-clear-token')?.addEventListener('click', async () => {
      const res = await window.hdcStudio.clearGithubToken();
      if (res.ok && res.updateState) {
        onStateUpdate(res.updateState);
        renderTokenIndicator();
        showToast(tr('Đã xóa GitHub Token.', 'Cleared GitHub Token.'), 'info');
      }
    });
  }

  function open() {
    if (closeActiveModal) {
      closeActiveModal();
      closeActiveModal = null;
    }

    const st = getState() || {};
    const cfg = st.settings || {};

    closeActiveModal = openModal({
      title: tr('Tự động cập nhật từ GitHub', 'GitHub Commit Auto-Update'),
      width: 680,
      bodyHtml: `
        <div id="upd-live-status-region"></div>

        <hr class="upd-divider" />

        <form id="upd-settings-form" novalidate>
          <div class="upd-section-title">${escapeHtml(tr('Cấu hình kho GitHub & tự động cập nhật', 'GitHub Repository & Auto-Update Settings'))}</div>
          <div class="field-row">
            <div class="field-group" style="flex:2;">
              <label class="field-label" for="upd-repo">${escapeHtml(tr('GitHub Repository (owner/repo hoặc URL):', 'GitHub Repository (owner/repo or URL):'))}</label>
              <input type="text" id="upd-repo" class="input mono" value="${escapeHtml(cfg.githubRepo || 'the-failure-guy/ChessNTH-Import')}" placeholder="the-failure-guy/ChessNTH-Import" required />
            </div>
            <div class="field-group" style="flex:1;">
              <label class="field-label" for="upd-branch">${escapeHtml(tr('Nhánh (Branch):', 'Branch:'))}</label>
              <input type="text" id="upd-branch" class="input mono" value="${escapeHtml(cfg.githubBranch || 'main')}" placeholder="main" required />
            </div>
          </div>

          <div class="field-group">
            <label class="field-label" for="upd-channel">${escapeHtml(tr('Phương thức cập nhật:', 'Update Mode:'))}</label>
            <select id="upd-channel" class="select">
              <option value="auto" ${cfg.updateChannel === 'auto' || !cfg.updateChannel ? 'selected' : ''}>
                ${escapeHtml(tr('Tự động thông minh (Cập nhật ngay theo commit mới nhất; tự dùng .exe nếu cần)', 'Smart Auto (Instant commit update; .exe installer when needed)'))}
              </option>
              <option value="commit" ${cfg.updateChannel === 'commit' ? 'selected' : ''}>
                ${escapeHtml(tr('Chỉ cập nhật nhanh trực tiếp theo commit GitHub', 'Direct GitHub Commit updates only'))}
              </option>
              <option value="release" ${cfg.updateChannel === 'release' ? 'selected' : ''}>
                ${escapeHtml(tr('Chỉ tải bộ cài Windows (.exe) từ GitHub Actions Release', 'Windows (.exe) GitHub Actions Releases only'))}
              </option>
            </select>
          </div>

          <div class="upd-checks">
            <label class="check-row">
              <input type="checkbox" id="upd-auto-check" ${cfg.autoCheckUpdates !== false ? 'checked' : ''} />
              <span>${escapeHtml(tr('Tự động tìm bản cập nhật khi mở ứng dụng và định kỳ mỗi 15 phút', 'Automatically check for new commits on startup and every 15 minutes'))}</span>
            </label>
            <label class="check-row">
              <input type="checkbox" id="upd-auto-apply" ${cfg.autoApplyUpdates !== false ? 'checked' : ''} />
              <span>${escapeHtml(tr('Tự động tải và chuẩn bị cập nhật ngay khi có commit mới trên GitHub', 'Automatically download and stage updates when a newer commit is pushed'))}</span>
            </label>
          </div>

          <div class="field-group" style="margin-top:10px;">
            <label class="field-label" for="upd-token">${escapeHtml(tr('GitHub Token (chỉ cần nếu repo ở chế độ Private):', 'GitHub Token (only needed for private repositories):'))}</label>
            <input type="password" id="upd-token" class="input mono" placeholder="${escapeHtml(cfg.hasGithubToken ? tr('•••••••• (để trống để giữ token hiện tại)', '•••••••• (leave blank to keep current token)') : 'ghp_...')}" autocomplete="off" />
            <div class="upd-token-row" id="upd-token-state"></div>
          </div>

          <div class="modal-actions">
            <button type="submit" class="btn btn-primary" id="upd-btn-save">${escapeHtml(tr('Lưu cấu hình & Kiểm tra', 'Save Settings & Check'))}</button>
          </div>
        </form>
      `,
      onClose: () => {
        statusHost = null;
        tokenStateHost = null;
        lastRenderedHasToken = null;
        closeActiveModal = null;
      },
      onMount: body => {
        statusHost = body.querySelector('#upd-live-status-region');
        tokenStateHost = body.querySelector('#upd-token-state');
        lastRenderedHasToken = null;
        renderStatusSection();
        renderTokenIndicator(true);

        const form = body.querySelector('#upd-settings-form');
        form?.addEventListener('submit', async e => {
          e.preventDefault();
          const saveBtn = body.querySelector('#upd-btn-save');
          const githubRepo = body.querySelector('#upd-repo').value.trim();
          const githubBranch = body.querySelector('#upd-branch').value.trim() || 'main';
          const updateChannel = body.querySelector('#upd-channel').value;
          const autoCheckUpdates = Boolean(body.querySelector('#upd-auto-check').checked);
          const autoApplyUpdates = Boolean(body.querySelector('#upd-auto-apply').checked);
          const tokenInput = body.querySelector('#upd-token');
          const githubToken = tokenInput.value.trim();

          saveBtn.disabled = true;
          const res = await window.hdcStudio.saveUpdateSettings({
            githubRepo,
            githubBranch,
            updateChannel,
            autoCheckUpdates,
            autoApplyUpdates,
            ...(githubToken ? { githubToken } : {}),
            lang: getLang(),
          });
          saveBtn.disabled = false;

          if (!res.ok) {
            showToast(res.error, 'danger');
            return;
          }
          tokenInput.value = '';
          if (res.updateState) onStateUpdate(res.updateState);
          renderTokenIndicator();
          showToast(tr('Đã lưu cấu hình cập nhật GitHub.', 'Saved GitHub update settings.'), 'success');

          const checked = await window.hdcStudio.checkForUpdates(getLang());
          if (checked.ok && checked.updateState) {
            onStateUpdate(checked.updateState);
          }
        });
      },
    });
  }

  return {
    open,
    refresh: () => {
      renderStatusSection();
      renderTokenIndicator();
    },
    isOpen: () => Boolean(statusHost),
  };
}

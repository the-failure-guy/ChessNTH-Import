/**
 * "Chọn database ChessBase": lists the databases found on every drive of the computer.
 * Shows the last scan at once, rescans in the background (results stream in), and lets the
 * user search, sort, open one (double-click / Enter) or browse for a file by hand.
 *
 * pickChessBaseDatabase() resolves { path } for a database from the list, { browse: true }
 * for "Duyệt file khác...", or null when closed.
 */
import { getLang, tr } from '../shared/i18n.mjs';
import { escapeHtml, openModal, showToast } from './uiUtils.js';

function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / 1048576).toFixed(1)} MB`;
  return `${(n / 1073741824).toFixed(2)} GB`;
}

function formatDate(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString(getLang() === 'en' ? 'en-GB' : 'vi-VN', { dateStyle: 'short', timeStyle: 'short' });
}

const fold = text =>
  String(text || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase();

export function pickChessBaseDatabase({ title } = {}) {
  return new Promise(resolve => {
    let settled = false;
    let close = () => {};
    // a second modal on top of another one (the batch import): Esc closes only this one
    const onEsc = e => {
      if (e.key !== 'Escape') return;
      e.stopImmediatePropagation();
      close();
    };
    window.addEventListener('keydown', onEsc, true);
    const settle = value => {
      if (settled) return;
      settled = true;
      window.removeEventListener('keydown', onEsc, true);
      resolve(value);
    };

    const items = new Map(); // path -> item
    let recent = [];
    let scanning = false;
    let status = '';
    let scannedAt = null;
    let query = '';
    let sort = { key: 'recent', dir: 1 };
    let selected = '';
    let unsubscribe = () => {};
    let showHidden = false; // also list what ChessBase itself does not show

    close = openModal({
      title: title || tr('Chọn database ChessBase', 'Choose a ChessBase database'),
      width: 940,
      bodyHtml: `
        <div class="cbp">
          <div class="cbp-bar">
            <input type="search" id="cbp-search" class="input" placeholder="${escapeHtml(tr('Lọc theo tên hoặc thư mục...', 'Filter by name or folder...'))}" autocomplete="off" />
            <button type="button" class="btn btn-sm btn-outline" id="cbp-rescan">${escapeHtml(tr('Quét lại', 'Scan again'))}</button>
            <button type="button" class="btn btn-sm btn-outline" id="cbp-stop" style="display:none">${escapeHtml(tr('Dừng quét', 'Stop'))}</button>
          </div>
          <div class="cbp-sub">
            <div class="cbp-status" id="cbp-status" aria-live="polite"></div>
            <label class="check-row cbp-hidden-toggle"><input type="checkbox" id="cbp-show-hidden" /> <span id="cbp-hidden-label"></span></label>
          </div>
          <div class="cbp-list" id="cbp-list" role="listbox" tabindex="0"></div>
          <div class="modal-actions cbp-actions">
            <button type="button" class="btn btn-outline cbp-browse" id="cbp-browse">${escapeHtml(tr('Duyệt file khác...', 'Browse...'))}</button>
            <span class="cbp-spacer"></span>
            <button type="button" class="btn btn-outline" id="cbp-cancel">${escapeHtml(tr('Hủy', 'Cancel'))}</button>
            <button type="submit" class="btn btn-primary" id="cbp-open" disabled>${escapeHtml(tr('Mở database', 'Open database'))}</button>
          </div>
        </div>
      `,
      onClose: () => {
        unsubscribe();
        settle(null);
      },
      onMount: (body, closeModal) => {
        const list = body.querySelector('#cbp-list');
        const statusEl = body.querySelector('#cbp-status');
        const openBtn = body.querySelector('#cbp-open');
        const stopBtn = body.querySelector('#cbp-stop');
        const rescanBtn = body.querySelector('#cbp-rescan');

        const done = value => {
          settle(value);
          closeModal();
        };

        const visible = () => {
          const q = fold(query.trim());
          const rows = [...items.values()].filter(it => (showHidden || !it.hidden) && (!q || fold(`${it.name} ${it.dir}`).includes(q)));
          const rank = p => {
            const i = recent.indexOf(p);
            return i === -1 ? Infinity : i;
          };
          const cmp = {
            recent: (a, b) => rank(a.path) - rank(b.path) || String(b.modifiedAt).localeCompare(String(a.modifiedAt)),
            name: (a, b) => a.name.localeCompare(b.name, 'vi', { sensitivity: 'base', numeric: true }),
            dir: (a, b) => a.dir.localeCompare(b.dir, 'vi', { sensitivity: 'base', numeric: true }),
            games: (a, b) => (a.games ?? -1) - (b.games ?? -1),
            size: (a, b) => a.size - b.size,
            date: (a, b) => String(a.modifiedAt).localeCompare(String(b.modifiedAt)),
          }[sort.key];
          rows.sort((a, b) => (sort.key === 'recent' ? cmp(a, b) : cmp(a, b) * sort.dir));
          return rows;
        };

        const header = (key, label) =>
          `<button type="button" class="cbp-th${sort.key === key ? ' sorted' : ''}" data-sort="${key}">${escapeHtml(label)}${
            sort.key === key ? (sort.dir > 0 ? ' ▲' : ' ▼') : ''
          }</button>`;

        const render = () => {
          const rows = visible();
          if (selected && (!items.has(selected) || (!showHidden && items.get(selected).hidden))) selected = '';
          if (!selected) selected = rows.find(it => it.kind === 'cbh' && it.complete !== false)?.path || '';
          const hiddenCount = [...items.values()].filter(it => it.hidden).length;
          body.querySelector('#cbp-hidden-label').textContent = tr(
            `Hiện cả mục ChessBase không liệt kê (${hiddenCount})`,
            `Also show what ChessBase does not list (${hiddenCount})`,
          );
          body.querySelector('.cbp-hidden-toggle').style.display = hiddenCount ? '' : 'none';
          openBtn.disabled = !selected || items.get(selected)?.kind !== 'cbh' || items.get(selected)?.complete === false;
          stopBtn.style.display = scanning ? '' : 'none';
          rescanBtn.disabled = scanning;
          statusEl.innerHTML = `${scanning ? '<span class="cbp-spinner"></span>' : ''}<span>${escapeHtml(status)}</span>`;
          if (rows.length === 0) {
            list.innerHTML = `<div class="cbp-empty">${escapeHtml(
              scanning
                ? tr('Đang tìm database ChessBase trên các ổ đĩa...', 'Looking for ChessBase databases on your drives...')
                : query
                  ? tr('Không có database nào khớp bộ lọc.', 'No database matches the filter.')
                  : tr('Không tìm thấy database ChessBase (.cbh) nào trên máy.', 'No ChessBase database (.cbh) found on this computer.'),
            )}</div>`;
            return;
          }
          list.innerHTML = `
            <div class="cbp-row cbp-head">
              ${header('name', tr('Tên database', 'Database'))}
              ${header('dir', tr('Thư mục', 'Folder'))}
              ${header('games', tr('Số ván', 'Games'))}
              ${header('size', tr('Dung lượng', 'Size'))}
              ${header('date', tr('Ngày sửa', 'Modified'))}
            </div>
            ${rows
              .map(it => {
                const isRecent = recent.includes(it.path);
                const reasons = {
                  archive: tr('File nén – cần giải nén', 'Archive – unpack first'),
                  incomplete: tr('Thiếu file .cbg', 'Missing .cbg'),
                  empty: tr('Không có ván', 'No games'),
                  system: tr('File của chương trình / tạm', 'Program / temporary file'),
                };
                const note = it.hidden
                  ? `<span class="cbp-tag warn">${escapeHtml(reasons[it.hidden] || it.hidden)}</span>`
                  : isRecent
                    ? `<span class="cbp-tag">${escapeHtml(tr('Mở gần đây', 'Recent'))}</span>`
                    : '';
                return `
                  <div class="cbp-row cbp-item${it.path === selected ? ' selected' : ''}${it.kind !== 'cbh' ? ' disabled' : ''}" role="option"
                    aria-selected="${it.path === selected}" data-path="${escapeHtml(it.path)}" title="${escapeHtml(it.path)}">
                    <span class="cbp-name"><span class="cbp-icon">${it.kind === 'cbh' ? '♞' : '🗜'}</span><span class="cbp-name-text">${escapeHtml(it.name)}</span>${note}</span>
                    <span class="cbp-dir"><bdi dir="ltr">${escapeHtml(it.dir)}</bdi></span>
                    <span class="cbp-num">${it.games == null ? '–' : it.games.toLocaleString(getLang() === 'en' ? 'en-US' : 'vi-VN')}</span>
                    <span class="cbp-num">${escapeHtml(formatBytes(it.size))}</span>
                    <span class="cbp-date">${escapeHtml(formatDate(it.modifiedAt))}</span>
                  </div>`;
              })
              .join('')}
          `;
          list.querySelector('.cbp-item.selected')?.scrollIntoView({ block: 'nearest' });
        };

        const summary = () => {
          const n = [...items.values()].filter(it => it.kind === 'cbh' && !it.hidden).length;
          return tr(`${n} database`, `${n} database(s)`);
        };

        const onScanEvent = ev => {
          if (!ev) return;
          if (ev.type === 'start') {
            scanning = true;
            status = tr('Đang quét các ổ đĩa...', 'Scanning drives...');
          } else if (ev.type === 'found' && ev.item) {
            items.set(ev.item.path, ev.item);
            if (!selected && ev.item.kind === 'cbh' && !ev.item.hidden) selected = ev.item.path;
          } else if (ev.type === 'progress') {
            status = tr(
              `Đang quét (${(ev.scannedDirs || 0).toLocaleString('vi-VN')} thư mục, tìm thấy ${ev.found || 0}): ${ev.dir || ''}`,
              `Scanning (${(ev.scannedDirs || 0).toLocaleString('en-US')} folders, ${ev.found || 0} found): ${ev.dir || ''}`,
            );
          } else if (ev.type === 'done') {
            scanning = false;
            if (Array.isArray(ev.items)) {
              items.clear();
              ev.items.forEach(it => items.set(it.path, it));
            }
            if (ev.scannedAt && !ev.canceled) scannedAt = ev.scannedAt;
            status = ev.error
              ? tr(`Quét lỗi: ${ev.error}`, `Scan failed: ${ev.error}`)
              : ev.canceled
                ? tr(`Đã dừng quét — ${summary()}.`, `Scan stopped — ${summary()}.`)
                : tr(
                    `Đã quét xong ${(ev.scannedDirs || 0).toLocaleString('vi-VN')} thư mục trên mọi ổ đĩa lúc ${formatDate(scannedAt)} — ${summary()}.`,
                    `Scanned ${(ev.scannedDirs || 0).toLocaleString('en-US')} folders on all drives at ${formatDate(scannedAt)} — ${summary()}.`,
                  );
            if (!selected) selected = visible().find(it => it.kind === 'cbh')?.path || '';
          }
          render();
        };
        unsubscribe = window.hdcStudio.onChessBaseScan(onScanEvent);

        const startScan = async () => {
          const res = await window.hdcStudio.scanChessBase({ start: true });
          if (!res?.ok) {
            status = res?.error || tr('Không quét được.', 'Could not scan.');
            render();
            return;
          }
          // keep anything already streamed in (the scan may have started before this answer)
          if (items.size === 0) (res.items || []).forEach(it => items.set(it.path, it));
          recent = res.recent || [];
          scannedAt = res.scannedAt || scannedAt;
          scanning = Boolean(res.scanning);
          if (scanning && !status) status = tr('Đang quét các ổ đĩa...', 'Scanning drives...');
          if (!selected) selected = visible().find(it => it.kind === 'cbh')?.path || '';
          render();
        };

        const openSelected = () => {
          const it = items.get(selected);
          if (!it) return;
          if (it.kind !== 'cbh') {
            showToast(
              tr(
                'Đây là file nén ChessBase (.cbv/.cbz). Hãy giải nén trong ChessBase trước (File > Archive > Unpack) rồi mở file .cbh.',
                'This is a compressed ChessBase archive. Unpack it in ChessBase first (File > Archive > Unpack), then open the .cbh file.',
              ),
              'warning',
              6000,
            );
            return;
          }
          if (it.complete === false) {
            showToast(
              tr(`Thiếu file ${it.name}.cbg cạnh file .cbh nên không mở được database này.`, `${it.name}.cbg is missing next to the .cbh, so this database cannot be opened.`),
              'warning',
              6000,
            );
            return;
          }
          done({ path: it.path });
        };

        list.addEventListener('click', e => {
          const th = e.target.closest('[data-sort]');
          if (th) {
            const key = th.dataset.sort;
            sort = sort.key === key ? { key, dir: -sort.dir } : { key, dir: key === 'date' || key === 'games' || key === 'size' ? -1 : 1 };
            render();
            return;
          }
          const row = e.target.closest('.cbp-item');
          if (!row) return;
          selected = row.dataset.path;
          render();
        });
        list.addEventListener('dblclick', e => {
          const row = e.target.closest('.cbp-item');
          if (!row) return;
          selected = row.dataset.path;
          openSelected();
        });
        list.addEventListener('keydown', e => {
          const rows = visible();
          const i = rows.findIndex(it => it.path === selected);
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            const next = rows[Math.min(rows.length - 1, Math.max(0, i + (e.key === 'ArrowDown' ? 1 : -1)))];
            if (next) selected = next.path;
            render();
          } else if (e.key === 'Enter') {
            e.preventDefault();
            openSelected();
          }
        });
        body.querySelector('#cbp-search').addEventListener('input', e => {
          query = e.target.value;
          render();
        });
        body.querySelector('#cbp-search').addEventListener('keydown', e => {
          if (e.key === 'Enter') {
            e.preventDefault();
            if (!items.get(selected) || !visible().some(it => it.path === selected)) selected = visible()[0]?.path || '';
            openSelected();
          } else if (e.key === 'ArrowDown') {
            e.preventDefault();
            list.focus();
          }
        });
        body.querySelector('#cbp-show-hidden').addEventListener('change', e => {
          showHidden = e.target.checked;
          render();
        });
        rescanBtn.addEventListener('click', startScan);
        stopBtn.addEventListener('click', () => window.hdcStudio.cancelChessBaseScan());
        body.querySelector('#cbp-cancel').addEventListener('click', () => done(null));
        body.querySelector('#cbp-browse').addEventListener('click', () => done({ browse: true }));
        openBtn.addEventListener('click', openSelected);

        render();
        startScan();
        body.querySelector('#cbp-search').focus();
      },
    });
  });
}

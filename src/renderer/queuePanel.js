/**
 * Local Drafts & Batch Upload Queue Panel:
 * - Stores unsent exercises and puzzles locally on disk (via Electron userData)
 * - Supports bulk import from pipe-delimited FEN lines, Lichess CSV, or JSON
 * - Pushes all pending items to ChessNTH web repository sequentially with progress
 */
import { formatSanLine, parseBatchImport, validateExerciseDraft, validatePuzzleDraft } from '../shared/chessLogic.mjs';
import { getLang, localizeSan, pick, tr } from '../shared/i18n.mjs';
import { PUZZLE_THEMES } from '../shared/puzzleThemes.mjs';
import { pickChessBaseDatabase } from './chessBasePicker.js';
import { chooseExerciseDestination, lastPushDestination } from './pushDestinationModal.js';
import {
  ICONS,
  buildFolderOptions,
  confirmModal,
  escapeHtml,
  getFolderPathLabel,
  openModal,
  renderMiniBoardHtml,
  showToast,
} from './uiUtils.js';

export function createQueuePanel({
  getDrafts,
  setDrafts,
  getLibraryState,
  onEditDraftInStudio,
  onAfterPush,
  onLibraryUpdated,
  onSessionExpired,
}) {
  let rootEl = null;
  let pushing = false;
  let progressDone = 0;
  let progressTotal = 0;

  async function pushOneItem(item) {
    if (item.kind === 'puzzle') {
      const checked = validatePuzzleDraft(item, getLang());
      if (!checked.ok) return { ok: false, error: checked.error };
      const res = item.editingId
        ? await window.hdcStudio.updatePuzzle({ puzzleId: item.editingId, payload: checked.payload, lang: getLang() })
        : await window.hdcStudio.createPuzzle({ payload: checked.payload, lang: getLang() });
      return res;
    }
    const checked = validateExerciseDraft(item, getLang());
    if (!checked.ok) return { ok: false, error: checked.error };
    const res = item.editingId
      ? await window.hdcStudio.updateExercise({
          owner: item.owner || '',
          exerciseId: item.editingId,
          payload: checked.payload,
          lang: getLang(),
        })
      : await window.hdcStudio.createExercise({
          owner: item.owner || '',
          payload: checked.payload,
          lang: getLang(),
        });
    return res;
  }

  /**
   * Asks where the exercises among `items` go (library + folder, or a new folder) and writes the
   * answer into them. Returns the chosen owner, or null when the user cancels. No question
   * when only puzzles are pushed (they go to the puzzle bank).
   */
  async function askDestination(items) {
    const exercises = items.filter(d => d.kind !== 'puzzle');
    if (!exercises.length) return { owner: undefined };
    const libState = getLibraryState();
    const places = new Set(exercises.map(d => `${d.owner || ''}\u0000${d.folderId || ''}`));
    const first = exercises[0];
    const last = lastPushDestination();
    // one shared place: start there; otherwise the place used last time
    const start = places.size === 1 ? { owner: first.owner || '', folderId: first.folderId || '' } : last || { owner: libState.owner || '', folderId: '' };
    const dest = await chooseExerciseDestination({
      exerciseCount: exercises.length,
      puzzleCount: items.length - exercises.length,
      updateCount: exercises.filter(d => d.editingId).length,
      canKeepOwn: places.size > 1,
      owners: libState.owners || [],
      owner: start.owner,
      folderId: start.folderId,
      onLibraryChanged: async (owner, library) => {
        if (owner === (getLibraryState().owner || '')) await onLibraryUpdated?.(owner, library);
      },
    });
    if (!dest) return null;
    if (!dest.keepOwn) {
      for (const d of exercises) {
        d.owner = dest.owner;
        d.folderId = dest.folderId;
      }
    }
    return { owner: dest.keepOwn ? undefined : dest.owner };
  }

  async function pushSingleById(draftId) {
    if (pushing) return;
    const list = getDrafts().map(d => ({ ...d }));
    const idx = list.findIndex(d => d.draftId === draftId);
    if (idx === -1) return;
    if (!(await askDestination([list[idx]]))) return;
    pushing = true;
    progressDone = 0;
    progressTotal = 1;
    list[idx].status = 'uploading';
    list[idx].error = '';
    await setDrafts(list);
    render();

    const res = await pushOneItem(list[idx]);
    pushing = false;
    progressDone = 1;
    if (!res.ok) {
      if (res.status === 401) {
        onSessionExpired?.(res.error);
        return;
      }
      list[idx].status = 'error';
      list[idx].error = res.error;
      await setDrafts(list);
      showToast(res.error, 'danger');
      render();
      return;
    }
    list[idx].status = 'uploaded';
    list[idx].remoteId = res.exercise?.id || res.puzzle?.id || list[idx].editingId || '';
    list[idx].uploadedAt = new Date().toISOString();
    await setDrafts(list);
    showToast(tr('Đã đẩy mục lên kho web thành công!', 'Uploaded item to web repository!'), 'success');
    await onAfterPush?.(list[idx].kind, list[idx].owner || '');
    render();
  }

  async function pushAllPending() {
    if (pushing) return;
    const list = getDrafts().map(d => ({ ...d }));
    const targets = list.filter(d => d.status !== 'uploaded');
    if (!targets.length) {
      showToast(tr('Không có mục nào đang chờ đẩy.', 'No pending items to upload.'), 'info');
      return;
    }
    const dest = await askDestination(targets);
    if (!dest) return;
    pushing = true;
    progressDone = 0;
    progressTotal = targets.length;
    render();

    let okCount = 0;
    let failCount = 0;
    let touchedEx = false;
    let touchedPz = false;

    for (const item of targets) {
      item.status = 'uploading';
      item.error = '';
      render();
      const res = await pushOneItem(item);
      progressDone += 1;
      if (!res.ok) {
        if (res.status === 401) {
          pushing = false;
          await setDrafts(list);
          onSessionExpired?.(res.error);
          return;
        }
        item.status = 'error';
        item.error = res.error;
        failCount += 1;
      } else {
        item.status = 'uploaded';
        item.remoteId = res.exercise?.id || res.puzzle?.id || item.editingId || '';
        item.uploadedAt = new Date().toISOString();
        okCount += 1;
        if (item.kind === 'puzzle') touchedPz = true;
        else touchedEx = true;
      }
      await setDrafts(list);
      render();
    }

    pushing = false;
    if (touchedEx) await onAfterPush?.('exercise', dest.owner);
    if (touchedPz) await onAfterPush?.('puzzle');
    showToast(
      failCount === 0
        ? tr(`Đã đẩy thành công ${okCount}/${targets.length} mục lên kho web!`, `Successfully uploaded ${okCount}/${targets.length} items!`)
        : tr(`Đẩy xong: ${okCount} thành công, ${failCount} lỗi.`, `Upload finished: ${okCount} succeeded, ${failCount} failed.`),
      failCount === 0 ? 'success' : 'warning',
      4500,
    );
    render();
  }

  /**
   * ChessBase games as batch lines. Exercise: "FEN | Title | Moves | MaxMoves" (no move limit when the
   * line ends in mate, so the goal is checkmate; otherwise the player's move count). Puzzle:
   * "FEN | UCI moves | Elo | Themes", where move #1 is the opponent's (games with 2+ moves only).
   */
  function chessBaseGamesToBatchLines(games, kind) {
    const clean = v => String(v || '').replace(/[|\r\n]+/g, ' ').trim();
    const lines = [];
    let skipped = 0;
    for (const g of games || []) {
      const h = g.headers || {};
      const title = clean(
        [h.Event, h.White, h.Black].find(v => v && v !== '?') || tr(`Ván ${g.number}`, `Game ${g.number}`),
      );
      if (kind === 'puzzle') {
        if ((g.mainLine || []).length < 2) {
          skipped += 1;
          continue;
        }
        lines.push(`${g.startFen} | ${g.mainLine.join(' ')} | 1500 | `);
      } else {
        const san = g.mainLineSan || [];
        const endsInMate = san.length > 0 && san[san.length - 1].includes('#');
        const playerMoves = Math.ceil(san.length / 2);
        lines.push(`${g.startFen} | ${title} | ${san.join(' ')} | ${endsInMate || !playerMoves ? '' : playerMoves}`);
      }
    }
    return { lines, skipped };
  }

  function openBatchImportModal() {
    const libState = getLibraryState();
    const currentOwner = libState.owner || '';
    const ownerObj = currentOwner ? (libState.owners || []).find(o => o.id === currentOwner) : null;
    const ownerLabel = ownerObj ? `${ownerObj.fullName || ownerObj.username} (@${ownerObj.username})` : tr('Kho chung (Quản trị viên)', 'Shared Admin Library');
    const folders = buildFolderOptions(libState.library?.folders || []);
    openModal({
      title: tr('Nhập hàng loạt vào Hàng đợi', 'Batch Import into Upload Queue'),
      width: 680,
      bodyHtml: `
        <div class="field-row">
          <div class="field-group">
            <label class="field-label" for="batch-kind">${escapeHtml(tr('Loại dữ liệu mặc định:', 'Default item type:'))}</label>
            <select id="batch-kind" class="select">
              <option value="exercise">${escapeHtml(tr('Bài tập mô phỏng (Kho bài tập)', 'Simulation Exercise (Exercise Library)'))}</option>
              <option value="puzzle">${escapeHtml(tr('Thử thách (Kho thử thách)', 'Challenge (Challenge Library)'))}</option>
            </select>
          </div>
          <div class="field-group" id="batch-folder-wrap">
            <label class="field-label" for="batch-folder">${escapeHtml(tr('Thư mục đích:', 'Target folder:'))} <span style="font-weight:400;color:var(--text-muted);">(${escapeHtml(ownerLabel)})</span></label>
            <select id="batch-folder" class="select">
              <option value="">${escapeHtml(tr('-- Thư mục gốc --', '-- Root folder --'))}</option>
              ${folders.map(f => `<option value="${escapeHtml(f.id)}">${escapeHtml(f.label)}</option>`).join('')}
            </select>
          </div>
        </div>
        <div class="field-group">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:5px;">
            <label class="field-label" style="margin:0;" for="batch-textarea">${escapeHtml(tr('Dán dữ liệu hoặc mở file (.txt, .csv, .json):', 'Paste data or open file (.txt, .csv, .json):'))}</label>
            <div style="display:flex;gap:6px;">
              <button type="button" class="btn btn-xs btn-outline" id="batch-open-file">${escapeHtml(tr('Mở file từ máy tính', 'Open file from disk'))}</button>
              <button type="button" class="btn btn-xs btn-outline" id="batch-open-cbh">${escapeHtml(tr('Nhập từ ChessBase (.cbh)', 'From ChessBase (.cbh)'))}</button>
            </div>
          </div>
          <textarea id="batch-textarea" class="textarea mono" rows="8" placeholder=""></textarea>
          <div class="field-hint" id="batch-format-hint"></div>
        </div>
        <div id="batch-error" class="banner banner-danger" style="display:none;"></div>
        <div class="modal-actions">
          <button type="button" class="btn btn-outline" id="batch-cancel">${escapeHtml(tr('Hủy', 'Cancel'))}</button>
          <button type="button" class="btn btn-primary" id="batch-confirm">${escapeHtml(tr('Thêm vào Hàng đợi', 'Add to Queue'))}</button>
        </div>
      `,
      onMount: (body, close) => {
        const kindSel = body.querySelector('#batch-kind');
        const folderSel = body.querySelector('#batch-folder');
        const folderWrap = body.querySelector('#batch-folder-wrap');
        const textarea = body.querySelector('#batch-textarea');
        const hint = body.querySelector('#batch-format-hint');
        const errEl = body.querySelector('#batch-error');

        const syncHint = () => {
          const isPz = kindSel.value === 'puzzle';
          folderWrap.style.display = isPz ? 'none' : '';
          if (isPz) {
            textarea.placeholder = '6k1/5ppp/8/8/8/8/5PPP/R5K1 b - - 0 1 | g8f8 a1a8 | 1200 | mateIn1 backRankMate';
            hint.textContent = tr(
              'Mỗi dòng 1 thử thách: "FEN | Chuỗi UCI | Elo | Chủ đề" (hoặc dán thẳng Lichess CSV / JSON array).',
              'One challenge per line: "FEN | UCI moves | Elo | Themes" (or Lichess CSV / JSON array).',
            );
          } else {
            textarea.placeholder = '6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1 | Chiếu hết hàng cuối | Ra8# | 1 | strict';
            hint.textContent = tr(
              'Mỗi dòng 1 bài tập: "FEN | Tên bài | Diễn biến | Giới hạn nước | strict | hòa" (cột cuối "hòa" = Kết quả thế cờ: Hòa cờ; hoặc JSON array).',
              'One exercise per line: "FEN | Title | Moves | MaxMoves | strict | draw" (last column "draw" = result: Draw; or JSON array).',
            );
          }
        };
        syncHint();
        kindSel.addEventListener('change', syncHint);

        body.querySelector('#batch-open-file').addEventListener('click', async () => {
          const res = await window.hdcStudio.openTextFile({
            title: tr('Mở file danh sách', 'Open batch file'),
          });
          if (!res.ok) {
            showToast(res.error, 'danger');
            return;
          }
          if (!res.canceled) textarea.value = res.content;
        });

        // ChessBase: one line per game, in the format of the selected item type
        body.querySelector('#batch-open-cbh').addEventListener('click', async () => {
          const chosen = await pickChessBaseDatabase();
          if (!chosen) return;
          const res = await window.hdcStudio.openChessBase({
            title: tr('Mở database ChessBase (.cbh)', 'Open ChessBase database (.cbh)'),
            filePath: chosen.path || '',
            lang: getLang(),
          });
          if (!res.ok) {
            showToast(res.error, 'danger', 6000);
            return;
          }
          if (res.canceled) return;
          const { lines, skipped } = chessBaseGamesToBatchLines(res.games, kindSel.value);
          if (!lines.length) {
            showToast(
              kindSel.value === 'puzzle'
                ? tr('Không có ván nào đủ 2 nước để làm thử thách (nước #1 là nước đối thủ).', 'No game has the 2+ moves a challenge needs (move #1 is the opponent\'s).')
                : tr('Database không có ván cờ nào đọc được.', 'No readable games in this database.'),
              'warning',
            );
            return;
          }
          textarea.value = lines.join('\n');
          const more = res.nextStart ? tr(` (mới đọc ${res.count}/${res.total} ván đầu)`, ` (first ${res.count}/${res.total} games)`) : '';
          showToast(
            tr(
              `Đã đọc ${lines.length} ván từ ${res.fileName}${more}${skipped + res.skipped.length ? `, bỏ qua ${skipped + res.skipped.length}` : ''}. Kiểm tra rồi bấm "Thêm vào Hàng đợi".`,
              `Read ${lines.length} games from ${res.fileName}${more}${skipped + res.skipped.length ? `, ${skipped + res.skipped.length} skipped` : ''}. Review, then click "Add to Queue".`,
            ),
            'success',
            6000,
          );
        });

        body.querySelector('#batch-cancel').addEventListener('click', close);
        body.querySelector('#batch-confirm').addEventListener('click', async () => {
          errEl.style.display = 'none';
          const parsed = parseBatchImport(textarea.value, kindSel.value, getLang());
          if (!parsed.ok) {
            errEl.textContent = parsed.errors[0] || tr('Không đọc được mục nào.', 'No valid items parsed.');
            errEl.style.display = 'block';
            return;
          }
          const folderId = folderSel.value || '';
          const now = Date.now();
          const added = parsed.items.map((raw, i) => ({
            ...raw,
            draftId: `draft_${now}_${i}_${Math.random().toString(36).slice(2, 6)}`,
            owner: raw.kind === 'exercise' ? (raw.owner ?? currentOwner) : '',
            folderId: raw.kind === 'exercise' ? (raw.folderId ?? folderId) : '',
            status: 'pending',
            remoteId: '',
            uploadedAt: '',
            error: '',
            createdAt: new Date().toISOString(),
          }));
          const next = [...getDrafts(), ...added];
          await setDrafts(next);
          close();
          showToast(
            tr(
              `Đã thêm ${added.length} mục vào Hàng đợi${parsed.errors.length ? ` (bỏ qua ${parsed.errors.length} dòng lỗi)` : ''}.`,
              `Added ${added.length} item(s) to Queue${parsed.errors.length ? ` (${parsed.errors.length} invalid lines skipped)` : ''}.`,
            ),
            parsed.errors.length ? 'warning' : 'success',
          );
          render();
        });
      },
    });
  }

  async function exportDraftsJson() {
    const items = getDrafts();
    if (!items.length) {
      showToast(tr('Hàng đợi đang trống.', 'Queue is empty.'), 'info');
      return;
    }
    const res = await window.hdcStudio.saveTextFile({
      title: tr('Xuất danh sách nháp (.json)', 'Export Drafts (.json)'),
      defaultPath: `huuduychess-drafts-${new Date().toISOString().slice(0, 10)}.json`,
      content: JSON.stringify(items, null, 2),
    });
    if (!res.ok) {
      showToast(res.error, 'danger');
      return;
    }
    if (!res.canceled) {
      showToast(tr(`Đã xuất file ${res.fileName}.`, `Exported ${res.fileName}.`), 'success');
    }
  }

  const needsFixing = i =>
    i.status !== 'uploaded' &&
    (i.status === 'error' || !(i.kind === 'puzzle' ? validatePuzzleDraft(i, getLang()) : validateExerciseDraft(i, getLang())).ok);

  /** "Dọn hàng đợi": remove the uploaded items, the ones that need fixing, or everything, in one click. */
  function openClearDialog() {
    if (pushing) return;
    const list = getDrafts();
    const choices = [
      { id: 'uploaded', label: tr('Xóa mục đã đẩy', 'Remove uploaded items'), keep: i => i.status !== 'uploaded' },
      { id: 'broken', label: tr('Xóa mục lỗi / thiếu thông tin', 'Remove failed / incomplete items'), keep: i => !needsFixing(i) },
      { id: 'all', label: tr('Xóa tất cả', 'Remove everything'), keep: () => false, danger: true },
    ].map(c => ({ ...c, count: list.filter(i => !c.keep(i)).length }));
    openModal({
      title: tr('Dọn hàng đợi', 'Clear the queue'),
      width: 460,
      bodyHtml: `
        <p class="modal-message">${escapeHtml(
          tr('Chỉ xóa bản nháp trên máy này, không ảnh hưởng bài đã có trên web.', 'Only drafts on this computer are removed; nothing on the website changes.'),
        )}</p>
        <div class="q-clear-list">
          ${choices
            .map(
              c => `<button type="button" class="q-clear-opt${c.danger ? ' danger' : ''}" data-q-clear="${c.id}" ${c.count ? '' : 'disabled'}>
                      <span>${escapeHtml(c.label)}</span><span class="q-clear-count">${c.count}</span>
                    </button>`,
            )
            .join('')}
        </div>
        <div class="modal-actions"><button type="button" class="btn btn-outline" id="q-clear-cancel">${escapeHtml(tr('Đóng', 'Close'))}</button></div>`,
      onMount: (body, close) => {
        body.querySelector('#q-clear-cancel').addEventListener('click', close);
        body.querySelectorAll('[data-q-clear]').forEach(btn =>
          btn.addEventListener('click', async () => {
            const c = choices.find(x => x.id === btn.dataset.qClear);
            if (!c || !c.count) return;
            close();
            await setDrafts(getDrafts().filter(c.keep));
            showToast(tr(`Đã xóa ${c.count} mục khỏi hàng đợi.`, `Removed ${c.count} item(s) from the queue.`), 'success');
            render();
          }),
        );
      },
    });
  }

  function render() {
    if (!rootEl) return;
    const list = getDrafts();
    const folders = getLibraryState().library?.folders || [];
    const pendingCount = list.filter(i => i.status !== 'uploaded').length;
    const uploadedCount = list.filter(i => i.status === 'uploaded').length;

    const problemCount = list.filter(needsFixing).length;

    rootEl.innerHTML = `
      <div class="page">
        <div class="page-head">
          <div>
            <h1 class="page-title">${escapeHtml(tr('Hàng đợi', 'Queue'))}</h1>
            <p class="page-sub">${escapeHtml(
              tr(
                'Bài đã soạn trên máy, chờ đẩy lên web. Nhập nhiều bài một lần từ FEN, CSV, JSON hoặc ChessBase.',
                'Drafts on this computer, waiting to go to the website. Import many at once from FEN, CSV, JSON or ChessBase.',
              ),
            )}</p>
          </div>
          <div class="page-actions">
            <button type="button" class="btn btn-outline" id="q-batch-import" ${pushing ? 'disabled' : ''}>${escapeHtml(tr('Nhập hàng loạt', 'Batch import'))}</button>
            <button type="button" class="btn btn-outline" id="q-export-json" ${pushing || !list.length ? 'disabled' : ''}>${escapeHtml(tr('Xuất JSON', 'Export JSON'))}</button>
            <button type="button" class="btn btn-outline" id="q-clear" ${pushing || !list.length ? 'disabled' : ''}>${escapeHtml(tr('Dọn hàng đợi', 'Clear queue'))}</button>
            <button type="button" class="btn btn-primary" id="q-push-all" ${pushing || pendingCount === 0 ? 'disabled' : ''}>
              ${escapeHtml(pushing ? tr(`Đang đẩy ${progressDone}/${progressTotal}...`, `Uploading ${progressDone}/${progressTotal}...`) : tr(`Đẩy tất cả (${pendingCount})`, `Push all (${pendingCount})`))}
            </button>
          </div>
        </div>

        <div class="stat-row">
          <div class="stat"><span class="stat-num">${pendingCount}</span> <span class="stat-label">${escapeHtml(tr('chờ đẩy', 'pending'))}</span></div>
          <div class="stat"><span class="stat-num">${uploadedCount}</span> <span class="stat-label">${escapeHtml(tr('đã đẩy', 'uploaded'))}</span></div>
          <div class="stat${problemCount ? ' is-warn' : ''}"><span class="stat-num">${problemCount}</span> <span class="stat-label">${escapeHtml(tr('cần sửa', 'need fixing'))}</span></div>
        </div>

        ${
          pushing && progressTotal > 0
            ? `
              <div class="banner banner-info" style="margin:0;">
                <div>${escapeHtml(tr(`Đang tải lên kho web: ${progressDone}/${progressTotal}`, `Uploading to web repository: ${progressDone}/${progressTotal}`))}</div>
                <div class="progress-track"><div class="progress-fill" style="width:${Math.round((progressDone / progressTotal) * 100)}%;"></div></div>
              </div>
            `
            : ''
        }

        <div class="card q-list">
            ${
              list.length === 0
                ? `<div class="empty-state">${escapeHtml(
                    tr(
                      'Chưa có bài tập hoặc thử thách nào trong Hàng đợi. Bạn có thể bấm "Lưu vào Hàng đợi" từ Studio hoặc dùng "Nhập hàng loạt".',
                      'No drafts in queue yet. Click "Add to Queue" in the Studio or use "Batch Import".',
                    ),
                  )}</div>`
                : `<div class="item-list">
                    ${list
                      .map(item => {
                        const isPz = item.kind === 'puzzle';
                        const pzMoves = isPz
                          ? Array.isArray(item.moves)
                            ? item.moves
                            : String(item.moves || '')
                                .trim()
                                .split(/[\s,]+/)
                                .filter(Boolean)
                          : [];
                        const pzThemes = isPz
                          ? Array.isArray(item.themes)
                            ? item.themes
                            : String(item.themes || '')
                                .trim()
                                .split(/[\s,]+/)
                                .filter(Boolean)
                          : [];
                        const check = isPz ? validatePuzzleDraft(item, getLang()) : validateExerciseDraft(item, getLang());
                        const firstOppMove = isPz ? pzMoves[0] || '' : '';
                        const title = isPz
                          ? `${tr('Thử thách', 'Challenge')} · Elo ${item.rating || 1500}`
                          : item.titleVi || tr('(Chưa đặt tên)', '(Untitled)');
                        const sub = isPz
                          ? `${localizeSan(formatSanLine(item.fen, pzMoves) || pzMoves.join(' '))} · ${pzThemes.map(t => (PUZZLE_THEMES[t] ? pick(PUZZLE_THEMES[t].name) : t)).join(', ')}`
                          : `${getFolderPathLabel(folders, item.folderId)} · ${item.acceptedMoves ? localizeSan(item.acceptedMoves) : tr('Stockfish tự tính', 'Auto Stockfish')}${item.maxMoves ? ` · ${item.maxMoves} ${tr('nước', 'moves')}` : ''}${item.result === 'draw' ? ` · ${tr('Hòa cờ', 'Draw')}` : ''}`;
                        const statusBadge =
                          item.status === 'uploaded'
                            ? `<span class="badge badge-success">${escapeHtml(tr('Đã đẩy', 'Uploaded'))}${item.remoteId ? ` #${escapeHtml(item.remoteId)}` : ''}</span>`
                            : item.status === 'uploading'
                              ? `<span class="badge badge-primary">${escapeHtml(tr('Đang đẩy...', 'Uploading...'))}</span>`
                              : item.status === 'error'
                                ? `<span class="badge badge-danger">${escapeHtml(tr('Lỗi', 'Error'))}</span>`
                                : !check.ok
                                  ? `<span class="badge badge-warning">${escapeHtml(tr('Thiếu thông tin', 'Incomplete'))}</span>`
                                  : `<span class="badge badge-neutral">${escapeHtml(tr('Chờ đẩy', 'Pending'))}</span>`;
                        return `
                          <div class="item-row">
                            <div class="item-row-main">
                              ${renderMiniBoardHtml(item.fen, { afterFirstMove: firstOppMove })}
                              <div class="item-row-text">
                                <div class="item-row-title">
                                  <span class="badge ${isPz ? 'badge-success' : 'badge-primary'}">${escapeHtml(isPz ? tr('Thử thách', 'Challenge') : tr('Bài tập', 'Exercise'))}</span>
                                  <span>${escapeHtml(title)}</span>
                                  ${statusBadge}
                                </div>
                                <div class="item-row-meta">${escapeHtml(sub)}</div>
                                ${
                                  item.error
                                    ? `<div class="item-row-meta" style="color:var(--danger);font-weight:600;">${escapeHtml(item.error)}</div>`
                                    : !check.ok
                                      ? `<div class="item-row-meta" style="color:var(--warning);">${escapeHtml(check.error)}</div>`
                                      : ''
                                }
                              </div>
                            </div>
                            <div class="item-row-actions">
                              <button type="button" class="btn btn-sm btn-outline" data-q-edit="${escapeHtml(item.draftId)}" ${pushing ? 'disabled' : ''}>${ICONS.edit} ${escapeHtml(tr('Sửa', 'Edit'))}</button>
                              ${
                                item.status !== 'uploaded'
                                  ? `<button type="button" class="btn btn-sm btn-outline" data-q-push="${escapeHtml(item.draftId)}" ${pushing ? 'disabled' : ''}>${ICONS.upload} ${escapeHtml(tr('Đẩy', 'Push'))}</button>`
                                  : ''
                              }
                              <button type="button" class="btn btn-sm btn-ghost" data-q-delete="${escapeHtml(item.draftId)}" ${pushing ? 'disabled' : ''}>${ICONS.trash}</button>
                            </div>
                          </div>
                        `;
                      })
                      .join('')}
                  </div>`
            }
        </div>
      </div>
    `;

    rootEl.querySelector('#q-batch-import')?.addEventListener('click', openBatchImportModal);
    rootEl.querySelector('#q-export-json')?.addEventListener('click', exportDraftsJson);
    rootEl.querySelector('#q-push-all')?.addEventListener('click', pushAllPending);
    rootEl.querySelector('#q-clear')?.addEventListener('click', openClearDialog);
    rootEl.querySelectorAll('[data-q-edit]').forEach(btn => {
      btn.addEventListener('click', () => {
        const item = getDrafts().find(d => d.draftId === btn.dataset.qEdit);
        if (item) onEditDraftInStudio?.(item);
      });
    });
    rootEl.querySelectorAll('[data-q-push]').forEach(btn => {
      btn.addEventListener('click', () => pushSingleById(btn.dataset.qPush));
    });
    rootEl.querySelectorAll('[data-q-delete]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const ok = await confirmModal({
          title: tr('Xóa bản nháp?', 'Delete draft?'),
          message: tr('Bạn có chắc muốn xóa mục này khỏi Hàng đợi nội bộ?', 'Remove this item from the local upload queue?'),
          confirmLabel: tr('Xóa', 'Delete'),
          danger: true,
        });
        if (!ok) return;
        await setDrafts(getDrafts().filter(d => d.draftId !== btn.dataset.qDelete));
        render();
      });
    });
  }

  return {
    mount(el) {
      rootEl = el;
      render();
    },
    unmount() {
      rootEl = null;
    },
    refresh() {
      render();
    },
  };
}

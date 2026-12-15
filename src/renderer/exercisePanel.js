/**
 * Exercise Studio Form Panel: configure title, destination folder, playMode,
 * recorded/manual moves, strictLine, result (win vs draw), goal (check vs maxMoves), explanation,
 * and upload directly to ChessNTH's Exercise Library (/api/library/exercises).
 */
import { formatSanLine, parseMoveText, validateExerciseDraft } from '../shared/chessLogic.mjs';
import { getLang, localizeSan, tr } from '../shared/i18n.mjs';
import { chooseExerciseDestination } from './pushDestinationModal.js';
import { ICONS, buildFolderOptions, escapeHtml, promptInputModal, showToast } from './uiUtils.js';

export function createExercisePanel({
  getBoardState,
  onOpenFromLibrary,
  setBoardMoves,
  getLibraryState,
  onRefreshLibrary,
  onAddToQueue,
  onDraftUploaded,
  onResetStudio,
  onSessionExpired,
}) {
  let rootEl = null;
  let busy = false;
  let errorMsg = '';

  const activeOwner = () => getLibraryState().owner || '';

  let state = {
    editingId: null, // existing web exercise ID when editing
    draftId: null, // local queue draft ID when editing a draft
    folderId: '',
    titleVi: '',
    titleEn: '',
    playMode: 'stockfish',
    manualMovesText: '',
    movesDirtyManually: false,
    strictLine: false,
    result: 'win', // 'win' | 'draw' ("Kết quả thế cờ")
    goal: 'check', // 'check' | 'moves'
    maxMoves: '',
    maxMovesTouched: false,
    explanationVi: '',
    explanationEn: '',
  };

  function resetForm({ keepFolder = true } = {}) {
    state = {
      editingId: null,
      draftId: null,
      folderId: keepFolder ? state.folderId : '',
      titleVi: '',
      titleEn: '',
      playMode: 'stockfish',
      manualMovesText: '',
      movesDirtyManually: false,
      strictLine: false,
      result: 'win',
      goal: 'check',
      maxMoves: '',
      maxMovesTouched: false,
      explanationVi: '',
      explanationEn: '',
    };
    errorMsg = '';
    render();
  }

  function loadExercise(ex, { editingId = null, draftId = null, hasBoardLine = false } = {}) {
    const startFen = ex.fen || '';
    const lineMoves = Array.isArray(ex.lineMoves) && ex.lineMoves.length > 0 ? ex.lineMoves : [];
    const accepted = Array.isArray(ex.acceptedMoves) ? ex.acceptedMoves : [];
    const movesText =
      lineMoves.length > 1
        ? formatSanLine(startFen, lineMoves)
        : lineMoves.length === 1
          ? formatSanLine(startFen, lineMoves) || lineMoves[0]
          : typeof ex.acceptedMoves === 'string'
            ? ex.acceptedMoves
            : accepted.length === 1
              ? formatSanLine(startFen, [accepted[0]]) || accepted[0]
              : accepted.join(', ');

    state = {
      editingId,
      draftId,
      folderId: ex.folderId || '',
      titleVi: ex.question?.vi || ex.titleVi || ex.questionVi || '',
      titleEn: ex.question?.en || ex.titleEn || ex.questionEn || '',
      playMode: ex.playMode === 'two_players' ? 'two_players' : 'stockfish',
      manualMovesText: localizeSan(movesText),
      movesDirtyManually: Boolean(movesText.trim() && !hasBoardLine),
      strictLine: Boolean(ex.strictLine),
      result: ex.result === 'draw' ? 'draw' : 'win',
      goal: ex.maxMoves ? 'moves' : 'check',
      maxMoves: ex.maxMoves ? String(ex.maxMoves) : '',
      maxMovesTouched: Boolean(ex.maxMoves),
      explanationVi: ex.explanation?.vi || ex.explanationVi || '',
      explanationEn: ex.explanation?.en || ex.explanationEn || '',
    };
    errorMsg = '';
    render();
  }

  function syncFromBoard() {
    const board = getBoardState();
    if (!state.movesDirtyManually || board.recordedMoves.length > 0) {
      state.manualMovesText = board.recordedMoves.length > 0 ? localizeSan(formatSanLine(board.startFen, board.recordedMoves)) : '';
      state.movesDirtyManually = false;
    }
    const playerMoves = Math.ceil(board.recordedMoves.length / 2);
    if (state.goal === 'moves' && !state.maxMovesTouched && playerMoves > 0) {
      state.maxMoves = String(playerMoves);
    }
    if (!state.manualMovesText.trim()) {
      state.strictLine = false;
    }
    render();
  }

  function buildDraftObject() {
    const board = getBoardState();
    const useRecorded = !state.movesDirtyManually && board.recordedMoves.length > 0;
    return {
      kind: 'exercise',
      editingId: state.editingId,
      draftId: state.draftId,
      owner: activeOwner(),
      folderId: state.folderId,
      fen: board.startFen,
      recordedMoves: useRecorded ? [...board.recordedMoves] : [],
      acceptedMoves: useRecorded ? formatSanLine(board.startFen, board.recordedMoves) : state.manualMovesText.trim(),
      titleVi: state.titleVi.trim(),
      titleEn: state.titleEn.trim(),
      playMode: state.playMode,
      strictLine: Boolean(state.strictLine),
      result: state.result,
      goal: state.goal,
      maxMoves: state.goal === 'moves' ? (state.maxMoves !== '' ? Number(state.maxMoves) : '') : null,
      explanationVi: state.explanationVi.trim(),
      explanationEn: state.explanationEn.trim(),
    };
  }

  async function handlePush() {
    errorMsg = '';
    const firstCheck = validateExerciseDraft(buildDraftObject(), getLang());
    if (!firstCheck.ok) {
      errorMsg = firstCheck.error;
      render();
      return;
    }
    // where it goes: a folder of the chosen library, or a new folder made right there
    const dest = await chooseExerciseDestination({
      exerciseCount: 1,
      updateCount: state.editingId ? 1 : 0,
      owners: getLibraryState().owners || [],
      owner: activeOwner(),
      folderId: state.folderId || '',
      lockOwner: Boolean(state.editingId),
      onLibraryChanged: async (owner, library) => {
        if (owner === activeOwner()) await onRefreshLibrary?.(owner, library);
      },
    });
    if (!dest) return;
    if (dest.owner !== activeOwner()) await onRefreshLibrary?.(dest.owner);
    state.folderId = dest.folderId;
    const owner = activeOwner();
    const draft = buildDraftObject();
    const checked = validateExerciseDraft(draft, getLang());
    if (!checked.ok) {
      errorMsg = checked.error;
      render();
      return;
    }
    busy = true;
    render();
    const res = state.editingId
      ? await window.hdcStudio.updateExercise({
          owner,
          exerciseId: state.editingId,
          payload: checked.payload,
          lang: getLang(),
        })
      : await window.hdcStudio.createExercise({
          owner,
          payload: checked.payload,
          lang: getLang(),
        });
    busy = false;
    if (!res.ok) {
      if (res.status === 401) {
        onSessionExpired?.(res.error);
        return;
      }
      errorMsg = res.error;
      render();
      return;
    }
    if (state.draftId) {
      await onDraftUploaded?.(state.draftId, res.exercise?.id || state.editingId || '', {
        ...draft,
        fen: checked.payload.fen,
        acceptedMoves: checked.payload.acceptedMoves,
        maxMoves: checked.payload.maxMoves,
        strictLine: checked.payload.strictLine,
        result: checked.payload.result,
        titleVi: checked.payload.questionVi,
      });
    }
    showToast(
      state.editingId
        ? tr('Đã cập nhật bài tập trên kho web!', 'Exercise updated in web repository!')
        : tr('Đã đẩy bài tập lên Kho bài tập web thành công!', 'Exercise uploaded to web repository!'),
      'success',
    );
    await onRefreshLibrary?.(owner, res.library);
    if (!state.editingId) {
      resetForm({ keepFolder: true });
      onResetStudio?.();
    } else {
      render();
    }
  }

  async function handleCreateFolder() {
    const owner = activeOwner();
    const name = await promptInputModal({
      title: tr('Tạo thư mục mới trong Kho bài tập', 'Create New Exercise Folder'),
      label: tr('Tên thư mục:', 'Folder name:'),
      placeholder: tr('VD: Chiếu hết trong 2 nước', 'e.g. Mate in 2'),
      confirmLabel: tr('Tạo thư mục', 'Create Folder'),
    });
    if (!name) return;
    const res = await window.hdcStudio.createFolder({
      owner,
      section: 'exercises',
      parentId: state.folderId || '',
      name,
      lang: getLang(),
    });
    if (!res.ok) {
      if (res.status === 401) {
        onSessionExpired?.(res.error);
        return;
      }
      showToast(res.error, 'danger');
      return;
    }
    state.folderId = res.folder?.id || state.folderId;
    await onRefreshLibrary?.(owner, res.library);
    showToast(tr(`Đã tạo thư mục "${name}".`, `Created folder "${name}".`), 'success');
    render();
  }

  function render() {
    if (!rootEl) return;
    const board = getBoardState();
    const libState = getLibraryState();
    const currentOwner = libState.owner || '';
    const folders = buildFolderOptions(libState.library?.folders || []);
    if (state.folderId && !folders.some(f => f.id === state.folderId)) {
      state.folderId = '';
    }
    const owners = libState.owners || [];
    const hasMoves = Boolean(state.manualMovesText.trim() || board.recordedMoves.length > 0);
    const linePlies = board.recordedMoves.length;
    const suggestedPlayerMoves = linePlies > 0 ? Math.ceil(linePlies / 2) : 0;

    // Live check of manual moves text if user edited text directly
    let movesNote = '';
    if (state.manualMovesText.trim()) {
      const parsed = parseMoveText(board.startFen, state.manualMovesText, getLang());
      if (parsed.ok) {
        movesNote = `<span style="color:var(--success);font-weight:600;">${escapeHtml(
          parsed.mode === 'alternatives'
            ? tr(`Hợp lệ (${parsed.ucis.length} phương án đáp án)`, `Valid (${parsed.ucis.length} accepted answers)`)
            : tr(`Chuỗi hợp lệ (${parsed.ucis.length} nửa nước · ${parsed.playerMoveCount} nước của người chơi)`, `Valid line (${parsed.ucis.length} plies · ${parsed.playerMoveCount} player moves)`),
        )}</span>`;
      } else {
        movesNote = `<span style="color:var(--danger);font-weight:600;">${escapeHtml(parsed.error)}</span>`;
      }
    }

    rootEl.innerHTML = `
      <div class="panel-card" style="height:100%;">
        <div class="panel-header">
          <h2 class="panel-title">
            ${escapeHtml(state.editingId ? tr('Sửa Bài Tập Mô Phỏng (Trên Web)', 'Edit Simulation Exercise (On Web)') : tr('Thông tin Bài Tập Mô Phỏng', 'Simulation Exercise Details'))}
          </h2>
          <div class="panel-header-actions">
            <button type="button" class="btn btn-sm btn-outline" id="ex-open-library">${escapeHtml(tr('Mở từ kho web', 'Open from web library'))}</button>
            ${
              state.editingId
                ? `<button type="button" class="btn btn-sm btn-outline" id="ex-new-mode">${escapeHtml(tr('+ Tạo bài mới', '+ New Exercise'))}</button>`
                : ''
            }
          </div>
        </div>
        <div class="panel-scroll">
          ${
            state.editingId
              ? `<div class="banner banner-info">${escapeHtml(tr(`Đang chỉnh sửa bài tập mã ${state.editingId}. Bấm "Cập nhật" để lưu đè lên web.`, `Editing web exercise ${state.editingId}. Click Update to save changes.`))}</div>`
              : ''
          }
          ${errorMsg ? `<div class="banner banner-danger" id="ex-error-banner">${escapeHtml(errorMsg)}</div>` : ''}

          <div class="field-row">
            <div class="field-group">
              <label class="field-label" for="ex-owner-select">${escapeHtml(tr('Kho đích:', 'Target Library:'))}</label>
              <select id="ex-owner-select" class="select" ${state.editingId ? 'disabled' : ''}>
                <option value="" ${!currentOwner ? 'selected' : ''}>${escapeHtml(tr('Kho chung (Quản trị viên)', 'Shared Admin Library'))}</option>
                ${owners
                  .map(
                    o =>
                      `<option value="${escapeHtml(o.id)}" ${currentOwner === o.id ? 'selected' : ''}>${escapeHtml(o.fullName || o.username)} (@${escapeHtml(o.username)})</option>`,
                  )
                  .join('')}
              </select>
            </div>
            <div class="field-group" style="flex:1.4;">
              <label class="field-label" for="ex-folder-select">${escapeHtml(tr('Thư mục trong Kho bài tập:', 'Folder in Exercise Library:'))}</label>
              <div style="display:flex;gap:6px;">
                <select id="ex-folder-select" class="select" style="flex:1;">
                  <option value="" ${!state.folderId ? 'selected' : ''}>${escapeHtml(tr('-- Thư mục gốc --', '-- Root folder --'))}</option>
                  ${folders
                    .map(f => `<option value="${escapeHtml(f.id)}" ${state.folderId === f.id ? 'selected' : ''}>${escapeHtml(f.label)}</option>`)
                    .join('')}
                </select>
                <button type="button" class="btn btn-sm btn-outline" id="ex-create-folder" title="${escapeHtml(tr('Tạo thư mục mới', 'New folder'))}">${ICONS.folderPlus}</button>
              </div>
            </div>
          </div>

          <div class="field-group">
            <label class="field-label" for="ex-title-vi">${escapeHtml(tr('Tên bài tập (Tiếng Việt) *:', 'Exercise Title (Vietnamese) *:'))}</label>
            <input type="text" id="ex-title-vi" class="input" value="${escapeHtml(state.titleVi)}" placeholder="${escapeHtml(tr('VD: Chiếu hết trong 2 nước - Đòn hy sinh Hậu', 'e.g. Mate in 2 - Queen Sacrifice'))}" />
          </div>

          <div class="field-row">
            <div class="field-group">
              <label class="field-label" for="ex-title-en">${escapeHtml(tr('Tên tiếng Anh (tùy chọn):', 'English Title (optional):'))}</label>
              <input type="text" id="ex-title-en" class="input" value="${escapeHtml(state.titleEn)}" placeholder="${escapeHtml(tr('Để trống sẽ dùng tên Tiếng Việt', 'Defaults to Vietnamese title'))}" />
            </div>
            <div class="field-group" style="max-width:210px;">
              <label class="field-label" for="ex-play-mode">${escapeHtml(tr('Chế độ mô phỏng:', 'Simulation Mode:'))}</label>
              <select id="ex-play-mode" class="select">
                <option value="stockfish" ${state.playMode === 'stockfish' ? 'selected' : ''}>${escapeHtml(tr('Chấm điểm theo Stockfish', 'Graded vs Stockfish'))}</option>
                <option value="two_players" ${state.playMode === 'two_players' ? 'selected' : ''}>${escapeHtml(tr('Tự do 2 phe', 'Free 2-Player'))}</option>
              </select>
            </div>
          </div>

          <hr class="section-divider" />

          <div class="field-group">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:5px;">
              <label class="field-label" style="margin:0;" for="ex-moves-input">${escapeHtml(tr('Diễn biến / Đáp án (tự đồng bộ từ bàn cờ):', 'Move Line / Accepted Answers (synced with board):'))}</label>
              <button type="button" class="btn btn-xs btn-outline" id="ex-apply-moves-to-board">${escapeHtml(tr('Áp dụng lên bàn cờ', 'Sync to Board'))}</button>
            </div>
            <input type="text" id="ex-moves-input" class="input mono" value="${escapeHtml(state.manualMovesText)}" placeholder="${escapeHtml(tr('VD: 1. Qxh7+ Kxh7 2. Rh3# hoặc để trống cho Stockfish tự tính', 'e.g. 1. Qxh7+ Kxh7 2. Rh3# or leave blank for Stockfish'))}" />
            <div class="field-hint" id="ex-moves-hint">${movesNote || escapeHtml(tr('Hỗ trợ SAN, UCI, ký hiệu Tiếng Việt (Xe b6, Hậu ăn f7) hoặc ghi trực tiếp ở tab "2. Ghi nước đi".', 'Supports SAN, UCI, Vietnamese notation, or record directly on the board.'))}</div>
            <div style="margin-top:8px;">
              <label class="check-row">
                <input type="checkbox" id="ex-strict-line" ${state.strictLine && hasMoves ? 'checked' : ''} ${hasMoves ? '' : 'disabled'} />
                <span><strong>${escapeHtml(tr('Chỉ nhận đúng nước trong đường đi (giống Lichess)', "Only accept the line's exact moves (Lichess style)"))}</strong></span>
              </label>
            </div>
          </div>

          <div class="field-group">
            <span class="field-label">${escapeHtml(tr('Kết quả thế cờ:', 'Result of the position:'))}</span>
            <div class="result-options">
              <label class="goal-option ${state.result === 'win' ? 'selected' : ''}">
                <input type="radio" name="ex-result" value="win" ${state.result === 'win' ? 'checked' : ''} />
                <span>${escapeHtml(tr('Thắng ván cờ', 'Win the game'))}</span>
              </label>
              <label class="goal-option ${state.result === 'draw' ? 'selected' : ''}">
                <input type="radio" name="ex-result" value="draw" ${state.result === 'draw' ? 'checked' : ''} />
                <span>${escapeHtml(tr('Hòa cờ', 'Draw'))}</span>
              </label>
            </div>
            <div class="field-hint">${escapeHtml(
              state.result === 'draw'
                ? tr(
                    'Bài được tính giải thành công khi ván cờ hòa (hết nước đi, không đủ quân chiếu hết, lặp lại thế cờ 3 lần hoặc luật 50 nước).',
                    'Solved when the game is drawn (stalemate, not enough material, threefold repetition or the 50-move rule).',
                  )
                : tr('Người chơi phải thắng; ván hòa chưa tính là giải được.', 'The player has to win; a draw does not solve it.'),
            )}</div>
          </div>

          <div class="field-group">
            <span class="field-label">${escapeHtml(tr('Mục tiêu hoàn thành bài tập:', 'Completion Goal:'))}</span>
            <label class="goal-option ${state.goal === 'check' ? 'selected' : ''}">
              <input type="radio" name="ex-goal" value="check" ${state.goal === 'check' ? 'checked' : ''} />
              <span>${escapeHtml(state.result === 'draw' ? tr('Đánh đến khi ván cờ kết thúc', 'Play until the game ends') : tr('Đánh đến khi chiếu hết', 'Play until checkmate'))}</span>
            </label>
            <label class="goal-option ${state.goal === 'moves' ? 'selected' : ''}">
              <input type="radio" name="ex-goal" value="moves" ${state.goal === 'moves' ? 'checked' : ''} />
              <span>${escapeHtml(tr('Giới hạn số nước đi của người chơi:', "Limit player's moves:"))}</span>
              <input type="number" id="ex-max-moves" class="input goal-moves-input" min="1" max="100" step="1" value="${escapeHtml(state.maxMoves)}" placeholder="3" ${state.goal === 'moves' ? '' : 'disabled'} />
              <span>${escapeHtml(tr('nước', 'moves'))}</span>
              ${
                suggestedPlayerMoves > 0
                  ? `<span class="badge badge-primary">${escapeHtml(tr(`Đường đi: ${suggestedPlayerMoves} nước`, `Line: ${suggestedPlayerMoves} moves`))}</span>`
                  : ''
              }
            </label>
          </div>

          <div class="field-group">
            <label class="field-label" for="ex-exp-vi">${escapeHtml(tr('Giải thích lời giải (tùy chọn):', 'Explanation (optional):'))}</label>
            <textarea id="ex-exp-vi" class="textarea" rows="2" placeholder="${escapeHtml(tr('Nhập hướng dẫn hoặc giải thích chiến thuật cho học viên...', 'Enter tactical explanation for students...'))}">${escapeHtml(state.explanationVi)}</textarea>
          </div>
        </div>

        <div class="form-footer-actions">
          <button type="button" class="btn btn-outline" id="ex-reset-btn" ${busy ? 'disabled' : ''}>${escapeHtml(tr('Làm mới', 'Reset'))}</button>
          <button type="button" class="btn btn-outline" id="ex-queue-btn" ${busy ? 'disabled' : ''}>${escapeHtml(tr('Lưu vào Hàng đợi', 'Add to Queue'))}</button>
          <button type="button" class="btn btn-primary btn-push" id="ex-push-btn" ${busy ? 'disabled' : ''}>
            ${ICONS.upload}
            ${escapeHtml(
              busy
                ? tr('Đang đẩy lên web...', 'Uploading...')
                : state.editingId
                  ? tr('Cập nhật Bài tập trên Web', 'Update Exercise on Web')
                  : tr('Đẩy lên Kho bài tập Web', 'Upload to Web Exercise Library'),
            )}
          </button>
        </div>
      </div>
    `;

    // Bind events
    rootEl.querySelector('#ex-open-library')?.addEventListener('click', () => onOpenFromLibrary?.());
    rootEl.querySelector('#ex-new-mode')?.addEventListener('click', () => {
      resetForm({ keepFolder: true });
      onResetStudio?.();
    });
    rootEl.querySelector('#ex-owner-select')?.addEventListener('change', async e => {
      if (state.editingId) return;
      const nextOwner = e.target.value || '';
      state.folderId = '';
      await onRefreshLibrary?.(nextOwner);
      render();
    });
    rootEl.querySelector('#ex-folder-select')?.addEventListener('change', e => {
      state.folderId = e.target.value || '';
    });
    rootEl.querySelector('#ex-create-folder')?.addEventListener('click', handleCreateFolder);
    rootEl.querySelector('#ex-title-vi')?.addEventListener('input', e => {
      state.titleVi = e.target.value;
    });
    rootEl.querySelector('#ex-title-en')?.addEventListener('input', e => {
      state.titleEn = e.target.value;
    });
    rootEl.querySelector('#ex-play-mode')?.addEventListener('change', e => {
      state.playMode = e.target.value === 'two_players' ? 'two_players' : 'stockfish';
    });
    rootEl.querySelector('#ex-moves-input')?.addEventListener('input', e => {
      state.manualMovesText = e.target.value;
      state.movesDirtyManually = true;
      const strictCb = rootEl.querySelector('#ex-strict-line');
      if (strictCb) {
        const nonempty = Boolean(state.manualMovesText.trim());
        strictCb.disabled = !nonempty;
        if (!nonempty) {
          strictCb.checked = false;
          state.strictLine = false;
        }
      }
      const hintEl = rootEl.querySelector('#ex-moves-hint');
      if (hintEl) {
        const text = state.manualMovesText.trim();
        if (!text) {
          hintEl.textContent = tr('Hỗ trợ SAN, UCI, ký hiệu Tiếng Việt (Xe b6, Hậu ăn f7) hoặc ghi trực tiếp ở tab "2. Ghi nước đi".', 'Supports SAN, UCI, Vietnamese notation, or record directly on the board.');
        } else {
          const parsed = parseMoveText(getBoardState().startFen, text, getLang());
          hintEl.innerHTML = parsed.ok
            ? `<span style="color:var(--success);font-weight:600;">${escapeHtml(
                parsed.mode === 'alternatives'
                  ? tr(`Hợp lệ (${parsed.ucis.length} phương án đáp án)`, `Valid (${parsed.ucis.length} accepted answers)`)
                  : tr(`Chuỗi hợp lệ (${parsed.ucis.length} nửa nước · ${parsed.playerMoveCount} nước của người chơi)`, `Valid line (${parsed.ucis.length} plies · ${parsed.playerMoveCount} player moves)`),
              )}</span>`
            : `<span style="color:var(--danger);font-weight:600;">${escapeHtml(parsed.error)}</span>`;
        }
      }
    });
    rootEl.querySelector('#ex-apply-moves-to-board')?.addEventListener('click', () => {
      const text = state.manualMovesText.trim();
      if (!text) {
        setBoardMoves?.([]);
        state.movesDirtyManually = false;
        render();
        return;
      }
      const parsed = parseMoveText(getBoardState().startFen, text, getLang());
      if (!parsed.ok) {
        showToast(parsed.error, 'danger');
        return;
      }
      if (parsed.mode === 'line' && parsed.lineMoves.length) {
        setBoardMoves?.(parsed.lineMoves);
        state.movesDirtyManually = false;
        showToast(tr('Đã đồng bộ chuỗi nước đi lên bàn cờ.', 'Synced move line onto board.'), 'success', 2000);
      } else {
        showToast(tr('Danh sách nhiều phương án đáp án được giữ nguyên ở ô nhập.', 'Multiple alternative answers kept in input box.'), 'info');
      }
    });
    rootEl.querySelector('#ex-strict-line')?.addEventListener('change', e => {
      state.strictLine = Boolean(e.target.checked);
    });
    rootEl.querySelectorAll('input[name="ex-result"]').forEach(r => {
      r.addEventListener('change', () => {
        state.result = r.value === 'draw' ? 'draw' : 'win';
        render();
      });
    });
    rootEl.querySelectorAll('input[name="ex-goal"]').forEach(r => {
      r.addEventListener('change', () => {
        state.goal = r.value === 'moves' ? 'moves' : 'check';
        if (state.goal === 'moves' && !state.maxMoves) {
          state.maxMoves = String(suggestedPlayerMoves || 3);
        }
        render();
      });
    });
    rootEl.querySelector('#ex-max-moves')?.addEventListener('input', e => {
      state.maxMoves = e.target.value;
      state.maxMovesTouched = e.target.value.trim() !== '';
    });
    rootEl.querySelector('#ex-exp-vi')?.addEventListener('input', e => {
      state.explanationVi = e.target.value;
    });
    rootEl.querySelector('#ex-reset-btn')?.addEventListener('click', () => {
      resetForm({ keepFolder: true });
      onResetStudio?.();
    });
    rootEl.querySelector('#ex-queue-btn')?.addEventListener('click', () => {
      errorMsg = '';
      const draft = buildDraftObject();
      const checked = validateExerciseDraft(draft, getLang());
      if (!checked.ok) {
        errorMsg = checked.error;
        render();
        return;
      }
      onAddToQueue?.(draft);
      resetForm({ keepFolder: true });
      onResetStudio?.();
    });
    rootEl.querySelector('#ex-push-btn')?.addEventListener('click', handlePush);
  }

  return {
    mount(el) {
      rootEl = el;
      render();
    },
    unmount() {
      rootEl = null;
    },
    syncFromBoard,
    loadExercise,
    resetForm,
    /** A blank exercise that will be saved into this library folder. */
    startNewInFolder(folderId = '') {
      resetForm({ keepFolder: false });
      state.folderId = folderId || '';
      render();
    },
    setTitle(title) {
      if (title && !state.titleVi) {
        state.titleVi = title;
        render();
      }
    },
    refresh() {
      render();
    },
  };
}

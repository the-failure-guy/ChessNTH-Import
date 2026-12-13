/**
 * Puzzle Studio Form Panel: configure Lichess/ChessNTH-compatible puzzle
 * (FEN before opponent move, UCI move sequence, Elo 400-3500, grouped themes)
 * and upload directly to ChessNTH's Puzzle Library (/api/library/puzzles).
 */
import {
  PUZZLE_RATING_MAX,
  PUZZLE_RATING_MIN,
  parsePuzzleMovesLine,
  suggestPuzzleThemes,
  validatePositionFen,
  validatePuzzleDraft,
} from '../shared/chessLogic.mjs';
import { getLang, localizeSan, pick, tr } from '../shared/i18n.mjs';
import { EDITABLE_THEME_CATEGORIES, PUZZLE_THEMES } from '../shared/puzzleThemes.mjs';
import { ICONS, escapeHtml, showToast } from './uiUtils.js';

const ELO_PRESETS = [
  { elo: 800, vi: '800 · Dễ', en: '800 · Easy' },
  { elo: 1200, vi: '1200 · Cơ bản', en: '1200 · Basic' },
  { elo: 1500, vi: '1500 · Chuẩn', en: '1500 · Standard' },
  { elo: 1900, vi: '1900 · Khó', en: '1900 · Hard' },
  { elo: 2300, vi: '2300 · Cao thủ', en: '2300 · Master' },
];

export function createPuzzlePanel({
  getBoardState,
  onOpenFromLibrary,
  setBoardMoves,
  onRefreshPuzzles,
  onAddToQueue,
  onDraftUploaded,
  onResetStudio,
  onSessionExpired,
}) {
  let rootEl = null;
  let busy = false;
  let errorMsg = '';

  let state = {
    editingId: null,
    draftId: null,
    movesInput: '',
    rating: 1500,
    themes: new Set(['middlegame']),
    themeFilter: '',
  };

  function resetForm() {
    state = {
      editingId: null,
      draftId: null,
      movesInput: '',
      rating: 1500,
      themes: new Set(['middlegame']),
      themeFilter: '',
    };
    errorMsg = '';
    render();
  }

  function loadPuzzle(puzzle, { editingId = null, draftId = null } = {}) {
    const movesArr = Array.isArray(puzzle.moves)
      ? puzzle.moves
      : String(puzzle.moves || '')
          .trim()
          .split(/\s+/)
          .filter(Boolean);
    state = {
      editingId,
      draftId,
      movesInput: movesArr.join(' '),
      rating: Number(puzzle.rating) || 1500,
      themes: new Set((Array.isArray(puzzle.themes) ? puzzle.themes : []).filter(t => PUZZLE_THEMES[t] && t !== 'mix')),
      themeFilter: '',
    };
    errorMsg = '';
    render();
  }

  function syncFromBoard() {
    const board = getBoardState();
    state.movesInput = board.recordedMoves.join(' ');
    render();
  }

  function applyAutoThemes() {
    const board = getBoardState();
    const suggested = suggestPuzzleThemes(board.startFen, state.movesInput);
    if (!suggested.length) {
      showToast(
        tr('Hãy ghi ít nhất 2 nước đi hợp lệ để tự động nhận diện chủ đề.', 'Record at least 2 valid moves to auto-detect themes.'),
        'warning',
      );
      return;
    }
    state.themes = new Set(suggested);
    showToast(tr(`Đã chọn ${suggested.length} chủ đề gợi ý.`, `Applied ${suggested.length} suggested themes.`), 'success', 2200);
    render();
  }

  function syncMovesInputToBoard() {
    const board = getBoardState();
    const parsed = parsePuzzleMovesLine(board.startFen, state.movesInput, getLang());
    if (!parsed.ok) {
      showToast(parsed.error, 'danger');
      return;
    }
    state.movesInput = parsed.ucis.join(' ');
    setBoardMoves?.(parsed.ucis);
    showToast(tr('Đã áp dụng lời giải lên bàn cờ.', 'Applied solution line to board.'), 'success', 2000);
  }

  function buildDraftObject() {
    const board = getBoardState();
    return {
      kind: 'puzzle',
      editingId: state.editingId,
      draftId: state.draftId,
      fen: board.startFen,
      moves: state.movesInput.trim(),
      rating: Number(state.rating),
      themes: [...state.themes],
    };
  }

  async function handlePush() {
    errorMsg = '';
    const draft = buildDraftObject();
    const checked = validatePuzzleDraft(draft, getLang());
    if (!checked.ok) {
      errorMsg = checked.error;
      render();
      return;
    }
    busy = true;
    render();
    const res = state.editingId
      ? await window.hdcStudio.updatePuzzle({
          puzzleId: state.editingId,
          payload: checked.payload,
          lang: getLang(),
        })
      : await window.hdcStudio.createPuzzle({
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
    const savedId = res.puzzle?.id || state.editingId || '';
    if (state.draftId) {
      await onDraftUploaded?.(state.draftId, savedId, {
        ...draft,
        fen: checked.payload.fen,
        moves: checked.payload.moves,
        rating: checked.payload.rating,
        themes: checked.payload.themes,
      });
    }
    showToast(
      state.editingId
        ? tr(`Đã cập nhật thử thách #${savedId} trên kho web!`, `Updated challenge #${savedId} in web repository!`)
        : tr(`Đã đẩy thử thách mới #${savedId} lên Kho thử thách web!`, `Uploaded new challenge #${savedId} to web repository!`),
      'success',
    );
    await onRefreshPuzzles?.();
    if (!state.editingId) {
      resetForm();
      onResetStudio?.();
    } else {
      render();
    }
  }

  function computeMovesSummary(startFen, rawMoves) {
    const fenCheck = validatePositionFen(startFen, getLang(), { allowEnd: true });
    const hasText = Boolean(String(rawMoves || '').trim());
    const replay = hasText ? parsePuzzleMovesLine(startFen, rawMoves, getLang(), { allowEnd: true }) : { ok: true, steps: [], ucis: [] };
    const solverSide = fenCheck.ok ? (fenCheck.turn === 'white' ? tr('Quân Đen', 'Black') : tr('Quân Trắng', 'White')) : '—';
    const oppMoveSan = replay.ok && replay.steps[0] ? localizeSan(replay.steps[0].san) : '—';
    const solverCount = replay.ok ? replay.steps.filter((_, i) => i % 2 === 1).length : 0;
    let hintHtml = '';
    if (!hasText) {
      hintHtml = escapeHtml(
        tr('Chuyển sang tab "2. Ghi nước đi" trên bàn cờ để đi trực tiếp nước đối thủ rồi nước giải.', 'Switch to "2. Record" on the board to play opponent move then solution moves.'),
      );
    } else if (replay.ok && replay.steps.length >= 2) {
      hintHtml = `<span style="color:var(--success);font-weight:600;">${escapeHtml(tr(`Hợp lệ (${replay.steps.length} nửa nước).`, `Valid (${replay.steps.length} plies).`))}</span>`;
    } else {
      hintHtml = `<span style="color:var(--warning);font-weight:600;">${escapeHtml(!replay.ok ? replay.error : tr('Cần ít nhất 2 nước (nước đối thủ + nước giải).', 'Need at least 2 moves (opponent move + answer).'))}</span>`;
    }
    return { solverSide, oppMoveSan, solverCount, hintHtml };
  }

  function updateMovesPreviewDom() {
    if (!rootEl) return;
    const summary = computeMovesSummary(getBoardState().startFen, state.movesInput);
    const solverEl = rootEl.querySelector('#pz-badge-solver');
    const oppEl = rootEl.querySelector('#pz-badge-opp');
    const countEl = rootEl.querySelector('#pz-badge-count');
    const hintEl = rootEl.querySelector('#pz-moves-hint');
    if (solverEl) solverEl.textContent = `${tr('Người giải cầm:', 'Solver plays:')} ${summary.solverSide}`;
    if (oppEl) oppEl.textContent = `${tr('Nước đối thủ:', 'Opp move:')} ${summary.oppMoveSan}`;
    if (countEl) countEl.textContent = tr(`Số nước cần giải: ${summary.solverCount}`, `Solver moves: ${summary.solverCount}`);
    if (hintEl) hintEl.innerHTML = summary.hintHtml;
  }

  function render() {
    if (!rootEl) return;
    const board = getBoardState();
    const { solverSide, oppMoveSan, solverCount, hintHtml } = computeMovesSummary(board.startFen, state.movesInput);

    const filterLower = state.themeFilter.trim().toLowerCase();
    const themeGroupsHtml = EDITABLE_THEME_CATEGORIES.map(group => {
      const items = group.themes.filter(key => {
        const meta = PUZZLE_THEMES[key];
        if (!meta) return false;
        if (!filterLower) return true;
        return (
          key.toLowerCase().includes(filterLower) ||
          meta.name.vi.toLowerCase().includes(filterLower) ||
          meta.name.en.toLowerCase().includes(filterLower)
        );
      });
      if (!items.length) return '';
      return `
        <div class="theme-group">
          <div class="theme-group-title">${escapeHtml(pick(group.name))}</div>
          <div class="theme-checkboxes">
            ${items
              .map(
                key => `
              <label class="theme-checkbox" title="${escapeHtml(pick(PUZZLE_THEMES[key].desc))}">
                <input type="checkbox" data-theme-key="${escapeHtml(key)}" ${state.themes.has(key) ? 'checked' : ''} />
                <span>${escapeHtml(pick(PUZZLE_THEMES[key].name))}</span>
              </label>
            `,
              )
              .join('')}
          </div>
        </div>
      `;
    })
      .filter(Boolean)
      .join('');

    rootEl.innerHTML = `
      <div class="panel-card" style="height:100%;">
        <div class="panel-header">
          <h2 class="panel-title">
            ${escapeHtml(state.editingId ? tr(`Sửa Thử Thách #${state.editingId} (Trên Web)`, `Edit Challenge #${state.editingId} (On Web)`) : tr('Thông tin Thử Thách (Chuẩn Kho Lichess)', 'Challenge Details (Lichess Bank Format)'))}
          </h2>
          <div class="panel-header-actions">
            <button type="button" class="btn btn-sm btn-outline" id="pz-open-library">${escapeHtml(tr('Mở từ kho web', 'Open from web library'))}</button>
            ${
              state.editingId
                ? `<button type="button" class="btn btn-sm btn-outline" id="pz-new-mode">${escapeHtml(tr('+ Tạo thử thách mới', '+ New Challenge'))}</button>`
                : ''
            }
          </div>
        </div>
        <div class="panel-scroll">
          ${errorMsg ? `<div class="banner banner-danger" id="pz-error-banner">${escapeHtml(errorMsg)}</div>` : ''}

          <div class="banner banner-info" style="font-size:12.5px;">
            <div><strong>${escapeHtml(tr('Quy tắc Thử thách trên web:', 'Web Challenge Format:'))}</strong> ${escapeHtml(
              tr(
                'Thế cờ (FEN) là vị trí TRƯỚC nước đi đầu tiên của đối thủ. Nước thứ 1 là nước đối thủ mở đề, nước thứ 2 trở đi là đáp án người giải.',
                "FEN is the position BEFORE the opponent's first move. Move #1 is the opponent's setup move, Move #2+ are the solver's solution.",
              ),
            )}</div>
            <div style="margin-top:6px;display:flex;gap:8px;flex-wrap:wrap;">
              <span class="badge badge-primary" id="pz-badge-solver">${escapeHtml(tr('Người giải cầm:', 'Solver plays:'))} ${escapeHtml(solverSide)}</span>
              <span class="badge badge-warning" id="pz-badge-opp">${escapeHtml(tr('Nước đối thủ:', 'Opp move:'))} ${escapeHtml(oppMoveSan)}</span>
              <span class="badge badge-success" id="pz-badge-count">${escapeHtml(tr(`Số nước cần giải: ${solverCount}`, `Solver moves: ${solverCount}`))}</span>
            </div>
          </div>

          <div class="field-group">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:5px;">
              <label class="field-label" style="margin:0;" for="pz-moves-input">${escapeHtml(tr('Chuỗi nước đi (UCI hoặc SAN, tự đồng bộ bàn cờ) *:', 'Move Line (UCI or SAN, synced with board) *:'))}</label>
              <button type="button" class="btn btn-xs btn-outline" id="pz-sync-board">${escapeHtml(tr('Áp dụng lên bàn cờ', 'Sync to Board'))}</button>
            </div>
            <textarea id="pz-moves-input" class="textarea mono" rows="2" spellcheck="false" placeholder="g8f8 a1a8">${escapeHtml(state.movesInput)}</textarea>
            <div class="field-hint" id="pz-moves-hint">${hintHtml}</div>
          </div>

          <div class="field-group">
            <label class="field-label" for="pz-rating-input">${escapeHtml(tr(`Độ khó Elo (${PUZZLE_RATING_MIN} – ${PUZZLE_RATING_MAX}):`, `Challenge Rating Elo (${PUZZLE_RATING_MIN} – ${PUZZLE_RATING_MAX}):`))}</label>
            <input type="number" id="pz-rating-input" class="input" min="${PUZZLE_RATING_MIN}" max="${PUZZLE_RATING_MAX}" step="1" value="${escapeHtml(state.rating)}" style="max-width:160px;" />
            <div class="elo-presets">
              ${ELO_PRESETS.map(
                p => `<button type="button" class="btn btn-xs btn-outline ${Number(state.rating) === p.elo ? 'active' : ''}" data-elo-preset="${p.elo}">${escapeHtml(tr(p.vi, p.en))}</button>`,
              ).join('')}
            </div>
          </div>

          <div class="field-group">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:5px;flex-wrap:wrap;">
              <label class="field-label" style="margin:0;">${escapeHtml(tr(`Chủ đề / Thư mục Kho thử thách (${state.themes.size} đã chọn) *:`, `Themes / Challenge Folders (${state.themes.size} selected) *:`))}</label>
              <button type="button" class="btn btn-xs btn-outline" id="pz-auto-themes">${ICONS.spark} ${escapeHtml(tr('Gợi ý chủ đề tự động', 'Auto-Suggest Themes'))}</button>
            </div>
            <div class="selected-themes" id="pz-selected-themes">
              ${
                state.themes.size
                  ? [...state.themes]
                      .map(
                        key => `
                    <span class="theme-pill">
                      ${escapeHtml(PUZZLE_THEMES[key] ? pick(PUZZLE_THEMES[key].name) : key)}
                      <button type="button" data-remove-theme="${escapeHtml(key)}" aria-label="Remove">&times;</button>
                    </span>
                  `,
                      )
                      .join('')
                  : `<span class="field-hint" style="margin:0;">${escapeHtml(tr('Chưa chọn chủ đề nào.', 'No themes selected.'))}</span>`
              }
            </div>
            <input type="text" id="pz-theme-search" class="input" value="${escapeHtml(state.themeFilter)}" placeholder="${escapeHtml(tr('Tìm nhanh chủ đề (vd: chiếu hết, ghim, tàn cuộc, mateIn2)...', 'Filter themes (e.g. mateIn2, fork, endgame)...'))}" style="margin-bottom:6px;" />
            <div class="theme-picker-scroll">
              ${themeGroupsHtml || `<div class="empty-state" style="padding:16px;">${escapeHtml(tr('Không tìm thấy chủ đề phù hợp.', 'No matching themes.'))}</div>`}
            </div>
          </div>
        </div>

        <div class="form-footer-actions">
          <button type="button" class="btn btn-outline" id="pz-reset-btn" ${busy ? 'disabled' : ''}>${escapeHtml(tr('Làm mới', 'Reset'))}</button>
          <button type="button" class="btn btn-outline" id="pz-queue-btn" ${busy ? 'disabled' : ''}>${escapeHtml(tr('Lưu vào Hàng đợi', 'Add to Queue'))}</button>
          <button type="button" class="btn btn-success btn-push" id="pz-push-btn" ${busy ? 'disabled' : ''}>
            ${ICONS.upload}
            ${escapeHtml(
              busy
                ? tr('Đang đẩy lên web...', 'Uploading...')
                : state.editingId
                  ? tr('Cập nhật Thử thách trên Web', 'Update Challenge on Web')
                  : tr('Đẩy lên Kho thử thách Web', 'Upload to Web Challenge Library'),
            )}
          </button>
        </div>
      </div>
    `;

    // Bind events
    rootEl.querySelector('#pz-open-library')?.addEventListener('click', () => onOpenFromLibrary?.());
    rootEl.querySelector('#pz-new-mode')?.addEventListener('click', () => {
      resetForm();
      onResetStudio?.();
    });
    rootEl.querySelector('#pz-moves-input')?.addEventListener('input', e => {
      state.movesInput = e.target.value;
      updateMovesPreviewDom();
    });
    rootEl.querySelector('#pz-sync-board')?.addEventListener('click', syncMovesInputToBoard);
    rootEl.querySelector('#pz-rating-input')?.addEventListener('input', e => {
      state.rating = Number(e.target.value) || 0;
      rootEl.querySelectorAll('[data-elo-preset]').forEach(btn => {
        btn.classList.toggle('active', Number(btn.dataset.eloPreset) === state.rating);
      });
    });
    rootEl.querySelectorAll('[data-elo-preset]').forEach(btn => {
      btn.addEventListener('click', () => {
        state.rating = Number(btn.dataset.eloPreset);
        render();
      });
    });
    rootEl.querySelector('#pz-auto-themes')?.addEventListener('click', applyAutoThemes);
    rootEl.querySelector('#pz-theme-search')?.addEventListener('input', e => {
      state.themeFilter = e.target.value;
      const pos = e.target.selectionStart;
      render();
      const input = rootEl.querySelector('#pz-theme-search');
      if (input) {
        input.focus();
        input.setSelectionRange(pos, pos);
      }
    });
    rootEl.querySelectorAll('[data-theme-key]').forEach(cb => {
      cb.addEventListener('change', () => {
        const key = cb.dataset.themeKey;
        if (cb.checked) state.themes.add(key);
        else state.themes.delete(key);
        render();
      });
    });
    rootEl.querySelectorAll('[data-remove-theme]').forEach(btn => {
      btn.addEventListener('click', () => {
        state.themes.delete(btn.dataset.removeTheme);
        render();
      });
    });
    rootEl.querySelector('#pz-reset-btn')?.addEventListener('click', () => {
      resetForm();
      onResetStudio?.();
    });
    rootEl.querySelector('#pz-queue-btn')?.addEventListener('click', () => {
      errorMsg = '';
      const draft = buildDraftObject();
      const checked = validatePuzzleDraft(draft, getLang());
      if (!checked.ok) {
        errorMsg = checked.error;
        render();
        return;
      }
      onAddToQueue?.({
        ...draft,
        fen: checked.payload.fen,
        moves: checked.payload.moves,
        rating: checked.payload.rating,
        themes: checked.payload.themes,
      });
      resetForm();
      onResetStudio?.();
    });
    rootEl.querySelector('#pz-push-btn')?.addEventListener('click', handlePush);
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
    loadPuzzle,
    resetForm,
    setThemes(themes) {
      if (Array.isArray(themes) && themes.length) {
        state.themes = new Set(themes.filter(t => PUZZLE_THEMES[t] && t !== 'mix'));
        render();
      }
    },
    refresh() {
      render();
    },
  };
}

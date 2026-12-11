/**
 * Interactive Chess Board Studio component (Setup / Record & Simulate / Test Solve).
 * Powered by chessground + chessops, with Stockfish hint arrows via ChessNTH admin API.
 */
import { Chessground } from '../../vendor/chessground.js';
import { compat, parseUci, san } from '../../vendor/chessops.js';
import {
  BLACK_PIECES,
  EMPTY_BOARD_FEN,
  INITIAL_FEN,
  STANDARD_BOARD_FEN,
  TWO_KINGS_BOARD_FEN,
  WHITE_PIECES,
  buildCastlingString,
  formatSanLine,
  inferCastlingRights,
  isPromotionMove,
  normalizeFen,
  normalizeMoveUci,
  parseCastlingFlags,
  replayUciLine,
  validatePositionFen,
} from '../shared/chessLogic.mjs';
import { getLang, localizeSan, tr } from '../shared/i18n.mjs';
import { openPgnImportModal } from './pgnModal.js';
import { ICONS, escapeHtml, promptPromotionModal, showToast } from './uiUtils.js';

export function createBoardStudio({ onStateChange, onPgnImport, onSessionExpired }) {
  let rootEl = null;
  let ground = null;
  let kind = 'exercise'; // 'exercise' | 'puzzle'
  let boardMode = 'setup'; // 'setup' | 'record' | 'test'

  // Canonical position + recorded move sequence
  let startFen = INITIAL_FEN;
  let recordedMoves = []; // array of normalized UCI strings
  let viewIndex = 0; // 0 = startFen, k = after recordedMoves[k - 1]
  let orientation = 'white';

  // Setup mode brush
  let setupTool = { mode: 'none' }; // 'none' | 'trash' | 'piece'

  // Playback & test-reply timers
  let playTimer = null;
  let testReplyTimer = null;

  // Stockfish hints state
  let hintsLoading = false;
  let hintsList = [];
  let hintsFen = ''; // the position the hints were asked for
  let hintsError = '';
  let showHintArrows = true;
  let hintsReqSeq = 0;

  // Test-solve state
  let testState = null;

  function clearTestReplyTimer() {
    if (testReplyTimer) {
      clearTimeout(testReplyTimer);
      testReplyTimer = null;
    }
  }

  function stopPlayback() {
    if (playTimer) {
      clearInterval(playTimer);
      playTimer = null;
    }
    clearTestReplyTimer();
  }

  function destroyGround() {
    if (ground) {
      try {
        ground.destroy?.();
      } catch {}
      ground = null;
    }
  }

  /** A hint's line (UCI from the engine) as numbered moves in the chosen notation: "1. Mf3 d5 2. e4". */
  function hintPvText(h) {
    const pv = (h.pv || []).slice(0, 6);
    return localizeSan((hintsFen && formatSanLine(hintsFen, pv)) || pv.join(' '));
  }

  function getReplay() {
    const res = replayUciLine(startFen, recordedMoves, getLang());
    return res.ok ? res : { ok: false, startFen, endFen: startFen, steps: [] };
  }

  function currentDisplayFen() {
    if (boardMode === 'setup') return startFen;
    if (boardMode === 'test' && testState) return testState.currentFen;
    const rep = getReplay();
    if (viewIndex <= 0 || !rep.steps.length) return startFen;
    return rep.steps[Math.min(viewIndex, rep.steps.length) - 1].fenAfter;
  }

  function emitChange() {
    onStateChange?.({
      startFen,
      recordedMoves: [...recordedMoves],
      viewIndex,
      boardMode,
    });
  }

  function clearHints() {
    hintsReqSeq += 1;
    hintsLoading = false;
    hintsList = [];
    hintsError = '';
  }

  function setPosition(newFen, newMoves = [], { keepMode = false, silent = false, viewIndex: nextViewIndex = null, orientation: nextOrientation = null } = {}) {
    stopPlayback();
    clearHints();
    startFen = normalizeFen(newFen || INITIAL_FEN) || INITIAL_FEN;
    const valid = validatePositionFen(startFen, getLang(), { allowEnd: true });
    if (valid.ok) {
      startFen = valid.fen;
    }
    recordedMoves = [];
    if (Array.isArray(newMoves) && newMoves.length) {
      const rep = replayUciLine(startFen, newMoves, getLang());
      if (rep.ok) {
        recordedMoves = rep.steps.map(s => s.uci);
      }
    }
    if (typeof nextViewIndex === 'number' && Number.isFinite(nextViewIndex)) {
      viewIndex = Math.max(0, Math.min(recordedMoves.length, Math.floor(nextViewIndex)));
    } else {
      viewIndex = recordedMoves.length;
    }
    if (!keepMode) {
      boardMode = recordedMoves.length > 0 ? 'record' : 'setup';
    }
    if (nextOrientation === 'white' || nextOrientation === 'black') {
      orientation = nextOrientation;
    } else if (kind === 'puzzle') {
      const check = validatePositionFen(startFen, getLang(), { allowEnd: true });
      if (check.ok) {
        orientation = check.turn === 'white' ? 'black' : 'white';
      }
    } else {
      const check = validatePositionFen(startFen, getLang(), { allowEnd: true });
      if (check.ok) orientation = check.turn;
    }
    testState = null;
    render();
    if (!silent) emitChange();
  }

  function setRecordedMoves(newMoves) {
    stopPlayback();
    clearHints();
    const rep = replayUciLine(startFen, newMoves, getLang());
    if (!rep.ok) return false;
    recordedMoves = rep.steps.map(s => s.uci);
    viewIndex = recordedMoves.length;
    if (recordedMoves.length > 0 && boardMode === 'setup') {
      boardMode = 'record';
    }
    if (boardMode === 'test') initTestMode();
    render();
    emitChange();
    return true;
  }

  function initTestMode() {
    stopPlayback();
    clearHints();
    const check = validatePositionFen(startFen, getLang());
    if (!check.ok) {
      showToast(check.error, 'danger');
      boardMode = 'setup';
      return;
    }
    if (kind === 'puzzle') {
      if (recordedMoves.length < 2) {
        showToast(
          tr('Cần ghi ít nhất 2 nước đi (nước đối thủ + nước giải) trước khi chơi thử câu đố.', 'Record at least 2 moves (opponent setup + solver answer) before testing a puzzle.'),
          'warning',
        );
        boardMode = 'record';
        return;
      }
      const rep = getReplay();
      const first = rep.steps[0];
      const solverColor = check.turn === 'white' ? 'black' : 'white';
      orientation = solverColor;
      testState = {
        status: 'playing', // 'playing' | 'solved'
        waitingOpponent: false,
        stepIndex: 1, // next expected move in recordedMoves
        currentFen: first.fenAfter,
        lastMove: [first.uci.slice(0, 2), first.uci.slice(2, 4)],
        feedback: tr(
          `Đối thủ vừa đi ${localizeSan(first.san)}. Đến lượt bạn (${solverColor === 'white' ? 'Trắng' : 'Đen'}) tìm nước giải!`,
          `Opponent played ${localizeSan(first.san)}. Your turn (${solverColor === 'white' ? 'White' : 'Black'}) to solve!`,
        ),
        feedbackType: 'info',
      };
    } else {
      orientation = check.turn;
      testState = {
        status: 'playing',
        waitingOpponent: false,
        stepIndex: 0,
        currentFen: check.fen,
        lastMove: undefined,
        feedback:
          recordedMoves.length > 0
            ? tr('Thử đi đúng đường đi lời giải bạn đã ghi.', 'Try playing along your recorded solution line.')
            : tr('Đi thử nước cờ hợp lệ trên bàn cờ.', 'Try playing legal moves on this position.'),
        feedbackType: 'info',
      };
    }
  }

  function switchBoardMode(nextMode, { silent = false } = {}) {
    if (nextMode === boardMode) return;
    stopPlayback();
    clearHints();
    if (nextMode === 'record' || nextMode === 'test') {
      const check = validatePositionFen(startFen, getLang());
      if (!check.ok) {
        if (!silent) showToast(check.error, 'danger');
        return;
      }
      startFen = check.fen;
    }
    boardMode = nextMode;
    if (boardMode === 'record') {
      viewIndex = recordedMoves.length;
    } else if (boardMode === 'test') {
      initTestMode();
    }
    render();
    if (!silent) emitChange();
  }

  async function handleRecordMove(orig, dest) {
    stopPlayback();
    clearHints();
    const curFen = currentDisplayFen();
    const check = validatePositionFen(curFen, getLang());
    if (!check.ok) {
      render();
      return;
    }
    let promo = '';
    if (isPromotionMove(check.position, orig, dest)) {
      const chosen = await promptPromotionModal(check.position.turn);
      if (!chosen || boardMode !== 'record' || !rootEl) {
        render();
        return;
      }
      promo = chosen === 'rook' ? 'r' : chosen === 'bishop' ? 'b' : chosen === 'knight' ? 'n' : 'q';
    }
    const rawUci = `${orig}${dest}${promo}`;
    const move = parseUci(rawUci);
    if (!move || !check.position.isLegal(move)) {
      render();
      return;
    }
    const normalized = normalizeMoveUci(check.position, move);
    recordedMoves = [...recordedMoves.slice(0, viewIndex), normalized];
    viewIndex = recordedMoves.length;
    render();
    emitChange();
  }

  async function handleTestMove(orig, dest) {
    if (!testState || testState.status !== 'playing' || testState.waitingOpponent) {
      render();
      return;
    }
    const check = validatePositionFen(testState.currentFen, getLang());
    if (!check.ok) return;
    let promo = '';
    if (isPromotionMove(check.position, orig, dest)) {
      const chosen = await promptPromotionModal(check.position.turn);
      if (!chosen || boardMode !== 'test' || !testState || testState.status !== 'playing' || !rootEl) {
        render();
        return;
      }
      promo = chosen === 'rook' ? 'r' : chosen === 'bishop' ? 'b' : chosen === 'knight' ? 'n' : 'q';
    }
    const move = parseUci(`${orig}${dest}${promo}`);
    if (!move || !check.position.isLegal(move)) {
      render();
      return;
    }
    const playedUci = normalizeMoveUci(check.position, move);
    const playedSan = san.makeSan(check.position, move);

    if (recordedMoves.length > 0) {
      const expected = recordedMoves[testState.stepIndex];
      const after = check.position.clone();
      after.play(move);
      // Match ChessNTH/Lichess puzzle rule: any checkmate move also solves the puzzle immediately
      const altCheckmate = kind === 'puzzle' && playedUci !== expected && after.isCheckmate();
      if (playedUci !== expected && !altCheckmate) {
        testState.feedback = tr(
          `Chưa chính xác (${localizeSan(playedSan)}). Hãy thử lại!`,
          `Incorrect move (${localizeSan(playedSan)}). Try again!`,
        );
        testState.feedbackType = 'danger';
        render();
        return;
      }
      if (altCheckmate) {
        const repAlt = replayUciLine(testState.currentFen, [playedUci], getLang());
        if (repAlt.ok && repAlt.steps[0]) {
          testState.currentFen = repAlt.steps[0].fenAfter;
        }
        testState.lastMove = [playedUci.slice(0, 2), playedUci.slice(2, 4)];
        testState.status = 'solved';
        testState.feedback = tr(`Chiếu hết (${localizeSan(playedSan)})! Giải thành công!`, `Checkmate (${localizeSan(playedSan)})! Solved!`);
        testState.feedbackType = 'success';
        render();
        return;
      }
      const rep = getReplay();
      const playerStep = rep.steps[testState.stepIndex];
      testState.currentFen = playerStep.fenAfter;
      testState.lastMove = [playedUci.slice(0, 2), playedUci.slice(2, 4)];
      testState.stepIndex += 1;

      if (testState.stepIndex >= rep.steps.length) {
        testState.status = 'solved';
        testState.feedback = tr('Giải thành công toàn bộ chuỗi nước đi!', 'Solved the entire line successfully!');
        testState.feedbackType = 'success';
        render();
        return;
      }
      testState.waitingOpponent = true;
      testState.feedback = tr(`Chính xác (${localizeSan(playerStep.san)})! Đối thủ đang đáp trả...`, `Correct (${localizeSan(playerStep.san)})! Opponent replying...`);
      testState.feedbackType = 'success';
      render();

      const replyIdx = testState.stepIndex;
      clearTestReplyTimer();
      testReplyTimer = setTimeout(() => {
        testReplyTimer = null;
        if (!testState || boardMode !== 'test' || testState.stepIndex !== replyIdx) return;
        const replyStep = rep.steps[replyIdx];
        if (!replyStep) return;
        testState.waitingOpponent = false;
        testState.currentFen = replyStep.fenAfter;
        testState.lastMove = [replyStep.uci.slice(0, 2), replyStep.uci.slice(2, 4)];
        testState.stepIndex += 1;
        if (testState.stepIndex >= rep.steps.length) {
          testState.status = 'solved';
          testState.feedback = tr('Giải thành công!', 'Solved!');
          testState.feedbackType = 'success';
        } else {
          testState.feedback = tr(
            `Đối thủ đáp trả ${localizeSan(replyStep.san)}. Tìm nước tiếp theo!`,
            `Opponent played ${localizeSan(replyStep.san)}. Find the next move!`,
          );
          testState.feedbackType = 'info';
        }
        render();
      }, 420);
    } else {
      // Free test play for an exercise with no fixed line
      const rep = replayUciLine(testState.currentFen, [playedUci], getLang());
      if (rep.ok && rep.steps[0]) {
        const st = rep.steps[0];
        testState.currentFen = st.fenAfter;
        testState.lastMove = [playedUci.slice(0, 2), playedUci.slice(2, 4)];
        if (st.isCheckmate) {
          testState.status = 'solved';
          testState.feedback = tr(`Chiếu hết (${localizeSan(st.san)})!`, `Checkmate (${localizeSan(st.san)})!`);
          testState.feedbackType = 'success';
        } else if (st.isCheck) {
          testState.feedback = tr(`Chiếu tướng (${localizeSan(st.san)})!`, `Check (${localizeSan(st.san)})!`);
          testState.feedbackType = 'success';
        } else {
          testState.feedback = tr(`Đã đi ${localizeSan(st.san)}.`, `Played ${localizeSan(st.san)}.`);
          testState.feedbackType = 'info';
        }
      }
      render();
    }
  }

  async function fetchHints() {
    const curFen = currentDisplayFen();
    const check = validatePositionFen(curFen, getLang());
    if (!check.ok) {
      showToast(check.error, 'danger');
      return;
    }
    const seq = ++hintsReqSeq;
    hintsLoading = true;
    hintsError = '';
    render();
    hintsFen = check.fen;
    const res = await window.hdcStudio.getEngineHints({
      fen: check.fen,
      sideToMove: check.turn,
      lang: getLang(),
    });
    if (seq !== hintsReqSeq || !rootEl || boardMode !== 'record') return;
    hintsLoading = false;
    if (!res.ok) {
      if (res.status === 401) {
        onSessionExpired?.(res.error);
        return;
      }
      hintsError = res.error;
      hintsList = [];
    } else {
      hintsList = Array.isArray(res.hints) ? res.hints : [];
      if (!hintsList.length) {
        hintsError = tr('Stockfish không trả về gợi ý nào cho thế cờ này.', 'Stockfish returned no hints for this position.');
      }
    }
    render();
  }

  function buildHintShapes() {
    if (!showHintArrows || !hintsList.length || boardMode !== 'record') return [];
    const brushes = ['green', 'blue', 'yellow'];
    return hintsList
      .slice(0, 3)
      .filter(h => h.uci && h.uci.length >= 4)
      .map((h, i) => ({
        orig: h.uci.slice(0, 2),
        dest: h.uci.slice(2, 4),
        brush: brushes[i] || 'blue',
      }));
  }

  function formatHintEval(h) {
    if (h.whiteMate !== null && h.whiteMate !== undefined) {
      return `${h.whiteMate > 0 ? '+' : '-'}M${Math.abs(h.whiteMate)}`;
    }
    if (h.whiteCp !== null && h.whiteCp !== undefined) {
      const val = (Number(h.whiteCp) / 100).toFixed(1);
      return Number(h.whiteCp) >= 0 ? `+${val}` : val;
    }
    return '0.0';
  }

  function renderPaletteHtml(pieces, id) {
    const hidden = boardMode !== 'setup' ? 'is-hidden' : '';
    return `
      <div class="piece-palette ${hidden}" id="${id}">
        ${pieces
          .map(p => {
            const active = setupTool.mode === 'piece' && setupTool.color === p.color && setupTool.role === p.role;
            return `
              <button type="button" class="palette-btn ${active ? 'active' : ''}" data-piece-color="${p.color}" data-piece-role="${p.role}" title="${escapeHtml(tr(p.vi, p.en))}">
                <img src="../../assets/pieces/cburnett/${p.code}.svg" alt="${escapeHtml(tr(p.vi, p.en))}" draggable="false" />
              </button>
            `;
          })
          .join('')}
      </div>
    `;
  }

  function renderMoveChipsHtml(steps) {
    if (!steps.length) {
      return `<span style="color:var(--text-muted);font-size:12.5px;padding:3px 4px;">${escapeHtml(
        kind === 'puzzle'
          ? tr('Hãy đi nước thứ 1 (của đối thủ) trên bàn cờ, sau đó đi nước giải của người chơi...', 'Play move #1 (opponent setup move) on the board, then the solver answer...')
          : tr('Kéo quân trên bàn cờ để ghi diễn biến / lời giải (hoặc để trống cho Stockfish tự tính).', 'Play moves on the board to record a solution line (or leave empty for Stockfish).'),
      )}</span>`;
    }
    return steps
      .map((st, idx) => {
        const active = viewIndex === idx + 1 ? 'active' : '';
        let roleClass = '';
        let roleTag = '';
        if (kind === 'puzzle') {
          if (idx % 2 === 0) {
            roleClass = 'role-opponent';
            roleTag = idx === 0 ? tr('Đề', 'Opp') : tr('Đáp', 'Opp');
          } else {
            roleClass = 'role-solver';
            roleTag = `${tr('Giải', 'Sol')} #${Math.floor(idx / 2) + 1}`;
          }
        }
        const moveNo = st.turn === 'white' ? `${st.moveNumber}.` : idx === 0 ? `${st.moveNumber}...` : '';
        return `
          <button type="button" class="move-chip ${roleClass} ${active}" data-jump-ply="${idx + 1}" title="${escapeHtml(st.uci)}">
            ${roleTag ? `<span class="move-chip-tag">${escapeHtml(roleTag)}</span>` : ''}
            <span>${escapeHtml(moveNo + localizeSan(st.san))}</span>
          </button>
        `;
      })
      .join('');
  }

  function syncFenAfterBoardEdit() {
    if (!ground || boardMode !== 'setup') return;
    const placement = ground.getFen() || EMPTY_BOARD_FEN;
    const parts = startFen.split(/\s+/);
    if (placement === parts[0]) return;
    const turn = parts[1] === 'b' ? 'black' : 'white';
    const inferredCastling = inferCastlingRights(placement);
    startFen = normalizeFen(placement, turn, inferredCastling, '-');
    // Revalidate recorded moves against updated setup
    if (recordedMoves.length > 0) {
      const rep = replayUciLine(startFen, recordedMoves, getLang());
      if (!rep.ok) {
        recordedMoves = [];
        viewIndex = 0;
      }
    }
    updateSetupReadoutOnly();
    emitChange();
  }

  function mountChessground() {
    destroyGround();
    const boardEl = rootEl?.querySelector('#studio-cg-board');
    if (!boardEl) return;

    if (boardMode === 'setup') {
      const boardPart = String(startFen || EMPTY_BOARD_FEN).split(/\s+/)[0];
      ground = Chessground(boardEl, {
        fen: boardPart,
        orientation,
        coordinates: true,
        trustAllEvents: true,
        viewOnly: false,
        selectable: { enabled: false },
        movable: {
          free: true,
          color: 'both',
          showDests: false,
        },
        draggable: {
          enabled: true,
          deleteOnDropOff: true,
          showGhost: true,
        },
        premovable: { enabled: false },
        predroppable: { enabled: false },
        events: {
          change: syncFenAfterBoardEdit,
        },
      });
    } else if (boardMode === 'record') {
      const dispFen = currentDisplayFen();
      const check = validatePositionFen(dispFen, getLang(), { allowEnd: true });
      const rep = getReplay();
      const curStep = viewIndex > 0 ? rep.steps[viewIndex - 1] : null;
      const lastMove = curStep ? [curStep.uci.slice(0, 2), curStep.uci.slice(2, 4)] : undefined;
      ground = Chessground(boardEl, {
        fen: dispFen,
        orientation,
        coordinates: true,
        trustAllEvents: true,
        turnColor: check.ok ? check.turn : 'white',
        check: check.ok && check.isCheck ? check.turn : false,
        lastMove,
        movable: {
          free: false,
          color: check.ok && !check.isEnd ? check.turn : undefined,
          dests: check.ok && !check.isEnd ? compat.chessgroundDests(check.position) : new Map(),
          showDests: true,
          events: {
            after: (orig, dest) => handleRecordMove(orig, dest),
          },
        },
        drawable: {
          enabled: true,
          autoShapes: buildHintShapes(),
        },
      });
    } else if (boardMode === 'test' && testState) {
      const check = validatePositionFen(testState.currentFen, getLang(), { allowEnd: true });
      const canPlay = testState.status === 'playing' && !testState.waitingOpponent && check.ok && !check.isEnd;
      ground = Chessground(boardEl, {
        fen: testState.currentFen,
        orientation,
        coordinates: true,
        trustAllEvents: true,
        turnColor: check.ok ? check.turn : 'white',
        check: check.ok && check.isCheck ? check.turn : false,
        lastMove: testState.lastMove,
        movable: {
          free: false,
          color: canPlay ? check.turn : undefined,
          dests: canPlay ? compat.chessgroundDests(check.position) : new Map(),
          showDests: true,
          events: {
            after: (orig, dest) => handleTestMove(orig, dest),
          },
        },
      });
    }
  }

  function updateSetupReadoutOnly() {
    if (!rootEl) return;
    const fenInput = rootEl.querySelector('#studio-fen-input');
    const epInput = rootEl.querySelector('#setup-ep-input');
    const fenStatus = rootEl.querySelector('#studio-fen-status');
    const parts = startFen.split(/\s+/);
    const flags = parseCastlingFlags(parts[2] || '-');
    if (fenInput && document.activeElement !== fenInput) fenInput.value = startFen;
    if (epInput && document.activeElement !== epInput) epInput.value = parts[3] || '-';
    ['K', 'Q', 'k', 'q'].forEach(flag => {
      const cb = rootEl.querySelector(`#castle-${flag}`);
      if (cb) cb.checked = Boolean(flags[flag]);
    });
    if (fenStatus) {
      const check = validatePositionFen(startFen, getLang());
      if (check.ok) {
        const turnText = check.turn === 'white' ? tr('Trắng đi trước', 'White to move') : tr('Đen đi trước', 'Black to move');
        fenStatus.className = 'fen-status ok';
        fenStatus.textContent = `${tr('Thế cờ hợp lệ', 'Valid position')} — ${turnText}${check.isCheck ? ` (${tr('Đang chiếu', 'In check')})` : ''}`;
      } else {
        fenStatus.className = 'fen-status err';
        fenStatus.textContent = check.error;
      }
    }
  }

  function bindSetupBoardInteractions() {
    const boardEl = rootEl.querySelector('#studio-cg-board');
    if (!boardEl || boardMode !== 'setup') return;

    // Palette piece drag-to-board OR click-to-select brush
    rootEl.querySelectorAll('.palette-btn').forEach(btn => {
      const color = btn.dataset.pieceColor;
      const role = btn.dataset.pieceRole;

      btn.addEventListener('mousedown', event => {
        if (event.button !== 0 || !ground) return;
        btn._wasSameActive = setupTool.mode === 'piece' && setupTool.color === color && setupTool.role === role;
        setupTool = { mode: 'piece', color, role };
        rootEl.querySelectorAll('.palette-btn').forEach(b => {
          b.classList.toggle('active', b === btn);
        });
        rootEl.querySelector('#btn-tool-move')?.classList.remove('active');
        rootEl.querySelector('#btn-tool-trash')?.classList.remove('active');
        rootEl.querySelector('.board-frame')?.classList.remove('trash-cursor');
        ground.state?.dom?.bounds?.clear?.();
        ground.dragNewPiece({ color, role }, event, true);
      });

      btn.addEventListener('click', () => {
        if (btn._wasSameActive) {
          setupTool = { mode: 'none' };
          render();
        }
        btn._wasSameActive = false;
      });
    });

    // Click square to stamp active piece or delete in trash mode (capture phase so Chessground does not hijack clicks)
    boardEl.addEventListener(
      'mousedown',
      event => {
        if (!ground) return;
        if (event.button === 2) {
          event.preventDefault();
          event.stopPropagation();
          ground.state?.dom?.bounds?.clear?.();
          const key = ground.getKeyAtDomPos([event.clientX, event.clientY]);
          if (key) {
            ground.setPieces(new Map([[key, undefined]]));
            syncFenAfterBoardEdit();
          }
          return;
        }
        if (event.button !== 0) return;
        if (setupTool.mode === 'none') return;
        event.preventDefault();
        event.stopPropagation();
        ground.state?.dom?.bounds?.clear?.();
        const key = ground.getKeyAtDomPos([event.clientX, event.clientY]);
        if (!key) return;
        if (setupTool.mode === 'trash') {
          ground.setPieces(new Map([[key, undefined]]));
        } else if (setupTool.mode === 'piece') {
          ground.setPieces(new Map([[key, { color: setupTool.color, role: setupTool.role }]]));
        }
        syncFenAfterBoardEdit();
      },
      true,
    );

    boardEl.addEventListener('contextmenu', e => e.preventDefault());
  }

  function render() {
    if (!rootEl) return;
    destroyGround();

    const parts = startFen.split(/\s+/);
    const activeTurn = parts[1] === 'b' ? 'black' : 'white';
    const castlingFlags = parseCastlingFlags(parts[2] || '-');
    const epVal = parts[3] || '-';
    const fenCheck = validatePositionFen(startFen, getLang());
    const topPieces = orientation === 'white' ? BLACK_PIECES : WHITE_PIECES;
    const bottomPieces = orientation === 'white' ? WHITE_PIECES : BLACK_PIECES;
    const rep = getReplay();

    rootEl.innerHTML = `
      <div class="panel-card" style="height:100%;">
        <div class="panel-header">
          <h2 class="panel-title">${escapeHtml(tr('Bàn cờ mô phỏng & Thiết lập', 'Interactive Board Studio'))}</h2>
          <div class="board-mode-switch" role="tablist">
            <button type="button" class="board-mode-btn ${boardMode === 'setup' ? 'active' : ''}" data-board-mode="setup">${escapeHtml(tr('1. Đặt thế cờ', '1. Setup'))}</button>
            <button type="button" class="board-mode-btn ${boardMode === 'record' ? 'active' : ''}" data-board-mode="record">${escapeHtml(tr('2. Ghi nước đi', '2. Record'))}</button>
            <button type="button" class="board-mode-btn ${boardMode === 'test' ? 'active' : ''}" data-board-mode="test">${escapeHtml(tr('3. Chơi thử', '3. Test'))}</button>
          </div>
        </div>
        <div class="panel-scroll">
          <div class="board-stage">
            ${renderPaletteHtml(topPieces, 'palette-top')}
            <div class="board-frame ${boardMode === 'setup' && setupTool.mode === 'trash' ? 'trash-cursor' : ''}">
              <div id="studio-cg-board" class="cg-wrap"></div>
            </div>
            ${renderPaletteHtml(bottomPieces, 'palette-bottom')}

            <div class="board-toolbar">
              ${
                boardMode === 'setup'
                  ? `
                    <button type="button" class="btn btn-xs btn-outline ${setupTool.mode === 'none' ? 'active' : ''}" id="btn-tool-move">${escapeHtml(tr('Di chuyển quân', 'Move Pieces'))}</button>
                    <button type="button" class="btn btn-xs btn-outline ${setupTool.mode === 'trash' ? 'active' : ''}" id="btn-tool-trash">${ICONS.trash} ${escapeHtml(tr('Xóa quân', 'Erase'))}</button>
                    <button type="button" class="btn btn-xs btn-outline" id="btn-preset-initial">${escapeHtml(tr('Bàn đầu', 'Start'))}</button>
                    <button type="button" class="btn btn-xs btn-outline" id="btn-preset-kings">${escapeHtml(tr('2 Vua', '2 Kings'))}</button>
                    <button type="button" class="btn btn-xs btn-outline" id="btn-preset-clear">${escapeHtml(tr('Xóa hết', 'Clear'))}</button>
                  `
                  : ''
              }
              <button type="button" class="btn btn-xs btn-outline" id="btn-board-flip">${ICONS.flip} ${escapeHtml(tr('Xoay bàn', 'Flip'))}</button>
              <button type="button" class="btn btn-xs btn-outline" id="btn-open-pgn">${ICONS.file} ${escapeHtml(tr('Nhập PGN', 'Import PGN'))}</button>
            </div>

            ${
              boardMode === 'setup'
                ? `
                  <div class="board-meta-box">
                    <div class="setup-controls-row">
                      <div class="turn-pills">
                        <button type="button" class="turn-pill ${activeTurn === 'white' ? 'active' : ''}" data-set-turn="white">${escapeHtml(tr('Trắng đi trước', 'White to move'))}</button>
                        <button type="button" class="turn-pill ${activeTurn === 'black' ? 'active' : ''}" data-set-turn="black">${escapeHtml(tr('Đen đi trước', 'Black to move'))}</button>
                      </div>
                      <div class="castling-row">
                        <span>${escapeHtml(tr('Nhập thành:', 'Castle:'))}</span>
                        <label><input type="checkbox" id="castle-K" ${castlingFlags.K ? 'checked' : ''} />K</label>
                        <label><input type="checkbox" id="castle-Q" ${castlingFlags.Q ? 'checked' : ''} />Q</label>
                        <label><input type="checkbox" id="castle-k" ${castlingFlags.k ? 'checked' : ''} />k</label>
                        <label><input type="checkbox" id="castle-q" ${castlingFlags.q ? 'checked' : ''} />q</label>
                        <span style="margin-left:4px;">EP:</span>
                        <input type="text" id="setup-ep-input" class="input mono" value="${escapeHtml(epVal)}" style="width:44px;padding:3px 6px;height:26px;" maxlength="2" />
                      </div>
                    </div>
                    <div class="fen-bar">
                      <input type="text" id="studio-fen-input" class="input mono" value="${escapeHtml(startFen)}" spellcheck="false" />
                      <button type="button" class="btn btn-sm btn-outline" id="btn-copy-fen" title="${escapeHtml(tr('Sao chép FEN', 'Copy FEN'))}">${ICONS.copy}</button>
                    </div>
                    <div id="studio-fen-status" class="fen-status ${fenCheck.ok ? 'ok' : 'err'}">
                      ${escapeHtml(
                        fenCheck.ok
                          ? `${tr('Thế cờ hợp lệ', 'Valid position')} — ${fenCheck.turn === 'white' ? tr('Trắng đi trước', 'White to move') : tr('Đen đi trước', 'Black to move')}`
                          : fenCheck.error,
                      )}
                    </div>
                  </div>
                `
                : ''
            }

            ${
              boardMode === 'record'
                ? `
                  <div class="record-box">
                    <div class="record-controls">
                      <button type="button" class="btn btn-xs btn-outline" id="btn-step-first" ${viewIndex === 0 ? 'disabled' : ''}>|&lt;</button>
                      <button type="button" class="btn btn-xs btn-outline" id="btn-step-prev" ${viewIndex === 0 ? 'disabled' : ''}>&lt;</button>
                      <button type="button" class="btn btn-xs btn-outline" id="btn-step-play" ${!recordedMoves.length ? 'disabled' : ''}>
                        ${playTimer ? ICONS.pause : ICONS.play} ${escapeHtml(playTimer ? tr('Dừng', 'Pause') : tr('Phát', 'Play'))}
                      </button>
                      <button type="button" class="btn btn-xs btn-outline" id="btn-step-next" ${viewIndex >= recordedMoves.length ? 'disabled' : ''}>&gt;</button>
                      <button type="button" class="btn btn-xs btn-outline" id="btn-step-last" ${viewIndex >= recordedMoves.length ? 'disabled' : ''}>&gt;|</button>
                      <button type="button" class="btn btn-xs btn-outline" id="btn-record-undo" ${!recordedMoves.length ? 'disabled' : ''}>${ICONS.undo} ${escapeHtml(tr('Đi lại', 'Undo'))}</button>
                      <button type="button" class="btn btn-xs btn-outline" id="btn-record-clear" ${!recordedMoves.length ? 'disabled' : ''}>${escapeHtml(tr('Xóa chuỗi', 'Clear Line'))}</button>
                      <button type="button" class="btn btn-xs btn-primary" id="btn-engine-hints" ${hintsLoading ? 'disabled' : ''} style="margin-left:auto;">
                        ${ICONS.spark} ${escapeHtml(hintsLoading ? tr('Đang tính...', 'Analyzing...') : tr('Gợi ý Stockfish', 'Stockfish Hints'))}
                      </button>
                    </div>
                    <div class="move-chips" id="studio-move-chips">${renderMoveChipsHtml(rep.steps)}</div>
                    ${
                      hintsError
                        ? `<div class="field-hint" style="color:var(--danger);margin-top:6px;">${escapeHtml(hintsError)}</div>`
                        : ''
                    }
                    ${
                      hintsList.length
                        ? `
                          <div class="hints-card">
                            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;">
                              <strong style="font-size:12px;">${escapeHtml(tr('Gợi ý Stockfish (bấm để ghi nước đi):', 'Stockfish Hints (click to play move):'))}</strong>
                              <label class="check-row" style="font-size:11.5px;">
                                <input type="checkbox" id="toggle-hint-arrows" ${showHintArrows ? 'checked' : ''} />
                                ${escapeHtml(tr('Mũi tên', 'Arrows'))}
                              </label>
                            </div>
                            ${hintsList
                              .slice(0, 4)
                              .map(
                                (h, idx) => `
                              <div class="hint-line" data-apply-hint="${idx}">
                                <span class="hint-score">${escapeHtml(formatHintEval(h))}</span>
                                <strong>${escapeHtml(h.san ? localizeSan(h.san) : h.uci)}</strong>
                                <span class="hint-pv">${escapeHtml(hintPvText(h))}</span>
                              </div>
                            `,
                              )
                              .join('')}
                          </div>
                        `
                        : ''
                    }
                  </div>
                `
                : ''
            }

            ${
              boardMode === 'test' && testState
                ? `
                  <div class="record-box">
                    <div class="banner banner-${testState.feedbackType}" style="margin-bottom:8px;">
                      ${escapeHtml(testState.feedback)}
                    </div>
                    <div style="display:flex;gap:8px;justify-content:space-between;align-items:center;">
                      <span class="field-hint" style="margin:0;">${escapeHtml(
                        tr('Kiểm tra trực tiếp trước khi đẩy lên kho web.', 'Verify interactively before pushing to web repository.'),
                      )}</span>
                      <button type="button" class="btn btn-xs btn-primary" id="btn-test-restart">${ICONS.refresh} ${escapeHtml(tr('Chơi lại', 'Restart'))}</button>
                    </div>
                  </div>
                `
                : ''
            }
          </div>
        </div>
      </div>
    `;

    // Bind mode tabs
    rootEl.querySelectorAll('[data-board-mode]').forEach(btn => {
      btn.addEventListener('click', () => switchBoardMode(btn.dataset.boardMode));
    });

    // Bind common toolbar
    rootEl.querySelector('#btn-board-flip')?.addEventListener('click', () => {
      orientation = orientation === 'white' ? 'black' : 'white';
      render();
    });

    rootEl.querySelector('#btn-open-pgn')?.addEventListener('click', () => {
      openPgnImportModal({
        studioKind: kind,
        onApply: payload => {
          onPgnImport?.(payload);
        },
      });
    });

    // Setup mode handlers
    if (boardMode === 'setup') {
      rootEl.querySelector('#btn-tool-move')?.addEventListener('click', () => {
        setupTool = { mode: 'none' };
        render();
      });
      rootEl.querySelector('#btn-tool-trash')?.addEventListener('click', () => {
        setupTool = setupTool.mode === 'trash' ? { mode: 'none' } : { mode: 'trash' };
        render();
      });
      rootEl.querySelector('#btn-preset-initial')?.addEventListener('click', () => {
        setupTool = { mode: 'none' };
        setPosition(INITIAL_FEN, [], { keepMode: true });
      });
      rootEl.querySelector('#btn-preset-kings')?.addEventListener('click', () => {
        setupTool = { mode: 'none' };
        setPosition(`${TWO_KINGS_BOARD_FEN} w - - 0 1`, [], { keepMode: true });
      });
      rootEl.querySelector('#btn-preset-clear')?.addEventListener('click', () => {
        setupTool = { mode: 'none' };
        startFen = `${EMPTY_BOARD_FEN} w - - 0 1`;
        recordedMoves = [];
        viewIndex = 0;
        render();
        emitChange();
      });

      rootEl.querySelectorAll('[data-set-turn]').forEach(btn => {
        btn.addEventListener('click', () => {
          const nextTurn = btn.dataset.setTurn === 'black' ? 'black' : 'white';
          const partsNow = startFen.split(/\s+/);
          startFen = normalizeFen(partsNow[0], nextTurn, partsNow[2] || '-', partsNow[3] || '-');
          if (recordedMoves.length && !replayUciLine(startFen, recordedMoves).ok) {
            recordedMoves = [];
            viewIndex = 0;
          }
          render();
          emitChange();
        });
      });

      const updateCastlingOrEp = () => {
        const flagsNow = {
          K: rootEl.querySelector('#castle-K')?.checked,
          Q: rootEl.querySelector('#castle-Q')?.checked,
          k: rootEl.querySelector('#castle-k')?.checked,
          q: rootEl.querySelector('#castle-q')?.checked,
        };
        const epRaw = (rootEl.querySelector('#setup-ep-input')?.value || '-').trim().toLowerCase();
        const epClean = /^[a-h][36]$/.test(epRaw) ? epRaw : '-';
        const partsNow = startFen.split(/\s+/);
        startFen = normalizeFen(partsNow[0], partsNow[1] === 'b' ? 'black' : 'white', buildCastlingString(flagsNow), epClean);
        updateSetupReadoutOnly();
        emitChange();
      };
      ['K', 'Q', 'k', 'q'].forEach(f => rootEl.querySelector(`#castle-${f}`)?.addEventListener('change', updateCastlingOrEp));
      rootEl.querySelector('#setup-ep-input')?.addEventListener('change', updateCastlingOrEp);

      rootEl.querySelector('#studio-fen-input')?.addEventListener('change', e => {
        const raw = e.target.value.trim();
        if (!raw) return;
        startFen = normalizeFen(raw) || raw;
        if (recordedMoves.length && !replayUciLine(startFen, recordedMoves).ok) {
          recordedMoves = [];
          viewIndex = 0;
        }
        render();
        emitChange();
      });

      rootEl.querySelector('#btn-copy-fen')?.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(startFen);
          showToast(tr('Đã sao chép mã FEN.', 'FEN copied to clipboard.'), 'success', 2000);
        } catch {}
      });
    }

    // Record mode handlers
    if (boardMode === 'record') {
      rootEl.querySelector('#btn-step-first')?.addEventListener('click', () => {
        stopPlayback();
        clearHints();
        viewIndex = 0;
        render();
      });
      rootEl.querySelector('#btn-step-prev')?.addEventListener('click', () => {
        stopPlayback();
        clearHints();
        viewIndex = Math.max(0, viewIndex - 1);
        render();
      });
      rootEl.querySelector('#btn-step-next')?.addEventListener('click', () => {
        stopPlayback();
        clearHints();
        viewIndex = Math.min(recordedMoves.length, viewIndex + 1);
        render();
      });
      rootEl.querySelector('#btn-step-last')?.addEventListener('click', () => {
        stopPlayback();
        clearHints();
        viewIndex = recordedMoves.length;
        render();
      });
      rootEl.querySelector('#btn-step-play')?.addEventListener('click', () => {
        if (playTimer) {
          stopPlayback();
          render();
          return;
        }
        if (viewIndex >= recordedMoves.length) viewIndex = 0;
        render();
        playTimer = setInterval(() => {
          if (viewIndex >= recordedMoves.length) {
            stopPlayback();
            render();
            return;
          }
          viewIndex += 1;
          render();
        }, 700);
      });
      rootEl.querySelector('#btn-record-undo')?.addEventListener('click', () => {
        stopPlayback();
        clearHints();
        if (!recordedMoves.length) return;
        recordedMoves = recordedMoves.slice(0, -1);
        viewIndex = Math.min(viewIndex, recordedMoves.length);
        render();
        emitChange();
      });
      rootEl.querySelector('#btn-record-clear')?.addEventListener('click', () => {
        stopPlayback();
        clearHints();
        recordedMoves = [];
        viewIndex = 0;
        render();
        emitChange();
      });
      rootEl.querySelector('#btn-engine-hints')?.addEventListener('click', fetchHints);
      rootEl.querySelectorAll('[data-jump-ply]').forEach(btn => {
        btn.addEventListener('click', () => {
          stopPlayback();
          clearHints();
          viewIndex = Number(btn.dataset.jumpPly) || 0;
          render();
        });
      });
      rootEl.querySelector('#toggle-hint-arrows')?.addEventListener('change', e => {
        showHintArrows = Boolean(e.target.checked);
        render();
      });
      rootEl.querySelectorAll('[data-apply-hint]').forEach(row => {
        row.addEventListener('click', () => {
          const hint = hintsList[Number(row.dataset.applyHint)];
          if (!hint?.uci) return;
          const curFen = currentDisplayFen();
          const check = validatePositionFen(curFen, getLang());
          if (!check.ok) return;
          const move = parseUci(hint.uci);
          if (!move || !check.position.isLegal(move)) return;
          const normalized = normalizeMoveUci(check.position, move);
          clearHints();
          recordedMoves = [...recordedMoves.slice(0, viewIndex), normalized];
          viewIndex = recordedMoves.length;
          render();
          emitChange();
        });
      });
    }

    if (boardMode === 'test') {
      rootEl.querySelector('#btn-test-restart')?.addEventListener('click', () => {
        initTestMode();
        render();
      });
    }

    mountChessground();
    if (boardMode === 'setup') bindSetupBoardInteractions();
  }

  return {
    mount(el) {
      rootEl = el;
      render();
    },
    unmount() {
      stopPlayback();
      clearHints();
      destroyGround();
      rootEl = null;
    },
    setKind(nextKind) {
      kind = nextKind === 'puzzle' ? 'puzzle' : 'exercise';
      if (boardMode === 'test') initTestMode();
      render();
    },
    setPosition,
    setRecordedMoves,
    switchBoardMode,
    getState() {
      return {
        startFen,
        recordedMoves: [...recordedMoves],
        viewIndex,
        boardMode,
        orientation,
      };
    },
    refresh() {
      render();
    },
  };
}

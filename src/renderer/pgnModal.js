/**
 * PGN Import Modal: paste PGN, open a .pgn file or a ChessBase database (.cbh) from disk,
 * step through moves, and extract a position (+ continuation) into Exercise or Puzzle Studio.
 */
import { parsePgnGames, suggestPuzzleThemes } from '../shared/chessLogic.mjs';
import { getLang, localizeSan, tr } from '../shared/i18n.mjs';
import { pickChessBaseDatabase } from './chessBasePicker.js';
import { escapeHtml, openModal, renderMiniBoardHtml, showToast } from './uiUtils.js';

export function openPgnImportModal({ studioKind = 'exercise', onApply }) {
  let games = [];
  let selectedGameIdx = 0;
  let selectedPly = 0; // 0 = startFen, k = after step k-1
  let takePlies = studioKind === 'puzzle' ? 4 : 4;

  openModal({
    title: tr('Nhập thế cờ / ván đấu từ PGN hoặc ChessBase', 'Import Position / Game from PGN or ChessBase'),
    width: 760,
    bodyHtml: `
      <div class="field-group">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;gap:8px;flex-wrap:wrap;">
          <label class="field-label" style="margin:0;" for="pgn-textarea">${tr('Dán PGN, mở file .pgn hoặc database ChessBase (.cbh):', 'Paste PGN, open a .pgn file or a ChessBase database (.cbh):')}</label>
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            <button type="button" class="btn btn-sm btn-outline" id="pgn-open-file">${tr('Mở file .pgn', 'Open .pgn file')}</button>
            <button type="button" class="btn btn-sm btn-outline" id="pgn-open-cbh">${tr('Mở ChessBase (.cbh)', 'Open ChessBase (.cbh)')}</button>
            <button type="button" class="btn btn-sm btn-primary" id="pgn-parse-btn">${tr('Phân tích PGN', 'Parse PGN')}</button>
          </div>
        </div>
        <textarea id="pgn-textarea" class="textarea mono" rows="4" placeholder="[Event &quot;...&quot;]&#10;1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 ..."></textarea>
        <div id="cbh-bar" class="cbh-bar" style="display:none;">
          <span id="cbh-info" class="field-hint" style="margin:0;"></span>
          <label class="field-hint" style="margin:0;display:flex;align-items:center;gap:6px;">${tr('Bảng mã chữ:', 'Text encoding:')}
            <select id="cbh-encoding" class="select" style="width:auto;height:28px;padding:2px 6px;">
              <option value="windows-1252">Windows-1252 (${tr('mặc định', 'default')})</option>
              <option value="windows-1258">Windows-1258 (${tr('Tiếng Việt', 'Vietnamese')})</option>
              <option value="utf-8">UTF-8</option>
            </select>
          </label>
          <button type="button" class="btn btn-xs btn-outline" id="cbh-more" style="display:none;"></button>
        </div>
      </div>
      <div id="pgn-error" class="banner banner-danger" style="display:none;"></div>
      <div id="pgn-warning" class="banner banner-warning" style="display:none;"></div>
      <div id="pgn-preview-area" style="display:none;">
        <div class="field-row" style="margin-bottom:8px;">
          <div>
            <label class="field-label" for="pgn-game-select">${tr('Chọn ván đấu:', 'Select game:')}</label>
            <select id="pgn-game-select" class="select"></select>
          </div>
          <div style="max-width:190px;">
            <label class="field-label" for="pgn-take-plies">${tr('Số nửa nước lấy kèm:', 'Plies to extract:')}</label>
            <input type="number" id="pgn-take-plies" class="input" min="1" max="40" value="${takePlies}" />
          </div>
        </div>
        <div class="pgn-layout">
          <div>
            <div class="pgn-board-wrap" id="pgn-board-wrap"></div>
            <div style="display:flex;justify-content:center;gap:6px;margin-top:8px;">
              <button type="button" class="btn btn-xs btn-outline" id="pgn-first">|&lt;</button>
              <button type="button" class="btn btn-xs btn-outline" id="pgn-prev">&lt;</button>
              <button type="button" class="btn btn-xs btn-outline" id="pgn-next">&gt;</button>
              <button type="button" class="btn btn-xs btn-outline" id="pgn-last">&gt;|</button>
            </div>
            <div id="pgn-ply-info" class="field-hint" style="text-align:center;margin-top:6px;"></div>
          </div>
          <div style="display:flex;flex-direction:column;gap:8px;min-width:0;">
            <div class="pgn-moves-box" id="pgn-moves-box"></div>
            <div class="field-hint" id="pgn-extract-hint"></div>
            <div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:auto;">
              <button type="button" class="btn btn-sm btn-outline" id="pgn-use-fen-only">${tr('Chỉ lấy thế cờ hiện tại', 'Use current FEN only')}</button>
              <button type="button" class="btn btn-sm btn-primary" id="pgn-use-exercise">${tr('Nạp vào Bài tập (+ diễn biến)', 'Load as Exercise (+ line)')}</button>
              <button type="button" class="btn btn-sm btn-success" id="pgn-use-puzzle">${tr('Nạp vào Thử thách (từ nước đối thủ vừa đi)', 'Load as Challenge (from last move)')}</button>
            </div>
          </div>
        </div>
      </div>
    `,
    onMount: (body, close) => {
      const textarea = body.querySelector('#pgn-textarea');
      const errorEl = body.querySelector('#pgn-error');
      const warningEl = body.querySelector('#pgn-warning');
      const previewArea = body.querySelector('#pgn-preview-area');
      const gameSelect = body.querySelector('#pgn-game-select');
      const takePliesInput = body.querySelector('#pgn-take-plies');
      const boardWrap = body.querySelector('#pgn-board-wrap');
      const movesBox = body.querySelector('#pgn-moves-box');
      const plyInfo = body.querySelector('#pgn-ply-info');
      const extractHint = body.querySelector('#pgn-extract-hint');
      const puzzleBtn = body.querySelector('#pgn-use-puzzle');

      const currentGame = () => games[selectedGameIdx] || null;

      function currentFen() {
        const g = currentGame();
        if (!g) return '';
        if (selectedPly <= 0) return g.startFen;
        return g.steps[selectedPly - 1]?.fenAfter || g.startFen;
      }

      function renderGameState() {
        const g = currentGame();
        if (!g) return;
        if (g.warning) {
          warningEl.textContent = g.warning;
          warningEl.style.display = 'block';
        } else {
          warningEl.style.display = 'none';
        }
        const fenNow = currentFen();
        boardWrap.innerHTML = renderMiniBoardHtml(fenNow, { orientation: 'white' });
        plyInfo.textContent =
          selectedPly === 0
            ? tr('Vị trí ban đầu (0 nước)', 'Starting position (ply 0)')
            : tr(`Sau nước #${selectedPly}: ${localizeSan(g.steps[selectedPly - 1].san)}`, `After ply #${selectedPly}: ${localizeSan(g.steps[selectedPly - 1].san)}`);

        movesBox.innerHTML = g.steps
          .map((st, idx) => {
            const num = st.turn === 'white' ? `${st.moveNumber}. ` : idx === 0 ? `${st.moveNumber}... ` : '';
            return `<button type="button" class="move-chip ${selectedPly === idx + 1 ? 'active' : ''}" data-pgn-ply="${idx + 1}">${escapeHtml(num + localizeSan(st.san))}</button>`;
          })
          .join('');
        movesBox.querySelectorAll('[data-pgn-ply]').forEach(btn => {
          btn.addEventListener('click', () => {
            selectedPly = Number(btn.dataset.pgnPly);
            renderGameState();
          });
        });

        const canPuzzle = selectedPly >= 1 && selectedPly < g.steps.length;
        puzzleBtn.disabled = !canPuzzle;
        extractHint.textContent = canPuzzle
          ? tr(
              `Thử thách: lấy thế cờ trước "${localizeSan(g.steps[selectedPly - 1].san)}" (nước đối thủ mở đề), tiếp theo là lời giải của người chơi.`,
              `Challenge: takes FEN before "${localizeSan(g.steps[selectedPly - 1].san)}" (opponent's setup move), followed by solver's winning moves.`,
            )
          : tr(
              'Để nạp thành Thử thách, hãy bấm chọn một nước đi (làm nước mở đề của đối thủ) mà phía sau còn ít nhất 1 nước giải.',
              'To load as a Challenge, select a move (as the opponent setup move) with at least 1 reply after it.',
            );
      }

      function parseCurrentText() {
        errorEl.style.display = 'none';
        warningEl.style.display = 'none';
        const res = parsePgnGames(textarea.value, getLang());
        if (!res.ok) {
          previewArea.style.display = 'none';
          errorEl.textContent = res.error;
          errorEl.style.display = 'block';
          return;
        }
        games = res.games;
        selectedGameIdx = 0;
        selectedPly = Math.min(1, games[0].steps.length);
        gameSelect.innerHTML = games
          .map((g, idx) => `<option value="${idx}">${escapeHtml(`${idx + 1}. ${g.title} (${g.steps.length} plies)`)}</option>`)
          .join('');
        previewArea.style.display = 'block';
        renderGameState();
      }

      body.querySelector('#pgn-open-file').addEventListener('click', async () => {
        const res = await window.hdcStudio.openTextFile({
          title: tr('Mở file PGN', 'Open PGN file'),
          filters: [
            { name: 'PGN Files', extensions: ['pgn', 'txt'] },
            { name: 'All Files', extensions: ['*'] },
          ],
        });
        if (!res.ok) {
          showToast(res.error, 'danger');
          return;
        }
        if (res.canceled) return;
        textarea.value = res.content;
        parseCurrentText();
      });

      // ChessBase: the main process decodes the database into PGN (5000 games per page)
      const cbhBar = body.querySelector('#cbh-bar');
      const cbhInfo = body.querySelector('#cbh-info');
      const cbhEncoding = body.querySelector('#cbh-encoding');
      const cbhMore = body.querySelector('#cbh-more');
      let cbhStart = 1;
      let cbhBusy = false;
      async function loadChessBase({ reuse = false, start = 1 } = {}) {
        if (cbhBusy) return;
        // a new database: pick it from the ones found on the computer (or browse for one)
        let filePath = '';
        if (!reuse) {
          const chosen = await pickChessBaseDatabase();
          if (!chosen) return;
          filePath = chosen.path || '';
        }
        cbhBusy = true;
        cbhInfo.textContent = tr('Đang đọc database ChessBase...', 'Reading ChessBase database...');
        const res = await window.hdcStudio.openChessBase({
          title: tr('Mở database ChessBase (.cbh)', 'Open ChessBase database (.cbh)'),
          filePath,
          reuse,
          start,
          encoding: cbhEncoding.value,
          lang: getLang(),
        });
        cbhBusy = false;
        if (!res.ok) {
          cbhInfo.textContent = '';
          showToast(res.error, 'danger', 6000);
          return;
        }
        if (res.canceled) {
          if (!reuse) cbhInfo.textContent = '';
          return;
        }
        cbhStart = start;
        cbhBar.style.display = 'flex';
        const end = res.nextStart ? res.nextStart - 1 : res.total;
        cbhInfo.textContent = tr(
          `${res.fileName}: ${res.count} ván (mục ${start}–${end} / ${res.total})${res.skipped.length ? `, bỏ qua ${res.skipped.length} ván không đọc được` : ''}.`,
          `${res.fileName}: ${res.count} games (records ${start}–${end} / ${res.total})${res.skipped.length ? `, ${res.skipped.length} unreadable games skipped` : ''}.`,
        );
        cbhMore.style.display = res.nextStart ? '' : 'none';
        cbhMore.textContent = tr(`Đọc tiếp từ ván ${res.nextStart}`, `Read on from game ${res.nextStart}`);
        cbhMore.dataset.next = String(res.nextStart || '');
        if (!res.count) {
          showToast(tr('Database không có ván cờ nào đọc được.', 'No readable games in this database.'), 'warning');
          return;
        }
        textarea.value = res.pgn;
        parseCurrentText();
      }
      body.querySelector('#pgn-open-cbh').addEventListener('click', () => loadChessBase());
      cbhEncoding.addEventListener('change', () => loadChessBase({ reuse: true, start: cbhStart }));
      cbhMore.addEventListener('click', () => loadChessBase({ reuse: true, start: Number(cbhMore.dataset.next) || 1 }));

      body.querySelector('#pgn-parse-btn').addEventListener('click', parseCurrentText);
      gameSelect.addEventListener('change', () => {
        selectedGameIdx = Number(gameSelect.value) || 0;
        selectedPly = 0;
        renderGameState();
      });
      takePliesInput.addEventListener('input', () => {
        takePlies = Math.max(1, Math.min(40, Number(takePliesInput.value) || 4));
      });
      body.querySelector('#pgn-first').addEventListener('click', () => {
        selectedPly = 0;
        renderGameState();
      });
      body.querySelector('#pgn-prev').addEventListener('click', () => {
        selectedPly = Math.max(0, selectedPly - 1);
        renderGameState();
      });
      body.querySelector('#pgn-next').addEventListener('click', () => {
        const g = currentGame();
        if (!g) return;
        selectedPly = Math.min(g.steps.length, selectedPly + 1);
        renderGameState();
      });
      body.querySelector('#pgn-last').addEventListener('click', () => {
        const g = currentGame();
        if (!g) return;
        selectedPly = g.steps.length;
        renderGameState();
      });

      body.querySelector('#pgn-use-fen-only').addEventListener('click', () => {
        const g = currentGame();
        if (!g) return;
        close();
        onApply?.({ kind: studioKind, fen: currentFen(), moves: [], title: g.title });
      });

      body.querySelector('#pgn-use-exercise').addEventListener('click', () => {
        const g = currentGame();
        if (!g) return;
        const n = Math.max(1, Math.min(40, Number(takePliesInput.value) || 4));
        const fen = currentFen();
        const moves = g.steps.slice(selectedPly, selectedPly + n).map(s => s.uci);
        close();
        onApply?.({ kind: 'exercise', fen, moves, title: g.title });
      });

      body.querySelector('#pgn-use-puzzle').addEventListener('click', () => {
        const g = currentGame();
        if (!g || selectedPly < 1 || selectedPly >= g.steps.length) return;
        const n = Math.max(2, Math.min(40, Number(takePliesInput.value) || 4));
        const startStep = g.steps[selectedPly - 1];
        const fen = startStep.fenBefore;
        const moves = g.steps.slice(selectedPly - 1, selectedPly - 1 + n).map(s => s.uci);
        const themes = suggestPuzzleThemes(fen, moves);
        close();
        onApply?.({ kind: 'puzzle', fen, moves, themes, title: g.title });
      });
    },
  });
}

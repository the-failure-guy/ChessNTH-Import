/**
 * Shared DOM helpers, SVG icons, mini-board renderer, toast & modal utilities.
 */
import { Chess, fen as fenLib, parseUci } from '../../vendor/chessops.js';
import { tr } from '../shared/i18n.mjs';

const PIECE_CODE = { pawn: 'P', knight: 'N', bishop: 'B', rook: 'R', queen: 'Q', king: 'K' };

export function escapeHtml(raw) {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export const ICONS = {
  folder: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>',
  folderPlus: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/><line x1="12" y1="11" x2="12" y2="17"/><line x1="9" y1="14" x2="15" y2="14"/></svg>',
  upload: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>',
  flip: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="17 1 21 5 17 9"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><polyline points="7 23 3 19 7 15"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/></svg>',
  trash: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/></svg>',
  undo: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 14 4 9 9 4"/><path d="M20 20v-7a4 4 0 0 0-4-4H4"/></svg>',
  play: '<svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4"/></svg>',
  pause: '<svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/></svg>',
  spark: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>',
  refresh: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg>',
  edit: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>',
  copy: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>',
  check: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>',
  shield: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>',
  logout: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg>',
  file: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>',
  download: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>',
  gitCommit: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><line x1="1.05" y1="12" x2="7" y2="12"/><line x1="17.01" y1="12" x2="22.96" y2="12"/></svg>',
};

export function renderMiniBoardHtml(fenStr, { afterFirstMove = '', orientation = '' } = {}) {
  try {
    const parsed = fenLib.parseFen(String(fenStr || '').trim());
    if (parsed.isErr) return '<span class="mini-board mini-board-empty" aria-hidden="true"></span>';
    const setup = parsed.value;
    let board = setup.board;
    let turn = setup.turn || 'white';
    const posRes = Chess.fromSetup(setup);
    if (posRes.isOk) {
      const pos = posRes.value;
      if (afterFirstMove) {
        const first = parseUci(String(afterFirstMove).trim().toLowerCase());
        if (first && pos.isLegal(first)) pos.play(first);
      }
      board = pos.board;
      turn = pos.turn || turn;
    }
    const color = orientation || turn || 'white';
    const pieces = [];
    for (const [square, piece] of board) {
      const file = square & 7;
      const rank = square >> 3;
      const x = color === 'white' ? file : 7 - file;
      const y = color === 'white' ? 7 - rank : rank;
      const code = `${piece.color === 'white' ? 'w' : 'b'}${PIECE_CODE[piece.role]}`;
      pieces.push(
        `<img src="../../assets/pieces/cburnett/${code}.svg" alt="" style="left:${x * 12.5}%;top:${y * 12.5}%" draggable="false" />`,
      );
    }
    return `<span class="mini-board" aria-hidden="true">${pieces.join('')}</span>`;
  } catch {
    return '<span class="mini-board mini-board-empty" aria-hidden="true"></span>';
  }
}

export function buildFolderOptions(folders, parentId = '', depth = 0, out = []) {
  const children = (folders || [])
    .filter(f => f.section === 'exercises' && (f.parentId || '') === parentId)
    .sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'vi', { numeric: true, sensitivity: 'base' }));
  for (const folder of children) {
    out.push({ id: folder.id, name: folder.name, depth, label: `${'— '.repeat(depth)}${folder.name}` });
    buildFolderOptions(folders, folder.id, depth + 1, out);
  }
  return out;
}

export function getFolderPathLabel(folders, folderId) {
  if (!folderId) return tr('Thư mục gốc (Kho bài tập)', 'Root (Exercise Library)');
  const byId = new Map((folders || []).map(f => [f.id, f]));
  const chain = [];
  let cur = byId.get(folderId);
  while (cur && chain.length < 20) {
    chain.unshift(cur.name);
    cur = cur.parentId ? byId.get(cur.parentId) : null;
  }
  return chain.join(' / ') || tr('Thư mục gốc', 'Root');
}

/**
 * The library badge for a board exercise's goal and result: "Chiếu hết", "3 nước", "Hòa", "Hòa · 3 nước".
 */
export function exerciseGoalBadge(ex) {
  const n = Number(ex?.maxMoves) || 0;
  const moves = n ? tr(`${n} nước`, `${n} moves`) : '';
  if (ex?.result === 'draw') return { text: moves ? `${tr('Hòa', 'Draw')} · ${moves}` : tr('Hòa', 'Draw'), cls: 'draw' };
  return n ? { text: moves, cls: 'limit' } : { text: tr('Chiếu hết', 'Checkmate'), cls: 'mate' };
}

export function showToast(message, type = 'info', durationMs = 3600) {
  const host = document.getElementById('toast-container');
  if (!host) return;
  const el = document.createElement('div');
  el.className = `toast toast-${type}`;
  el.textContent = String(message || '');
  host.appendChild(el);
  requestAnimationFrame(() => el.classList.add('is-visible'));
  setTimeout(() => {
    el.classList.remove('is-visible');
    setTimeout(() => el.remove(), 220);
  }, durationMs);
}

export function openModal({ title, bodyHtml, width = 560, onMount, onClose }) {
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay.innerHTML = `
    <div class="modal-dialog" style="max-width:${width}px;" role="dialog" aria-modal="true">
      <div class="modal-header">
        <h3 class="modal-title">${escapeHtml(title)}</h3>
        <button type="button" class="btn-icon modal-close" aria-label="${escapeHtml(tr('Đóng', 'Close'))}">&times;</button>
      </div>
      <div class="modal-body">${bodyHtml}</div>
    </div>
  `;
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    document.removeEventListener('keydown', onKey);
    overlay.remove();
    if (typeof onClose === 'function') onClose();
  };
  const onKey = e => {
    if (e.key === 'Escape') close();
  };
  overlay.querySelector('.modal-close').addEventListener('click', close);
  overlay.addEventListener('click', e => {
    if (e.target === overlay) close();
  });
  document.addEventListener('keydown', onKey);
  document.body.appendChild(overlay);
  if (typeof onMount === 'function') {
    onMount(overlay.querySelector('.modal-body'), close);
  }
  return close;
}

export function promptInputModal({ title, label, placeholder = '', defaultValue = '', confirmLabel }) {
  return new Promise(resolve => {
    let resolved = false;
    const settle = val => {
      if (resolved) return;
      resolved = true;
      resolve(val);
    };
    openModal({
      title,
      width: 440,
      bodyHtml: `
        <form id="modal-prompt-form">
          <div class="field-group">
            <label class="field-label" for="modal-prompt-input">${escapeHtml(label)}</label>
            <input type="text" id="modal-prompt-input" class="input" value="${escapeHtml(defaultValue)}" placeholder="${escapeHtml(placeholder)}" autocomplete="off" required />
          </div>
          <div class="modal-actions">
            <button type="button" class="btn btn-outline" id="modal-prompt-cancel">${escapeHtml(tr('Hủy', 'Cancel'))}</button>
            <button type="submit" class="btn btn-primary">${escapeHtml(confirmLabel || tr('Xác nhận', 'Confirm'))}</button>
          </div>
        </form>
      `,
      onClose: () => settle(null),
      onMount: (body, close) => {
        const input = body.querySelector('#modal-prompt-input');
        const done = val => {
          settle(val);
          close();
        };
        body.querySelector('#modal-prompt-cancel').addEventListener('click', () => done(null));
        body.querySelector('#modal-prompt-form').addEventListener('submit', e => {
          e.preventDefault();
          const val = input.value.trim();
          if (!val) return;
          done(val);
        });
        input.focus();
        input.select();
      },
    });
  });
}

export function confirmModal({ title, message, confirmLabel, danger = false }) {
  return new Promise(resolve => {
    let resolved = false;
    const settle = val => {
      if (resolved) return;
      resolved = true;
      resolve(val);
    };
    openModal({
      title,
      width: 440,
      bodyHtml: `
        <p class="modal-message">${escapeHtml(message)}</p>
        <div class="modal-actions">
          <button type="button" class="btn btn-outline" id="modal-confirm-cancel">${escapeHtml(tr('Hủy', 'Cancel'))}</button>
          <button type="button" class="btn ${danger ? 'btn-danger' : 'btn-primary'}" id="modal-confirm-ok">${escapeHtml(confirmLabel || tr('Xác nhận', 'Confirm'))}</button>
        </div>
      `,
      onClose: () => settle(false),
      onMount: (body, close) => {
        const done = val => {
          settle(val);
          close();
        };
        body.querySelector('#modal-confirm-cancel').addEventListener('click', () => done(false));
        body.querySelector('#modal-confirm-ok').addEventListener('click', () => done(true));
      },
    });
  });
}

export function promptPromotionModal(color = 'white') {
  return new Promise(resolve => {
    let resolved = false;
    const settle = val => {
      if (resolved) return;
      resolved = true;
      resolve(val);
    };
    const prefix = color === 'black' ? 'b' : 'w';
    const choices = [
      { role: 'queen', code: `${prefix}Q`, label: tr('Hậu', 'Queen') },
      { role: 'rook', code: `${prefix}R`, label: tr('Xe', 'Rook') },
      { role: 'bishop', code: `${prefix}B`, label: tr('Tượng', 'Bishop') },
      { role: 'knight', code: `${prefix}N`, label: tr('Mã', 'Knight') },
    ];
    openModal({
      title: tr('Chọn quân phong cấp', 'Choose Promotion Piece'),
      width: 360,
      bodyHtml: `
        <div class="promo-grid">
          ${choices
            .map(
              c => `
            <button type="button" class="promo-btn" data-promo="${c.role}">
              <img src="../../assets/pieces/cburnett/${c.code}.svg" alt="${escapeHtml(c.label)}" />
              <span>${escapeHtml(c.label)}</span>
            </button>
          `,
            )
            .join('')}
        </div>
      `,
      onClose: () => settle(null),
      onMount: (body, close) => {
        body.querySelectorAll('[data-promo]').forEach(btn => {
          btn.addEventListener('click', () => {
            settle(btn.dataset.promo);
            close();
          });
        });
      },
    });
  });
}

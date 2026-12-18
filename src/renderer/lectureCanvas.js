/**
 * Draws and records a lecture video (src/shared/lectureScript.mjs planVideo) on a canvas, in the look
 * of the HuuDuyChess lesson videos: navy header with an orange line, the board on the left, a white
 * panel of points on the right, subtitles at the bottom, and the logo, title and goodbye scenes.
 * Recording plays the video in real time into a MediaRecorder (canvas frames + the speech).
 */
import { INITIAL_FEN } from '../shared/chessLogic.mjs';
import { MOTTO, lessonHeading } from '../shared/lectureScript.mjs';

export const W = 1920;
export const H = 1080;
export const FPS = 30;

const FONT = '"Segoe UI", "Noto Sans", "Helvetica Neue", Arial, sans-serif';
const NAVY = '#1b3a6b';
const ORANGE = '#e2711d';
const BG = '#f3f5fa';
const TEXT = '#222a3a';
const GREEN = '#2e9d4f';
const RED = '#d63a3a';
const LIGHT_SQ = '#eef1f7';
const DARK_SQ = '#7d93c2';
const FRAME = '#2e3b55';
const MARK = { orange: '#f08c28', green: '#1f9d4c', red: '#d93636', blue: '#2f6fd6', yellow: '#f2b705' };
const HL_ALPHA = { orange: 0.6, green: 0.5, red: 0.5, blue: 0.4, yellow: 0.55 };

const HEADER_H = 64;
const SQ = 96;
const MARGIN = 28;
const BOARD_PX = SQ * 8 + MARGIN * 2; // 824
const BOARD_POS = [82, 84];
const SPLIT_PANEL = [938, 84, 1850, 908];
const FULL_PANEL = [150, 100, 1770, 908];
const FADE = 0.35;
const MOVE_ANIM = 0.45;

const PIECE_CODE = { k: 'K', q: 'Q', r: 'R', b: 'B', n: 'N', p: 'P' };

const clamp01 = p => Math.max(0, Math.min(1, p));
const easeOut = p => 1 - (1 - clamp01(p)) ** 3;
const easeInOut = p => {
  const x = clamp01(p);
  return x < 0.5 ? 4 * x ** 3 : 1 - (-2 * x + 2) ** 3 / 2;
};
const easeBack = p => {
  const x = clamp01(p);
  const c1 = 1.70158;
  return 1 + (c1 + 1) * (x - 1) ** 3 + c1 * (x - 1) ** 2;
};
const font = (size, bold = false) => `${bold ? '700' : '400'} ${size}px ${FONT}`;

/* ------------------------------------------------------------------ assets */

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Không tải được ${src}`));
    img.src = src;
  });
}

/** The cburnett pieces and the logo, from the app's assets. */
export async function loadLectureAssets() {
  const pieces = {};
  await Promise.all(
    ['w', 'b'].flatMap(c =>
      Object.values(PIECE_CODE).map(async p => {
        pieces[`${c}${p}`] = await loadImage(`../../assets/pieces/cburnett/${c}${p}.svg`);
      }),
    ),
  );
  // the club logo of the lesson videos, else the app icon
  let logo = null;
  for (const src of ['../../assets/lecture-logo.png', '../../assets/icon.png']) {
    try {
      logo = await loadImage(src);
      break;
    } catch {}
  }
  return { pieces, logo };
}

const pieceCache = new Map();
/** A piece drawn once at a size (SVG drawn every frame is slow). */
function pieceBitmap(assets, code, size) {
  const key = `${code}@${size}`;
  if (!pieceCache.has(key)) {
    const c = document.createElement('canvas');
    c.width = c.height = size;
    c.getContext('2d').drawImage(assets.pieces[code], 0, 0, size, size);
    pieceCache.set(key, c);
  }
  return pieceCache.get(key);
}

/* -------------------------------------------------------------- the board */

function boardFromFen(fenStr) {
  const board = new Map();
  const rows = String(fenStr || INITIAL_FEN).split(' ')[0].split('/');
  rows.forEach((row, r) => {
    let f = 0;
    for (const ch of row) {
      if (/\d/.test(ch)) f += Number(ch);
      else {
        board.set(`${'abcdefgh'[f]}${8 - r}`, `${ch === ch.toUpperCase() ? 'w' : 'b'}${PIECE_CODE[ch.toLowerCase()]}`);
        f += 1;
      }
    }
  });
  return board;
}

/** Plays a move on the board map: castling moves the rook too, en passant takes the pawn. */
function applyMove(board, uci) {
  const from = uci.slice(0, 2);
  const to = uci.slice(2, 4);
  const piece = board.get(from);
  if (!piece) return null;
  const extra = [];
  let captured = board.get(to) || null;
  let capturedAt = to;
  if (piece[1] === 'K' && Math.abs(from.charCodeAt(0) - to.charCodeAt(0)) === 2) {
    const rank = from[1];
    const [rf, rt] = to[0] === 'g' ? [`h${rank}`, `f${rank}`] : [`a${rank}`, `d${rank}`];
    const rook = board.get(rf);
    if (rook) {
      board.delete(rf);
      board.set(rt, rook);
      extra.push({ piece: rook, from: rf, to: rt });
    }
  }
  if (piece[1] === 'P' && from[0] !== to[0] && !captured) {
    capturedAt = `${to[0]}${from[1]}`;
    captured = board.get(capturedAt) || null;
    if (captured) board.delete(capturedAt);
  }
  board.delete(from);
  const promo = uci[4];
  board.set(to, promo ? `${piece[0]}${promo.toUpperCase() === 'N' ? 'N' : promo.toUpperCase()}` : piece);
  return { piece: board.get(to), from, to, captured, capturedAt, extra };
}

function squareXY(sq, size, flip = false) {
  const s = size / 8;
  let f = sq.charCodeAt(0) - 97;
  let r = Number(sq[1]) - 1;
  if (flip) {
    f = 7 - f;
    r = 7 - r;
  }
  return [f * s, (7 - r) * s];
}

function drawBoardBase(ctx, x, y, size, withCoords = true) {
  const margin = (size * MARGIN) / BOARD_PX;
  const inner = size - margin * 2;
  const s = inner / 8;
  ctx.fillStyle = FRAME;
  roundRect(ctx, x, y, size, size, size * 0.017);
  ctx.fill();
  for (let r = 0; r < 8; r++) {
    for (let f = 0; f < 8; f++) {
      ctx.fillStyle = (r + f) % 2 === 0 ? LIGHT_SQ : DARK_SQ;
      ctx.fillRect(x + margin + f * s, y + margin + r * s, s, s);
    }
  }
  if (withCoords) {
    ctx.fillStyle = '#c9d3ea';
    ctx.font = font(Math.round(size * 0.024), true);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let i = 0; i < 8; i++) {
      ctx.fillText('abcdefgh'[i], x + margin + i * s + s / 2, y + size - margin / 2);
      ctx.fillText(String(8 - i), x + margin / 2, y + margin + i * s + s / 2);
    }
  }
  return { ox: x + margin, oy: y + margin, inner };
}

function drawArrow(ctx, from, to, ox, oy, inner, color, alpha) {
  const s = inner / 8;
  const [x1a, y1a] = squareXY(from, inner);
  const [x2a, y2a] = squareXY(to, inner);
  const x1 = ox + x1a + s / 2;
  const y1 = oy + y1a + s / 2;
  const x2 = ox + x2a + s / 2;
  const y2 = oy + y2a + s / 2;
  const L = Math.hypot(x2 - x1, y2 - y1) || 1;
  const ux = (x2 - x1) / L;
  const uy = (y2 - y1) / L;
  const px = -uy;
  const py = ux;
  const tipx = x2 - ux * s * 0.1;
  const tipy = y2 - uy * s * 0.1;
  const hl = s * 0.42;
  const hw = s * 0.26;
  const sw = s * 0.085;
  const bx = tipx - ux * hl;
  const by = tipy - uy * hl;
  ctx.save();
  ctx.globalAlpha = 0.82 * alpha;
  ctx.fillStyle = MARK[color] || MARK.green;
  ctx.beginPath();
  ctx.moveTo(x1 + px * sw, y1 + py * sw);
  ctx.lineTo(bx + px * sw, by + py * sw);
  ctx.lineTo(bx + px * hw, by + py * hw);
  ctx.lineTo(tipx, tipy);
  ctx.lineTo(bx - px * hw, by - py * hw);
  ctx.lineTo(bx - px * sw, by - py * sw);
  ctx.lineTo(x1 - px * sw, y1 - py * sw);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

/* ------------------------------------------------------------------- text */

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

/** Text with **marked** parts (bold, in the accent color), wrapped to a width: [{ runs: [{ text, bold, em, w }], width }]. */
function layoutRich(ctx, text, maxWidth, size, baseBold = false) {
  const parts = String(text || '').normalize('NFC').split('**');
  const words = [];
  parts.forEach((part, i) => {
    const em = i % 2 === 1;
    const bold = em || baseBold;
    for (const w of part.split(/(\s+)/)) if (w) words.push({ text: /^\s+$/.test(w) ? ' ' : w, bold, em });
  });
  const lines = [];
  let line = [];
  let width = 0;
  for (const w of words) {
    ctx.font = font(size, w.bold);
    const ww = ctx.measureText(w.text).width;
    if (w.text === ' ') {
      if (line.length) {
        line.push({ ...w, w: ww });
        width += ww;
      }
      continue;
    }
    if (width + ww > maxWidth && line.length) {
      while (line.length && line[line.length - 1].text === ' ') width -= line.pop().w;
      lines.push({ runs: line, width });
      line = [];
      width = 0;
    }
    line.push({ ...w, w: ww });
    width += ww;
  }
  while (line.length && line[line.length - 1].text === ' ') width -= line.pop().w;
  if (line.length) lines.push({ runs: line, width });
  return lines;
}

function drawRich(ctx, lines, x, y, size, lineH, { color = TEXT, boldColor = ORANGE, align = 'left', width = 0 } = {}) {
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  lines.forEach((ln, i) => {
    let cx = align === 'center' ? x + (width - ln.width) / 2 : x;
    const cy = y + i * lineH + size * 0.95;
    for (const run of ln.runs) {
      ctx.font = font(size, run.bold);
      ctx.fillStyle = run.em && boldColor ? boldColor : color;
      ctx.fillText(run.text, cx, cy);
      cx += run.w;
    }
  });
  return y + lines.length * lineH;
}

/* ------------------------------------------------------------ backgrounds */

function shadow(ctx, fn, blur = 26, color = 'rgba(20,40,80,0.16)', dy = 6) {
  ctx.save();
  ctx.shadowColor = color;
  ctx.shadowBlur = blur;
  ctx.shadowOffsetY = dy;
  fn();
  ctx.restore();
}

function makeBackground(kind, headerRight) {
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, W, H);
  g.addColorStop(0, BG);
  g.addColorStop(1, '#dbe5f6');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = NAVY;
  ctx.fillRect(0, 0, W, HEADER_H);
  ctx.fillStyle = ORANGE;
  ctx.fillRect(0, HEADER_H, W, 4);
  roundRect(ctx, 36, 20, 24, 24, 5);
  ctx.fill();
  ctx.fillStyle = '#fff';
  ctx.font = font(28, true);
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillText('HUUDUYCHESS', 74, 33);
  ctx.fillStyle = '#cddaf0';
  ctx.font = font(24);
  ctx.textAlign = 'right';
  let right = headerRight;
  while (ctx.measureText(right).width > W - 400 && right.length > 10) right = `${right.slice(0, -2)}…`;
  ctx.fillText(right, W - 40, 33);
  if (kind === 'split' || kind === 'full') {
    const [x0, y0, x1, y1] = kind === 'split' ? SPLIT_PANEL : FULL_PANEL;
    shadow(ctx, () => {
      ctx.fillStyle = '#fff';
      roundRect(ctx, x0, y0, x1 - x0, y1 - y0, 22);
      ctx.fill();
    });
  }
  if (kind === 'split') {
    shadow(ctx, () => {
      ctx.fillStyle = FRAME;
      roundRect(ctx, BOARD_POS[0], BOARD_POS[1], BOARD_PX, BOARD_PX, 14);
      ctx.fill();
    });
  }
  return c;
}

function drawIntroBackground(ctx, t) {
  ctx.fillStyle = '#fafbfe';
  ctx.fillRect(0, 0, W, H);
  const sq = 120;
  const off = (t * 18) % (2 * sq);
  ctx.fillStyle = 'rgba(125,147,194,0.10)';
  for (let i = -2; i < W / sq + 3; i++) {
    for (let j = -2; j < H / sq + 3; j++) {
      if ((i + j) % 2 === 0) ctx.fillRect(i * sq + off - sq, j * sq + off * 0.5 - sq, sq, sq);
    }
  }
  const glow = ctx.createRadialGradient(W / 2, 410, 60, W / 2, 410, 620);
  glow.addColorStop(0, 'rgba(255,255,255,1)');
  glow.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);
}

function drawLogoBadge(ctx, assets, cx, cy, size) {
  if (size < 4) return;
  shadow(
    ctx,
    () => {
      ctx.fillStyle = ORANGE;
      ctx.beginPath();
      ctx.arc(cx, cy, size / 2, 0, Math.PI * 2);
      ctx.fill();
    },
    22,
    'rgba(20,40,80,0.28)',
    10,
  );
  ctx.fillStyle = '#fff';
  ctx.beginPath();
  ctx.arc(cx, cy, size * 0.475, 0, Math.PI * 2);
  ctx.fill();
  if (assets.logo) {
    const s = size * 0.78;
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, size * 0.45, 0, Math.PI * 2);
    ctx.clip();
    ctx.drawImage(assets.logo, cx - s / 2, cy - s / 2, s, s);
    ctx.restore();
  }
}

function fadeText(ctx, text, x, y, size, color, alpha, { bold = true, align = 'center', dy = 0 } = {}) {
  if (alpha <= 0) return;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.font = font(size, bold);
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x, y + dy);
  ctx.restore();
}

/* ----------------------------------------------------------- the renderer */

/**
 * A renderer for one planned video: `drawAt(ctx, t)` draws the frame at t seconds (any order, but
 * fastest forwards: a scene's events are replayed only when going back).
 */
export function createLectureRenderer(plan, lesson, assets) {
  const heading = lessonHeading(lesson);
  const headerRight = `${lesson.courseName}  •  ${heading}`;
  const bgCache = {};
  const background = kind => (bgCache[kind] ||= makeBackground(kind, headerRight));
  const titleFen = [lesson.hook, ...lesson.sections].map(s => s?.fen).find(Boolean) || INITIAL_FEN;
  let titleBoard = null;

  let sceneIndex = -1;
  let st = null;
  let lastLocal = 0;

  function resetScene(i) {
    const scene = plan.scenes[i];
    sceneIndex = i;
    lastLocal = -1;
    st = {
      ei: 0,
      title: scene.title ? { text: scene.title, t0: 0.15 } : null,
      bullets: [],
      board: boardFromFen(scene.fen || INITIAL_FEN),
      anims: [],
      hls: [],
      arrows: [],
      lastMove: null,
      countdown: null,
    };
  }

  function apply(ev) {
    switch (ev.type) {
      case 'title':
        st.title = { text: ev.text, t0: ev.t };
        st.bullets = [];
        break;
      case 'fen':
        st.board = boardFromFen(ev.fen);
        st.anims = [];
        st.hls = [];
        st.arrows = [];
        st.lastMove = null;
        break;
      case 'clear':
        st.hls = [];
        st.arrows = [];
        break;
      case 'bullet':
        st.bullets.push({ text: ev.text, kind: ev.kind, label: ev.label, t0: ev.t });
        break;
      case 'move': {
        const res = applyMove(st.board, ev.uci);
        if (res) {
          st.anims.push({ ...res, t0: ev.t });
          for (const ex of res.extra) st.anims.push({ piece: ex.piece, from: ex.from, to: ex.to, captured: null, t0: ev.t });
          st.lastMove = { from: res.from, to: res.to };
        }
        break;
      }
      case 'hl':
        st.hls = st.hls.filter(h => h.sq !== ev.sq);
        st.hls.push({ sq: ev.sq, color: ev.color, t0: ev.t });
        break;
      case 'arrow':
        st.arrows.push({ from: ev.from, to: ev.to, color: ev.color, t0: ev.t });
        break;
      case 'countdown':
        st.countdown = { t0: ev.t, seconds: ev.seconds };
        break;
      default:
    }
  }

  function drawBoard(ctx, x, y, size, t) {
    const { ox, oy, inner } = drawBoardBase(ctx, x, y, size);
    const s = inner / 8;
    if (st.lastMove) {
      for (const sq of [st.lastMove.from, st.lastMove.to]) {
        const [sx, sy] = squareXY(sq, inner);
        ctx.fillStyle = 'rgba(242,183,5,0.28)';
        ctx.fillRect(ox + sx, oy + sy, s, s);
      }
    }
    for (const h of st.hls) {
      const [sx, sy] = squareXY(h.sq, inner);
      ctx.save();
      ctx.globalAlpha = (HL_ALPHA[h.color] || 0.5) * easeOut((t - h.t0) / FADE);
      ctx.fillStyle = MARK[h.color] || MARK.orange;
      ctx.fillRect(ox + sx, oy + sy, s, s);
      ctx.restore();
    }
    const moving = new Set();
    const live = st.anims.filter(a => t - a.t0 < MOVE_ANIM);
    st.anims = live;
    for (const a of live) moving.add(a.to);
    for (const [sq, code] of st.board) {
      if (moving.has(sq)) continue;
      const [sx, sy] = squareXY(sq, inner);
      ctx.drawImage(pieceBitmap(assets, code, Math.round(s)), ox + sx, oy + sy, s, s);
    }
    for (const a of live) {
      const p = easeInOut((t - a.t0) / MOVE_ANIM);
      if (a.captured) {
        const [cx, cy] = squareXY(a.capturedAt, inner);
        ctx.save();
        ctx.globalAlpha = 1 - p;
        ctx.drawImage(pieceBitmap(assets, a.captured, Math.round(s)), ox + cx, oy + cy, s, s);
        ctx.restore();
      }
      const [fx, fy] = squareXY(a.from, inner);
      const [tx, ty] = squareXY(a.to, inner);
      ctx.drawImage(pieceBitmap(assets, a.piece, Math.round(s)), ox + fx + (tx - fx) * p, oy + fy + (ty - fy) * p, s, s);
    }
    for (const a of st.arrows) drawArrow(ctx, a.from, a.to, ox, oy, inner, a.color, easeOut((t - a.t0) / FADE));
  }

  function bulletBlock(ctx, b, width, size) {
    const iconW = size * 1.25;
    const lines = layoutRich(ctx, b.text, width - iconW, size);
    const lineH = Math.round(size * 1.3);
    return { lines, lineH, iconW, height: lines.length * lineH };
  }

  function drawBulletIcon(ctx, kind, label, x, y, size) {
    const r = size * 0.42;
    const cx = x + r;
    const cy = y + size * 0.62;
    if (kind === 'dot') {
      ctx.fillStyle = NAVY;
      ctx.beginPath();
      ctx.arc(cx, cy, size * 0.16, 0, Math.PI * 2);
      ctx.fill();
      return;
    }
    ctx.fillStyle = { ok: GREEN, bad: RED, note: ORANGE, num: ORANGE }[kind] || NAVY;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#fff';
    ctx.fillStyle = '#fff';
    ctx.lineWidth = size * 0.11;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (kind === 'ok') {
      ctx.beginPath();
      ctx.moveTo(cx - r * 0.45, cy + r * 0.02);
      ctx.lineTo(cx - r * 0.1, cy + r * 0.38);
      ctx.lineTo(cx + r * 0.5, cy - r * 0.35);
      ctx.stroke();
    } else if (kind === 'bad') {
      const k = r * 0.38;
      ctx.beginPath();
      ctx.moveTo(cx - k, cy - k);
      ctx.lineTo(cx + k, cy + k);
      ctx.moveTo(cx + k, cy - k);
      ctx.lineTo(cx - k, cy + k);
      ctx.stroke();
    } else {
      ctx.font = font(Math.round(r * 1.25), true);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(kind === 'note' ? '!' : String(label || ''), cx, cy + r * 0.06);
    }
  }

  function drawPanel(ctx, kind, t) {
    const [x0, y0, x1, y1] = kind === 'split' ? SPLIT_PANEL : FULL_PANEL;
    const pad = kind === 'split' ? 44 : 70;
    const width = x1 - x0 - 2 * pad;
    const [tsize, bsize] = kind === 'split' ? [48, 38] : [60, 46];
    let y = y0 + 38;
    if (st.title) {
      const a = easeOut((t - st.title.t0) / FADE);
      ctx.save();
      ctx.globalAlpha = a;
      const lines = layoutRich(ctx, st.title.text, width, tsize, true);
      const lh = Math.round(tsize * 1.22);
      const yy = drawRich(ctx, lines, x0 + pad, y, tsize, lh, { color: NAVY, boldColor: ORANGE, align: kind === 'split' ? 'left' : 'center', width });
      const barW = Math.max(6, 120 * a);
      const bx = kind === 'split' ? x0 + pad : x0 + pad + (width - 120) / 2;
      ctx.fillStyle = ORANGE;
      roundRect(ctx, bx, yy + 8, barW, 8, 4);
      ctx.fill();
      ctx.restore();
      y = yy + 46;
    }
    const bottom = y1 - (st.countdown ? 40 : 30);
    const avail = bottom - y;
    let size = bsize;
    let shown = st.bullets;
    let blocks;
    for (;;) {
      blocks = shown.map(b => bulletBlock(ctx, b, width, size));
      const total = blocks.reduce((n, b) => n + b.height, 0) + Math.round(size * 0.55) * Math.max(0, blocks.length - 1);
      if (total <= avail) break;
      if (size > (kind === 'split' ? 30 : 32)) size -= 2;
      else if (shown.length > 1) shown = shown.slice(1); // still too many: the oldest points leave
      else break;
    }
    const gap = Math.round(size * 0.55);
    shown.forEach((b, i) => {
      const blk = blocks[i];
      const p = easeOut((t - b.t0) / FADE);
      ctx.save();
      ctx.globalAlpha = p;
      const bx = x0 + pad + (1 - p) * 30;
      drawBulletIcon(ctx, b.kind, b.label, bx, y, size);
      drawRich(ctx, blk.lines, bx + blk.iconW, y, size, blk.lineH, { color: b.kind === 'bad' ? '#8a2a2a' : TEXT, boldColor: ORANGE });
      ctx.restore();
      y += blk.height + gap;
    });
    if (st.countdown) drawCountdown(ctx, x1 - 130, y1 - 130, st.countdown.seconds, t - st.countdown.t0);
  }

  function drawCountdown(ctx, cx, cy, dur, el) {
    if (el > dur + 0.5) return;
    const a = Math.min(1, el / 0.3) * (el < dur ? 1 : Math.max(0, 1 - (el - dur) / 0.5));
    const R = 88;
    ctx.save();
    ctx.globalAlpha = a;
    ctx.fillStyle = '#fff3d6';
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = ORANGE;
    ctx.lineWidth = 10;
    ctx.lineCap = 'round';
    const frac = Math.max(0, 1 - el / dur);
    if (frac > 0) {
      ctx.beginPath();
      ctx.arc(cx, cy, R, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * frac);
      ctx.stroke();
    }
    const n = Math.max(0, Math.ceil(dur - el));
    ctx.fillStyle = NAVY;
    ctx.font = font(64, true);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(n > 0 ? String(n) : '?', cx, cy - 8);
    ctx.fillStyle = ORANGE;
    ctx.font = font(18, true);
    ctx.fillText('suy nghĩ', cx, cy + 44);
    ctx.restore();
  }

  function drawSubtitle(ctx, text) {
    if (!text) return;
    let size = 34;
    let lines;
    for (;;) {
      lines = layoutRich(ctx, text, 1640, size);
      if (lines.length <= 2 || size <= 24) break;
      size -= 2;
    }
    const lh = Math.round(size * 1.3);
    const h = lines.length * lh + 26;
    const w = Math.max(...lines.map(l => l.width)) + 70;
    const x = (W - w) / 2;
    const y = 1000 - h / 2 + 18;
    ctx.fillStyle = 'rgba(18,30,56,0.88)';
    roundRect(ctx, x, y, w, h, 16);
    ctx.fill();
    drawRich(ctx, lines, x, y + 10, size, lh, { color: '#fff', boldColor: '#ffcd8c', align: 'center', width: w });
  }

  function drawLogoScene(ctx, t) {
    drawIntroBackground(ctx, t);
    ['R', 'N', 'B', 'Q', 'K', 'B', 'N', 'R'].forEach((p, i) => {
      const k = t - 0.3 - i * 0.09;
      if (k <= 0) return;
      const pr = easeBack(k / 0.7);
      const size = 120;
      const x = W / 2 - 4 * 150 + i * 150 + 15;
      const y = H - 40 - size * pr + (1 - Math.min(1, pr)) * 40;
      ctx.drawImage(pieceBitmap(assets, `${i % 2 === 0 ? 'w' : 'b'}${p}`, size), x, y, size, size);
    });
    const p = (t - 0.2) / 0.8;
    if (p > 0) drawLogoBadge(ctx, assets, W / 2, 370, 400 * easeBack(p));
    const pb = easeOut((t - 1.0) / 0.7);
    fadeText(ctx, 'HUUDUYCHESS', W / 2, 640, 104, NAVY, pb, { dy: (1 - pb) * 50 });
    const pl = easeOut((t - 1.7) / 0.6);
    if (pl > 0) {
      ctx.fillStyle = ORANGE;
      roundRect(ctx, W / 2 - 360 * pl, 728, 720 * pl, 8, 4);
      ctx.fill();
    }
    const pm = easeOut((t - 2.1) / 0.7);
    fadeText(ctx, MOTTO.replace(/\.\s*/g, '  –  ').replace(/\s*–\s*$/, ''), W / 2, 792, 44, ORANGE, pm, { dy: (1 - pm) * 20 });
  }

  function drawTitleScene(ctx, t) {
    ctx.drawImage(background('title'), 0, 0);
    if (!titleBoard) {
      titleBoard = document.createElement('canvas');
      titleBoard.width = titleBoard.height = 700;
      const tctx = titleBoard.getContext('2d');
      const { ox, oy, inner } = drawBoardBase(tctx, 0, 0, 700);
      const s = inner / 8;
      for (const [sq, code] of boardFromFen(titleFen)) {
        const [sx, sy] = squareXY(sq, inner);
        tctx.drawImage(pieceBitmap(assets, code, Math.round(s)), ox + sx, oy + sy, s, s);
      }
    }
    const p = easeOut((t - 0.2) / 0.8);
    ctx.save();
    ctx.globalAlpha = p;
    const bx = 1120 + (1 - p) * 120;
    shadow(ctx, () => {
      ctx.fillStyle = FRAME;
      roundRect(ctx, bx, 150, 700, 700, 14);
      ctx.fill();
    });
    ctx.drawImage(titleBoard, bx, 150);
    ctx.restore();

    const items = [{ t0: 0.3, text: lesson.courseName.toLocaleUpperCase('vi'), size: 46, color: NAVY, y: 230 }];
    if (lesson.lessonNumber) items.push({ t0: 0.6, text: `BÀI ${lesson.lessonNumber}`.toLocaleUpperCase('vi'), size: 150, color: ORANGE, y: 380 });
    let big = 78;
    let lines;
    for (;;) {
      lines = layoutRich(ctx, lesson.lessonTitle.toLocaleUpperCase('vi'), 930, big, true);
      if (lines.length <= 3 || big <= 44) break;
      big -= 4;
    }
    let y = lesson.lessonNumber ? 545 : 420;
    lines.forEach((ln, i) => {
      items.push({ t0: 0.9 + 0.1 * i, text: ln.runs.map(r => r.text).join(''), size: big, color: NAVY, y });
      y += Math.round(big * 1.22);
    });
    const barY = y - Math.round(big * 1.22) + Math.round(big * 0.78);
    items.push({ t0: 1.4, text: MOTTO.replace(/\.\s*/g, ' – ').replace(/\s*–\s*$/, ''), size: 34, color: ORANGE, y: barY + 60 });
    for (const it of items) {
      const a = easeOut((t - it.t0) / 0.6);
      fadeText(ctx, it.text, 140 - (1 - a) * 60, it.y, it.size, it.color, a, { align: 'left' });
    }
    const pb = easeOut((t - 1.2) / 0.6);
    if (pb > 0) {
      ctx.fillStyle = ORANGE;
      roundRect(ctx, 140, barY, 200 * pb, 8, 4);
      ctx.fill();
    }
  }

  function drawOutroScene(ctx, t) {
    drawIntroBackground(ctx, t + 3);
    const p = (t - 0.2) / 0.8;
    if (p > 0) drawLogoBadge(ctx, assets, W / 2, 360, 340 * easeBack(p));
    const a = easeOut((t - 0.7) / 0.6);
    fadeText(ctx, 'Hẹn gặp lại các em!', W / 2, 640, 84, NAVY, a, { dy: (1 - a) * 40 });
    const b = easeOut((t - 1.2) / 0.6);
    fadeText(ctx, MOTTO.replace(/\.\s*/g, '  –  ').replace(/\s*–\s*$/, ''), W / 2, 740, 40, ORANGE, b);
  }

  function sceneAt(t) {
    let i = Math.max(0, Math.min(sceneIndex, plan.scenes.length - 1));
    while (i > 0 && t < plan.scenes[i].start) i--;
    while (i < plan.scenes.length - 1 && t >= plan.scenes[i].start + plan.scenes[i].duration) i++;
    return i;
  }

  /** Draws the frame at time t (seconds from the start of the video) on a 1920×1080 context. */
  function drawAt(ctx, t) {
    const i = sceneAt(Math.max(0, t));
    const scene = plan.scenes[i];
    const local = Math.max(0, t - scene.start);
    if (i !== sceneIndex || local < lastLocal) resetScene(i);
    lastLocal = local;
    while (st.ei < scene.events.length && scene.events[st.ei].t <= local) apply(scene.events[st.ei++]);

    if (scene.kind === 'logo') drawLogoScene(ctx, local);
    else if (scene.kind === 'title') drawTitleScene(ctx, local);
    else if (scene.kind === 'outro') drawOutroScene(ctx, local);
    else {
      ctx.drawImage(background(scene.kind), 0, 0);
      if (scene.kind === 'split') drawBoard(ctx, BOARD_POS[0], BOARD_POS[1], BOARD_PX, local);
      drawPanel(ctx, scene.kind, local);
    }
    if (scene.subtitles) {
      const sub = scene.subs.find(s => local >= s.t0 && local < s.t1);
      if (sub) drawSubtitle(ctx, sub.text);
    }
    const a = Math.min(1, local / 0.4, Math.max(0, (scene.duration - local) / 0.25));
    if (a < 1) {
      ctx.save();
      ctx.globalAlpha = 1 - easeOut(a);
      ctx.fillStyle = BG;
      ctx.fillRect(0, 0, W, H);
      ctx.restore();
    }
  }

  return { drawAt };
}

/* --------------------------------------------------------------- the audio */

/** Cuts the silence at both ends of a speech clip (a little is kept so words are not clipped). */
export function trimSilence(audioCtx, buffer, threshold = 0.01) {
  const data = buffer.getChannelData(0);
  let a = 0;
  let b = data.length - 1;
  while (a < b && Math.abs(data[a]) < threshold) a++;
  while (b > a && Math.abs(data[b]) < threshold) b--;
  const sr = buffer.sampleRate;
  a = Math.max(0, a - Math.round(0.03 * sr));
  b = Math.min(data.length, b + Math.round(0.08 * sr));
  if (b - a < sr * 0.05) return buffer;
  const out = audioCtx.createBuffer(buffer.numberOfChannels, b - a, sr);
  for (let c = 0; c < buffer.numberOfChannels; c++) out.copyToChannel(buffer.getChannelData(c).subarray(a, b), c);
  return out;
}

/** The video formats this computer can record, best first: MP4 (H.264) when it can, else WebM. */
export function pickRecorderFormat() {
  const candidates = [
    { mimeType: 'video/mp4;codecs=avc1.640028,mp4a.40.2', ext: 'mp4' },
    { mimeType: 'video/mp4;codecs=avc1.42E01F,mp4a.40.2', ext: 'mp4' },
    { mimeType: 'video/mp4;codecs=avc1,mp4a.40.2', ext: 'mp4' },
    { mimeType: 'video/mp4;codecs=avc1,opus', ext: 'mp4' },
    { mimeType: 'video/mp4', ext: 'mp4' },
    { mimeType: 'video/webm;codecs=vp9,opus', ext: 'webm' },
    { mimeType: 'video/webm;codecs=vp8,opus', ext: 'webm' },
    { mimeType: 'video/webm', ext: 'webm' },
  ];
  return candidates.find(c => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(c.mimeType)) || null;
}

/**
 * Plays the video on `canvas` from the start, in real time, with its speech. With `record`
 * ({ mimeType, bitsPerSecond, onChunk(Uint8Array) }) it is recorded as it plays. `monitor` plays the
 * speech on the speakers too. Resolves { completed } when it ends or `signal` aborts it.
 */
export async function playLecture({ canvas, renderer, plan, buffers, record = null, monitor = true, signal, onTime }) {
  const scale = canvas.width / W;
  const ctx = canvas.getContext('2d');
  const audioCtx = new AudioContext({ sampleRate: 48000 });
  const out = audioCtx.createGain();
  const dest = audioCtx.createMediaStreamDestination();
  out.connect(dest);
  const speakers = audioCtx.createGain();
  speakers.gain.value = monitor ? 1 : 0;
  out.connect(speakers);
  speakers.connect(audioCtx.destination);

  const draw = t => {
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    renderer.drawAt(ctx, t);
  };
  draw(0);

  let recorder = null;
  let writes = Promise.resolve();
  let writeError = null;
  let stopped = null;
  if (record) {
    const videoStream = canvas.captureStream(FPS);
    const stream = new MediaStream([...videoStream.getVideoTracks(), ...dest.stream.getAudioTracks()]);
    recorder = new MediaRecorder(stream, { mimeType: record.mimeType, videoBitsPerSecond: record.bitsPerSecond, audioBitsPerSecond: 160000 });
    recorder.ondataavailable = e => {
      if (!e.data || !e.data.size) return;
      const blob = e.data;
      writes = writes.then(async () => {
        if (writeError) return;
        try {
          await record.onChunk(new Uint8Array(await blob.arrayBuffer()));
        } catch (err) {
          writeError = err;
        }
      });
    };
    stopped = new Promise(resolve => {
      recorder.onstop = resolve;
    });
    recorder.start(1000);
  }

  await audioCtx.resume();
  const t0 = audioCtx.currentTime + 0.3;
  const sources = [];
  for (const scene of plan.scenes) {
    for (const clip of scene.clips) {
      const buffer = buffers.get(clip.key);
      if (!buffer) continue;
      const src = audioCtx.createBufferSource();
      src.buffer = buffer;
      src.connect(out);
      src.start(t0 + scene.start + clip.t);
      sources.push(src);
    }
  }

  const completed = await new Promise(resolve => {
    const tick = () => {
      if (signal?.aborted || writeError) {
        clearInterval(timer);
        resolve(false);
        return;
      }
      const t = audioCtx.currentTime - t0;
      draw(Math.max(0, Math.min(t, plan.duration - 0.001)));
      onTime?.(Math.max(0, t));
      if (t >= plan.duration + 0.2) {
        clearInterval(timer);
        resolve(true);
      }
    };
    const timer = setInterval(tick, 1000 / FPS);
    signal?.addEventListener('abort', tick, { once: true });
  });

  for (const s of sources) {
    try {
      s.stop();
    } catch {}
  }
  if (recorder && recorder.state !== 'inactive') {
    recorder.stop();
    await stopped;
  }
  await writes;
  await audioCtx.close().catch(() => {});
  if (writeError) throw writeError;
  return { completed };
}

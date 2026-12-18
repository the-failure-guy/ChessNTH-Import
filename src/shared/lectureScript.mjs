/**
 * Lecture videos made from a curriculum document ("Tạo video bài giảng"): the lesson script, its
 * checks, the script built without AI, the spoken text and the video's timeline. Pure functions, used
 * by the main process (script building) and the renderer (the video itself).
 *
 * The video follows the lesson videos already made for the HuuDuyChess basic curriculum:
 *   logo → "Bài học hôm nay có gì?" (the lead-in: a question, a quick look at what is coming, "Nào,
 *   chúng ta cùng bắt đầu!") → title card → one scene per part of the lesson (a board on the left and
 *   a panel of points on the right, or a panel alone) → "Tổng kết bài học" → "Hẹn gặp lại".
 * Every scene is a list of beats: one or two spoken sentences, with what appears while they are said
 * (a point in the panel, a position, moves played on the board, squares lit, arrows, a countdown).
 */
import { Chess, fen as fenLib } from '../../vendor/chessops.js';
import { parseMoveOnPosition } from './chessLogic.mjs';

export const BRAND_SPOKEN = 'Hữu Duy Chess';
export const MOTTO = 'Rèn tư duy. Luyện bản lĩnh. Dưỡng nhân cách.';
export const DEFAULT_COURSE = 'Giáo trình căn bản';
export const HOOK_TITLE = 'Bài học hôm nay có gì?';
export const SUMMARY_TITLE = 'Tổng kết bài học';
export const BULLET_KINDS = ['dot', 'ok', 'bad', 'note', 'num'];
export const MARK_COLORS = ['orange', 'green', 'red', 'blue', 'yellow'];
export const MAX_THINK_SECONDS = 15;
// the server's /api/tts reads at most 200 characters (src/server/tts.mjs): keep a margin
export const SPEECH_CHUNK_MAX = 180;

const MAX_SECTIONS = 24;
const MAX_BEATS = 40;
const MAX_SAY = 700;
const MAX_BULLET = 220;
const MAX_TITLE = 120;
const MAX_MOVES_PER_BEAT = 16;
const SQUARE_RE = /^[a-h][1-8]$/;

/* ---------------------------------------------------------------- the script */

const beatSchema = {
  type: 'object',
  properties: {
    say: { type: 'string', description: 'What the teacher says in this beat: one or two short spoken sentences, in Vietnamese.' },
    bullet: { type: 'string', description: 'A short point that appears in the panel while this is said ("" for none). **double stars** mark the key words.' },
    bulletKind: { type: 'string', enum: BULLET_KINDS, description: 'dot: a point, ok: good / right, bad: mistake / to avoid, note: remember, num: numbered item' },
    newTitle: { type: 'string', description: 'A new panel title from this beat on, which also clears the points ("" to keep).' },
    fen: { type: 'string', description: 'A position to show from this beat on, as a full FEN ("" to keep the board as it is).' },
    moves: { type: 'array', items: { type: 'string' }, description: 'Moves played on the board one after another during this beat, in English SAN (e4, Nf3, O-O, exd5).' },
    highlights: { type: 'array', items: { type: 'string' }, description: 'Squares to light up, such as "d4".' },
    highlightColor: { type: 'string', enum: MARK_COLORS },
    arrows: { type: 'array', items: { type: 'string' }, description: 'Arrows as from-square + to-square, such as "g1f3".' },
    arrowColor: { type: 'string', enum: MARK_COLORS },
    clearMarks: { type: 'boolean', description: 'Remove the lit squares and arrows of the earlier beats first.' },
    think: { type: 'integer', description: 'Seconds of countdown for the pupils to think after this is said (0 for none, at most 15).' },
  },
  required: ['say', 'bullet', 'bulletKind', 'newTitle', 'fen', 'moves', 'highlights', 'highlightColor', 'arrows', 'arrowColor', 'clearMarks', 'think'],
  additionalProperties: false,
};

const sceneSchema = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    fen: { type: 'string', description: 'The position on the board when the scene starts, as a full FEN; "" for a scene without a board.' },
    beats: { type: 'array', items: beatSchema },
  },
  required: ['title', 'fen', 'beats'],
  additionalProperties: false,
};

/** The JSON Schema of the script Claude writes (structured outputs). */
export const LESSON_JSON_SCHEMA = {
  type: 'object',
  properties: {
    lessonNumber: { type: 'string', description: 'The lesson number, such as "5" ("" when there is none).' },
    lessonTitle: { type: 'string', description: 'The lesson name without "Bài N", in sentence case, such as "Nhập thành".' },
    hook: sceneSchema,
    sections: { type: 'array', items: sceneSchema },
    summary: {
      type: 'object',
      properties: {
        points: {
          type: 'array',
          items: {
            type: 'object',
            properties: { text: { type: 'string' }, say: { type: 'string' } },
            required: ['text', 'say'],
            additionalProperties: false,
          },
        },
        closing: { type: 'string' },
      },
      required: ['points', 'closing'],
      additionalProperties: false,
    },
  },
  required: ['lessonNumber', 'lessonTitle', 'hook', 'sections', 'summary'],
  additionalProperties: false,
};

const str = (value, max) =>
  String(value ?? '')
    .normalize('NFC')
    .replace(/[\u0000-\u0008\u000b-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);

const oneOf = (value, list, fallback) => (list.includes(value) ? value : fallback);

/** The board part of a FEN when it can be drawn (a full FEN or only the pieces), else ''. */
export function drawableFen(raw) {
  const text = str(raw, 120);
  if (!text) return '';
  const full = text.split(' ').length === 1 ? `${text} w - - 0 1` : text;
  const parsed = fenLib.parseFen(full);
  if (parsed.isErr) return '';
  return fenLib.makeFen(parsed.value);
}

/** A chessops position for a FEN when it is a legal game position (so moves can be played), else null. */
function legalPosition(fenStr) {
  if (!fenStr) return null;
  const parsed = fenLib.parseFen(fenStr);
  if (parsed.isErr) return null;
  const pos = Chess.fromSetup(parsed.value);
  return pos.isOk ? pos.value : null;
}

/** Moves by squares on a board that is no game position (illustrations without kings): "e2e4", "e7e8q". */
function playRawMove(fenStr, token) {
  const m = /^([a-h][1-8])-?([a-h][1-8])([qrbn])?$/i.exec(String(token || '').trim());
  if (!m) return null;
  const parsed = fenLib.parseFen(fenStr);
  if (parsed.isErr) return null;
  const setup = parsed.value;
  const from = sqIndex(m[1].toLowerCase());
  const to = sqIndex(m[2].toLowerCase());
  const piece = setup.board.get(from);
  if (!piece) return null;
  setup.board.take(from);
  setup.board.set(to, m[3] ? { ...piece, role: { q: 'queen', r: 'rook', b: 'bishop', n: 'knight' }[m[3].toLowerCase()] } : piece);
  return { uci: `${m[1]}${m[2]}${m[3] || ''}`.toLowerCase(), san: `${m[1]}-${m[2]}`, fen: fenLib.makeFen(setup) };
}

const sqIndex = sq => sq.charCodeAt(0) - 97 + (Number(sq[1]) - 1) * 8;

/** Plays the moves of a beat from a position: the ones that are legal, until the first that is not. */
export function resolveMoves(fenStr, tokens) {
  const out = [];
  let current = fenStr;
  for (const token of (Array.isArray(tokens) ? tokens : []).slice(0, MAX_MOVES_PER_BEAT)) {
    const pos = legalPosition(current);
    if (pos) {
      const res = parseMoveOnPosition(pos, token);
      if (!res) break;
      pos.play(res.move);
      current = fenLib.makeFen(pos.toSetup());
      out.push({ uci: res.uci, san: res.san });
    } else {
      const raw = playRawMove(current, token);
      if (!raw) break;
      current = raw.fen;
      out.push({ uci: raw.uci, san: raw.san });
    }
  }
  return { moves: out, fen: current };
}

function normalizeBeat(raw, boardFen) {
  const beat = {
    say: str(raw?.say, MAX_SAY),
    bullet: str(raw?.bullet, MAX_BULLET),
    bulletKind: oneOf(raw?.bulletKind, BULLET_KINDS, 'dot'),
    newTitle: str(raw?.newTitle, MAX_TITLE),
    fen: drawableFen(raw?.fen),
    moves: [],
    highlights: [...new Set((Array.isArray(raw?.highlights) ? raw.highlights : []).map(s => str(s, 4).toLowerCase()).filter(s => SQUARE_RE.test(s)))].slice(0, 32),
    highlightColor: oneOf(raw?.highlightColor, MARK_COLORS, 'orange'),
    arrows: [...new Set((Array.isArray(raw?.arrows) ? raw.arrows : []).map(s => str(s, 8).toLowerCase().replace(/[^a-h1-8]/g, '')).filter(s => /^[a-h][1-8][a-h][1-8]$/.test(s)))]
      .slice(0, 12),
    arrowColor: oneOf(raw?.arrowColor, MARK_COLORS, 'green'),
    clearMarks: Boolean(raw?.clearMarks),
    think: Math.max(0, Math.min(MAX_THINK_SECONDS, Math.round(Number(raw?.think) || 0))),
  };
  let fenNow = beat.fen || boardFen;
  if (fenNow && Array.isArray(raw?.moves) && raw.moves.length) {
    // moves as written (SAN, UCI) or as this function leaves them ({ uci, san }): the script is checked again after edits
    const res = resolveMoves(
      fenNow,
      raw.moves.map(m => (typeof m === 'string' ? m : m?.uci || m?.san || '')),
    );
    beat.moves = res.moves;
    fenNow = res.fen;
  }
  return { beat, fenAfter: fenNow };
}

function normalizeScene(raw, fallbackTitle) {
  const title = str(raw?.title, MAX_TITLE) || fallbackTitle;
  const rawBeats = (Array.isArray(raw?.beats) ? raw.beats : []).slice(0, MAX_BEATS);
  let fenStart = drawableFen(raw?.fen);
  // a scene whose beats bring a position has a board from the start: the first one, or the initial position
  // (only when the scene gave none: a position that could not be read is not guessed)
  if (!fenStart && !str(raw?.fen, 120) && rawBeats.some(b => drawableFen(b?.fen) || (Array.isArray(b?.moves) && b.moves.length))) {
    fenStart = rawBeats.map(b => drawableFen(b?.fen)).find(Boolean) || fenLib.INITIAL_FEN;
  }
  let board = fenStart;
  const beats = [];
  for (const rb of rawBeats) {
    const { beat, fenAfter } = normalizeBeat(rb, board);
    if (!beat.say && !beat.bullet) continue;
    if (!fenStart) {
      // no board in this scene: nothing to draw on
      beat.fen = '';
      beat.moves = [];
      beat.highlights = [];
      beat.arrows = [];
    }
    board = fenAfter;
    beats.push(beat);
  }
  return { title, fen: fenStart, beats };
}

/**
 * The script as the video uses it, from what Claude (or the builder without AI, or a person editing
 * it) wrote: text trimmed and capped, positions that cannot be drawn and moves that cannot be played
 * left out, empty beats and scenes dropped.
 */
export function normalizeLesson(raw, { courseName = DEFAULT_COURSE } = {}) {
  const sections = (Array.isArray(raw?.sections) ? raw.sections : [])
    .slice(0, MAX_SECTIONS)
    .map((s, i) => normalizeScene(s, `Phần ${i + 1}`))
    .filter(s => s.beats.length);
  const points = (Array.isArray(raw?.summary?.points) ? raw.summary.points : [])
    .map(p => ({ text: str(p?.text, MAX_BULLET), say: str(p?.say, MAX_SAY) || str(p?.text, MAX_SAY) }))
    .filter(p => p.text)
    .slice(0, 8);
  return {
    version: 1,
    courseName: str(raw?.courseName, 80) || str(courseName, 80) || DEFAULT_COURSE,
    lessonNumber: str(raw?.lessonNumber, 8).replace(/^bài\s*/i, ''),
    lessonTitle: str(raw?.lessonTitle, MAX_TITLE) || 'Bài học',
    hook: normalizeScene(raw?.hook, HOOK_TITLE),
    sections,
    summary: { points, closing: str(raw?.summary?.closing, MAX_SAY) },
  };
}

/** "Bài 5: Nhập thành", or the title alone. */
export function lessonHeading(lesson) {
  return lesson.lessonNumber ? `Bài ${lesson.lessonNumber}: ${lesson.lessonTitle}` : lesson.lessonTitle;
}

/** A file name without accents, like the earlier videos: "Bai05_Nhap_thanh". */
export function lessonFileBase(lesson) {
  const ascii = s =>
    String(s || '')
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/đ/g, 'd')
      .replace(/Đ/g, 'D')
      .replace(/[^A-Za-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '');
  const n = String(lesson.lessonNumber || '').trim();
  const num = /^\d+$/.test(n) ? `Bai${n.padStart(2, '0')}` : n ? `Bai_${ascii(n)}` : 'Bai_giang';
  const title = ascii(lesson.lessonTitle).slice(0, 60);
  return title ? `${num}_${title}` : num;
}

/* ------------------------------------------------------------ spoken text */

const LETTER = { a: 'a', b: 'bê', c: 'xê', d: 'đê', e: 'e', f: 'ép', g: 'giê', h: 'hát' };
const DIGIT = { 1: 'một', 2: 'hai', 3: 'ba', 4: 'bốn', 5: 'năm', 6: 'sáu', 7: 'bảy', 8: 'tám' };
const PIECE_SAY = { V: 'Vua', H: 'Hậu', X: 'Xe', T: 'Tượng', M: 'Mã', K: 'Vua', Q: 'Hậu', R: 'Xe', B: 'Tượng', N: 'Mã' };
const sayStr = sq => `${LETTER[sq[0]]} ${DIGIT[sq[1]]}`;

/**
 * Text as the voice should read it: squares spelled out ("e4" → "e bốn"), moves in the Vietnamese
 * notation said in words ("Txe5+" → "Tượng ăn e năm, chiếu"), castling, arrows and a few words the
 * voice gets wrong.
 */
export function phonetic(text) {
  return String(text || '')
    .replace(/\*\*/g, '')
    .replace(/\b0-0-0\b|\bO-O-O\b/g, 'nhập thành xa')
    .replace(/\b0-0\b|\bO-O\b/g, 'nhập thành gần')
    .replace(/\bFIDE\b/g, 'Phi đê')
    .replace(/Điều (\d+)\.(\d+)/g, 'Điều $1 chấm $2')
    .replace(/(?<![A-Za-zÀ-ỹ])([VHXTMKQRBN])(x?)([a-h][1-8])(?:=([VHXTMQRBN]))?([+#]?)(?![0-9A-Za-zÀ-ỹ])/g, (_m, p, x, sq, promo, chk) => {
      let out = `${PIECE_SAY[p]}${x ? ' ăn' : ''} ${sayStr(sq)}`;
      if (promo) out += ` phong ${PIECE_SAY[promo]}`;
      if (chk === '+') out += ', chiếu';
      if (chk === '#') out += ', chiếu hết';
      return out;
    })
    .replace(/(?<![A-Za-zÀ-ỹ])([a-h][1-8])=([VHXTMQRBN])([+#]?)/g, (_m, sq, promo, chk) => `${sayStr(sq)} phong ${PIECE_SAY[promo]}${chk === '+' ? ', chiếu' : chk === '#' ? ', chiếu hết' : ''}`)
    .replace(/(?<![A-Za-zÀ-ỹ])([a-h])x([a-h][1-8])([+#]?)/g, (_m, f, sq, chk) => `Tốt ${LETTER[f]} ăn ${sayStr(sq)}${chk === '+' ? ', chiếu' : chk === '#' ? ', chiếu hết' : ''}`)
    .replace(/(?<![A-Za-zÀ-ỹ])([a-h])([1-8])(?![0-9])/g, (_m, f, r) => `${LETTER[f]} ${DIGIT[r]}`)
    .replace(/\s*[→⇒]\s*/g, ' đến ')
    .replace(/\s*[+]\s*/g, ' và ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Splits text into pieces of at most `max` characters: at sentence ends, then commas, then spaces. */
export function splitSpeech(text, max = SPEECH_CHUNK_MAX) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  // sentence ends, but not the dot of a number ("5.1.", "Điều 4.2")
  const sentences = clean.split(/(?<=(?<!\d)[.!?…]+["”»)]*)\s+/);
  const out = [];
  const push = piece => {
    const p = piece.trim();
    if (p) out.push(p);
  };
  for (const raw of sentences) {
    const s = raw.trim();
    if (!s) continue;
    if (s.length <= max) {
      // short sentences of one beat are read together, up to the limit
      const last = out[out.length - 1];
      if (last && last.length + 1 + s.length <= Math.min(max, 120) && /[.!?…]["”»)]*$/.test(last)) out[out.length - 1] = `${last} ${s}`;
      else push(s);
      continue;
    }
    let cur = '';
    for (const part of s.split(/(?<=[,;:])\s+/)) {
      if ((cur ? `${cur} ${part}` : part).length <= max) {
        cur = cur ? `${cur} ${part}` : part;
        continue;
      }
      push(cur);
      cur = '';
      if (part.length <= max) {
        cur = part;
        continue;
      }
      for (const word of part.split(' ')) {
        if ((cur ? `${cur} ${word}` : word).length > max) {
          push(cur);
          cur = word.slice(0, max);
        } else cur = cur ? `${cur} ${word}` : word;
      }
    }
    push(cur);
  }
  return out;
}

/**
 * The pieces a beat is read in: [{ text (shown as the subtitle), speech (sent to the voice) }]. The
 * shown text is split first so that each subtitle matches what is heard; a piece that grows past the
 * limit once spelled out is split again.
 */
export function beatSpeechPieces(say) {
  const out = [];
  for (const piece of splitSpeech(String(say || '').replace(/\*\*/g, ''), SPEECH_CHUNK_MAX - 30)) {
    const speech = phonetic(piece);
    if (!speech) continue;
    if (speech.length <= SPEECH_CHUNK_MAX) out.push({ text: piece, speech });
    else for (const part of splitSpeech(speech, SPEECH_CHUNK_MAX)) out.push({ text: part, speech: part });
  }
  return out;
}

/* --------------------------------------------------------- video scenes */

const NUM_WORDS = ['Một', 'Hai', 'Ba', 'Bốn', 'Năm', 'Sáu', 'Bảy', 'Tám', 'Chín', 'Mười'];

const emptyBeat = extra => ({
  say: '',
  bullet: '',
  bulletKind: 'dot',
  newTitle: '',
  fen: '',
  moves: [],
  highlights: [],
  highlightColor: 'orange',
  arrows: [],
  arrowColor: 'green',
  clearMarks: false,
  think: 0,
  ...extra,
});

/**
 * Every scene of the video in order, the fixed ones included (logo, title card, summary, goodbye):
 * [{ kind: 'logo' | 'title' | 'outro' | 'split' | 'full', title, fen, subtitles, lead, tail, beats }].
 */
export function lessonScenes(lesson, { includeLogo = true } = {}) {
  const scenes = [];
  const board = scene => (scene.fen ? 'split' : 'full');
  if (includeLogo) {
    scenes.push({
      kind: 'logo',
      title: '',
      fen: '',
      subtitles: false,
      lead: 1.1,
      tail: 1.0,
      beats: [emptyBeat({ say: `${BRAND_SPOKEN}.`, gap: 0.6 }), emptyBeat({ say: MOTTO })],
    });
  }
  if (lesson.hook?.beats?.length) {
    scenes.push({ kind: board(lesson.hook), title: lesson.hook.title || HOOK_TITLE, fen: lesson.hook.fen, subtitles: true, lead: 0.6, tail: 0.7, beats: lesson.hook.beats });
  }
  scenes.push({
    kind: 'title',
    title: '',
    fen: '',
    subtitles: true,
    lead: 1.6,
    tail: 0.8,
    beats: [
      emptyBeat({ say: `Xin chào các em! Chào mừng các em đến với ${lesson.courseName.toLowerCase()} của ${BRAND_SPOKEN}.` }),
      emptyBeat({ say: `Hôm nay chúng ta học ${lessonHeading(lesson)}.` }),
    ],
  });
  for (const s of lesson.sections) scenes.push({ kind: board(s), title: s.title, fen: s.fen, subtitles: true, lead: 0.6, tail: 0.7, beats: s.beats });
  if (lesson.summary?.points?.length) {
    scenes.push({
      kind: 'full',
      title: SUMMARY_TITLE,
      fen: '',
      subtitles: true,
      lead: 0.6,
      tail: 0.7,
      beats: [
        emptyBeat({ say: 'Cùng ôn lại những ý chính của bài hôm nay.' }),
        ...lesson.summary.points.map((p, i) => emptyBeat({ say: p.say || p.text, bullet: p.text, bulletKind: 'num', label: String(i + 1), gap: 0.3 })),
        ...(lesson.summary.closing ? [emptyBeat({ say: lesson.summary.closing })] : []),
      ],
    });
  }
  scenes.push({ kind: 'outro', title: '', fen: '', subtitles: false, lead: 0.9, tail: 1.6, beats: [emptyBeat({ say: 'Hẹn gặp lại các em ở bài học sau!' })] });
  return scenes;
}

/** Every piece of speech of the video, without repeats: [{ key, speech }] (key = the speech text). */
export function speechJobs(scenes) {
  const seen = new Set();
  const out = [];
  for (const scene of scenes) {
    for (const beat of scene.beats) {
      for (const piece of beatSpeechPieces(beat.say)) {
        if (seen.has(piece.speech)) continue;
        seen.add(piece.speech);
        out.push({ key: piece.speech, speech: piece.speech });
      }
    }
  }
  return out;
}

const MOVE_START = 0.5;
const MOVE_EVERY = 0.9;
const PIECE_GAP = 0.15;

/**
 * The timeline: when each scene starts, the events it plays (relative to its start), the speech
 * clips and the subtitles. `durationOf(speech)` gives the length in seconds of a piece of speech.
 * Returns { scenes: [{ ...scene, start, duration, events, clips, subs }], duration, subtitles }.
 */
export function planVideo(scenes, durationOf) {
  let start = 0;
  const planned = [];
  const subtitles = [];
  for (const scene of scenes) {
    const events = [];
    const clips = [];
    const subs = [];
    let t = scene.lead ?? 0.6;
    let num = 0;
    for (const beat of scene.beats) {
      const pieces = beatSpeechPieces(beat.say);
      if (beat.newTitle) events.push({ t, type: 'title', text: beat.newTitle });
      if (beat.fen) events.push({ t, type: 'fen', fen: beat.fen });
      if (beat.clearMarks) events.push({ t, type: 'clear' });
      if (beat.bullet) {
        if (beat.bulletKind === 'num') num += 1;
        events.push({ t: t + 0.15, type: 'bullet', text: beat.bullet, kind: beat.bulletKind, label: beat.label || (beat.bulletKind === 'num' ? String(num) : '') });
      }
      beat.moves.forEach((m, i) => events.push({ t: t + MOVE_START + i * MOVE_EVERY, type: 'move', uci: m.uci }));
      const marksAt = t + (beat.moves.length ? MOVE_START + beat.moves.length * MOVE_EVERY : 0.3);
      for (const sq of beat.highlights) events.push({ t: marksAt, type: 'hl', sq, color: beat.highlightColor });
      for (const a of beat.arrows) events.push({ t: marksAt, type: 'arrow', from: a.slice(0, 2), to: a.slice(2, 4), color: beat.arrowColor });
      let speechAt = t + 0.1;
      for (const piece of pieces) {
        const d = Math.max(0.2, Number(durationOf(piece.speech)) || 0);
        clips.push({ t: speechAt, key: piece.speech, duration: d });
        subs.push({ t0: speechAt, t1: speechAt + d + PIECE_GAP, text: piece.text });
        speechAt += d + PIECE_GAP;
      }
      const speechEnd = speechAt;
      let end = speechEnd + (beat.gap ?? 0.5);
      if (beat.moves.length) end = Math.max(end, marksAt + 0.4);
      if (beat.think > 0) {
        events.push({ t: speechEnd + 0.2, type: 'countdown', seconds: beat.think });
        end = Math.max(end, speechEnd + 0.2 + beat.think + 0.6);
      }
      t = Math.max(end, t + 1.2);
    }
    const duration = t + (scene.tail ?? 0.7);
    events.sort((a, b) => a.t - b.t);
    planned.push({ ...scene, start, duration, events, clips, subs });
    if (scene.subtitles) for (const s of subs) subtitles.push({ t0: start + s.t0, t1: start + s.t1, text: s.text });
    start += duration;
  }
  return { scenes: planned, duration: start, subtitles };
}

/** Subtitles as an .srt file. */
export function toSrt(subtitles) {
  const ts = x => {
    const ms = Math.max(0, Math.round(x * 1000));
    const p = (n, w = 2) => String(n).padStart(w, '0');
    return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)},${p(ms % 1000, 3)}`;
  };
  return subtitles.map((s, i) => `${i + 1}\n${ts(s.t0)} --> ${ts(s.t1)}\n${s.text.replace(/\*\*/g, '')}\n`).join('\n');
}

/* ------------------------------------------ the script without AI (template) */

const ROMAN_RE = /^(?=[IVX])(?:X{0,3})(?:IX|IV|V?I{0,3})\.\s*\S/;
const sentenceCase = s => {
  const t = String(s || '').trim();
  if (!t || t !== t.toUpperCase()) return t;
  const lower = t.toLocaleLowerCase('vi');
  return lower.charAt(0).toLocaleUpperCase('vi') + lower.slice(1);
};

/**
 * The structure of text read from a PDF, page by page: headings ("I. ...", "1. ...", "a) ..."),
 * points ("• ..."), notes ("GHI NHỚ | ...") and paragraphs (wrapped lines joined), without the
 * lines repeated on most pages (headers, footers, page numbers).
 */
export function blocksFromPages(pages) {
  const list = (Array.isArray(pages) ? pages : []).map(p => (Array.isArray(p) ? p : []).map(l => String(l || '').replace(/\s+/g, ' ').trim()).filter(Boolean));
  const counts = new Map();
  for (const lines of list) for (const l of new Set(lines)) counts.set(l, (counts.get(l) || 0) + 1);
  const repeated = l => list.length >= 2 && counts.get(l) >= Math.max(2, Math.ceil(list.length / 2));
  const blocks = [];
  for (const lines of list) {
    for (const line of lines) {
      if (repeated(line) || /^(trang|page)\s*\d+(\s*\/\s*\d+)?$/i.test(line) || /\bTrang \d+$/.test(line) || /^\d+$/.test(line)) continue;
      // blanks to fill in on paper ("..........", "______")
      if (line.replace(/[.…_\s-]/g, '').length < line.length * 0.3) continue;
      blocks.push(classifyLine(line));
    }
  }
  return mergeParagraphs(blocks);
}

/** One line of text: a heading, a point, a note or a piece of a paragraph. */
export function classifyLine(line) {
  const text = String(line || '').trim();
  if (ROMAN_RE.test(text) && text.length <= 120) return { type: 'heading', level: 1, text };
  if (/^\d{1,2}\.\s+\S/.test(text) && text.length <= 100 && !/[.:]\s*$/.test(text.replace(/^\d{1,2}\./, ''))) return { type: 'heading', level: 2, text };
  if ((/^[a-zđ]\)\s+\S/.test(text) || /^\d{1,2}\.\d{1,2}\.?\s+\S/.test(text)) && text.length <= 100) return { type: 'heading', level: 3, text };
  const bullet = /^[•●▪◦‣\-–*]\s*(.+)$/.exec(text);
  if (bullet) return { type: 'list', text: bullet[1].trim() };
  const note = /^(GHI NHỚ|LƯU Ý|CHÚ Ý|GHI CHÚ)\s*[|:–-]?\s*(.*)$/u.exec(text);
  if (note) return { type: 'note', text: note[2].trim(), label: note[1] };
  return { type: 'para', text };
}

function mergeParagraphs(blocks) {
  const out = [];
  for (const b of blocks) {
    const prev = out[out.length - 1];
    // a wrapped line goes on with the paragraph, point or note before it
    // (a short line in capitals, as on a title page, is a line of its own)
    const caps = t => t === t.toLocaleUpperCase('vi') && /\p{L}/u.test(t);
    if (
      b.type === 'para' &&
      prev &&
      ['para', 'list', 'note'].includes(prev.type) &&
      !/[.!?:;…»”"]$/.test(prev.text) &&
      !(caps(prev.text) && prev.text.length < 60) &&
      !(caps(b.text) && b.text.length < 60)
    ) {
      prev.text = `${prev.text} ${b.text}`;
      continue;
    }
    out.push({ ...b });
  }
  return out;
}

/**
 * The lesson number and name from the first lines of a curriculum document and its file name:
 * "BÀI 5" then "NHẬP THÀNH", "Bài 5: Nhập thành", or "BÀI 5.pdf".
 */
export function guessLessonMeta(blocks, fileName = '') {
  const texts = (blocks || []).slice(0, 14).map(b => String(b.text || '').trim());
  let lessonNumber = '';
  let lessonTitle = '';
  let courseName = '';
  for (let i = 0; i < texts.length; i++) {
    const m = /^b[àa]i\s*(\d{1,3})\s*[:.\-–—]?\s*(.*)$/iu.exec(texts[i]);
    if (!m) continue;
    lessonNumber = m[1];
    if (i > 0 && /^GIÁO TRÌNH/iu.test(texts[i - 1])) courseName = sentenceCase(texts[i - 1]);
    if (m[2]) lessonTitle = sentenceCase(m[2]);
    else {
      const next = [];
      for (let j = i + 1; j < texts.length && next.length < 3; j++) {
        const t = texts[j];
        if (!t || t !== t.toUpperCase() || /rèn tư duy/iu.test(t) || ROMAN_RE.test(t)) break;
        next.push(t);
      }
      lessonTitle = sentenceCase(next.join(' '));
    }
    break;
  }
  if (!lessonNumber) {
    const m = /b[àa]i\s*[_\- ]?(\d{1,3})/iu.exec(String(fileName || '').normalize('NFC'));
    if (m) lessonNumber = m[1];
  }
  if (!lessonTitle) {
    const firstHeading = (blocks || []).find(b => b.type === 'heading');
    const base = String(fileName || '')
      .replace(/\.[^.]+$/, '')
      .replace(/^b[àa]i\s*\d+\s*[:.\-–—_]?\s*/iu, '')
      .replace(/[_]+/g, ' ')
      .trim();
    lessonTitle = sentenceCase(base) || (firstHeading ? firstHeading.text.replace(/^([IVX]+|\d+)\.\s*/, '') : '') || 'Bài học';
  }
  return { lessonNumber, lessonTitle, courseName };
}

const firstSentence = text => {
  const m = /^(.+?[.!?…])(\s|$)/u.exec(String(text || '').trim());
  return (m ? m[1] : String(text || '')).trim();
};
const shorten = (text, max) => {
  const t = String(text || '').trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), max - 20)).replace(/[,;:\s]+$/, '')}…`;
};
const stripHeadingNumber = text =>
  String(text || '')
    .replace(/^([IVX]+\.|\d{1,2}\.\d{1,2}\.?|\d{1,2}\.|[a-zđ]\))\s*/u, '')
    .trim();
const endSentence = text => `${String(text || '').trim().replace(/[.:;,\s]+$/, '')}${/[.!?…]$/.test(String(text || '').trim()) ? '' : '.'}`;
const isBoilerplate = (text, meta) => {
  const t = String(text || '').trim();
  if (!t) return true;
  if (/rèn tư duy/iu.test(t) && /bản lĩnh/iu.test(t)) return true;
  if (/^huuduy\s*chess$/iu.test(t) || /^giáo trình/iu.test(t)) return true;
  if (/^bài\s*\d+\b/iu.test(t) && t.length < 60) return true;
  if (meta.lessonTitle && t.toLocaleLowerCase('vi') === meta.lessonTitle.toLocaleLowerCase('vi')) return true;
  return false;
};

export const MIN_AUTO_MINUTES = 3;
export const MAX_AUTO_MINUTES = 25;

/**
 * How long the video of a document should be, in whole minutes ("Tự động theo nội dung"): the teacher
 * tells the text in her own words (about 1.2× its length) at about 650 characters a minute, plus the
 * lead-in, title card and summary, a little per part and per page or picture shown on the board.
 */
export function suggestLectureMinutes(doc) {
  const blocks = Array.isArray(doc?.blocks) ? doc.blocks : [];
  const chars = blocks.reduce((n, b) => n + String(b.text || '').length, 0) || Number(doc?.charCount) || 0;
  const parts = blocks.filter(b => b.type === 'heading' && b.level <= 2).length;
  const pictures = doc?.kind === 'pdf' ? Number(doc?.pageCount) || 0 : (doc?.images?.length ?? Number(doc?.imageCount)) || 0;
  const minutes = 1.5 + (chars * 1.2) / 650 + parts * 0.1 + pictures * 0.2;
  return Math.max(MIN_AUTO_MINUTES, Math.min(MAX_AUTO_MINUTES, Math.round(minutes)));
}

/** 'auto' (the length follows the document) or a number of minutes. */
export const isAutoLength = minutes => minutes === 'auto' || !Number(minutes);

/**
 * A script made from the document's own text, without AI: the lead-in names the parts of the lesson,
 * each part of the document becomes a scene (a point per paragraph, the paragraph read aloud), and
 * the summary goes over the parts again. With `minutes` a number, the spoken text is kept near that
 * length; with 'auto' (the default) the whole document is read.
 */
export function templateLessonFromDocument(doc, options = {}) {
  const minutes = options.minutes ?? 'auto';
  if (isAutoLength(minutes)) return buildTemplateLesson(doc, options, Infinity);
  // a number of minutes: the whole video, logo, lead-in, title card and summary included. The text read
  // is cut down until the estimated video fits (the voice reads about 11 characters a second).
  const target = Math.max(1, Number(minutes)) * 60;
  const full = buildTemplateLesson(doc, options, Infinity);
  if (estimateVideoSeconds(full) <= target) return full;
  // the most text that still fits (searched by halves)
  let lo = 0;
  let hi = target * 11;
  let best = buildTemplateLesson(doc, options, 0);
  for (let i = 0; i < 14 && hi - lo > 20; i++) {
    const mid = Math.round((lo + hi) / 2);
    const lesson = buildTemplateLesson(doc, options, mid);
    if (estimateVideoSeconds(lesson) <= target) {
      best = lesson;
      lo = mid;
    } else hi = mid;
  }
  return best;
}

/** The length of a lesson's video in seconds, with speech at about 11 characters a second. */
export function estimateVideoSeconds(lesson) {
  return planVideo(lessonScenes(lesson), speech => speech.length / 11).duration;
}

function buildTemplateLesson(doc, { courseName = '', lessonNumber = '', lessonTitle = '' } = {}, maxChars = Infinity) {
  const blocks = Array.isArray(doc?.blocks) ? doc.blocks : [];
  const meta = guessLessonMeta(blocks, doc?.fileName);
  const number = str(lessonNumber, 8) || meta.lessonNumber;
  const title = str(lessonTitle, MAX_TITLE) || meta.lessonTitle;

  const sections = [];
  let current = null;
  let parent = '';
  const startSection = heading => {
    current = { title: shorten(heading, MAX_TITLE), fen: '', beats: [] };
    sections.push(current);
    if (parent) {
      current.beats.push({ say: endSentence(stripHeadingNumber(parent)), bullet: '' });
      parent = '';
    }
  };
  for (const b of blocks) {
    if (isBoilerplate(b.text, { ...meta, lessonTitle: title })) continue;
    if (b.type === 'heading' && b.level <= 2) {
      // a part with nothing of its own before its first sub-part is said at the start of that sub-part
      if (b.level === 1) parent = '';
      if (current && !current.beats.length && current.level === 1) {
        sections.pop();
        parent = current.title;
      }
      startSection(b.text);
      current.level = b.level;
      continue;
    }
    if (!current) startSection(title);
    if (b.type === 'heading') {
      current.beats.push({ say: endSentence(stripHeadingNumber(b.text)), bullet: `**${stripHeadingNumber(b.text)}**` });
    } else if (b.type === 'list') {
      current.beats.push({ say: b.text, bullet: shorten(b.text, 150) });
    } else if (b.type === 'note') {
      current.beats.push({ say: `Các em ghi nhớ: ${b.text}`, bullet: `**${sentenceCase(b.label || 'Ghi nhớ')}:** ${shorten(b.text, 150)}`, bulletKind: 'note' });
    } else {
      const fenMatch = /\b([pnbrqkPNBRQK1-8]{1,8}(?:\/[pnbrqkPNBRQK1-8]{1,8}){7}(?:\s+[wb]\s+[KQkq-]+\s+(?:[a-h][36]|-)(?:\s+\d+\s+\d+)?)?)\b/.exec(b.text);
      if (fenMatch && drawableFen(fenMatch[1])) {
        if (!current.fen) current.fen = drawableFen(fenMatch[1]);
        current.beats.push({ say: b.text.replace(fenMatch[1], '').trim() || 'Các em hãy quan sát thế cờ sau.', bullet: '', fen: drawableFen(fenMatch[1]) });
        continue;
      }
      current.beats.push({ say: b.text, bullet: shorten(firstSentence(b.text), 130) });
    }
  }
  const kept = sections.filter(s => s.beats.length);

  // too long for the length asked for: read only the first sentence or two of each paragraph
  const total = () => kept.reduce((n, s) => n + s.beats.reduce((m, b) => m + b.say.length, 0), 0);
  // the longest paragraphs are read in part first (their first sentence), then the last parts go
  const longOnes = kept.flatMap(s => s.beats).filter(b => b.say.length > 220).sort((a, b) => b.say.length - a.say.length);
  for (const b of longOnes) {
    if (total() <= maxChars) break;
    b.say = splitSpeech(b.say, 400).slice(0, 1).join(' ');
  }
  // then the end of the lesson goes, a sentence at a time (the first part keeps at least two)
  while (total() > maxChars && kept.length && (kept.length > 1 || kept[0].beats.length > 2)) {
    const last = kept[kept.length - 1];
    last.beats.pop();
    if (!last.beats.length) kept.pop();
  }
  // long paragraphs are read in beats of a sentence or two (the point shows with the first)
  for (const s of kept) {
    const beats = [];
    for (const b of s.beats) {
      const parts = splitSpeech(b.say, 260);
      parts.forEach((p, i) => beats.push({ ...b, say: p, bullet: i === 0 ? b.bullet : '' }));
    }
    s.beats = beats;
  }
  // a part with many points goes on in a new scene, "(tiếp)", so the panel stays readable
  const POINTS_PER_SCENE = 6;
  const scenesOut = [];
  for (const s of kept) {
    let cur = { ...s, beats: [] };
    let points = 0;
    for (const b of s.beats) {
      const long = b.bullet && b.bullet.length > 90 ? 2 : 1;
      if (b.bullet && points + long > POINTS_PER_SCENE && cur.beats.length) {
        scenesOut.push(cur);
        cur = { ...s, title: `${s.title} (tiếp)`, beats: [] };
        points = 0;
      }
      if (b.bullet) points += long;
      cur.beats.push(b);
    }
    if (cur.beats.length) scenesOut.push(cur);
  }
  kept.splice(0, kept.length, ...scenesOut);

  const partTitles = kept
    .filter(s => !/\(tiếp\)$/.test(s.title))
    .map(s => stripHeadingNumber(s.title))
    .filter(t => t && t !== title);
  const objective = kept.find(s => /mục tiêu/iu.test(s.title))?.beats.find(b => b.say.length > 30)?.say || '';
  const hookBeats = [
    { say: `Trong bài học này, chúng ta sẽ cùng nhau tìm hiểu về ${title.charAt(0).toLocaleLowerCase('vi')}${title.slice(1)}.`, bullet: `Chủ đề: **${title}**` },
  ];
  if (objective) hookBeats.push({ say: firstSentence(objective), bullet: '' });
  if (partTitles.length >= 2) {
    const shown = partTitles.slice(0, 6);
    hookBeats.push({ say: `Bài học gồm ${shown.length} phần chính.`, bullet: '' });
    shown.forEach((p, i) => hookBeats.push({ say: `${NUM_WORDS[i]}: ${endSentence(p)}`, bullet: p, bulletKind: 'num' }));
  }
  hookBeats.push({ say: 'Nào, chúng ta cùng bắt đầu!', bullet: '' });

  return normalizeLesson(
    {
      lessonNumber: number,
      lessonTitle: title,
      hook: { title: HOOK_TITLE, fen: '', beats: hookBeats },
      sections: kept.map(s => ({ title: s.title, fen: s.fen, beats: s.beats })),
      summary: {
        points: partTitles.slice(0, 6).map(p => ({ text: p, say: endSentence(p) })),
        closing: 'Các em hãy ôn lại bài và luyện tập thật nhiều nhé!',
      },
    },
    { courseName: str(courseName, 80) || meta.courseName || DEFAULT_COURSE },
  );
}

/** Counts for the script view: scenes, beats, moves and the spoken characters. */
export function lessonStats(lesson) {
  const all = [lesson.hook, ...lesson.sections].filter(Boolean);
  const beats = all.reduce((n, s) => n + s.beats.length, 0);
  const chars = all.reduce((n, s) => n + s.beats.reduce((m, b) => m + b.say.length, 0), 0);
  const boards = all.filter(s => s.fen).length;
  return { scenes: all.length, beats, chars, boards, minutes: Math.round(((chars / 11 + beats * 1.2) / 60) * 10) / 10 };
}

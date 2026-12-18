import assert from 'node:assert/strict';
import test from 'node:test';
import zlib from 'node:zlib';
import { blocksToText, extractDocx, readZipEntries } from '../src/main/docExtract.mjs';
import {
  SPEECH_CHUNK_MAX,
  beatSpeechPieces,
  blocksFromPages,
  guessLessonMeta,
  lessonFileBase,
  lessonScenes,
  normalizeLesson,
  phonetic,
  planVideo,
  resolveMoves,
  speechJobs,
  estimateVideoSeconds,
  splitSpeech,
  suggestLectureMinutes,
  templateLessonFromDocument,
  toSrt,
} from '../src/shared/lectureScript.mjs';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

/* A minimal .docx (zip of XML) for the reader */
function makeZip(files) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const data = Buffer.from(text, 'utf8');
    const comp = zlib.deflateRawSync(data);
    const nameBuf = Buffer.from(name, 'utf8');
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(comp.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    locals.push(local, nameBuf, comp);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(comp.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBuf);
    offset += 30 + nameBuf.length + comp.length;
  }
  const cd = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(Object.keys(files).length, 8);
  eocd.writeUInt16LE(Object.keys(files).length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, eocd]);
}

const para = (text, style = '', num = false) =>
  `<w:p><w:pPr>${style ? `<w:pStyle w:val="${style}"/>` : ''}${num ? '<w:numPr><w:ilvl w:val="0"/></w:numPr>' : ''}</w:pPr><w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;

test('extractDocx reads headings (by style), points and paragraphs', () => {
  const docx = makeZip({
    'word/document.xml': `<?xml version="1.0"?><w:document><w:body>${[
      para('Nhập thành', 'Tieude1'),
      para('Nhập thành là nước đi đặc biệt &amp; hữu ích.'),
      para('Bảo vệ Vua', '', true),
      para('2. Cách thực hiện'),
    ].join('')}</w:body></w:document>`,
    'word/styles.xml': '<w:styles><w:style w:type="paragraph" w:styleId="Tieude1"><w:name w:val="heading 1"/></w:style></w:styles>',
  });
  assert.ok(readZipEntries(docx).has('word/document.xml'));
  const { blocks, images } = extractDocx(docx);
  assert.deepEqual(blocks, [
    { type: 'heading', level: 1, text: 'Nhập thành' },
    { type: 'para', text: 'Nhập thành là nước đi đặc biệt & hữu ích.' },
    { type: 'list', text: 'Bảo vệ Vua' },
    { type: 'heading', level: 2, text: '2. Cách thực hiện' },
  ]);
  assert.equal(images.length, 0);
  assert.match(blocksToText(blocks), /^## Nhập thành\n/);
});

test('blocksFromPages drops repeated headers / page numbers and joins wrapped lines', () => {
  const pages = [
    ['HUUDUYCHESS', 'GIÁO TRÌNH CĂN BẢN', 'BÀI 5', 'NHẬP THÀNH', 'Trang 1'],
    ['HUUDUYCHESS', 'I. Mục tiêu và kiến thức nền', 'Sau bài học, học sinh biết cách nhập thành gần, nhập thành xa và nhận biết khi', 'nào nước nhập thành hợp lệ.', '5.1. Chưa từng nhập thành', '• Bảo vệ Vua: Vua được che chắn.', 'GHI NHỚ | Mỗi bên chỉ được nhập thành một lần.', 'Trang 2'],
  ];
  const blocks = blocksFromPages(pages);
  assert.deepEqual(blocks.map(b => b.type), ['para', 'para', 'para', 'heading', 'para', 'heading', 'list', 'note']);
  assert.equal(blocks[4].text, 'Sau bài học, học sinh biết cách nhập thành gần, nhập thành xa và nhận biết khi nào nước nhập thành hợp lệ.');
  assert.equal(blocks[5].level, 3);
  assert.deepEqual(guessLessonMeta(blocks, 'BÀI 5.pdf'), { lessonNumber: '5', lessonTitle: 'Nhập thành', courseName: 'Giáo trình căn bản' });
});

test('guessLessonMeta falls back to the file name', () => {
  assert.deepEqual(guessLessonMeta([{ type: 'para', text: 'Nội dung' }], 'Bai 7 - Luat chieu.docx'), { lessonNumber: '7', lessonTitle: 'Luat chieu', courseName: '' });
});

test('phonetic spells squares, moves and castling for the voice', () => {
  assert.equal(phonetic('Vua e1 → g1'), 'Vua e một đến giê một');
  assert.equal(phonetic('Txe5+'), 'Tượng ăn e năm, chiếu');
  assert.equal(phonetic('Mf3# rồi 0-0-0'), 'Mã ép ba, chiếu hết rồi nhập thành xa');
  assert.equal(phonetic('exd5 và e8=H'), 'Tốt e ăn đê năm và e tám phong Hậu');
  assert.equal(phonetic('Theo **FIDE** Điều 4.2'), 'Theo Phi đê Điều 4 chấm 2');
});

test('splitSpeech keeps every piece under the limit, at sentence ends first, not at numbers', () => {
  const long = `${'Đây là một câu khá dài, có nhiều ý, cần được đọc chậm rãi để các em nghe rõ. '.repeat(6)}5.1. Chưa từng nhập thành.`;
  const pieces = splitSpeech(long, 120);
  assert.ok(pieces.length > 3);
  assert.ok(pieces.every(p => p.length <= 120));
  assert.ok(pieces.some(p => p.includes('5.1. Chưa từng nhập thành.')));
  for (const piece of beatSpeechPieces(`${'Mã đi f3 rồi Tượng c4, '.repeat(20)}xong.`)) assert.ok(piece.speech.length <= SPEECH_CHUNK_MAX);
});

test('resolveMoves plays legal SAN, stops at the first wrong move, and moves pieces on boards without kings', () => {
  const ok = resolveMoves(START, ['e4', 'e5', 'Nf3', 'Ke7', 'Qxh8']);
  assert.deepEqual(ok.moves.map(m => m.uci), ['e2e4', 'e7e5', 'g1f3', 'e8e7']);
  const raw = resolveMoves('N7/8/8/8/4N3/8/8/8 w - - 0 1', ['e4f6', 'zz']);
  assert.deepEqual(raw.moves.map(m => m.uci), ['e4f6']);
});

test('normalizeLesson cleans what Claude writes and accepts its own output again', () => {
  const raw = {
    lessonNumber: 'Bài 6',
    lessonTitle: '  Nguyên tắc ra quân ',
    hook: { title: '', fen: START, beats: [{ say: 'Các em có biết?', bullet: '', bulletKind: 'weird', moves: ['e4', 'e5'], highlights: ['d4', 'z9', 'e4'], arrows: ['g1-f3', 'bad'], think: 99 }] },
    sections: [
      { title: 'Trung tâm', fen: 'not a fen', beats: [{ say: 'Trung tâm là gì?', bullet: '**d4, e4**', bulletKind: 'note', moves: ['e4'], highlights: ['d4'] }] },
      { title: 'Trống', fen: '', beats: [{ say: '', bullet: '' }] },
    ],
    summary: { points: [{ text: 'Chiếm trung tâm', say: '' }], closing: 'Hẹn gặp lại!' },
  };
  const lesson = normalizeLesson(raw);
  assert.equal(lesson.lessonNumber, '6');
  assert.equal(lesson.lessonTitle, 'Nguyên tắc ra quân');
  const b = lesson.hook.beats[0];
  assert.equal(b.bulletKind, 'dot');
  assert.deepEqual(b.moves.map(m => m.san), ['e4', 'e5']);
  assert.deepEqual(b.highlights, ['d4', 'e4']);
  assert.deepEqual(b.arrows, ['g1f3']);
  assert.equal(b.think, 15);
  // a scene without a board drops board actions; empty scenes go
  assert.equal(lesson.sections.length, 1);
  assert.equal(lesson.sections[0].fen, '');
  assert.deepEqual(lesson.sections[0].beats[0].moves, []);
  assert.equal(lesson.summary.points[0].say, 'Chiếm trung tâm');
  assert.deepEqual(normalizeLesson(lesson), lesson);
  assert.equal(lessonFileBase(lesson), 'Bai06_Nguyen_tac_ra_quan');
});

test('the video has the logo, the lead-in before the title card, the parts, the summary and the goodbye', () => {
  const doc = {
    fileName: 'BÀI 5.pdf',
    blocks: blocksFromPages([
      ['GIÁO TRÌNH CĂN BẢN', 'BÀI 5', 'NHẬP THÀNH'],
      ['I. Mục tiêu', 'Sau bài học, học sinh biết nhập thành.', '1. Nhập thành là gì?', 'Nhập thành là nước đi đặc biệt của Vua.', '2. Cách thực hiện', 'Vua đi hai ô về phía Xe.'],
    ]),
  };
  const lesson = templateLessonFromDocument(doc, { minutes: 5 });
  assert.equal(lesson.lessonTitle, 'Nhập thành');
  assert.equal(lesson.hook.beats[0].say, 'Trong bài học này, chúng ta sẽ cùng nhau tìm hiểu về nhập thành.');
  assert.equal(lesson.hook.beats.at(-1).say, 'Nào, chúng ta cùng bắt đầu!');
  const scenes = lessonScenes(lesson);
  assert.deepEqual(scenes.map(s => s.kind), ['logo', 'full', 'title', 'full', 'full', 'full', 'full', 'outro']);
  assert.equal(scenes[1].title, 'Bài học hôm nay có gì?');
  assert.equal(scenes[2].beats[1].say, 'Hôm nay chúng ta học Bài 5: Nhập thành.');

  const plan = planVideo(scenes, speech => speech.length / 10);
  assert.equal(plan.scenes.length, scenes.length);
  let t = 0;
  for (const s of plan.scenes) {
    assert.equal(s.start, t);
    t += s.duration;
    for (const c of s.clips) assert.ok(c.t >= 0 && c.t + c.duration <= s.duration);
  }
  assert.equal(plan.duration, t);
  // the logo and the goodbye have no subtitles
  assert.ok(plan.subtitles.every(sub => sub.t0 >= plan.scenes[1].start && sub.t1 <= plan.scenes.at(-1).start + 0.2));
  assert.match(toSrt(plan.subtitles.slice(0, 1)), /^1\n00:00:\d\d,\d{3} --> 00:00:\d\d,\d{3}\n/);
  const jobs = speechJobs(scenes);
  assert.equal(new Set(jobs.map(j => j.key)).size, jobs.length);
});

test('planVideo times moves, marks and the thinking countdown inside the beat', () => {
  const lesson = normalizeLesson({
    lessonTitle: 'Thử',
    hook: { title: '', fen: '', beats: [] },
    sections: [{ title: 'Bài tập', fen: START, beats: [{ say: 'Trắng đi.', moves: ['e4', 'e5'], highlights: ['e4'], think: 5 }] }],
    summary: { points: [], closing: '' },
  });
  const plan = planVideo(lessonScenes(lesson, { includeLogo: false }), () => 1);
  const scene = plan.scenes.find(s => s.title === 'Bài tập');
  assert.equal(scene.kind, 'split');
  const moves = scene.events.filter(e => e.type === 'move');
  assert.deepEqual(moves.map(m => m.uci), ['e2e4', 'e7e5']);
  const hl = scene.events.find(e => e.type === 'hl');
  assert.ok(hl.t > moves[1].t);
  const cd = scene.events.find(e => e.type === 'countdown');
  assert.equal(cd.seconds, 5);
  assert.ok(scene.duration >= cd.t + 5);
});

test('the automatic length follows the amount of content, within bounds', () => {
  const doc = (chars, parts, pages) => ({
    kind: 'pdf',
    pageCount: pages,
    blocks: [
      ...Array.from({ length: parts }, (_, i) => ({ type: 'heading', level: 2, text: `${i + 1}. Phần` })),
      { type: 'para', text: 'x'.repeat(chars) },
    ],
  });
  const short = suggestLectureMinutes(doc(1500, 4, 4));
  const long = suggestLectureMinutes(doc(6000, 8, 6));
  assert.ok(short >= 3 && short < long, `${short} < ${long}`);
  assert.equal(suggestLectureMinutes(doc(0, 0, 0)), 3);
  assert.equal(suggestLectureMinutes(doc(100000, 40, 60)), 25);
});

test('without AI, the automatic length reads the whole document; a number of minutes shortens it', () => {
  const para = 'Đây là một đoạn giảng khá dài về luật cờ, có nhiều câu. Mỗi câu nói một ý riêng để các em dễ nhớ. Câu thứ ba bổ sung thêm ví dụ minh họa cụ thể.';
  // (each page's text differs: lines repeated on most pages are dropped as headers / footers)
  const pages = [['BÀI 9', 'LUẬT CỜ'], ...Array.from({ length: 12 }, (_, i) => [`${i + 1}. Phần ${i + 1}`, `${para} Ý ${i}a.`, `${para} Ý ${i}b.`])];
  const doc = { fileName: 'BÀI 9.pdf', blocks: blocksFromPages(pages) };
  const spoken = lesson => lesson.sections.reduce((n, s) => n + s.beats.reduce((m, b) => m + b.say.length, 0), 0);
  const auto = templateLessonFromDocument(doc);
  const short = templateLessonFromDocument(doc, { minutes: 2 });
  assert.equal(auto.sections.filter(s => !/tiếp/.test(s.title)).length, 12);
  assert.ok(spoken(auto) >= 12 * 2 * para.length);
  assert.ok(spoken(short) < spoken(auto));
  // a number of minutes is the length of the whole video, and as much of the text as fits is kept
  const full = estimateVideoSeconds(auto);
  const four = templateLessonFromDocument(doc, { minutes: 4 });
  assert.ok(full > 4 * 60, `the document needs more than 4 minutes (${full}s)`);
  assert.ok(estimateVideoSeconds(four) <= 4 * 60);
  assert.ok(estimateVideoSeconds(four) > 3 * 60, `${estimateVideoSeconds(four)}s`);
});

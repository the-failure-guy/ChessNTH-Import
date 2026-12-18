/**
 * "Tạo video bài giảng": a curriculum document (Word / PDF, from the computer or the library) becomes a
 * lecture video saved on this computer. Three steps in one dialog:
 *   1. Tài liệu  — the file, the lesson number / name, the length, Claude AI or the document's own text;
 *   2. Kịch bản  — the script to read and change (the lead-in first), saved / opened as .json;
 *   3. Video     — the server's voice reads every sentence, then the video plays and is recorded,
 *                  and is saved with its subtitles (.srt) and its script (.kichban.json).
 */
import { getLang, tr } from '../shared/i18n.mjs';
import {
  DEFAULT_COURSE,
  SUMMARY_TITLE,
  lessonFileBase,
  lessonHeading,
  lessonScenes,
  lessonStats,
  normalizeLesson,
  planVideo,
  speechJobs,
  toSrt,
} from '../shared/lectureScript.mjs';
import { H, W, createLectureRenderer, loadLectureAssets, pickRecorderFormat, playLecture, trimSilence } from './lectureCanvas.js';
import { escapeHtml, openModal, showToast } from './uiUtils.js';

const MAX_DROP_BYTES = 40 * 1024 * 1024;
const AUDIENCES = [
  { value: 'học sinh nhỏ tuổi mới học cờ', vi: 'Học sinh nhỏ tuổi mới học cờ', en: 'Young beginners' },
  { value: 'học sinh đã biết luật cờ, đang học nâng cao', vi: 'Học sinh đã biết luật, học nâng cao', en: 'Pupils who know the rules' },
  { value: 'người lớn mới học cờ', vi: 'Người lớn mới học cờ', en: 'Adult beginners' },
];

const fmtTime = sec => {
  const s = Math.max(0, Math.round(sec));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
};

function readFileAsBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ''));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

/**
 * Opens the dialog. `libraryDocument` ({ owner, documentId, fileName, title }) starts it with a
 * document of the web library ("⋯ › Tạo video bài giảng").
 */
export async function openLectureStudio({ libraryDocument = null } = {}) {
  const api = window.hdcStudio.lecture;
  const init = await window.hdcStudio.getInitState();
  const config = init?.config || {};
  const S = {
    step: 'source',
    doc: null,
    form: {
      lessonNumber: '',
      lessonTitle: '',
      courseName: config.lectureCourseName || DEFAULT_COURSE,
      minutes: Number(config.lectureMinutes) > 0 ? Number(config.lectureMinutes) : 'auto', // 'auto' = follows the document
      audience: AUDIENCES[0].value,
      extraNotes: '',
      useAi: config.lectureUseAi === true,
      review: config.lectureReview === true, // show the script to edit before the video is made
      videoName: '',
    },
    nameTouched: false, // the video name was typed: it no longer follows the lesson name
    moreOpen: false,
    ai: { hasKey: false, envKey: false },
    lesson: null,
    mode: '',
    busy: '',
    abort: null,
    buffers: new Map(),
    assets: null,
    resolution: config.lectureResolution === '720' ? '720' : '1080',
    monitor: true,
    outputDir: '',
    result: null,
  };
  let body = null;
  let closeModal = null;

  const statusAi = await api.aiStatus();
  if (statusAi.ok) S.ai = { hasKey: statusAi.hasKey, envKey: statusAi.envKey };
  // Claude only when chosen before and a key is there: otherwise the free way
  if (!S.ai.hasKey && !S.ai.envKey) S.form.useAi = false;
  const dirRes = await api.outputDir();
  if (dirRes.ok) S.outputDir = dirRes.dir;

  const check = res => {
    if (res?.ok) return true;
    if (res?.code !== 'canceled') showToast(res?.error || tr('Có lỗi xảy ra.', 'Something went wrong.'), 'error', 7000);
    return false;
  };

  /* ------------------------------------------------------------ helpers */

  const setStatus = (text, pct = null, tone = '') => {
    const el = body?.querySelector('#lv-status');
    if (!el) return;
    el.hidden = !text;
    el.className = `lv-status${tone ? ` ${tone}` : ''}`;
    el.querySelector('.lv-status-text').textContent = text || '';
    const bar = el.querySelector('.lv-bar');
    bar.hidden = pct === null;
    if (pct !== null) bar.firstElementChild.style.width = `${Math.max(0, Math.min(100, pct))}%`;
  };

  const steps = () => `
    <ol class="lv-steps">
      ${(S.form.review || S.step === 'script'
        ? [
            ['source', tr('1. Tài liệu', '1. Document')],
            ['script', tr('2. Kịch bản', '2. Script')],
            ['video', tr('3. Video', '3. Video')],
          ]
        : [
            ['source', tr('1. Tài liệu', '1. Document')],
            ['video', tr('2. Video', '2. Video')],
          ]
      )
        .map(([k, label]) => `<li class="${S.step === k ? 'active' : ''}">${escapeHtml(label)}</li>`)
        .join('')}
    </ol>`;

  const statusBox = `<div class="lv-status" id="lv-status" hidden><span class="lv-status-text"></span><div class="lv-bar" hidden><span></span></div></div>`;

  function render() {
    if (!body) return;
    if (S.step === 'source') renderSource();
    else if (S.step === 'script') renderScript();
    else renderVideo();
  }

  /* --------------------------------------------------- step 1: the document */

  /** The video's default name: "Bài 5 - Nhập thành" (no ":" — it cannot be in a Windows file name). */
  const defaultVideoName = () => {
    const title = S.form.lessonTitle.trim() || S.doc?.meta?.lessonTitle || '';
    const num = S.form.lessonNumber.trim();
    return [num ? `Bài ${num}` : '', title].filter(Boolean).join(' - ') || (S.doc?.fileName || '').replace(/\.[^.]+$/, '');
  };
  const syncVideoName = () => {
    if (S.nameTouched) return;
    S.form.videoName = defaultVideoName();
    const el = body?.querySelector('#lv-name');
    if (el) el.value = S.form.videoName;
  };

  function renderSource() {
    const d = S.doc;
    const f = S.form;
    // the length the video will have: Claude retells the lesson (longer), without AI the text is read as it is
    const autoMinutes = d ? (f.useAi ? d.suggestedMinutes : d.templateMinutes) : 0;
    const aiState = S.ai.hasKey
      ? `<span class="badge badge-success">${escapeHtml(tr('Đã lưu khóa', 'Key saved'))}</span> <button type="button" class="btn btn-sm btn-ghost" id="lv-ai-clear">${escapeHtml(tr('Xóa khóa', 'Remove key'))}</button>`
      : S.ai.envKey
        ? `<span class="badge badge-success">${escapeHtml(tr('Dùng ANTHROPIC_API_KEY của máy', 'Using this computer’s ANTHROPIC_API_KEY'))}</span>`
        : `<div class="lv-key-row"><input type="password" class="input" id="lv-ai-key" placeholder="sk-ant-..." autocomplete="off" /><button type="button" class="btn btn-outline" id="lv-ai-save">${escapeHtml(tr('Lưu khóa', 'Save key'))}</button></div>`;
    const modeLabel = f.useAi ? tr('Claude AI viết kịch bản', 'Claude AI writes the script') : tr('Không dùng AI', 'Without AI');
    const lengthLabel = f.minutes === 'auto' ? tr('độ dài tự động', 'automatic length') : tr(`${f.minutes} phút`, `${f.minutes} min`);
    body.innerHTML = `
      ${steps()}
      <div class="lv-drop ${d ? 'has-doc' : ''}" id="lv-drop">
        ${
          d
            ? `<div class="lv-doc">
                 <span class="badge badge-neutral">${d.kind === 'pdf' ? 'PDF' : 'Word'}</span>
                 <strong>${escapeHtml(d.fileName)}</strong>
                 <span class="field-hint">${escapeHtml(
                   [
                     d.pageCount ? tr(`${d.pageCount} trang`, `${d.pageCount} pages`) : '',
                     tr(`${d.charCount.toLocaleString()} ký tự`, `${d.charCount.toLocaleString()} characters`),
                     d.imageCount ? tr(`${d.imageCount} hình`, `${d.imageCount} pictures`) : '',
                     f.minutes === 'auto' ? tr(`video ≈ ${autoMinutes} phút`, `video ≈ ${autoMinutes} min`) : tr(`video ≈ ${f.minutes} phút`, `video ≈ ${f.minutes} min`),
                   ]
                     .filter(Boolean)
                     .join(' · '),
                 )}</span>
                 <button type="button" class="btn btn-sm btn-ghost" id="lv-pick">${escapeHtml(tr('Đổi file...', 'Change file...'))}</button>
               </div>`
            : `<p>${escapeHtml(tr('Kéo thả file giáo trình Word (.docx) hoặc PDF vào đây', 'Drop a Word (.docx) or PDF curriculum file here'))}</p>
               <button type="button" class="btn btn-primary" id="lv-pick">${escapeHtml(tr('Chọn file trên máy...', 'Choose a file...'))}</button>`
        }
      </div>
      <div class="lv-quick" ${d ? '' : 'hidden'}>
        <label class="field-group"><span class="field-label">${escapeHtml(tr('Tên video', 'Video name'))}</span>
          <input class="input lv-name" id="lv-name" value="${escapeHtml(f.videoName)}" maxlength="100" placeholder="${escapeHtml(tr('VD: Bài 5 - Nhập thành', 'e.g. Lesson 5 - Castling'))}" /></label>
        <div class="field-group"><span class="field-label">${escapeHtml(tr('Lưu vào', 'Save to'))}</span>
          <div class="lv-dir"><code title="${escapeHtml(S.outputDir)}">${escapeHtml(S.outputDir)}</code><button type="button" class="btn btn-outline" id="lv-dir">${escapeHtml(tr('Chọn chỗ lưu...', 'Choose folder...'))}</button></div></div>
      </div>
      <details class="lv-more" ${S.moreOpen ? 'open' : ''}>
        <summary>${escapeHtml(tr('Tùy chọn khác', 'More options'))} <span class="field-hint">— ${escapeHtml(`${modeLabel}, ${lengthLabel}${f.review ? tr(', xem kịch bản trước', ', review the script first') : ''}`)}</span></summary>
        <div class="lv-grid">
          <label class="field-group"><span class="field-label">${escapeHtml(tr('Số bài', 'Lesson no.'))}</span>
            <input class="input" id="lv-num" value="${escapeHtml(f.lessonNumber)}" placeholder="5" maxlength="8" /></label>
          <label class="field-group lv-span2"><span class="field-label">${escapeHtml(tr('Tên bài', 'Lesson name'))}</span>
            <input class="input" id="lv-title" value="${escapeHtml(f.lessonTitle)}" placeholder="${escapeHtml(tr('VD: Nhập thành', 'e.g. Castling'))}" maxlength="120" /></label>
          <label class="field-group"><span class="field-label">${escapeHtml(tr('Tên giáo trình', 'Course name'))}</span>
            <input class="input" id="lv-course" value="${escapeHtml(f.courseName)}" maxlength="80" /></label>
          <label class="field-group lv-span2"><span class="field-label">${escapeHtml(tr('Độ dài video', 'Video length'))}</span>
            <select class="input" id="lv-min" title="${escapeHtml(tr('Tự động: bài ít nội dung thì video ngắn, bài nhiều nội dung thì video dài; giảng đủ mọi ý, không kéo dài, không cắt bớt.', 'Automatic: a short lesson makes a short video, a long one a long video.'))}">
              <option value="auto" ${f.minutes === 'auto' ? 'selected' : ''}>${escapeHtml(
                d ? tr(`Tự động theo nội dung (≈ ${autoMinutes} phút)`, `Automatic from the content (≈ ${autoMinutes} min)`) : tr('Tự động theo nội dung', 'Automatic from the content'),
              )}</option>
              ${[...new Set([3, 5, 8, 10, 15, 20, ...(f.minutes === 'auto' ? [] : [f.minutes])])]
                .sort((a, b) => a - b)
                .map(n => `<option value="${n}" ${f.minutes === n ? 'selected' : ''}>${escapeHtml(tr(`${n} phút`, `${n} min`))}</option>`)
                .join('')}
            </select></label>
        </div>
        <fieldset class="lv-mode">
          <legend class="field-label">${escapeHtml(tr('Ai viết kịch bản?', 'Who writes the script?'))}</legend>
          <label class="lv-radio"><input type="radio" name="lv-mode" value="template" ${f.useAi ? '' : 'checked'} />
            <span><strong>${escapeHtml(tr('Không dùng AI (miễn phí)', 'Without AI (free)'))}</strong>
            <span class="field-hint">${escapeHtml(tr('Đọc theo đúng chữ trong tài liệu: mỗi mục là một cảnh, phần dẫn dắt nêu các phần của bài.', 'Reads the document’s own text: one scene per part, the lead-in names the parts.'))}</span></span></label>
          <label class="lv-radio"><input type="radio" name="lv-mode" value="ai" ${f.useAi ? 'checked' : ''} />
            <span><strong>${escapeHtml(tr('Claude AI viết (có phí)', 'Claude AI (paid)'))}</strong>
            <span class="field-hint">${escapeHtml(
              tr(
                'Phần dẫn dắt hấp dẫn hơn, giảng lại bằng lời, đi quân minh họa trên bàn cờ. Nội dung tài liệu được gửi tới Claude API (Anthropic), tính phí theo tài khoản Claude Console.',
                'An engaging lead-in, the lesson told in spoken words, moves shown on the board. The document is sent to the Claude API (Anthropic), billed to your Claude Console account.',
              ),
            )}</span></span></label>
          <div class="lv-ai" ${f.useAi ? '' : 'hidden'}>
            <div class="lv-ai-row"><span class="field-label">${escapeHtml(tr('Khóa Claude API', 'Claude API key'))}</span> ${aiState}</div>
            <div class="lv-grid">
              <label class="field-group lv-span2"><span class="field-label">${escapeHtml(tr('Người xem', 'Audience'))}</span>
                <select class="input" id="lv-aud">${AUDIENCES.map(a => `<option value="${escapeHtml(a.value)}" ${a.value === f.audience ? 'selected' : ''}>${escapeHtml(tr(a.vi, a.en))}</option>`).join('')}</select></label>
              <label class="field-group lv-span3"><span class="field-label">${escapeHtml(tr('Dặn thêm (không bắt buộc)', 'Extra notes (optional)'))}</span>
                <input class="input" id="lv-notes" value="${escapeHtml(f.extraNotes)}" placeholder="${escapeHtml(tr('VD: nhấn mạnh 7 điều kiện nhập thành, thêm 2 câu hỏi nhanh', 'e.g. stress the castling rules'))}" maxlength="2000" /></label>
            </div>
          </div>
        </fieldset>
        <label class="lv-check"><input type="checkbox" id="lv-review" ${f.review ? 'checked' : ''} /> ${escapeHtml(tr('Xem và sửa kịch bản trước khi tạo video', 'Review and edit the script before making the video'))}</label>
        <button type="button" class="btn btn-sm btn-ghost" id="lv-open-json">${escapeHtml(tr('Mở kịch bản đã lưu (.json)...', 'Open a saved script (.json)...'))}</button>
      </details>
      ${statusBox}
      <div class="modal-actions">
        <span class="lv-flex"></span>
        <button type="button" class="btn btn-outline" id="lv-cancel-script" hidden>${escapeHtml(tr('Dừng', 'Stop'))}</button>
        <button type="button" class="btn btn-primary" id="lv-make-script" ${d ? '' : 'disabled'}>${escapeHtml(f.review ? tr('Tạo kịch bản →', 'Make the script →') : tr('Tạo video', 'Make the video'))}</button>
      </div>`;

    body.querySelector('#lv-pick')?.addEventListener('click', () => loadDocument({}));
    body.querySelector('.lv-more').addEventListener('toggle', e => (S.moreOpen = e.target.open));
    body.querySelector('#lv-name').addEventListener('input', e => {
      S.form.videoName = e.target.value;
      S.nameTouched = Boolean(e.target.value.trim());
    });
    body.querySelector('#lv-dir').addEventListener('click', chooseFolder);
    const bind = (sel, key, fn = v => v) => body.querySelector(sel)?.addEventListener('input', e => (S.form[key] = fn(e.target.value)));
    bind('#lv-num', 'lessonNumber', v => v.trim());
    bind('#lv-title', 'lessonTitle');
    body.querySelector('#lv-num').addEventListener('input', syncVideoName);
    body.querySelector('#lv-title').addEventListener('input', syncVideoName);
    bind('#lv-course', 'courseName');
    body.querySelector('#lv-min')?.addEventListener('change', e => {
      S.form.minutes = e.target.value === 'auto' ? 'auto' : Number(e.target.value);
      renderSource();
    });
    bind('#lv-notes', 'extraNotes');
    body.querySelector('#lv-aud')?.addEventListener('change', e => (S.form.audience = e.target.value));
    body.querySelectorAll('input[name="lv-mode"]').forEach(r =>
      r.addEventListener('change', () => {
        S.form.useAi = r.value === 'ai' && r.checked;
        renderSource();
      }),
    );
    body.querySelector('#lv-review').addEventListener('change', e => {
      S.form.review = e.target.checked;
      renderSource();
    });
    body.querySelector('#lv-ai-save')?.addEventListener('click', async () => {
      const res = await api.saveAiKey({ key: body.querySelector('#lv-ai-key').value, lang: getLang() });
      if (!check(res)) return;
      S.ai.hasKey = true;
      showToast(tr('Đã lưu khóa Claude API (mã hóa trên máy này).', 'Claude API key saved (encrypted on this computer).'), 'success');
      renderSource();
    });
    body.querySelector('#lv-ai-clear')?.addEventListener('click', async () => {
      if (!check(await api.clearAiKey())) return;
      S.ai.hasKey = false;
      renderSource();
    });
    body.querySelector('#lv-open-json').addEventListener('click', openSavedScript);
    body.querySelector('#lv-make-script').addEventListener('click', makeScript);
    body.querySelector('#lv-cancel-script').addEventListener('click', () => api.cancelScript());
    if (d && !S.nameTouched) body.querySelector('#lv-name').select();
  }

  async function chooseFolder() {
    if (S.busy) return;
    const res = await api.chooseOutputDir({ title: tr('Chọn chỗ lưu video bài giảng', 'Choose where to save lecture videos') });
    if (!res?.ok) return;
    S.outputDir = res.dir;
    body?.querySelectorAll('.lv-dir code').forEach(el => {
      el.textContent = res.dir;
      el.title = res.dir;
    });
  }

  /** A file dropped anywhere on the dialog while choosing the document. */
  async function onDrop(e) {
    if (S.step !== 'source' || S.busy || ![...(e.dataTransfer?.types || [])].includes('Files')) return;
    e.preventDefault();
    body?.querySelector('#lv-drop')?.classList.remove('drag');
    const file = [...(e.dataTransfer?.files || [])][0];
    if (!file) return;
    if (!/\.(pdf|docx?)$/i.test(file.name)) return showToast(tr('Chỉ nhận file Word (.docx) hoặc PDF.', 'Only Word (.docx) or PDF files.'), 'warning');
    if (file.size > MAX_DROP_BYTES) return showToast(tr('File quá lớn (tối đa 40 MB).', 'The file is too large (maximum 40 MB).'), 'warning');
    await loadDocument({ fileName: file.name, contentBase64: await readFileAsBase64(file) });
  }

  async function loadDocument(opts) {
    if (S.busy) return;
    S.busy = 'load';
    setStatus(tr('Đang đọc tài liệu...', 'Reading the document...'), null);
    const res = await api.loadDocument({ ...opts, title: tr('Chọn file giáo trình', 'Choose a curriculum file'), lang: getLang() });
    S.busy = '';
    setStatus('');
    if (!check(res) || res.canceled) return;
    S.doc = res.document;
    S.lesson = null;
    S.result = null;
    S.buffers.clear();
    // what the document says, unless already typed
    S.form.lessonNumber = res.document.meta.lessonNumber || '';
    S.form.lessonTitle = res.document.meta.lessonTitle || '';
    if (res.document.meta.courseName && !config.lectureCourseName) S.form.courseName = res.document.meta.courseName;
    S.nameTouched = false;
    S.form.videoName = defaultVideoName();
    renderSource();
  }

  async function makeScript() {
    if (!S.doc || S.busy) return;
    const f = S.form;
    if (!f.videoName.trim()) {
      showToast(tr('Hãy đặt tên video.', 'Please name the video.'), 'warning');
      body.querySelector('#lv-name')?.focus();
      return;
    }
    if (f.useAi && !S.ai.hasKey && !S.ai.envKey) {
      S.moreOpen = true;
      renderSource();
      showToast(tr('Hãy dán khóa Claude API, hoặc chọn "Không dùng AI".', 'Paste a Claude API key, or choose "Without AI".'), 'warning', 6000);
      return;
    }
    window.hdcStudio.saveConfig({ lectureCourseName: f.courseName, lectureMinutes: f.minutes, lectureUseAi: f.useAi, lectureReview: f.review }).catch(() => {});
    S.busy = 'script';
    for (const el of body.querySelectorAll('.lv-quick input, .lv-quick button, .lv-more input, .lv-more select, .lv-more button, #lv-make-script, #lv-pick')) el.disabled = true;
    body.querySelector('#lv-cancel-script').hidden = !f.useAi;
    const started = Date.now();
    setStatus(
      f.useAi ? tr('Claude đang đọc tài liệu và viết kịch bản (thường mất 1–3 phút)...', 'Claude is reading the document and writing the script (usually 1–3 minutes)...') : tr('Đang dựng kịch bản...', 'Building the script...'),
      null,
    );
    const offProgress = api.onScriptProgress(({ chars }) =>
      setStatus(tr(`Claude đang viết kịch bản... ${chars.toLocaleString()} ký tự · ${fmtTime((Date.now() - started) / 1000)}`, `Claude is writing... ${chars.toLocaleString()} characters · ${fmtTime((Date.now() - started) / 1000)}`), null),
    );
    const res = await api.buildScript({
      docId: S.doc.docId,
      useAi: f.useAi,
      options: { courseName: f.courseName, lessonNumber: f.lessonNumber, lessonTitle: f.lessonTitle, minutes: f.minutes, audience: f.audience, extraNotes: f.extraNotes },
      lang: getLang(),
    });
    offProgress();
    S.busy = '';
    if (!check(res)) {
      setStatus('');
      if (body) renderSource();
      return;
    }
    S.lesson = res.lesson;
    S.mode = res.mode;
    S.buffers.clear();
    S.result = null;
    if (f.review) {
      S.step = 'script';
      render();
      return;
    }
    // straight on: the voice, the recording, saved under the name and in the folder chosen
    S.step = 'video';
    render();
    run(true);
  }

  async function openSavedScript() {
    const res = await window.hdcStudio.openTextFile({ title: tr('Mở kịch bản', 'Open a script'), filters: [{ name: 'JSON', extensions: ['json'] }] });
    if (!res?.ok || res.canceled) return;
    try {
      const raw = JSON.parse(res.content);
      const lesson = normalizeLesson(raw.lesson || raw, { courseName: S.form.courseName });
      if (!lesson.sections.length) throw new Error('empty');
      S.lesson = lesson;
      S.mode = 'file';
      S.buffers.clear();
      S.step = 'script';
      render();
    } catch {
      showToast(tr('File này không phải kịch bản bài giảng.', 'This file is not a lecture script.'), 'error');
    }
  }

  /* ------------------------------------------------------ step 2: the script */

  const sceneList = () => [
    { key: 'hook', scene: S.lesson.hook, label: tr('Phần dẫn dắt', 'Lead-in') },
    ...S.lesson.sections.map((scene, i) => ({ key: `s${i}`, scene, label: tr(`Cảnh ${i + 1}`, `Scene ${i + 1}`) })),
  ];
  const sceneByKey = key => (key === 'hook' ? S.lesson.hook : S.lesson.sections[Number(key.slice(1))]);

  function beatChips(b) {
    const chips = [];
    if (b.fen) chips.push(tr('thế cờ mới', 'new position'));
    if (b.moves.length) chips.push(`♟ ${b.moves.map(m => m.san).join(' ')}`);
    if (b.highlights.length) chips.push(tr(`tô ${b.highlights.length} ô`, `${b.highlights.length} squares`));
    if (b.arrows.length) chips.push(tr(`${b.arrows.length} mũi tên`, `${b.arrows.length} arrows`));
    if (b.think) chips.push(tr(`⏱ ${b.think}s suy nghĩ`, `⏱ ${b.think}s to think`));
    if (b.newTitle) chips.push(`${tr('tiêu đề', 'title')}: ${b.newTitle}`);
    return chips.map(c => `<span class="lv-chip">${escapeHtml(c)}</span>`).join('');
  }

  function renderScript() {
    const L = S.lesson;
    const stats = lessonStats(L);
    const scrollTop = body.querySelector('.lv-script')?.scrollTop || 0;
    body.innerHTML = `
      ${steps()}
      <div class="lv-script-head">
        <div class="lv-grid lv-grid-tight">
          <label class="field-group"><span class="field-label">${escapeHtml(tr('Số bài', 'No.'))}</span><input class="input" data-lesson="lessonNumber" value="${escapeHtml(L.lessonNumber)}" maxlength="8" /></label>
          <label class="field-group lv-span3"><span class="field-label">${escapeHtml(tr('Tên bài', 'Lesson name'))}</span><input class="input" data-lesson="lessonTitle" value="${escapeHtml(L.lessonTitle)}" maxlength="120" /></label>
        </div>
        <p class="field-hint">${escapeHtml(
          tr(
            `${S.mode === 'ai' ? 'Claude đã viết' : S.mode === 'file' ? 'Kịch bản mở từ file' : 'Kịch bản dựng từ chữ trong tài liệu'}: ${stats.scenes} cảnh, ${stats.beats} câu, ${stats.boards} cảnh có bàn cờ — video khoảng ${stats.minutes} phút. Logo, lời chào "Hôm nay chúng ta học ${lessonHeading(L)}" và lời tạm biệt được thêm tự động. Sửa lời giảng tùy ý; dấu **...** làm nổi chữ trên bảng.`,
            `${stats.scenes} scenes, ${stats.beats} sentences, ${stats.boards} with a board — about ${stats.minutes} min. The logo, greeting and goodbye are added. Edit freely; **...** highlights words on the panel.`,
          ),
        )}</p>
      </div>
      <div class="lv-script">
        ${sceneList()
          .map(
            ({ key, scene, label }) => `
          <section class="lv-scene">
            <div class="lv-scene-head"><span class="badge ${key === 'hook' ? 'badge-warning' : 'badge-neutral'}">${escapeHtml(label)}</span>
              ${scene.fen ? `<span class="lv-chip">${escapeHtml(tr('có bàn cờ', 'board'))}</span>` : ''}
              <input class="input lv-scene-title" data-scene="${key}" data-field="title" value="${escapeHtml(scene.title)}" maxlength="120" />
              ${key !== 'hook' ? `<button type="button" class="btn btn-sm btn-ghost" data-del-scene="${key}" title="${escapeHtml(tr('Xóa cảnh', 'Delete scene'))}">✕</button>` : ''}
            </div>
            ${scene.beats
              .map(
                (b, i) => `
              <div class="lv-beat">
                <textarea class="input" rows="2" data-scene="${key}" data-beat="${i}" data-field="say" placeholder="${escapeHtml(tr('Lời giảng', 'Spoken text'))}">${escapeHtml(b.say)}</textarea>
                <div class="lv-beat-side">
                  <input class="input" data-scene="${key}" data-beat="${i}" data-field="bullet" value="${escapeHtml(b.bullet)}" placeholder="${escapeHtml(tr('Ý hiện trên bảng (không bắt buộc)', 'Point on the panel (optional)'))}" />
                  <div class="lv-chips">${beatChips(b)}</div>
                </div>
                <button type="button" class="btn btn-sm btn-ghost" data-del-beat="${key}:${i}" title="${escapeHtml(tr('Xóa câu', 'Delete sentence'))}">✕</button>
              </div>`,
              )
              .join('')}
            <button type="button" class="btn btn-sm btn-ghost" data-add-beat="${key}">+ ${escapeHtml(tr('Thêm câu', 'Add a sentence'))}</button>
          </section>`,
          )
          .join('')}
        <section class="lv-scene">
          <div class="lv-scene-head"><span class="badge badge-neutral">${escapeHtml(SUMMARY_TITLE)}</span></div>
          ${L.summary.points
            .map(
              (p, i) => `<div class="lv-beat"><input class="input" data-point="${i}" data-field="text" value="${escapeHtml(p.text)}" /><input class="input" data-point="${i}" data-field="say" value="${escapeHtml(p.say)}" placeholder="${escapeHtml(tr('Lời đọc', 'Spoken'))}" /><button type="button" class="btn btn-sm btn-ghost" data-del-point="${i}">✕</button></div>`,
            )
            .join('')}
          <textarea class="input" rows="2" data-summary="closing" placeholder="${escapeHtml(tr('Câu kết', 'Closing sentence'))}">${escapeHtml(L.summary.closing)}</textarea>
        </section>
      </div>
      ${statusBox}
      <div class="modal-actions">
        <button type="button" class="btn btn-outline" id="lv-back">${escapeHtml(tr('← Quay lại', '← Back'))}</button>
        <button type="button" class="btn btn-ghost" id="lv-save-json">${escapeHtml(tr('Lưu kịch bản (.json)', 'Save script (.json)'))}</button>
        <span class="lv-flex"></span>
        <button type="button" class="btn btn-primary" id="lv-to-video">${escapeHtml(tr('Tạo video →', 'Make the video →'))}</button>
      </div>`;
    body.querySelector('.lv-script').scrollTop = scrollTop;

    body.querySelectorAll('[data-lesson]').forEach(el => el.addEventListener('input', () => (S.lesson[el.dataset.lesson] = el.value)));
    body.querySelectorAll('[data-scene]').forEach(el =>
      el.addEventListener('input', () => {
        const scene = sceneByKey(el.dataset.scene);
        if (el.dataset.beat === undefined) scene[el.dataset.field] = el.value;
        else scene.beats[Number(el.dataset.beat)][el.dataset.field] = el.value;
      }),
    );
    body.querySelectorAll('[data-point]').forEach(el => el.addEventListener('input', () => (S.lesson.summary.points[Number(el.dataset.point)][el.dataset.field] = el.value)));
    body.querySelector('[data-summary]')?.addEventListener('input', e => (S.lesson.summary.closing = e.target.value));
    body.querySelectorAll('[data-del-beat]').forEach(btn =>
      btn.addEventListener('click', () => {
        const [key, i] = btn.dataset.delBeat.split(':');
        sceneByKey(key).beats.splice(Number(i), 1);
        renderScript();
      }),
    );
    body.querySelectorAll('[data-add-beat]').forEach(btn =>
      btn.addEventListener('click', () => {
        sceneByKey(btn.dataset.addBeat).beats.push({ say: '', bullet: '', bulletKind: 'dot', newTitle: '', fen: '', moves: [], highlights: [], highlightColor: 'orange', arrows: [], arrowColor: 'green', clearMarks: false, think: 0 });
        renderScript();
      }),
    );
    body.querySelectorAll('[data-del-scene]').forEach(btn =>
      btn.addEventListener('click', () => {
        S.lesson.sections.splice(Number(btn.dataset.delScene.slice(1)), 1);
        renderScript();
      }),
    );
    body.querySelectorAll('[data-del-point]').forEach(btn =>
      btn.addEventListener('click', () => {
        S.lesson.summary.points.splice(Number(btn.dataset.delPoint), 1);
        renderScript();
      }),
    );
    body.querySelector('#lv-back').addEventListener('click', () => {
      S.step = 'source';
      render();
    });
    body.querySelector('#lv-save-json').addEventListener('click', async () => {
      const res = await window.hdcStudio.saveTextFile({
        title: tr('Lưu kịch bản', 'Save the script'),
        defaultPath: `${lessonFileBase(S.lesson)}.kichban.json`,
        content: JSON.stringify(S.lesson, null, 2),
        filters: [{ name: 'JSON', extensions: ['json'] }],
      });
      if (res?.ok && !res.canceled) showToast(tr(`Đã lưu ${res.fileName}.`, `Saved ${res.fileName}.`), 'success');
    });
    body.querySelector('#lv-to-video').addEventListener('click', () => {
      const checked = normalizeLesson(S.lesson, { courseName: S.lesson.courseName });
      if (!checked.sections.length) return showToast(tr('Kịch bản chưa có cảnh nào.', 'The script has no scenes.'), 'warning');
      S.lesson = checked;
      S.result = null;
      S.step = 'video';
      render();
    });
  }

  /* ------------------------------------------------------- step 3: the video */

  function renderVideo() {
    const fmt = pickRecorderFormat();
    body.innerHTML = `
      ${steps()}
      <div class="lv-video">
        <div class="lv-stage"><canvas id="lv-canvas" width="${S.resolution === '720' ? 1280 : 1920}" height="${S.resolution === '720' ? 720 : 1080}"></canvas></div>
        <div class="lv-video-side">
          <div class="field-group"><span class="field-label">${escapeHtml(tr('Tên video', 'Video name'))}</span><strong>${escapeHtml(S.form.videoName.trim() || lessonFileBase(S.lesson))}</strong>
            <span class="field-hint">${escapeHtml(lessonHeading(S.lesson))}</span></div>
          <label class="field-group"><span class="field-label">${escapeHtml(tr('Chất lượng', 'Quality'))}</span>
            <select class="input" id="lv-res">
              <option value="1080" ${S.resolution === '1080' ? 'selected' : ''}>Full HD 1920×1080</option>
              <option value="720" ${S.resolution === '720' ? 'selected' : ''}>HD 1280×720 ${escapeHtml(tr('(nhẹ hơn)', '(lighter)'))}</option>
            </select></label>
          <div class="field-group"><span class="field-label">${escapeHtml(tr('Lưu vào thư mục', 'Save to folder'))}</span>
            <div class="lv-dir"><code title="${escapeHtml(S.outputDir)}">${escapeHtml(S.outputDir)}</code><button type="button" class="btn btn-sm btn-outline" id="lv-dir">${escapeHtml(tr('Đổi...', 'Change...'))}</button></div></div>
          <label class="lv-check"><input type="checkbox" id="lv-monitor" ${S.monitor ? 'checked' : ''} /> ${escapeHtml(tr('Phát tiếng ra loa khi ghi', 'Play the sound while recording'))}</label>
          <p class="field-hint">${escapeHtml(
            tr(
              `Giọng đọc tiếng Việt lấy từ máy chủ web. Video được ghi theo thời gian thực (${fmt ? fmt.ext.toUpperCase() : '?'}): video 6 phút cần khoảng 6 phút. Có thể thu nhỏ cửa sổ, nhưng đừng đóng ứng dụng. Kèm phụ đề .srt và file kịch bản.`,
              `The Vietnamese voice comes from the web server. The video records in real time (${fmt ? fmt.ext.toUpperCase() : '?'}): a 6-minute video takes about 6 minutes. You may minimise the window but do not close the app.`,
            ),
          )}</p>
          ${
            S.result
              ? `<div class="lv-done"><strong>${escapeHtml(tr('Đã lưu video', 'Video saved'))}</strong><code>${escapeHtml(S.result.filePath)}</code>
                 <div class="lv-row"><button type="button" class="btn btn-sm btn-primary" id="lv-open">${escapeHtml(tr('Mở video', 'Open video'))}</button><button type="button" class="btn btn-sm btn-outline" id="lv-show">${escapeHtml(tr('Mở thư mục', 'Show in folder'))}</button></div></div>`
              : ''
          }
        </div>
      </div>
      ${statusBox}
      <div class="modal-actions">
        <button type="button" class="btn btn-outline" id="lv-back">${escapeHtml(tr('← Sửa kịch bản', '← Edit script'))}</button>
        <span class="lv-flex"></span>
        <button type="button" class="btn btn-outline" id="lv-stop" hidden>${escapeHtml(tr('Dừng', 'Stop'))}</button>
        <button type="button" class="btn btn-outline" id="lv-preview">${escapeHtml(tr('Xem thử', 'Preview'))}</button>
        <button type="button" class="btn btn-primary" id="lv-record" ${fmt ? '' : 'disabled'}>${escapeHtml(tr('Tạo và lưu video', 'Make and save the video'))}</button>
      </div>`;
    if (!fmt) setStatus(tr('Máy này không ghi được video (MediaRecorder).', 'This computer cannot record video (MediaRecorder).'), null, 'error');

    body.querySelector('#lv-res').addEventListener('change', e => {
      S.resolution = e.target.value;
      window.hdcStudio.saveConfig({ lectureResolution: S.resolution }).catch(() => {});
      renderVideo();
    });
    body.querySelector('#lv-monitor').addEventListener('change', e => (S.monitor = e.target.checked));
    body.querySelector('#lv-dir').addEventListener('click', chooseFolder);
    body.querySelector('#lv-back').addEventListener('click', () => {
      if (S.busy) return;
      S.step = 'script';
      render();
    });
    body.querySelector('#lv-stop').addEventListener('click', () => S.abort?.abort());
    body.querySelector('#lv-preview').addEventListener('click', () => run(false));
    body.querySelector('#lv-record').addEventListener('click', () => run(true));
    body.querySelector('#lv-open')?.addEventListener('click', () => api.reveal({ filePath: S.result.filePath, open: true }).then(check));
    body.querySelector('#lv-show')?.addEventListener('click', () => api.reveal({ filePath: S.result.filePath }).then(check));
    drawFirstFrame();
  }

  async function drawFirstFrame() {
    try {
      S.assets ||= await loadLectureAssets();
      const plan = planVideo(lessonScenes(S.lesson), speech => speech.length / 11);
      const renderer = createLectureRenderer(plan, S.lesson, S.assets);
      const canvas = body?.querySelector('#lv-canvas');
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      ctx.setTransform(canvas.width / W, 0, 0, canvas.height / H, 0, 0);
      // the title card, once it has come in
      const title = plan.scenes.find(s => s.kind === 'title');
      renderer.drawAt(ctx, title ? title.start + 2.4 : 0);
    } catch {}
  }

  const setBusyUi = on => {
    for (const id of ['#lv-preview', '#lv-record', '#lv-back', '#lv-res', '#lv-dir']) {
      const el = body?.querySelector(id);
      if (el) el.disabled = on;
    }
    const stop = body?.querySelector('#lv-stop');
    if (stop) stop.hidden = !on;
  };

  /** The voice for every sentence, from the server (or this computer's cache), as AudioBuffers. */
  async function prepareSpeech(scenes, signal) {
    const jobs = speechJobs(scenes).filter(j => !S.buffers.has(j.key));
    if (!jobs.length) return true;
    const decoder = new AudioContext({ sampleRate: 48000 });
    try {
      for (let i = 0; i < jobs.length; i++) {
        if (signal.aborted) return false;
        setStatus(tr(`Đang tạo giọng đọc ${i + 1}/${jobs.length}...`, `Making the voice ${i + 1}/${jobs.length}...`), (i / jobs.length) * 100);
        let res;
        for (;;) {
          res = await api.speech({ text: jobs[i].speech, lang: getLang() });
          if (!res.ok) throw new Error(res.error);
          if (res.status === 503) {
            throw new Error(
              tr(
                'Máy chủ web chưa cài giọng đọc tiếng Việt (Piper). Hãy cài Piper trên máy chủ (xem src/server/tts.mjs của ChessNTH) rồi thử lại.',
                'The web server has no Vietnamese voice (Piper) installed.',
              ),
            );
          }
          if (res.status !== 429) break;
          // the server allows a number of new sentences a minute: wait, then go on
          for (let left = res.retryAfter; left > 0; left--) {
            if (signal.aborted) return false;
            setStatus(tr(`Máy chủ giới hạn số câu mỗi phút — tiếp tục sau ${left} giây (câu ${i + 1}/${jobs.length})...`, `Server limit reached — going on in ${left}s (${i + 1}/${jobs.length})...`), (i / jobs.length) * 100);
            await new Promise(r => setTimeout(r, 1000));
          }
        }
        const bytes = res.bytes instanceof Uint8Array ? res.bytes : new Uint8Array(res.bytes);
        const buffer = await decoder.decodeAudioData(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
        S.buffers.set(jobs[i].key, trimSilence(decoder, buffer));
      }
      return true;
    } finally {
      decoder.close().catch(() => {});
    }
  }

  async function run(record) {
    if (S.busy) return;
    const fmt = pickRecorderFormat();
    if (record && !fmt) return;
    S.busy = record ? 'record' : 'preview';
    S.abort = new AbortController();
    const signal = S.abort.signal;
    setBusyUi(true);
    let job = null;
    try {
      S.assets ||= await loadLectureAssets();
      const scenes = lessonScenes(S.lesson);
      if (!(await prepareSpeech(scenes, signal))) {
        setStatus(tr('Đã dừng.', 'Stopped.'));
        return;
      }
      const plan = planVideo(scenes, speech => S.buffers.get(speech)?.duration || 0);
      const renderer = createLectureRenderer(plan, S.lesson, S.assets);
      const canvas = body.querySelector('#lv-canvas');
      if (record) {
        const begin = await api.videoBegin({ fileBase: S.form.videoName.trim() || lessonFileBase(S.lesson), ext: fmt.ext });
        if (!check(begin)) return;
        job = begin.jobId;
        await api.setRecording(true);
      }
      const label = record ? tr('Đang ghi video', 'Recording') : tr('Đang xem thử', 'Previewing');
      const result = await playLecture({
        canvas,
        renderer,
        plan,
        buffers: S.buffers,
        monitor: record ? S.monitor : true,
        signal,
        record: record
          ? {
              mimeType: fmt.mimeType,
              bitsPerSecond: S.resolution === '720' ? 5_000_000 : 8_000_000,
              onChunk: async bytes => {
                const res = await api.videoChunk({ jobId: job, bytes });
                if (!res.ok) throw new Error(res.error);
              },
            }
          : null,
        onTime: t => setStatus(`${label} ${fmtTime(t)} / ${fmtTime(plan.duration)}`, (t / plan.duration) * 100),
      });
      if (!record) {
        setStatus(result.completed ? tr('Đã xem hết.', 'Preview finished.') : tr('Đã dừng.', 'Stopped.'));
        return;
      }
      if (!result.completed) {
        await api.videoAbort({ jobId: job });
        job = null;
        setStatus(tr('Đã dừng, video chưa được lưu.', 'Stopped; the video was not saved.'));
        return;
      }
      const fin = await api.videoFinish({ jobId: job, srt: toSrt(plan.subtitles), scriptJson: JSON.stringify(S.lesson, null, 2) });
      job = null;
      if (!check(fin)) return;
      S.result = fin;
      showToast(tr('Đã lưu video bài giảng.', 'Lecture video saved.'), 'success');
      S.busy = '';
      renderVideo();
      setStatus(tr(`Xong — ${fmtTime(plan.duration)}.`, `Done — ${fmtTime(plan.duration)}.`), 100, 'ok');
    } catch (err) {
      setStatus(err?.message || String(err), null, 'error');
      if (job) await api.videoAbort({ jobId: job });
    } finally {
      if (record) api.setRecording(false).catch(() => {});
      S.busy = '';
      S.abort = null;
      setBusyUi(false);
    }
  }

  /* -------------------------------------------------------------- dialog */

  // while working, a click beside the dialog or Escape does not close it, and the ✕ asks first
  const onKey = e => {
    if (S.busy && e.key === 'Escape') e.stopImmediatePropagation();
  };
  closeModal = openModal({
    title: tr('Tạo video bài giảng từ giáo trình', 'Make a lecture video from a curriculum file'),
    width: 1120,
    bodyHtml: '<div class="lv-root"></div>',
    onClose: () => {
      document.removeEventListener('keydown', onKey, true);
      S.abort?.abort();
      if (S.busy === 'script') api.cancelScript();
      body = null;
    },
    onMount: (root, close) => {
      body = root.querySelector('.lv-root');
      closeModal = close;
      const overlay = root.closest('.modal-overlay');
      overlay.addEventListener(
        'click',
        e => {
          if (!S.busy) return;
          if (e.target === overlay) e.stopImmediatePropagation();
          else if (e.target.closest('.modal-close') && !window.confirm(tr('Đang làm dở. Dừng và đóng?', 'Work in progress. Stop and close?'))) e.stopImmediatePropagation();
        },
        true,
      );
      document.addEventListener('keydown', onKey, true);
      body.addEventListener('dragover', e => {
        if (S.step !== 'source' || S.busy || ![...(e.dataTransfer?.types || [])].includes('Files')) return;
        e.preventDefault();
        body.querySelector('#lv-drop')?.classList.add('drag');
      });
      body.addEventListener('dragleave', e => {
        if (!body.contains(e.relatedTarget)) body.querySelector('#lv-drop')?.classList.remove('drag');
      });
      body.addEventListener('drop', onDrop);
      render();
      if (libraryDocument?.documentId) loadDocument({ owner: libraryDocument.owner || '', documentId: libraryDocument.documentId, fileName: libraryDocument.fileName });
    },
  });
}

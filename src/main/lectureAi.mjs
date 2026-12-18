/**
 * Claude writes the lecture script from a curriculum document: a lead-in, the scenes of the lesson
 * with positions and moves on the board, and a summary (src/shared/lectureScript.mjs, LESSON_JSON_SCHEMA).
 * PDFs are sent as they are (Claude also reads the board diagrams in them); Word files as their text
 * plus their pictures.
 */
import { LESSON_JSON_SCHEMA, normalizeLesson } from '../shared/lectureScript.mjs';
import { blocksToText } from './docExtract.mjs';

export const LECTURE_MODEL = 'claude-opus-5-5';
const MAX_PDF_BYTES = 30 * 1024 * 1024; // the API takes requests up to 32 MB

const SYSTEM_PROMPT = `Bạn là giáo viên cờ vua của HuuDuyChess, viết kịch bản cho video bài giảng từ một bài trong giáo trình. Video có giọng đọc tiếng Việt (máy đọc), bàn cờ minh họa và bảng ý chính. Người xem là học sinh nhỏ tuổi mới học cờ, trừ khi được dặn khác.

Cách video được dựng (phần mềm tự thêm logo, thẻ tiêu đề "Xin chào các em... Hôm nay chúng ta học Bài N: ..." và lời chào cuối, nên kịch bản KHÔNG lặp lại các câu đó):
1. hook: phần dẫn dắt "Bài học hôm nay có gì?". Mở bằng một câu hỏi hoặc tình huống gợi tò mò gắn với nội dung bài, cho xem nhanh vài điều thú vị sẽ học (có thể đi vài nước trên bàn cờ), nêu điều các em sẽ làm được sau bài, rồi kết bằng "Nào, chúng ta cùng bắt đầu!". Khoảng 4–7 beat.
2. sections: các phần của bài theo đúng thứ tự và nội dung của giáo trình. Mỗi phần là một cảnh có tiêu đề (giữ cách đánh số của giáo trình, như "I. Mục tiêu..." hay "1. Nhập thành là gì?"). Nếu tài liệu có bài tập, mỗi bài tập là một cảnh: nêu đề, cho "think" vài giây để các em suy nghĩ, rồi giảng lời giải trên bàn cờ.
3. summary: 3–6 ý chính để ôn lại (text ngắn để hiện, say là câu đọc) và một câu kết khích lệ.

Mỗi beat là một hoặc hai câu nói ngắn, tự nhiên, thân thiện như cô giáo đang giảng. "bullet" là ý ngắn hiện trên bảng khi câu được đọc (không chép nguyên câu nói; dùng **hai dấu sao** quanh từ khóa); không phải beat nào cũng cần bullet. Mỗi cảnh nên có khoảng 3–8 bullet; nhiều hơn thì dùng "newTitle" để sang ý mới.

Bàn cờ: một cảnh có "fen" thì hiện bàn cờ bên trái. Hãy dùng bàn cờ ở mọi chỗ có thể minh họa (vị trí quân, nước đi, ô trung tâm, nhập thành, chiếu, các thế cờ trong hình của giáo trình). FEN phải đầy đủ và đúng; thế cờ minh họa không cần đủ hai Vua, nhưng khi đó "moves" phải viết theo ô (như "e2e4"). "moves" là các nước đi lần lượt trên bàn trong beat đó, viết SAN tiếng Anh (e4, Nf3, O-O, Bxf7+), tính từ thế cờ hiện tại của bàn (sau các nước của beat trước). "highlights" tô sáng ô, "arrows" vẽ mũi tên (như "g1f3"), "clearMarks" xóa các tô sáng và mũi tên cũ. Cảnh chỉ có chữ thì để fen là "".

Lời đọc ("say"): viết như lời nói, không dùng ký hiệu khó đọc. Viết nước đi bằng chữ theo cách gọi tiếng Việt (Vua, Hậu, Xe, Tượng, Mã, Tốt), ví dụ "Mã đi f3", "Tượng ăn f7, chiếu"; nhập thành là "nhập thành gần"/"nhập thành xa". Không viết emoji, không gạch đầu dòng trong lời đọc. Giữ đúng kiến thức cờ vua và đúng nội dung giáo trình; không bịa thêm luật.

Độ dài: theo yêu cầu bên dưới, tự động theo nội dung hoặc theo số phút (máy đọc khoảng 650 ký tự lời đọc mỗi phút). Trả về đúng theo lược đồ JSON.`;

/** The user message: the document, the lesson number and name found in it, and the settings. */
function buildUserContent(doc, bytes, opts) {
  const content = [];
  const notes = [
    `Giáo trình: ${opts.courseName || 'Giáo trình căn bản'}.`,
    opts.lessonNumber ? `Số bài: ${opts.lessonNumber}.` : '',
    opts.lessonTitle ? `Tên bài: ${opts.lessonTitle}.` : '',
    opts.minutes === 'auto'
      ? `Độ dài video: tự động theo nội dung giáo trình (ước tính khoảng ${opts.estimatedMinutes || 6} phút, khoảng ${Math.round((opts.estimatedMinutes || 6) * 650)} ký tự lời đọc). Giảng đủ mọi ý, ví dụ và bài tập của giáo trình; không thêm ý ngoài lề để kéo dài, không lược bớt nội dung để rút ngắn. Bài ít nội dung thì video ngắn, bài nhiều nội dung thì video dài.`
      : `Độ dài video mong muốn: khoảng ${opts.minutes} phút.`,
    opts.audience ? `Người xem: ${opts.audience}.` : '',
    opts.extraNotes ? `Yêu cầu thêm của giáo viên: ${opts.extraNotes}` : '',
  ]
    .filter(Boolean)
    .join('\n');
  if (doc.kind === 'pdf' && bytes.length <= MAX_PDF_BYTES) {
    content.push({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: bytes.toString('base64') }, title: doc.fileName });
    content.push({ type: 'text', text: `Đây là bài giáo trình (file ${doc.fileName}). Hãy viết kịch bản video bài giảng cho bài này.\n\n${notes}` });
  } else {
    const images = (doc.images || []).slice(0, 20);
    for (const img of images) content.push({ type: 'image', source: { type: 'base64', media_type: img.mediaType, data: img.base64 } });
    content.push({
      type: 'text',
      text:
        `Đây là nội dung bài giáo trình (file ${doc.fileName})` +
        (images.length ? `; ${images.length} hình ở trên là các hình trong tài liệu, theo thứ tự xuất hiện (thường là thế cờ minh họa)` : '') +
        `.\n\n<giao_trinh>\n${blocksToText(doc.blocks)}\n</giao_trinh>\n\nHãy viết kịch bản video bài giảng cho bài này.\n\n${notes}`,
    });
  }
  return content;
}

function aiError(lang, vi, en, code) {
  return Object.assign(new Error(lang === 'en' ? en : vi), { code });
}

/**
 * Asks Claude for the script (`Anthropic`: the SDK's client class). `apiKey` is the key saved in the app; without one the SDK looks for
 * ANTHROPIC_API_KEY (or an `ant auth login` sign-in) on this computer. `onProgress(chars)` follows the
 * text as it streams. Returns { lesson, usage, model }.
 */
export async function writeLectureScript({ Anthropic: AnthropicClass = null, doc, bytes, apiKey = '', options = {}, signal, onProgress, lang = 'vi' }) {
  // the SDK class is handed in by the runtime (it lives in the installed app's node_modules, which a
  // commit update folder does not have); without it, the usual package lookup
  const Anthropic = AnthropicClass || (await import('@anthropic-ai/sdk')).default;
  const client = apiKey ? new Anthropic({ apiKey, maxRetries: 2 }) : new Anthropic({ maxRetries: 2 });
  let message;
  try {
    const stream = client.beta.messages.stream(
      {
        model: LECTURE_MODEL,
        max_tokens: 48000,
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        output_config: { effort: 'medium', format: { type: 'json_schema', schema: LESSON_JSON_SCHEMA } },
        system: SYSTEM_PROMPT,
        messages: [{ role: 'user', content: buildUserContent(doc, bytes, options) }],
      },
      { signal },
    );
    let chars = 0;
    stream.on('text', delta => {
      chars += delta.length;
      onProgress?.(chars);
    });
    message = await stream.finalMessage();
  } catch (err) {
    if (signal?.aborted || err instanceof Anthropic.APIUserAbortError) throw aiError(lang, 'Đã hủy.', 'Canceled.', 'canceled');
    if (err instanceof Anthropic.AuthenticationError) {
      throw aiError(lang, 'Khóa Claude API không đúng hoặc đã hết hạn.', 'The Claude API key is wrong or has expired.', 'ai_auth');
    }
    if (err instanceof Anthropic.PermissionDeniedError) {
      throw aiError(lang, 'Khóa Claude API không có quyền dùng mô hình này.', 'This Claude API key may not use this model.', 'ai_auth');
    }
    if (err instanceof Anthropic.RateLimitError) {
      throw aiError(lang, 'Claude API đang quá tải hoặc hết hạn mức. Hãy thử lại sau ít phút.', 'The Claude API is busy or over its limit. Try again in a few minutes.', 'ai_busy');
    }
    if (err instanceof Anthropic.BadRequestError) {
      const detail = String(err.message || '');
      if (/credit balance/i.test(detail)) {
        throw aiError(lang, 'Tài khoản Claude API đã hết tín dụng (credit). Hãy nạp thêm trong Claude Console.', 'The Claude API account is out of credits.', 'ai_credit');
      }
      throw aiError(lang, `Claude API từ chối yêu cầu: ${detail}`, `The Claude API refused the request: ${detail}`, 'ai_bad_request');
    }
    if (err instanceof Anthropic.APIConnectionError) {
      throw aiError(lang, 'Không kết nối được Claude API. Kiểm tra mạng Internet.', 'Could not reach the Claude API. Check the Internet connection.', 'ai_network');
    }
    if (err instanceof Anthropic.APIError) {
      throw aiError(lang, `Lỗi Claude API (${err.status || '?'}): ${err.message}`, `Claude API error (${err.status || '?'}): ${err.message}`, 'ai_error');
    }
    if (/authentication|api key|apiKey/i.test(String(err?.message || ''))) {
      throw aiError(
        lang,
        'Chưa có khóa Claude API. Hãy dán khóa vào ô "Khóa Claude API", hoặc chọn "Không dùng AI".',
        'No Claude API key. Paste one in "Claude API key", or choose "Without AI".',
        'ai_no_key',
      );
    }
    throw err;
  }

  if (message.stop_reason === 'refusal') {
    throw aiError(lang, 'Claude từ chối viết kịch bản cho tài liệu này.', 'Claude declined to write a script for this document.', 'ai_refusal');
  }
  if (message.stop_reason === 'max_tokens') {
    throw aiError(lang, 'Kịch bản quá dài. Hãy chọn độ dài ngắn hơn (số phút) rồi thử lại.', 'The script is too long. Choose a shorter length (minutes) and try again.', 'ai_too_long');
  }
  const text = message.content
    .filter(b => b.type === 'text')
    .map(b => b.text)
    .join('');
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    throw aiError(lang, 'Claude trả về kịch bản không đọc được. Hãy thử lại.', 'Claude returned a script that could not be read. Try again.', 'ai_bad_output');
  }
  const lesson = normalizeLesson(raw, { courseName: options.courseName });
  if (!lesson.sections.length) {
    throw aiError(lang, 'Kịch bản Claude viết không có nội dung. Hãy thử lại.', 'The script Claude wrote is empty. Try again.', 'ai_bad_output');
  }
  return { lesson, usage: message.usage, model: message.model };
}

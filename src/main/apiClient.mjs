/**
 * HTTP API client for communicating with the ChessNTH (HuuDuyChess) web server.
 * Runs in Electron's main process (Node fetch) so there are no browser CORS restrictions.
 */

export class ApiError extends Error {
  constructor(message, { status = 0, code = '', superseded = false, details = null } = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.superseded = superseded;
    this.details = details;
  }
}

const msg = (lang, vi, en) => (lang === 'en' ? en : vi);

export function normalizeServerUrl(raw, lang = 'vi') {
  let value = String(raw || '').trim();
  if (!value) {
    throw new ApiError(msg(lang, 'Vui lòng nhập địa chỉ máy chủ web.', 'Please enter the web server URL.'), {
      code: 'invalid_url',
    });
  }
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(value)) {
    const isLocal = /^(localhost|127\.0\.0\.1|0\.0\.0\.0|192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/i.test(value);
    value = `${isLocal ? 'http' : 'https'}://${value}`;
  }
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw new ApiError(
      msg(lang, 'Địa chỉ máy chủ web không hợp lệ (VD: http://localhost:3000).', 'Invalid server URL (e.g. http://localhost:3000).'),
      { code: 'invalid_url' },
    );
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new ApiError(
      msg(lang, 'Chỉ hỗ trợ giao thức http:// hoặc https://.', 'Only http:// and https:// URLs are supported.'),
      { code: 'invalid_url' },
    );
  }
  // Keep origin + optional base pathname without trailing slash
  const basePath = parsed.pathname.replace(/\/+$/, '');
  return `${parsed.origin}${basePath}`;
}

function withOwner(path, owner = '') {
  const clean = String(owner || '').trim();
  if (!clean) return path;
  return `${path}${path.includes('?') ? '&' : '?'}owner=${encodeURIComponent(clean)}`;
}

async function requestJson(serverUrl, endpoint, { method = 'GET', token = '', body = undefined, lang = 'vi', timeoutMs = 25000 } = {}) {
  const base = normalizeServerUrl(serverUrl, lang);
  const url = `${base}${endpoint}`;
  const headers = {
    Accept: 'application/json',
    'Accept-Language': lang === 'en' ? 'en' : 'vi',
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  let res;
  try {
    res = await fetch(url, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    if (err?.name === 'TimeoutError' || err?.name === 'AbortError') {
      throw new ApiError(
        msg(lang, 'Hết thời gian chờ phản hồi từ máy chủ web.', 'Timed out waiting for the web server.'),
        { code: 'timeout' },
      );
    }
    throw new ApiError(
      msg(
        lang,
        `Không thể kết nối tới máy chủ (${base}). Hãy kiểm tra địa chỉ và đảm bảo web server đang chạy.`,
        `Could not connect to server (${base}). Check the URL and ensure the web server is running.`,
      ),
      { code: 'network_error', details: err?.message || String(err) },
    );
  }

  const contentType = String(res.headers.get('content-type') || '');
  let data = null;
  if (contentType.includes('application/json')) {
    try {
      data = await res.json();
    } catch {
      data = null;
    }
  } else {
    const text = await res.text().catch(() => '');
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = { rawText: text.slice(0, 300) };
    }
  }

  if (!res.ok) {
    const serverErr = data && typeof data.error === 'string' && data.error.trim() ? data.error.trim() : '';
    const fallbackErr =
      res.status === 401
        ? msg(lang, 'Phiên đăng nhập đã hết hạn hoặc không hợp lệ. Vui lòng đăng nhập lại.', 'Session expired or invalid. Please log in again.')
        : res.status === 403
          ? msg(lang, 'Bạn không có quyền Quản trị viên (Admin) để thực hiện thao tác này.', 'Administrator permission is required for this action.')
          : res.status === 404
            ? msg(lang, 'Không tìm thấy tài nguyên trên máy chủ.', 'Resource not found on server.')
            : msg(lang, `Lỗi máy chủ (HTTP ${res.status}).`, `Server error (HTTP ${res.status}).`);
    throw new ApiError(serverErr || fallbackErr, {
      status: res.status,
      code: data?.code || '',
      superseded: Boolean(data?.superseded || data?.code === 'CONCURRENT_LOGIN_DETECTED'),
      details: data,
    });
  }

  return data || {};
}

export async function pingServer(serverUrl, lang = 'vi') {
  const base = normalizeServerUrl(serverUrl, lang);
  const started = Date.now();
  const data = await requestJson(base, '/api/engine/levels', { method: 'GET', lang, timeoutMs: 8000 });
  if (!Array.isArray(data.levels)) {
    throw new ApiError(
      msg(lang, 'Địa chỉ này không phải máy chủ HuuDuyChess (ChessNTH).', 'This address does not look like a HuuDuyChess (ChessNTH) server.'),
      { code: 'not_chessnth' },
    );
  }
  return { ok: true, serverUrl: base, latencyMs: Date.now() - started };
}

/**
 * Admin-only login:
 * 1. Calls POST /api/auth/admin-login (enforced server-side in ChessNTH).
 * 2. If server returns 404/405 (older deployment without /admin-login), falls back to /api/auth/login
 *    and immediately rejects + logs out any non-admin account.
 * 3. Always enforces user.role === 'admin' on the returned user object.
 */
export async function adminLogin({ serverUrl, username, password, lang = 'vi' }) {
  const base = normalizeServerUrl(serverUrl, lang);
  const cleanUser = String(username || '').trim();
  const cleanPass = String(password || '');
  if (!cleanUser || !cleanPass) {
    throw new ApiError(
      msg(lang, 'Vui lòng nhập đầy đủ tên đăng nhập và mật khẩu.', 'Please enter both username and password.'),
      { status: 400, code: 'missing_credentials' },
    );
  }

  let data;
  try {
    data = await requestJson(base, '/api/auth/admin-login', {
      method: 'POST',
      body: { username: cleanUser, password: cleanPass, lang },
      lang,
      timeoutMs: 12000,
    });
  } catch (err) {
    if (err instanceof ApiError && (err.status === 404 || err.status === 405)) {
      data = await requestJson(base, '/api/auth/login', {
        method: 'POST',
        body: { username: cleanUser, password: cleanPass, lang },
        lang,
        timeoutMs: 12000,
      });
    } else {
      throw err;
    }
  }

  if (!data?.token || !data?.user) {
    throw new ApiError(
      msg(lang, 'Phản hồi đăng nhập từ máy chủ không hợp lệ.', 'Invalid login response from server.'),
      { code: 'invalid_response' },
    );
  }

  if (data.user.role !== 'admin') {
    // Defense in depth: revoke any non-admin token issued by an older server.
    await requestJson(base, '/api/auth/logout', { method: 'POST', token: data.token, lang, timeoutMs: 5000 }).catch(() => {});
    throw new ApiError(
      msg(
        lang,
        'Chỉ tài khoản Quản trị viên (Admin) mới được phép đăng nhập ứng dụng này.',
        'Only Administrator accounts are allowed to log in to this application.',
      ),
      { status: 403, code: 'admin_only' },
    );
  }

  return {
    serverUrl: base,
    token: data.token,
    expiresAt: data.expiresAt || null,
    user: data.user,
    hadActiveSession: Boolean(data.hadActiveSession),
    message: data.message || null,
  };
}

export async function verifyAdminSession({ serverUrl, token, lang = 'vi' }) {
  if (!serverUrl || !token) return { authenticated: false };
  const base = normalizeServerUrl(serverUrl, lang);
  const data = await requestJson(base, '/api/auth/me', { method: 'GET', token, lang, timeoutMs: 10000 });
  if (!data.authenticated || !data.user) {
    return {
      authenticated: false,
      expired: Boolean(data.expired),
      superseded: Boolean(data.superseded),
      error: data.error || null,
    };
  }
  if (data.user.role !== 'admin') {
    await requestJson(base, '/api/auth/logout', { method: 'POST', token, lang, timeoutMs: 5000 }).catch(() => {});
    return {
      authenticated: false,
      adminOnlyRejected: true,
      error: msg(
        lang,
        'Tài khoản này không còn quyền Quản trị viên (Admin).',
        'This account no longer has Administrator permissions.',
      ),
    };
  }
  return {
    authenticated: true,
    serverUrl: base,
    token: data.token || token,
    expiresAt: data.expiresAt || null,
    user: data.user,
  };
}

export async function logout({ serverUrl, token, lang = 'vi' }) {
  if (!serverUrl || !token) return { ok: true };
  try {
    await requestJson(serverUrl, '/api/auth/logout', { method: 'POST', token, lang, timeoutMs: 6000 });
  } catch {
    // Always succeed locally even if server is unreachable
  }
  return { ok: true };
}

/* ---------------------------------------------------------------------------
   Exercise Library (/api/library/...)
   --------------------------------------------------------------------------- */

export async function getLibrary({ serverUrl, token, owner = '', lang = 'vi' }) {
  return requestJson(serverUrl, withOwner('/api/library', owner), { method: 'GET', token, lang });
}

export async function getLibraryOwners({ serverUrl, token, lang = 'vi' }) {
  return requestJson(serverUrl, '/api/library/owners', { method: 'GET', token, lang });
}

export async function createLibraryFolder({ serverUrl, token, owner = '', name, parentId = '', section = 'exercises', lang = 'vi' }) {
  return requestJson(serverUrl, withOwner('/api/library/folders', owner), {
    method: 'POST',
    token,
    body: { section, parentId: parentId || '', name },
    lang,
  });
}

export async function updateLibraryFolder({ serverUrl, token, owner = '', folderId, name, parentId, lang = 'vi' }) {
  return requestJson(serverUrl, withOwner(`/api/library/folders/${encodeURIComponent(folderId)}`, owner), {
    method: 'PUT',
    token,
    body: {
      ...(name !== undefined ? { name } : {}),
      ...(parentId !== undefined ? { parentId } : {}),
    },
    lang,
  });
}

export async function deleteLibraryFolder({ serverUrl, token, owner = '', folderId, lang = 'vi' }) {
  return requestJson(serverUrl, withOwner(`/api/library/folders/${encodeURIComponent(folderId)}`, owner), {
    method: 'DELETE',
    token,
    lang,
  });
}

export async function createLibraryExercise({ serverUrl, token, owner = '', payload, lang = 'vi' }) {
  return requestJson(serverUrl, withOwner('/api/library/exercises', owner), {
    method: 'POST',
    token,
    body: payload,
    lang,
    timeoutMs: 35000,
  });
}

export async function updateLibraryExercise({ serverUrl, token, owner = '', exerciseId, payload, lang = 'vi' }) {
  return requestJson(serverUrl, withOwner(`/api/library/exercises/${encodeURIComponent(exerciseId)}`, owner), {
    method: 'PUT',
    token,
    body: payload,
    lang,
    timeoutMs: 35000,
  });
}

export async function deleteLibraryExercise({ serverUrl, token, owner = '', exerciseId, lang = 'vi' }) {
  return requestJson(serverUrl, withOwner(`/api/library/exercises/${encodeURIComponent(exerciseId)}`, owner), {
    method: 'DELETE',
    token,
    lang,
  });
}

/** Renames an exercise without re-sending its position (needs a ChessNTH server with rename support). */
export async function renameLibraryExercise({ serverUrl, token, owner = '', exerciseId, questionVi, questionEn = '', lang = 'vi' }) {
  return requestJson(serverUrl, withOwner(`/api/library/exercises/${encodeURIComponent(exerciseId)}`, owner), {
    method: 'PUT',
    token,
    body: { questionVi, questionEn },
    lang,
  });
}

/** Moves or deletes several folders / items of one section at once: { action: 'move' | 'delete', ... }. */
export async function bulkLibraryChange({ serverUrl, token, owner = '', action, section, folderIds = [], itemIds = [], targetFolderId = '', lang = 'vi' }) {
  return requestJson(serverUrl, withOwner('/api/library/bulk', owner), {
    method: 'POST',
    token,
    body: { action, section, folderIds, itemIds, targetFolderId: targetFolderId || '' },
    lang,
    timeoutMs: 35000,
  });
}

/** Sets (or, with an empty value, clears) maxMoves on every exercise in an exercises folder and its subfolders. */
export async function setLibraryFolderMaxMoves({ serverUrl, token, owner = '', folderId, maxMoves = null, includeSubfolders = true, lang = 'vi' }) {
  return requestJson(serverUrl, withOwner(`/api/library/folders/${encodeURIComponent(folderId)}/max-moves`, owner), {
    method: 'PUT',
    token,
    body: { maxMoves: maxMoves || null, includeSubfolders: includeSubfolders !== false },
    lang,
    timeoutMs: 35000,
  });
}

/* --- Curriculum documents (Word / PDF) in the library --- */

export async function uploadLibraryDocument({ serverUrl, token, owner = '', folderId = '', fileName, title = '', contentBase64, lang = 'vi' }) {
  return requestJson(serverUrl, withOwner('/api/library/documents', owner), {
    method: 'POST',
    token,
    body: { folderId: folderId || '', fileName, title, contentBase64 },
    lang,
    timeoutMs: 120000,
  });
}

export async function updateLibraryDocument({ serverUrl, token, owner = '', documentId, title, folderId, lang = 'vi' }) {
  return requestJson(serverUrl, withOwner(`/api/library/documents/${encodeURIComponent(documentId)}`, owner), {
    method: 'PUT',
    token,
    body: {
      ...(title !== undefined ? { title } : {}),
      ...(folderId !== undefined ? { folderId } : {}),
    },
    lang,
  });
}

export async function deleteLibraryDocument({ serverUrl, token, owner = '', documentId, lang = 'vi' }) {
  return requestJson(serverUrl, withOwner(`/api/library/documents/${encodeURIComponent(documentId)}`, owner), {
    method: 'DELETE',
    token,
    lang,
  });
}

/** Downloads a library document's file: returns its bytes. */
export async function downloadLibraryDocument({ serverUrl, token, owner = '', documentId, lang = 'vi' }) {
  const base = normalizeServerUrl(serverUrl, lang);
  const endpoint = withOwner(`/api/library/documents/${encodeURIComponent(documentId)}/file`, owner);
  const url = `${base}${endpoint}${endpoint.includes('?') ? '&' : '?'}download=1`;
  let res;
  try {
    res = await fetch(url, {
      headers: { Authorization: `Bearer ${token}`, 'Accept-Language': lang === 'en' ? 'en' : 'vi' },
      signal: AbortSignal.timeout(120000),
    });
  } catch (err) {
    throw new ApiError(
      msg(lang, `Không tải được tài liệu từ máy chủ (${base}).`, `Could not download the document from the server (${base}).`),
      { code: 'network_error', details: err?.message || String(err) },
    );
  }
  if (!res.ok) {
    let serverErr = '';
    try {
      serverErr = String((await res.json())?.error || '');
    } catch {}
    throw new ApiError(serverErr || msg(lang, `Lỗi máy chủ (HTTP ${res.status}).`, `Server error (HTTP ${res.status}).`), {
      status: res.status,
    });
  }
  return new Uint8Array(await res.arrayBuffer());
}

/**
 * A piece of speech from the server's voice (GET /api/tts, Piper): { status: 200, bytes } with the WAV,
 * or { status, retryAfter } when the server is busy (429: too many new texts this minute) or has no
 * voice installed (503). Other failures throw.
 */
export async function fetchSpeech({ serverUrl, token = '', text, lang = 'vi' }) {
  const base = normalizeServerUrl(serverUrl, lang);
  const url = `${base}/api/tts?text=${encodeURIComponent(String(text || ''))}`;
  let res;
  try {
    res = await fetch(url, {
      headers: { Accept: 'audio/wav', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      signal: AbortSignal.timeout(60000),
    });
  } catch (err) {
    throw new ApiError(msg(lang, `Không kết nối được máy chủ để tạo giọng đọc (${base}).`, `Could not reach the server for the voice (${base}).`), {
      code: 'network_error',
      details: err?.message || String(err),
    });
  }
  if (res.status === 429 || res.status === 503) {
    return { status: res.status, retryAfter: Math.max(1, Math.min(120, Number(res.headers.get('retry-after')) || 60)) };
  }
  if (!res.ok) {
    let serverErr = '';
    try {
      serverErr = String((await res.json())?.error || '');
    } catch {}
    throw new ApiError(
      msg(lang, `Máy chủ không tạo được giọng đọc (HTTP ${res.status}${serverErr ? `: ${serverErr}` : ''}).`, `The server could not make the voice (HTTP ${res.status}${serverErr ? `: ${serverErr}` : ''}).`),
      { status: res.status, code: 'tts_failed' },
    );
  }
  return { status: 200, bytes: new Uint8Array(await res.arrayBuffer()) };
}

/* ---------------------------------------------------------------------------
   Puzzle Library (/api/library/puzzles & /api/puzzles/overview)
   --------------------------------------------------------------------------- */

export async function getPuzzlesOverview({ serverUrl, token, lang = 'vi' }) {
  return requestJson(serverUrl, '/api/puzzles/overview', { method: 'GET', token, lang });
}

export async function listLibraryPuzzles({ serverUrl, token, theme = '', after = '', limit = 30, lang = 'vi' }) {
  const params = new URLSearchParams();
  if (theme) params.set('theme', theme);
  if (after) params.set('after', after);
  if (limit) params.set('limit', String(limit));
  const qs = params.toString();
  return requestJson(serverUrl, `/api/library/puzzles${qs ? `?${qs}` : ''}`, { method: 'GET', token, lang });
}

export async function getLibraryPuzzle({ serverUrl, token, puzzleId, lang = 'vi' }) {
  return requestJson(serverUrl, `/api/library/puzzles/${encodeURIComponent(puzzleId)}`, { method: 'GET', token, lang });
}

export async function createLibraryPuzzle({ serverUrl, token, payload, lang = 'vi' }) {
  return requestJson(serverUrl, '/api/library/puzzles', {
    method: 'POST',
    token,
    body: payload,
    lang,
  });
}

export async function updateLibraryPuzzle({ serverUrl, token, puzzleId, payload, lang = 'vi' }) {
  return requestJson(serverUrl, `/api/library/puzzles/${encodeURIComponent(puzzleId)}`, {
    method: 'PUT',
    token,
    body: payload,
    lang,
  });
}

export async function deleteLibraryPuzzle({ serverUrl, token, puzzleId, lang = 'vi' }) {
  return requestJson(serverUrl, `/api/library/puzzles/${encodeURIComponent(puzzleId)}`, {
    method: 'DELETE',
    token,
    lang,
  });
}

/* ---------------------------------------------------------------------------
   Admin Stockfish Move Hints (/api/engine/hints)
   --------------------------------------------------------------------------- */

export async function getEngineHints({ serverUrl, token, fen, sideToMove, lang = 'vi' }) {
  return requestJson(serverUrl, '/api/engine/hints', {
    method: 'POST',
    token,
    body: { fen, sideToMove, lang },
    lang,
    timeoutMs: 20000,
  });
}

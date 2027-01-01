export type StandardAiErrorCode =
  | 'KEY_INVALID'
  | 'KEY_LEAKED'
  | 'KEY_EXPIRED'
  | 'API_DISABLED'
  | 'IP_OR_REFERRER_BLOCKED'
  | 'REGION_BLOCKED'
  | 'PERMISSION_DENIED'
  | 'STREAM_REQUIRED'
  | 'MODEL_UNAVAILABLE'
  | 'QUOTA_EXHAUSTED'
  | 'RATE_LIMITED_RPM'
  | 'BALANCE_EXHAUSTED'
  | 'UPSTREAM_UNAVAILABLE'
  | 'TIMEOUT'
  | 'NETWORK_ERROR'
  | 'BAD_REQUEST'
  | 'UNKNOWN';

export interface ClassifiedAiError {
  code: StandardAiErrorCode;
  httpStatus: number;
  grpcStatus?: string;
  reason?: string;
  attemptStatus: 'quota_exhausted' | 'invalid' | 'error';
  isTemporaryRateLimit?: boolean;
  retryDelayMs?: number;
  stopRotation: boolean;
  isKeyAuthError: boolean;
  shortLabel: string;
  rawDetail: string;
  hint: string;
}

export interface AttemptCountSummary {
  total: number;
  invalid: number;
  quotaExhausted: number;
  otherErrors: number;
}

/**
 * Scrub potential API keys / bearer tokens and strip raw HTML tags from upstream error text.
 */
export function sanitizeErrorDetail(raw: string, maxLen = 220): string {
  if (!raw) return '';
  let text = raw
    .replace(/AIza[0-9A-Za-z_-]{16,}/g, '[REDACTED_KEY]')
    .replace(/\bsk-[0-9A-Za-z_-]{12,}/g, '[REDACTED_KEY]')
    .replace(/([?&]key=)[^&\s"'<>]+/gi, '$1[REDACTED]')
    .replace(/(Bearer\s+)[0-9A-Za-z._-]{8,}/gi, '$1[REDACTED]');

  if (/<html|<body|<!doctype|<title/i.test(text)) {
    const titleMatch = text.match(/<title[^>]*>([^<]+)<\/title>/i);
    const cleaned = titleMatch ? titleMatch[1] : text.replace(/<[^>]+>/g, ' ');
    text = cleaned;
  }

  text = text.replace(/\s+/g, ' ').trim();
  if (text.length > maxLen) {
    return `${text.slice(0, maxLen - 1)}…`;
  }
  return text;
}

function tryParseJson(input: string): Record<string, unknown> | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  try {
    const parsed = JSON.parse(trimmed);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    const start = trimmed.indexOf('{');
    const end = trimmed.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        const parsed = JSON.parse(trimmed.slice(start, end + 1));
        return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
      } catch {
        return null;
      }
    }
    return null;
  }
}

function extractNumericStatus(err: unknown, fallback = 0): number {
  if (err && typeof err === 'object') {
    const rec = err as Record<string, unknown>;
    if (typeof rec.status === 'number' && Number.isFinite(rec.status)) return rec.status;
    if (typeof rec.statusCode === 'number' && Number.isFinite(rec.statusCode)) return rec.statusCode;
    if (typeof rec.code === 'number' && rec.code >= 400 && rec.code <= 599) return rec.code;
  }
  return fallback;
}

interface ExtractedGoogleFields {
  httpStatus: number;
  grpcStatus?: string;
  reason?: string;
  message: string;
  retryDelayMs?: number;
  quotaHints: string[];
}

function parseRetryDelayMs(raw: string): number | undefined {
  const m = raw.match(/(\d+(?:\.\d+)?)\s*s\b/i);
  if (!m) return undefined;
  const secs = Number(m[1]);
  if (!Number.isFinite(secs) || secs <= 0) return undefined;
  return Math.min(65_000, Math.max(15_000, Math.ceil(secs * 1000)));
}

function extractGoogleErrorFields(errOrText: unknown, fallbackHttpStatus = 0): ExtractedGoogleFields {
  let httpStatus = extractNumericStatus(errOrText, fallbackHttpStatus);
  const rawText =
    typeof errOrText === 'string'
      ? errOrText
      : errOrText instanceof Error
      ? errOrText.message
      : errOrText &&
        typeof errOrText === 'object' &&
        'message' in errOrText &&
        typeof (errOrText as { message?: unknown }).message === 'string'
      ? (errOrText as { message: string }).message
      : String(errOrText ?? '');

  const parsed = tryParseJson(rawText);
  if (parsed) {
    const errObj =
      parsed.error && typeof parsed.error === 'object'
        ? (parsed.error as Record<string, unknown>)
        : parsed;

    if (typeof errObj.code === 'number' && errObj.code >= 400 && errObj.code <= 599) {
      httpStatus = errObj.code;
    }

    const grpcStatus = typeof errObj.status === 'string' ? errObj.status : undefined;
    const message =
      typeof errObj.message === 'string' && errObj.message.trim()
        ? errObj.message.trim()
        : typeof parsed.message === 'string' && parsed.message.trim()
        ? parsed.message.trim()
        : rawText;

    let reason: string | undefined;
    let retryDelayMs: number | undefined;
    const quotaHints: string[] = [];

    if (Array.isArray(errObj.details)) {
      for (const detail of errObj.details) {
        if (!detail || typeof detail !== 'object') continue;
        const d = detail as Record<string, unknown>;
        if (!reason && typeof d.reason === 'string' && d.reason.trim()) {
          reason = d.reason.trim();
        }
        if (typeof d.retryDelay === 'string' && d.retryDelay.trim()) {
          const parsedDelay = parseRetryDelayMs(d.retryDelay);
          if (parsedDelay) retryDelayMs = parsedDelay;
        }
        if (Array.isArray(d.violations)) {
          for (const v of d.violations) {
            if (!v || typeof v !== 'object') continue;
            const vr = v as Record<string, unknown>;
            if (typeof vr.quotaId === 'string' && vr.quotaId.trim()) quotaHints.push(vr.quotaId.trim());
            if (typeof vr.quotaMetric === 'string' && vr.quotaMetric.trim()) quotaHints.push(vr.quotaMetric.trim());
            if (typeof vr.description === 'string' && vr.description.trim()) quotaHints.push(vr.description.trim());
          }
        }
      }
    }

    if (!retryDelayMs) {
      const msgRetry = message.match(/retry\s+in\s+(\d+(?:\.\d+)?)\s*s/i);
      if (msgRetry) {
        retryDelayMs = parseRetryDelayMs(`${msgRetry[1]}s`);
      }
    }

    return {
      httpStatus,
      grpcStatus,
      reason,
      message: sanitizeErrorDetail(message),
      retryDelayMs,
      quotaHints,
    };
  }

  const msgRetry = rawText.match(/retry\s+in\s+(\d+(?:\.\d+)?)\s*s/i);
  return {
    httpStatus,
    message: sanitizeErrorDetail(rawText),
    retryDelayMs: msgRetry ? parseRetryDelayMs(`${msgRetry[1]}s`) : undefined,
    quotaHints: [],
  };
}

/**
 * Strictly classify Google Gemini API errors without false-positive substring matching on "403"/"401".
 * Preserves the exact Google reason/status/message and only marks keys `invalid` when Google explicitly
 * reports that the key itself is invalid, expired, leaked, suspended, or revoked.
 */
export function classifyGeminiError(
  errOrText: unknown,
  fallbackHttpStatus = 0
): ClassifiedAiError {
  const { httpStatus, grpcStatus, reason, message, retryDelayMs, quotaHints } = extractGoogleErrorFields(
    errOrText,
    fallbackHttpStatus
  );
  const lowerMsg = message.toLowerCase();
  const quotaHintText = quotaHints.join(' ');
  const upperReason = (reason || '').toUpperCase();
  const upperGrpc = (grpcStatus || '').toUpperCase();
  const errName =
    errOrText && typeof errOrText === 'object' && 'name' in errOrText
      ? String((errOrText as { name?: unknown }).name || '')
      : '';

  const statusTag = httpStatus > 0 ? `HTTP ${httpStatus}` : upperGrpc || 'Lỗi';

  // 1. Timeout
  if (
    errName === 'AbortError' ||
    /abort|quá thời gian|quá lâu|timed out|timeout|deadline_exceeded/i.test(lowerMsg) ||
    upperGrpc === 'DEADLINE_EXCEEDED'
  ) {
    return {
      code: 'TIMEOUT',
      httpStatus: httpStatus || 504,
      grpcStatus,
      reason,
      attemptStatus: 'error',
      stopRotation: false,
      isKeyAuthError: false,
      shortLabel: `Quá thời gian chờ (${statusTag})`,
      rawDetail: message || 'Yêu cầu tới Gemini bị quá thời gian chờ.',
      hint: 'Giảm độ dài đoạn văn hoặc thử lại sau.',
    };
  }

  // 2. Network error
  if (/fetch failed|econnreset|enotfound|econnrefused|etimedout|socket hang up|network/i.test(lowerMsg)) {
    return {
      code: 'NETWORK_ERROR',
      httpStatus: httpStatus || 502,
      grpcStatus,
      reason,
      attemptStatus: 'error',
      stopRotation: false,
      isKeyAuthError: false,
      shortLabel: `Lỗi mạng (${statusTag})`,
      rawDetail: message,
      hint: 'Kiểm tra kết nối mạng từ máy chủ tới generativelanguage.googleapis.com.',
    };
  }

  // 3. Quota / Rate limit — distinguish daily RPD exhaustion from temporary RPM/TPM bursts
  if (
    httpStatus === 429 ||
    upperGrpc === 'RESOURCE_EXHAUSTED' ||
    upperReason === 'RATE_LIMIT_EXCEEDED' ||
    /quota|rate[_ ]limit|too many requests|resource_exhausted/i.test(lowerMsg)
  ) {
    const combinedQuotaText = `${quotaHintText} ${message}`;
    const isDailyExhausted =
      /PerDay|per_day|per day|daily|GenerateRequestsPerDay|requests per day|tokens per day/i.test(
        combinedQuotaText
      ) &&
      !/PerMinute|per_minute|per minute|RPM|TPM/i.test(quotaHintText);

    if (isDailyExhausted) {
      return {
        code: 'QUOTA_EXHAUSTED',
        httpStatus: httpStatus || 429,
        grpcStatus,
        reason,
        attemptStatus: 'quota_exhausted',
        isTemporaryRateLimit: false,
        stopRotation: false,
        isKeyAuthError: false,
        shortLabel: `Hết quota ngày RPD (${statusTag})`,
        rawDetail: message || 'RESOURCE_EXHAUSTED (PerDay)',
        hint: 'Key đã chạm giới hạn lượt/ngày (RPD). Chờ qua ngày mới để reset hoặc chuyển key/model khác.',
      };
    }

    const effectiveCooldownMs = retryDelayMs ?? 35_000;
    return {
      code: 'RATE_LIMITED_RPM',
      httpStatus: httpStatus || 429,
      grpcStatus,
      reason,
      attemptStatus: 'error',
      isTemporaryRateLimit: true,
      retryDelayMs: effectiveCooldownMs,
      stopRotation: false,
      isKeyAuthError: false,
      shortLabel: `Nghỉ RPM ~${Math.ceil(effectiveCooldownMs / 1000)}s (${statusTag})`,
      rawDetail: message || 'RESOURCE_EXHAUSTED (RPM/TPM)',
      hint: 'Key chỉ chạm giới hạn tốc độ tạm thời theo phút; hệ thống tự cho nghỉ rồi dùng lại, không đánh dấu chết key.',
    };
  }

  // 4. Region blocked (NOT an invalid key!)
  if (
    /user location is not supported|location is not supported|country.*not supported|region.*not supported/i.test(
      lowerMsg
    )
  ) {
    return {
      code: 'REGION_BLOCKED',
      httpStatus: httpStatus || 400,
      grpcStatus,
      reason,
      attemptStatus: 'error',
      stopRotation: true,
      isKeyAuthError: false,
      shortLabel: `Vùng máy chủ bị chặn (${statusTag})`,
      rawDetail: message,
      hint: 'Google chặn IP vùng của máy chủ Vercel. Hãy đổi region Vercel (vd: iad1 / sin1) hoặc dùng XingchiAPI.',
    };
  }

  // 5. Model not found / unsupported / unavailable
  if (
    httpStatus === 404 ||
    upperGrpc === 'NOT_FOUND' ||
    /model not found|is not found for api version|not supported for generatecontent|model.*does not exist|model.*not available/i.test(
      lowerMsg
    )
  ) {
    return {
      code: 'MODEL_UNAVAILABLE',
      httpStatus: httpStatus || 404,
      grpcStatus,
      reason,
      attemptStatus: 'error',
      stopRotation: true,
      isKeyAuthError: false,
      shortLabel: `Model không khả dụng (${statusTag})`,
      rawDetail: message,
      hint: 'Đổi sang model Gemini hợp lệ khác trong Cài đặt AI.',
    };
  }

  // 6. Key explicitly leaked
  if (/reported as leaked|api key.*leaked|leaked.*api key/i.test(lowerMsg)) {
    return {
      code: 'KEY_LEAKED',
      httpStatus: httpStatus || 403,
      grpcStatus,
      reason,
      attemptStatus: 'invalid',
      stopRotation: false,
      isKeyAuthError: true,
      shortLabel: `Key bị Google khóa do lộ (${statusTag})`,
      rawDetail: message,
      hint: 'Google đã vô hiệu hóa key vì phát hiện lộ công khai. Cần tạo API key mới trên AI Studio.',
    };
  }

  // 7. Key explicitly expired
  if (upperReason === 'API_KEY_EXPIRED' || /api key expired|key has expired/i.test(lowerMsg)) {
    return {
      code: 'KEY_EXPIRED',
      httpStatus: httpStatus || 400,
      grpcStatus,
      reason,
      attemptStatus: 'invalid',
      stopRotation: false,
      isKeyAuthError: true,
      shortLabel: `Key đã hết hạn (${statusTag})`,
      rawDetail: message,
      hint: 'Tạo lại API key mới trên Google AI Studio.',
    };
  }

  // 8. Key explicitly invalid / suspended / revoked / deleted
  if (
    upperReason === 'API_KEY_INVALID' ||
    upperReason === 'API_KEY_NOT_FOUND' ||
    upperReason === 'API_KEY_DELETED' ||
    /api key not valid|invalid api key|api_key_invalid|key.*revoked|key.*suspended|key.*deleted|consumer.*suspended|project.*has been suspended/i.test(
      lowerMsg
    )
  ) {
    return {
      code: 'KEY_INVALID',
      httpStatus: httpStatus || 400,
      grpcStatus,
      reason,
      attemptStatus: 'invalid',
      stopRotation: false,
      isKeyAuthError: true,
      shortLabel: `Key không hợp lệ/bị khóa (${statusTag})`,
      rawDetail: message,
      hint: 'Kiểm tra lại chuỗi API key hoặc trạng thái project trên Google AI Studio.',
    };
  }

  // 9. API disabled on project (NOT invalid key!)
  if (
    upperReason === 'SERVICE_DISABLED' ||
    /has not been used in project|api.*is disabled|enable it by visiting|generativelanguage\.googleapis\.com.*disabled/i.test(
      lowerMsg
    )
  ) {
    return {
      code: 'API_DISABLED',
      httpStatus: httpStatus || 403,
      grpcStatus,
      reason,
      attemptStatus: 'error',
      stopRotation: false,
      isKeyAuthError: false,
      shortLabel: `Chưa bật Generative Language API (${statusTag})`,
      rawDetail: message,
      hint: 'Bật Generative Language API trong Google Cloud Console cho project chứa key.',
    };
  }

  // 10. HTTP referrer / IP / API restriction block (NOT permanently invalid key!)
  if (
    upperReason === 'API_KEY_HTTP_REFERRER_BLOCKED' ||
    upperReason === 'API_KEY_IP_ADDRESS_BLOCKED' ||
    upperReason === 'API_KEY_SERVICE_BLOCKED' ||
    upperReason === 'API_KEY_ANDROID_APP_BLOCKED' ||
    upperReason === 'API_KEY_IOS_APP_BLOCKED' ||
    /requests from referer|ip address.*blocked|requests to this api.*are blocked|api key restrictions/i.test(
      lowerMsg
    )
  ) {
    return {
      code: 'IP_OR_REFERRER_BLOCKED',
      httpStatus: httpStatus || 403,
      grpcStatus,
      reason,
      attemptStatus: 'error',
      stopRotation: false,
      isKeyAuthError: false,
      shortLabel: `Key bị chặn bởi giới hạn IP/Referrer (${statusTag})`,
      rawDetail: message,
      hint: 'Vào Google Cloud Console gỡ giới hạn IP/Referrer vì request được gọi từ máy chủ Vercel.',
    };
  }

  // 11. Other 401/403 / PERMISSION_DENIED — preserve exact Google message & DO NOT poison keys to `invalid`!
  if (
    httpStatus === 401 ||
    httpStatus === 403 ||
    upperGrpc === 'PERMISSION_DENIED' ||
    upperGrpc === 'UNAUTHENTICATED'
  ) {
    const codeLabel = upperReason || upperGrpc || statusTag;
    return {
      code: 'PERMISSION_DENIED',
      httpStatus: httpStatus || 403,
      grpcStatus,
      reason,
      attemptStatus: 'error',
      stopRotation: false,
      isKeyAuthError: httpStatus === 401,
      shortLabel: `Bị từ chối quyền (${codeLabel})`,
      rawDetail: message || `Google trả về ${statusTag} không kèm chi tiết.`,
      hint: 'Xem đúng lý do chi tiết ở trên (thường do project/model/billing/quyền truy cập, không tự động xóa key).',
    };
  }

  // 12. Upstream temporary outage / 5xx
  if (
    httpStatus === 503 ||
    httpStatus === 502 ||
    httpStatus === 504 ||
    upperGrpc === 'UNAVAILABLE' ||
    /overloaded|service temporarily unavailable|service unavailable|bad gateway|internal error/i.test(
      lowerMsg
    )
  ) {
    return {
      code: 'UPSTREAM_UNAVAILABLE',
      httpStatus: httpStatus || 503,
      grpcStatus,
      reason,
      attemptStatus: 'error',
      stopRotation: false,
      isKeyAuthError: false,
      shortLabel: `Máy chủ Gemini tạm gián đoạn (${statusTag})`,
      rawDetail: message,
      hint: 'Máy chủ Google đang quá tải/bảo trì tạm thời. Hãy thử lại sau hoặc chuyển model khác.',
    };
  }

  // 13. Bad request (400 / INVALID_ARGUMENT)
  if (httpStatus === 400 || upperGrpc === 'INVALID_ARGUMENT') {
    return {
      code: 'BAD_REQUEST',
      httpStatus: httpStatus || 400,
      grpcStatus,
      reason,
      attemptStatus: 'error',
      stopRotation: false,
      isKeyAuthError: false,
      shortLabel: `Yêu cầu không hợp lệ (${statusTag})`,
      rawDetail: message,
      hint: 'Kiểm tra lại model hoặc nội dung prompt gửi tới Gemini.',
    };
  }

  return {
    code: 'UNKNOWN',
    httpStatus: httpStatus || 502,
    grpcStatus,
    reason,
    attemptStatus: 'error',
    stopRotation: false,
    isKeyAuthError: false,
    shortLabel: `Lỗi Gemini (${statusTag})`,
    rawDetail: message || 'Không nhận được chi tiết lỗi từ Google.',
    hint: 'Kiểm tra thông báo chi tiết ở trên.',
  };
}

/**
 * Strictly classify XingchiAPI (OpenAI-compatible) errors without loose "api key" substring matches.
 */
export function classifyXingchiErrorDetailed(
  status: number,
  rawBodyOrMessage: string
): ClassifiedAiError {
  const parsed = tryParseJson(rawBodyOrMessage);
  let extracted = rawBodyOrMessage;
  if (parsed) {
    const errObj =
      parsed.error && typeof parsed.error === 'object'
        ? (parsed.error as Record<string, unknown>)
        : null;
    if (errObj && typeof errObj.message === 'string' && errObj.message.trim()) {
      extracted = errObj.message;
    } else if (typeof parsed.message === 'string' && parsed.message.trim()) {
      extracted = parsed.message;
    }
  }
  const message = sanitizeErrorDetail(extracted);
  const lower = message.toLowerCase();
  const statusTag = status > 0 ? `HTTP ${status}` : 'Lỗi';

  // 1. Dedicated group balance / insufficient funds
  if (
    status === 402 ||
    /insufficient dedicated balance for this group|insufficient.*balance|no available balance|out of credit|insufficient_quota/i.test(
      lower
    )
  ) {
    const isDedicatedGroup = /insufficient dedicated balance for this group/i.test(lower);
    return {
      code: 'BALANCE_EXHAUSTED',
      httpStatus: status || 402,
      attemptStatus: 'quota_exhausted',
      stopRotation: false,
      isKeyAuthError: false,
      shortLabel: `Hết số dư (${statusTag})`,
      rawDetail: message,
      hint: isDedicatedGroup
        ? 'Nhóm token hoặc model đang chọn đã hết số dư riêng trên XingchiAPI; hãy đổi model hoặc kiểm tra Group của key.'
        : 'Tài khoản XingchiAPI đã hết số dư/credit.',
    };
  }

  // 2. Quota / Rate limit — distinguish hard/daily quota from temporary RPM/TPM bursts
  if (
    status === 429 ||
    /quota|rate[_ ]limit|too many requests|exceeded/i.test(lower)
  ) {
    const isHardQuotaExhausted =
      /per[_ ]?day|daily|monthly|insufficient_quota|exceeded your current quota|out of quota|credit|billing/i.test(
        lower
      ) && !/per[_ ]?min|rpm|tpm|rate[_ ]limit|too many requests/i.test(lower);

    if (isHardQuotaExhausted) {
      return {
        code: 'QUOTA_EXHAUSTED',
        httpStatus: status || 429,
        attemptStatus: 'quota_exhausted',
        isTemporaryRateLimit: false,
        stopRotation: false,
        isKeyAuthError: false,
        shortLabel: `Hết quota/hạn mức (${statusTag})`,
        rawDetail: message,
        hint: 'Key đã chạm giới hạn ngày/tháng hoặc hạn mức tài khoản. Đợi reset hoặc đổi key/model phụ.',
      };
    }

    const msgRetry = message.match(/(?:retry|try again)\s+in\s+(\d+(?:\.\d+)?)\s*s/i);
    const effectiveCooldownMs = (msgRetry ? parseRetryDelayMs(`${msgRetry[1]}s`) : undefined) ?? 35_000;
    return {
      code: 'RATE_LIMITED_RPM',
      httpStatus: status || 429,
      attemptStatus: 'error',
      isTemporaryRateLimit: true,
      retryDelayMs: effectiveCooldownMs,
      stopRotation: false,
      isKeyAuthError: false,
      shortLabel: `Nghỉ RPM ~${Math.ceil(effectiveCooldownMs / 1000)}s (${statusTag})`,
      rawDetail: message,
      hint: 'Key chỉ chạm giới hạn tốc độ tạm thời theo phút; hệ thống tự cho nghỉ rồi dùng lại, không đánh dấu chết key.',
    };
  }

  // 3. Key expired
  if (/key.*expired|token.*expired|expired.*key|expired.*token/i.test(lower)) {
    return {
      code: 'KEY_EXPIRED',
      httpStatus: status || 401,
      attemptStatus: 'invalid',
      stopRotation: false,
      isKeyAuthError: true,
      shortLabel: `Key đã hết hạn (${statusTag})`,
      rawDetail: message,
      hint: 'Thay thế bằng XingchiAPI key còn hạn.',
    };
  }

  // 4. Key invalid / revoked / disabled
  if (
    status === 401 ||
    /invalid_api_key|incorrect api key|invalid token|key.*revoked|key.*disabled|token.*revoked|token.*invalid|invalid.*bearer|authentication failed/i.test(
      lower
    )
  ) {
    return {
      code: 'KEY_INVALID',
      httpStatus: status || 401,
      attemptStatus: 'invalid',
      stopRotation: false,
      isKeyAuthError: true,
      shortLabel: `Key không hợp lệ/bị khóa (${statusTag})`,
      rawDetail: message,
      hint: 'Kiểm tra lại XingchiAPI key trong Kho Key.',
    };
  }

  // 5. Model unavailable / not found / no channel / unsupported by group
  if (
    status === 404 ||
    /model.*not found|model.*does not exist|no available channel|unsupported model|not supported by any configured account|not supported.*in this group/i.test(
      lower
    )
  ) {
    return {
      code: 'MODEL_UNAVAILABLE',
      httpStatus: status || 404,
      attemptStatus: 'error',
      stopRotation: true,
      isKeyAuthError: false,
      shortLabel: `Model không khả dụng (${statusTag})`,
      rawDetail: message,
      hint: 'Model đang chọn không hỗ trợ trong group của key trên XingchiAPI; hãy tải lại danh mục /v1/models và chuyển sang model khả dụng (vd: gpt-6.1-sol).',
    };
  }

  // 5b. Non-streaming blocked / streaming required policy (HTTP 403 or 400, Chinese/English)
  if (
    /(?:仅支持|只支持|must use|requires?).*(?:流式|stream)|stream\s*=\s*true|non[- ]?streaming|不支持非流式|同步调用/i.test(
      lower
    )
  ) {
    return {
      code: 'STREAM_REQUIRED',
      httpStatus: status || 403,
      attemptStatus: 'error',
      stopRotation: true,
      isKeyAuthError: false,
      shortLabel: `Bắt buộc stream=true (${statusTag})`,
      rawDetail: message,
      hint: 'XingchiAPI chỉ cho phép gọi dạng stream (SSE) và hạn chế gọi batch dồn dập. Hãy bật chế độ Streaming và giảm số luồng về 1–2.',
    };
  }

  // 6. Other 403 (WAF / group / permission) — preserve reason, don't blindly mark invalid
  if (status === 403) {
    return {
      code: 'PERMISSION_DENIED',
      httpStatus: 403,
      attemptStatus: 'error',
      stopRotation: false,
      isKeyAuthError: false,
      shortLabel: `Bị từ chối quyền (HTTP 403)`,
      rawDetail: message || 'XingchiAPI trả về HTTP 403.',
      hint: 'Kiểm tra quyền Group/model của key hoặc tường lửa từ XingchiAPI.',
    };
  }

  // 7. Upstream outage / 502 / 503 / 504
  if (
    status === 503 ||
    status === 502 ||
    status === 504 ||
    /service temporarily unavailable|overloaded|bad gateway|upstream/i.test(lower)
  ) {
    return {
      code: 'UPSTREAM_UNAVAILABLE',
      httpStatus: status || 503,
      attemptStatus: 'error',
      stopRotation: false,
      isKeyAuthError: false,
      shortLabel: `Máy chủ Xingchi tạm gián đoạn (${statusTag})`,
      rawDetail: message,
      hint: 'Máy chủ upstream của XingchiAPI đang quá tải hoặc gián đoạn với model này. Hãy thử model khác (vd: gpt-6.1-sol) hoặc dùng Model phụ Gemini.',
    };
  }

  // 8. Timeout
  if (/timeout|timed out|abort|quá thời gian/i.test(lower)) {
    return {
      code: 'TIMEOUT',
      httpStatus: status || 504,
      attemptStatus: 'error',
      stopRotation: false,
      isKeyAuthError: false,
      shortLabel: `Quá thời gian chờ (${statusTag})`,
      rawDetail: message,
      hint: 'Giảm độ dài đoạn văn hoặc thử lại sau.',
    };
  }

  // 8b. Network / socket errors
  if (/fetch failed|econnreset|enotfound|econnrefused|etimedout|socket hang up|không thể kết nối/i.test(lower)) {
    return {
      code: 'NETWORK_ERROR',
      httpStatus: status || 502,
      attemptStatus: 'error',
      stopRotation: false,
      isKeyAuthError: false,
      shortLabel: `Lỗi mạng (${statusTag})`,
      rawDetail: message,
      hint: 'Kết nối tới XingchiAPI bị gián đoạn tạm thời; thử lại sau.',
    };
  }

  // 9. Bad request
  if (status === 400) {
    return {
      code: 'BAD_REQUEST',
      httpStatus: 400,
      attemptStatus: 'error',
      stopRotation: false,
      isKeyAuthError: false,
      shortLabel: `Yêu cầu không hợp lệ (HTTP 400)`,
      rawDetail: message,
      hint: 'Kiểm tra lại model hoặc định dạng endpoint XingchiAPI.',
    };
  }

  return {
    code: 'UNKNOWN',
    httpStatus: status || 502,
    attemptStatus: 'error',
    stopRotation: false,
    isKeyAuthError: false,
    shortLabel: `Lỗi XingchiAPI (${statusTag})`,
    rawDetail: message || `XingchiAPI lỗi ${statusTag}`,
    hint: 'Kiểm tra chi tiết lỗi ở trên.',
  };
}

export function summarizeAttempts(
  attempts: Array<{ status: 'success' | 'quota_exhausted' | 'invalid' | 'error' }>
): AttemptCountSummary {
  let invalid = 0;
  let quotaExhausted = 0;
  let otherErrors = 0;
  for (const a of attempts) {
    if (a.status === 'invalid') invalid++;
    else if (a.status === 'quota_exhausted') quotaExhausted++;
    else if (a.status === 'error') otherErrors++;
  }
  return {
    total: attempts.length,
    invalid,
    quotaExhausted,
    otherErrors,
  };
}

export function formatAttemptBreakdown(summary: AttemptCountSummary): string {
  const parts: string[] = [];
  if (summary.invalid > 0) parts.push(`${summary.invalid} key sai/bị khóa`);
  if (summary.quotaExhausted > 0) parts.push(`${summary.quotaExhausted} hết quota/số dư`);
  if (summary.otherErrors > 0) parts.push(`${summary.otherErrors} lỗi khác`);
  return parts.length > 0 ? parts.join(', ') : `${summary.total} lần thử lỗi`;
}

export function formatStandardizedErrorMessage(params: {
  provider: 'GEMINI' | 'XINGCHI';
  model: string;
  classified: ClassifiedAiError;
  attemptsCount: number;
  summary: AttemptCountSummary;
}): string {
  const { provider, model, classified, attemptsCount, summary } = params;
  const statusPart = classified.httpStatus > 0 ? ` · HTTP ${classified.httpStatus}` : '';
  const header = `[${provider} · ${model} · ${classified.code}${statusPart}]`;

  const scopeText =
    attemptsCount > 1
      ? `Đã thử ${attemptsCount} key (${formatAttemptBreakdown(summary)}).`
      : '';

  const detailText = classified.rawDetail ? `Chi tiết: ${classified.rawDetail}` : '';
  const hintText = classified.hint ? `Gợi ý: ${classified.hint}` : '';

  return [header, scopeText, detailText, hintText].filter(Boolean).join(' ');
}

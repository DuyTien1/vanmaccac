export type CommentModerationStatus = 'pending' | 'approved' | 'hidden';

export interface ChapterComment {
  id: string;
  novelId: string;
  novelTitle: string;
  chapterId: string;
  chapterNumber: number;
  authorName: string;
  rating?: number; // 1..5
  content: string;
  status: CommentModerationStatus;
  reports: number;
  reportReasons?: string[];
  createdAt: number;
  moderatedAt?: number;
}

export interface CommunitySettings {
  enabled: boolean;
  requireModeration: boolean;
}

const STORAGE_COMMENTS_KEY = 'vanmaccac_community_comments_v1';
const STORAGE_COMMUNITY_SETTINGS_KEY = 'vanmaccac_community_settings_v1';
const STORAGE_READER_PROFILE_NAME_KEY = 'vanmaccac_reader_display_name_v1';
const STORAGE_LAST_COMMENT_TS_KEY = 'vanmaccac_last_comment_ts_v1';
const COMMENT_COOLDOWN_MS = 20_000;
const MAX_COMMENTS = 400;

const SPAM_PATTERNS = [/https?:\/\//i, /www\./i, /telegram/i, /zalo\.me/i, /bit\.ly/i];

export function loadCommunitySettings(): CommunitySettings {
  try {
    const raw = localStorage.getItem(STORAGE_COMMUNITY_SETTINGS_KEY);
    if (!raw) return { enabled: true, requireModeration: true };
    const parsed = JSON.parse(raw) as Partial<CommunitySettings>;
    return {
      enabled: typeof parsed.enabled === 'boolean' ? parsed.enabled : true,
      requireModeration:
        typeof parsed.requireModeration === 'boolean' ? parsed.requireModeration : true,
    };
  } catch {
    return { enabled: true, requireModeration: true };
  }
}

export function saveCommunitySettings(settings: CommunitySettings): void {
  try {
    localStorage.setItem(STORAGE_COMMUNITY_SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // ignore storage errors
  }
}

export function getReaderDisplayName(): string {
  try {
    return (localStorage.getItem(STORAGE_READER_PROFILE_NAME_KEY) || '').trim();
  } catch {
    return '';
  }
}

export function saveReaderDisplayName(name: string): void {
  try {
    localStorage.setItem(STORAGE_READER_PROFILE_NAME_KEY, name.trim().slice(0, 40));
  } catch {
    // ignore
  }
}

export function loadAllComments(): ChapterComment[] {
  try {
    const raw = localStorage.getItem(STORAGE_COMMENTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((c): c is ChapterComment => Boolean(c && typeof c === 'object' && 'id' in c))
      .sort((a, b) => b.createdAt - a.createdAt);
  } catch {
    return [];
  }
}

function saveAllComments(list: ChapterComment[]): void {
  try {
    localStorage.setItem(STORAGE_COMMENTS_KEY, JSON.stringify(list.slice(0, MAX_COMMENTS)));
  } catch {
    // ignore storage errors
  }
}

export function getApprovedChapterComments(novelId: string, chapterId: string): ChapterComment[] {
  return loadAllComments().filter(
    (c) => c.novelId === novelId && c.chapterId === chapterId && c.status === 'approved'
  );
}

export function getChapterAverageRating(novelId: string, chapterId: string): {
  avg: number;
  count: number;
} {
  const list = getApprovedChapterComments(novelId, chapterId).filter(
    (c) => typeof c.rating === 'number' && c.rating >= 1 && c.rating <= 5
  );
  if (list.length === 0) return { avg: 0, count: 0 };
  const sum = list.reduce((acc, c) => acc + (c.rating || 0), 0);
  return { avg: Math.round((sum / list.length) * 10) / 10, count: list.length };
}

export function submitChapterComment(input: {
  novelId: string;
  novelTitle: string;
  chapterId: string;
  chapterNumber: number;
  authorName: string;
  rating?: number;
  content: string;
}): { ok: true; comment: ChapterComment } | { ok: false; error: string } {
  const settings = loadCommunitySettings();
  if (!settings.enabled) {
    return { ok: false, error: 'Chức năng bình luận hiện đang tạm đóng bởi quản trị viên.' };
  }

  const content = input.content.trim();
  const authorName = input.authorName.trim().slice(0, 40) || 'Độc giả ẩn danh';
  if (content.length < 3) {
    return { ok: false, error: 'Nội dung bình luận quá ngắn (tối thiểu 3 ký tự).' };
  }
  if (content.length > 800) {
    return { ok: false, error: 'Nội dung bình luận tối đa 800 ký tự.' };
  }

  // Simple anti-spam cooldown
  try {
    const lastTs = Number(localStorage.getItem(STORAGE_LAST_COMMENT_TS_KEY) || 0);
    const remainSec = Math.ceil((lastTs + COMMENT_COOLDOWN_MS - Date.now()) / 1000);
    if (remainSec > 0) {
      return {
        ok: false,
        error: `Vui lòng đợi ${remainSec} giây trước khi gửi bình luận tiếp theo.`,
      };
    }
  } catch {
    // ignore
  }

  const looksSpammy = SPAM_PATTERNS.some((re) => re.test(content));
  const status: CommentModerationStatus =
    settings.requireModeration || looksSpammy ? 'pending' : 'approved';

  const comment: ChapterComment = {
    id: `cmt-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    novelId: input.novelId,
    novelTitle: input.novelTitle,
    chapterId: input.chapterId,
    chapterNumber: input.chapterNumber,
    authorName,
    rating:
      typeof input.rating === 'number' && input.rating >= 1 && input.rating <= 5
        ? Math.round(input.rating)
        : undefined,
    content,
    status,
    reports: looksSpammy ? 1 : 0,
    reportReasons: looksSpammy ? ['Tự động gắn cờ nghi ngờ chứa liên kết/quảng cáo'] : [],
    createdAt: Date.now(),
  };

  saveReaderDisplayName(authorName);
  try {
    localStorage.setItem(STORAGE_LAST_COMMENT_TS_KEY, String(Date.now()));
  } catch {
    // ignore
  }

  saveAllComments([comment, ...loadAllComments()]);
  return { ok: true, comment };
}

export function reportChapterComment(commentId: string, reason = 'Nội dung không phù hợp'): ChapterComment[] {
  const next = loadAllComments().map((c) => {
    if (c.id !== commentId) return c;
    return {
      ...c,
      reports: (c.reports || 0) + 1,
      reportReasons: [...(c.reportReasons || []), reason].slice(-5),
    };
  });
  saveAllComments(next);
  return next;
}

export function moderateComment(
  commentId: string,
  nextStatus: CommentModerationStatus
): ChapterComment[] {
  const next = loadAllComments().map((c) =>
    c.id === commentId ? { ...c, status: nextStatus, moderatedAt: Date.now() } : c
  );
  saveAllComments(next);
  return next;
}

export function deleteCommentById(commentId: string): ChapterComment[] {
  const next = loadAllComments().filter((c) => c.id !== commentId);
  saveAllComments(next);
  return next;
}

import React, { useEffect, useState } from 'react';
import { Flag, MessageSquare, Star } from 'lucide-react';
import {
  getApprovedChapterComments,
  getChapterAverageRating,
  getReaderDisplayName,
  loadCommunitySettings,
  reportChapterComment,
  submitChapterComment,
  type ChapterComment,
} from '../utils/communityComments';

interface ChapterCommunitySectionProps {
  novelId: string;
  novelTitle: string;
  chapterId: string;
  chapterNumber: number;
  textColor?: string;
  mutedColor?: string;
  borderColor?: string;
  surfaceBg?: string;
  accentColor?: string;
}

export const ChapterCommunitySection: React.FC<ChapterCommunitySectionProps> = ({
  novelId,
  novelTitle,
  chapterId,
  chapterNumber,
  textColor = 'var(--ink)',
  mutedColor = 'var(--muted)',
  borderColor = 'var(--line)',
  surfaceBg = 'var(--card)',
  accentColor = 'var(--accent)',
}) => {
  const [settings, setSettings] = useState(() => loadCommunitySettings());
  const [expanded, setExpanded] = useState(false);
  const [comments, setComments] = useState<ChapterComment[]>([]);
  const [ratingInfo, setRatingInfo] = useState({ avg: 0, count: 0 });
  const [authorName, setAuthorName] = useState(() => getReaderDisplayName());
  const [content, setContent] = useState('');
  const [rating, setRating] = useState<number>(0);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [reportedIds, setReportedIds] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    const curSettings = loadCommunitySettings();
    setSettings(curSettings);
    setComments(getApprovedChapterComments(novelId, chapterId));
    setRatingInfo(getChapterAverageRating(novelId, chapterId));
    setFeedback(null);
  }, [novelId, chapterId]);

  if (!settings.enabled) {
    return null;
  }

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const res = submitChapterComment({
      novelId,
      novelTitle,
      chapterId,
      chapterNumber,
      authorName,
      rating: rating > 0 ? rating : undefined,
      content,
    });
    if (!res.ok) {
      setFeedback({ kind: 'err', text: res.error });
      return;
    }
    setContent('');
    setRating(0);
    setComments(getApprovedChapterComments(novelId, chapterId));
    setRatingInfo(getChapterAverageRating(novelId, chapterId));
    setFeedback({
      kind: 'ok',
      text:
        res.comment.status === 'pending'
          ? 'Đã gửi bình luận! Bình luận sẽ hiển thị sau khi quản trị viên kiểm duyệt.'
          : 'Đã đăng bình luận thành công.',
    });
  };

  return (
    <section
      style={{ borderColor }}
      className="mt-8 pt-6 border-t space-y-4 max-w-3xl mx-auto px-2"
    >
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="w-full flex flex-wrap items-center justify-between gap-2 text-left cursor-pointer group"
      >
        <div className="flex items-center gap-2">
          <MessageSquare className="w-4 h-4 opacity-80" style={{ color: accentColor }} />
          <span style={{ color: textColor }} className="text-sm font-semibold">
            Bình luận &amp; Đánh giá ({comments.length})
          </span>
          {ratingInfo.count > 0 && (
            <span style={{ color: mutedColor }} className="text-xs tabular-nums">
              · {ratingInfo.avg}/5 ({ratingInfo.count})
            </span>
          )}
        </div>
        <span style={{ color: accentColor }} className="text-xs font-medium">
          {expanded ? 'Thu gọn' : 'Mở thảo luận'}
        </span>
      </button>

      {expanded && (
        <div className="space-y-4">
          <p style={{ color: mutedColor }} className="text-[11.5px] leading-relaxed">
            Quy tắc cộng đồng: trao đổi văn minh về tình tiết &amp; bản dịch, không đăng liên kết rác hay tiết lộ trước nội dung quá xa.
            {settings.requireModeration && ' Mọi bình luận mới đều được kiểm duyệt trước khi hiển thị.'}
          </p>

          <form
            onSubmit={handleSubmit}
            style={{ borderColor, backgroundColor: surfaceBg }}
            className="rounded-xl border p-3.5 space-y-3"
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <input
                type="text"
                value={authorName}
                onChange={(e) => setAuthorName(e.target.value)}
                placeholder="Tên hiển thị của bạn (tùy chọn)"
                maxLength={40}
                style={{ borderColor, color: textColor }}
                className="flex-1 h-9 px-3 rounded-lg border bg-transparent text-xs focus:outline-none"
              />
              <div className="flex items-center gap-1" role="group" aria-label="Đánh giá chương">
                {[1, 2, 3, 4, 5].map((star) => (
                  <button
                    key={star}
                    type="button"
                    onClick={() => setRating((prev) => (prev === star ? 0 : star))}
                    aria-label={`Đánh giá ${star} sao`}
                    className="p-1 cursor-pointer"
                  >
                    <Star
                      className="w-4 h-4 transition-colors"
                      style={{
                        color: star <= rating ? '#d49a2a' : mutedColor,
                        fill: star <= rating ? '#d49a2a' : 'transparent',
                      }}
                    />
                  </button>
                ))}
              </div>
            </div>

            <textarea
              rows={2}
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder="Cảm nhận của bạn về chương này..."
              maxLength={800}
              style={{ borderColor, color: textColor }}
              className="w-full px-3 py-2 rounded-lg border bg-transparent text-xs resize-none focus:outline-none"
            />

            <div className="flex flex-wrap items-center justify-between gap-2">
              <span style={{ color: mutedColor }} className="text-[11px] tabular-nums">
                {content.length}/800 ký tự
              </span>
              <button
                type="submit"
                style={{ backgroundColor: accentColor, color: '#FBF9F5' }}
                className="h-8 px-4 rounded-lg text-xs font-semibold hover:opacity-90 cursor-pointer"
              >
                Gửi bình luận
              </button>
            </div>

            {feedback && (
              <p
                className={`text-xs ${
                  feedback.kind === 'err' ? 'text-[var(--bad)]' : 'text-[var(--good)]'
                }`}
              >
                {feedback.text}
              </p>
            )}
          </form>

          {comments.length === 0 ? (
            <p style={{ color: mutedColor }} className="text-xs text-center py-4">
              Chưa có bình luận được duyệt cho chương này.
            </p>
          ) : (
            <div className="space-y-2.5">
              {comments.map((cmt) => {
                const alreadyReported = reportedIds.has(cmt.id);
                return (
                  <div
                    key={cmt.id}
                    style={{ borderColor, backgroundColor: surfaceBg }}
                    className="rounded-xl border px-3.5 py-3 space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span style={{ color: textColor }} className="text-xs font-semibold truncate">
                          {cmt.authorName}
                        </span>
                        {typeof cmt.rating === 'number' && cmt.rating > 0 && (
                          <span className="text-[11px] text-[#d49a2a] tabular-nums">
                            {'★'.repeat(cmt.rating)}
                          </span>
                        )}
                        <span style={{ color: mutedColor }} className="text-[10.5px] tabular-nums shrink-0">
                          {new Date(cmt.createdAt).toLocaleDateString('vi-VN')}
                        </span>
                      </div>
                      <button
                        type="button"
                        disabled={alreadyReported}
                        onClick={() => {
                          reportChapterComment(cmt.id);
                          setReportedIds((prev) => new Set(prev).add(cmt.id));
                        }}
                        title="Báo cáo vi phạm"
                        style={{ color: alreadyReported ? '#b4432f' : mutedColor }}
                        className="inline-flex items-center gap-1 text-[10.5px] hover:opacity-80 disabled:opacity-60 cursor-pointer shrink-0"
                      >
                        <Flag className="w-3 h-3" />
                        <span>{alreadyReported ? 'Đã báo cáo' : 'Báo cáo'}</span>
                      </button>
                    </div>
                    <p style={{ color: textColor }} className="text-xs leading-relaxed whitespace-pre-wrap">
                      {cmt.content}
                    </p>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </section>
  );
};

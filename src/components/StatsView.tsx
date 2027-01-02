/* Lucian UX/UI Prompt #097 (Donut that re-splits), #095 (Bar chart), #098 (Metrics) & #039 (Sliding tabs) · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#097 */
import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  ChevronRight,
  CloudCog,
  Database,
  HardDriveDownload,
  RotateCcw,
  ShieldCheck,
  Trash2,
  TrendingDown,
  TrendingUp,
  Users,
} from 'lucide-react';
import { AppView, Chapter, Novel } from '../types/xianxia';
import { countQuickHanziOccurrences } from '../utils/hanziScanner';
import {
  clearAllTrash,
  listTrashedChapters,
  removeTrashEntry,
} from '../utils/chapterTrash';
import {
  computeNovelMetrics,
  formatSyncTime,
  getActiveChapters,
  scanLibraryIntegrity,
  type IntegrityIssueKind,
} from '../utils/novelMetrics';
import { countOpenTranslationReports } from '../utils/translationReports';
import { AdminOpsPanel } from './AdminOpsPanel';
import { AdminUsersPanel } from './AdminUsersPanel';
import { IconsaxIcon } from './IconsaxIcon';
import { SlidingTabs } from './SlidingTabs';

interface RawUpdateInfo {
  newCount?: number;
  latestRawNumber?: number;
}

export type StatsSubTab = 'overview' | 'integrity' | 'trash' | 'system' | 'admins';

export interface StatsViewProps {
  isActive?: boolean;
  novels: Novel[];
  glossaryCount: number;
  isAdmin: boolean;
  canTranslate: boolean;
  canConfigApi?: boolean;
  canManageUsers?: boolean;
  isSupabaseConfigured?: boolean;
  cloudStatusText?: string;
  aiSummary?: string;
  rawUpdateMap?: Record<string, RawUpdateInfo>;
  onNavigateView: (view: AppView) => void;
  onSelectNovelToRead: (novelId: string) => void;
  onOpenBatchNovel?: (novelId: string) => void;
  onOpenAddChapter?: (novelId: string) => void;
  onOpenNewNovel?: () => void;
  onOpenCloudSync?: () => void;
  onOpenBackup?: () => void;
  onOpenRawSource?: () => void;
  onCheckRawUpdates?: () => void;
  onOpenChapter?: (novelId: string, chapterId: string, target: 'reader' | 'auditor') => void;
  onRestoreTrashedChapter?: (novelId: string, chapter: Chapter) => void;
  checkingRawUpdates?: boolean;
}

interface DonutSlice {
  id: string;
  label: string;
  value: number;
  color: string;
}

interface NovelRow {
  novel: Novel;
  total: number;
  translated: number;
  raw: number;
  untranslated: number;
  rawOnly: number;
  empty: number;
  hanzi: number;
  loadedTranslated: number;
  chaptersWithHanzi: number;
  reviewedChapters: number;
  missingNumbers: number[];
  pct: number;
  newRaw: number;
  unsynced: boolean;
}

function getNovelCounts(novel: Novel) {
  const m = computeNovelMetrics(novel);
  const active = getActiveChapters(novel.chapters);
  let hanzi = 0;
  let loadedTranslated = 0;
  let chaptersWithHanzi = 0;
  let reviewedChapters = 0;
  const nums: number[] = [];

  for (const ch of active) {
    nums.push(ch.number);
    if (ch.status === 'reviewed' || ch.status === 'approved') {
      reviewedChapters += 1;
    }
    const transText = ch.translatedText;
    if (transText && transText.length > 0 && transText.trim().length > 0) {
      loadedTranslated += 1;
      const count = countQuickHanziOccurrences(transText);
      if (count > 0) {
        hanzi += count;
        chaptersWithHanzi += 1;
      }
    }
  }

  const missingNumbers: number[] = [];
  if (nums.length > 1) {
    const sorted = Array.from(new Set(nums)).sort((a, b) => a - b);
    const start = Math.max(1, sorted[0]);
    const end = sorted[sorted.length - 1];
    const present = new Set(sorted);
    for (let n = start; n <= end && missingNumbers.length < 12; n++) {
      if (!present.has(n)) missingNumbers.push(n);
    }
  }

  return {
    total: m.totalChapters,
    translated: m.totalTranslated,
    raw: m.totalRaw,
    untranslated: m.pending,
    rawOnly: m.rawOnlyCount,
    empty: m.emptyCount,
    reviewed: m.reviewed,
    updatedAt: m.updatedAt,
    hanzi,
    loadedTranslated,
    chaptersWithHanzi,
    reviewedChapters,
    missingNumbers,
  };
}

function buildSparklinePaths(values: number[], width = 220, height = 52) {
  const safe = values.length >= 2 ? values : values.length === 1 ? [values[0] * 0.65, values[0]] : [0, 0];
  const min = Math.min(...safe);
  const max = Math.max(...safe);
  const range = Math.max(1, max - min);
  const padTop = 7;
  const padBottom = 6;
  const innerH = height - padTop - padBottom;

  const pts = safe.map((v, i) => {
    const x = safe.length === 1 ? width : (i / (safe.length - 1)) * width;
    const norm = max === min ? 0.45 : (v - min) / range;
    const y = padTop + (1 - norm) * innerH;
    return { x, y };
  });

  let line = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
  for (let i = 1; i < pts.length; i++) {
    const prev = pts[i - 1];
    const curr = pts[i];
    const cx = ((prev.x + curr.x) / 2).toFixed(1);
    line += ` C ${cx} ${prev.y.toFixed(1)}, ${cx} ${curr.y.toFixed(1)}, ${curr.x.toFixed(1)} ${curr.y.toFixed(1)}`;
  }
  const area = `${line} L ${width} ${height} L 0 ${height} Z`;
  return { line, area };
}

const SparkKpiCard: React.FC<{
  id: string;
  label: string;
  value: string;
  badgeText: string;
  tone: 'good' | 'warn' | 'bad';
  icon: React.ReactNode;
  series: number[];
  onClick?: () => void;
  actionTitle?: string;
}> = ({ id, label, value, badgeText, tone, icon, series, onClick, actionTitle }) => {
  const strokeColor =
    tone === 'good' ? '#245335' : tone === 'bad' ? '#b4432f' : '#b76e13';
  const badgeCls =
    tone === 'good'
      ? 'text-[#224e32] dark:text-[#9fd19b]'
      : tone === 'bad'
      ? 'text-[#a63726] dark:text-[#fca596]'
      : 'text-[#9a5c0a] dark:text-[#f6c478]';

  const { line, area } = useMemo(() => buildSparklinePaths(series), [series]);
  const gradId = `spark-grad-${id}`;

  return (
    <div
      onClick={onClick}
      role={onClick ? 'button' : undefined}
      tabIndex={onClick ? 0 : undefined}
      onKeyDown={
        onClick
          ? (e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onClick();
              }
            }
          : undefined
      }
      className={`group rounded-2xl border border-[var(--line)] bg-[var(--card)] shadow-[0_1px_2px_rgba(20,30,22,0.03)] overflow-hidden flex flex-col justify-between min-h-[154px] transition-all duration-200 ${
        onClick
          ? 'cursor-pointer hover:border-[var(--line-2)] hover:shadow-[0_6px_18px_rgba(20,30,22,0.06)]'
          : ''
      }`}
    >
      <div className="px-4 pt-4 pb-1 sm:px-5 sm:pt-5 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-2 min-w-0 text-[13px] font-medium text-[var(--ink)]">
            <span className="text-[var(--muted)] group-hover:text-[var(--accent-text)] transition-colors shrink-0">
              {icon}
            </span>
            <span className="truncate">{label}</span>
          </span>
          <span
            title={actionTitle}
            className="w-6 h-6 rounded-full inline-flex items-center justify-center text-[var(--muted)] group-hover:text-[var(--ink)] group-hover:bg-[var(--card-2)] transition-colors shrink-0"
          >
            <ArrowUpRight className="w-3.5 h-3.5" />
          </span>
        </div>

        <div className="flex items-baseline justify-between gap-2">
          <span className="text-[28px] sm:text-[31px] leading-none font-semibold tracking-tight text-[var(--ink)] tabular-nums">
            {value}
          </span>
          <span className={`inline-flex items-center gap-1 text-[11.5px] font-semibold tabular-nums whitespace-nowrap ${badgeCls}`}>
            {tone === 'good' ? (
              <TrendingUp className="w-3 h-3 shrink-0" />
            ) : (
              <TrendingDown className="w-3 h-3 shrink-0" />
            )}
            {badgeText}
          </span>
        </div>
      </div>

      <div className="h-[52px] w-full mt-1">
        <svg viewBox="0 0 220 52" preserveAspectRatio="none" className="w-full h-full block" aria-hidden="true">
          <defs>
            <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={strokeColor} stopOpacity="0.16" />
              <stop offset="100%" stopColor={strokeColor} stopOpacity="0" />
            </linearGradient>
          </defs>
          <path d={area} fill={`url(#${gradId})`} />
          <path
            d={line}
            fill="none"
            stroke={strokeColor}
            strokeWidth="2.1"
            strokeLinecap="round"
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
      </div>
    </div>
  );
};

const InteractiveDonut: React.FC<{
  slices: DonutSlice[];
  unit: string;
}> = ({ slices, unit }) => {
  const [disabledIds, setDisabledIds] = useState<string[]>([]);
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  const activeSlices = useMemo(
    () => slices.filter((s) => s.value > 0 && !disabledIds.includes(s.id)),
    [slices, disabledIds]
  );
  const total = useMemo(
    () => activeSlices.reduce((acc, s) => acc + s.value, 0),
    [activeSlices]
  );

  const radius = 78;
  const circumference = 2 * Math.PI * radius;

  const segments = useMemo(() => {
    let offset = 0;
    return activeSlices.map((s) => {
      const ratio = total > 0 ? s.value / total : 0;
      const len = ratio * circumference;
      const seg = { ...s, len, offset, ratio };
      offset += len;
      return seg;
    });
  }, [activeSlices, total, circumference]);

  const focusedSlice = hoveredId ? segments.find((s) => s.id === hoveredId) : null;

  const toggleSlice = (id: string) => {
    setDisabledIds((prev) =>
      prev.includes(id)
        ? prev.filter((x) => x !== id)
        : activeSlices.length > 1
        ? [...prev, id]
        : prev
    );
  };

  return (
    <div className="ux flex flex-col sm:flex-row items-center gap-6 py-2">
      <div className="relative w-[192px] h-[192px] shrink-0">
        <svg viewBox="0 0 204 204" className="w-full h-full overflow-visible -rotate-90" role="img" aria-label="Phân bổ tiến độ chương">
          <circle cx="102" cy="102" r={radius} fill="none" stroke="var(--ux-surface-2)" strokeWidth="22" />
          {segments.map((seg) => (
            <circle
              key={seg.id}
              cx="102"
              cy="102"
              r={radius}
              stroke={seg.color}
              strokeDasharray={`${Math.max(0, seg.len - 2)} ${circumference}`}
              strokeDashoffset={-seg.offset}
              onMouseEnter={() => setHoveredId(seg.id)}
              onMouseLeave={() => setHoveredId(null)}
              onClick={() => toggleSlice(seg.id)}
              className={`u097-seg ${hoveredId === seg.id ? 'is-active' : ''}`}
              style={{ opacity: hoveredId && hoveredId !== seg.id ? 0.35 : 1 }}
            />
          ))}
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none px-4">
          <span className="text-[11px] font-medium text-[var(--muted)] truncate max-w-full">
            {focusedSlice ? focusedSlice.label : 'Tổng cộng'}
          </span>
          <span className="text-2xl font-semibold text-[var(--ink)] tabular-nums mt-0.5">
            {(focusedSlice ? focusedSlice.value : total).toLocaleString('vi-VN')}
          </span>
          <span className="text-[11px] text-[var(--muted)] tabular-nums">
            {focusedSlice ? `${Math.round(focusedSlice.ratio * 100)}% ${unit}` : unit}
          </span>
        </div>
      </div>

      <ul className="flex-1 w-full space-y-2 min-w-0">
        {slices.map((s) => {
          const disabled = disabledIds.includes(s.id);
          const pct = total > 0 && !disabled ? Math.round((s.value / total) * 100) : 0;
          return (
            <li key={s.id}>
              <button
                type="button"
                onMouseEnter={() => !disabled && setHoveredId(s.id)}
                onMouseLeave={() => setHoveredId(null)}
                onClick={() => toggleSlice(s.id)}
                className={`w-full flex items-center justify-between gap-3 px-3 py-2 rounded-xl text-left transition-colors cursor-pointer ${
                  hoveredId === s.id ? 'bg-[var(--card-2)]' : 'hover:bg-[var(--card-2)]/70'
                } ${disabled ? 'opacity-45 line-through' : ''}`}
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <span className="w-2.5 h-2.5 rounded-sm shrink-0" style={{ backgroundColor: s.color }} />
                  <span className="text-xs font-medium text-[var(--ink)] truncate">{s.label}</span>
                </span>
                <span className="text-xs font-mono-code text-[var(--muted)] tabular-nums shrink-0">
                  {s.value.toLocaleString('vi-VN')} · {pct}%
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
};

function shortenLabel(text: string, max = 10): string {
  const clean = text.trim();
  if (clean.length <= max) return clean;
  return `${clean.slice(0, max - 1).trim()}…`;
}

function getBookMonogram(title: string): string {
  const parts = title.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'VM';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] || ''}${parts[1][0] || ''}`.toUpperCase();
}

const StatsViewInner: React.FC<StatsViewProps> = ({
  isActive = true,
  novels,
  glossaryCount,
  isAdmin,
  canTranslate,
  canConfigApi = false,
  canManageUsers = false,
  isSupabaseConfigured = false,
  cloudStatusText = 'Chưa cấu hình',
  aiSummary = '',
  rawUpdateMap,
  onNavigateView,
  onSelectNovelToRead,
  onOpenBatchNovel,
  onOpenAddChapter,
  onOpenNewNovel,
  onOpenCloudSync,
  onOpenBackup,
  onOpenRawSource,
  onCheckRawUpdates,
  onOpenChapter,
  onRestoreTrashedChapter,
  checkingRawUpdates = false,
}) => {
  const [subTab, setSubTab] = useState<StatsSubTab>('overview');
  const [trashRevision, setTrashRevision] = useState(0);
  const [showAdvancedMobile, setShowAdvancedMobile] = useState(false);
  const [chartMode, setChartMode] = useState<'novels' | 'genres' | 'status'>('novels');
  const [hoveredBarId, setHoveredBarId] = useState<string | null>(null);
  const [auditFilter, setAuditFilter] = useState<'all' | 'pending' | 'issues' | 'unsynced'>('all');
  const [integrityFilter, setIntegrityFilter] = useState<'all' | IntegrityIssueKind>('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Defer full integrity scan until the user opens the Integrity tab so Overview renders instantly
  const integrityIssues = useMemo(
    () => (subTab === 'integrity' && isAdmin ? scanLibraryIntegrity(novels, 120) : []),
    [novels, subTab, isAdmin]
  );
  const openReports = useMemo(
    () => (isActive ? countOpenTranslationReports() : 0),
    [isActive, novels.length, subTab]
  );
  const trashedItems = useMemo(() => {
    void trashRevision;
    return isAdmin && (subTab === 'trash' || isActive) ? listTrashedChapters() : [];
  }, [isAdmin, trashRevision, subTab, isActive, novels.length]);
  const latestMetricsTs = useMemo(
    () => novels.reduce((max, n) => Math.max(max, n.updatedAt || 0), 0) || Date.now(),
    [novels]
  );

  const rows = useMemo<NovelRow[]>(() => {
    return novels.map((novel) => {
      const counts = getNovelCounts(novel);
      const pct = counts.total > 0 ? Math.round((counts.translated / counts.total) * 100) : 0;
      const newRaw = rawUpdateMap?.[novel.id]?.newCount ?? 0;
      const unsynced = novel.syncStatus === 'local_only' || novel.syncStatus === 'dirty';
      return {
        novel,
        ...counts,
        pct,
        newRaw,
        unsynced,
      };
    });
  }, [novels, rawUpdateMap]);

  const totals = useMemo(() => {
    let totalChapters = 0;
    let translated = 0;
    let rawOnly = 0;
    let empty = 0;
    let hanzi = 0;
    let loadedTranslated = 0;
    let chaptersWithHanzi = 0;
    let reviewedChapters = 0;
    let unsyncedNovels = 0;
    let missingAny = 0;
    let rawUpdatesTotal = 0;

    for (const r of rows) {
      totalChapters += r.total;
      translated += r.translated;
      rawOnly += r.rawOnly;
      empty += r.empty;
      hanzi += r.hanzi;
      loadedTranslated += r.loadedTranslated;
      chaptersWithHanzi += r.chaptersWithHanzi;
      reviewedChapters += r.reviewedChapters;
      rawUpdatesTotal += r.newRaw;
      if (r.unsynced) unsyncedNovels++;
      if (r.missingNumbers.length > 0) missingAny++;
    }
    const untranslated = Math.max(0, totalChapters - translated);
    const pct = totalChapters > 0 ? Math.round((translated / totalChapters) * 100) : 0;
    const pendingPct = totalChapters > 0 ? Math.round((untranslated / totalChapters) * 100) : 0;
    const hanziPct =
      loadedTranslated > 0 ? Math.round((chaptersWithHanzi / loadedTranslated) * 100) : 0;
    const completedNovels = rows.filter((r) => r.total > 0 && r.untranslated === 0).length;
    return {
      totalChapters,
      translated,
      untranslated,
      rawOnly,
      empty,
      hanzi,
      loadedTranslated,
      chaptersWithHanzi,
      reviewedChapters,
      hanziPct,
      unsyncedNovels,
      missingAny,
      rawUpdatesTotal,
      pct,
      pendingPct,
      completedNovels,
    };
  }, [rows]);

  const genreStats = useMemo(() => {
    const map = new Map<string, { novels: number; chapters: number; translated: number }>();
    for (const r of rows) {
      const key = (r.novel.realmTag || 'Khác').trim() || 'Khác';
      const cur = map.get(key) || { novels: 0, chapters: 0, translated: 0 };
      cur.novels += 1;
      cur.chapters += r.total;
      cur.translated += r.translated;
      map.set(key, cur);
    }
    return Array.from(map.entries())
      .map(([label, stat]) => ({ id: label, label, ...stat }))
      .sort((a, b) => b.chapters - a.chapters);
  }, [rows]);

  // Real series derived from novels for the 4 sparkline KPI cards
  const sparkSeries = useMemo(() => {
    const bySize = [...rows].sort((a, b) => b.total - a.total).slice(0, 8).reverse();
    return {
      novels: bySize.map((r, i) => (i + 1) * Math.max(1, Math.round(rows.length / Math.max(1, bySize.length)))),
      chapters: bySize.map((r) => r.total),
      pending: bySize.map((r) => r.untranslated),
      issues: bySize.map((r) => (canTranslate ? r.hanzi + r.missingNumbers.length * 10 : r.translated)),
    };
  }, [rows, canTranslate]);

  const statusSlices = useMemo<DonutSlice[]>(
    () => [
      { id: 'translated', label: 'Đã Việt hóa', value: totals.translated, color: '#245335' },
      { id: 'raw_only', label: 'Chờ dịch (có Raw)', value: totals.rawOnly, color: '#b76e13' },
      { id: 'empty', label: 'Trống nội dung', value: totals.empty, color: '#b4432f' },
    ],
    [totals]
  );

  // Column bar chart items for Analytics widget
  const columnItems = useMemo(() => {
    if (chartMode === 'genres') {
      return genreStats.slice(0, 7).map((g) => ({
        id: g.id,
        shortLabel: shortenLabel(g.label, 9),
        fullLabel: g.label,
        value: g.chapters,
        subLabel: `${g.novels} bộ · ${g.chapters > 0 ? Math.round((g.translated / g.chapters) * 100) : 0}% dịch`,
        novelId: undefined as string | undefined,
      }));
    }
    return [...rows]
      .sort((a, b) => b.total - a.total)
      .slice(0, 7)
      .map((r) => ({
        id: r.novel.id,
        shortLabel: shortenLabel(r.novel.title, 10),
        fullLabel: r.novel.title,
        value: r.total,
        subLabel: `${r.translated}/${r.total} ch (${r.pct}%)`,
        novelId: r.novel.id,
      }));
  }, [chartMode, genreStats, rows]);

  const maxColVal = useMemo(() => {
    const rawMax = Math.max(1, ...columnItems.map((c) => c.value));
    const step = rawMax <= 20 ? 5 : rawMax <= 100 ? 25 : rawMax <= 500 ? 100 : Math.ceil(rawMax / 4 / 50) * 50;
    return Math.ceil(rawMax / step) * step;
  }, [columnItems]);

  const activeColId = useMemo(() => {
    if (hoveredBarId && columnItems.some((c) => c.id === hoveredBarId)) return hoveredBarId;
    return columnItems[0]?.id ?? null;
  }, [hoveredBarId, columnItems]);

  // Right-side "Quản lý & Nhắc việc" list (modeled on screenshot's Calendar widget)
  const agendaItems = useMemo(() => {
    const items: Array<{
      id: string;
      tag: string;
      metric: string;
      accent: string;
      title: string;
      subtitle: string;
      onClick?: () => void;
    }> = [];

    if (totals.rawUpdatesTotal > 0) {
      items.push({
        id: 'raw-new',
        tag: 'RAW',
        metric: `+${totals.rawUpdatesTotal}`,
        accent: '#245335',
        title: 'Có chương Raw mới cập nhật',
        subtitle: 'Kiểm tra và kéo chương mới về kho truyện',
        onClick: onOpenRawSource || onCheckRawUpdates,
      });
    }

    const topPending = [...rows].filter((r) => r.untranslated > 0).sort((a, b) => b.untranslated - a.untranslated)[0];
    if (topPending) {
      items.push({
        id: 'pending-top',
        tag: 'DỊCH',
        metric: `${topPending.untranslated}`,
        accent: '#b76e13',
        title: topPending.novel.title,
        subtitle: `${topPending.untranslated.toLocaleString('vi-VN')} chương chờ Việt hóa (${topPending.pct}%)`,
        onClick:
          canTranslate && onOpenBatchNovel
            ? () => onOpenBatchNovel(topPending.novel.id)
            : () => onSelectNovelToRead(topPending.novel.id),
      });
    }

    if (totals.missingAny > 0) {
      const firstGap = rows.find((r) => r.missingNumbers.length > 0);
      items.push({
        id: 'missing',
        tag: 'LỖI',
        metric: `${totals.missingAny}`,
        accent: '#b4432f',
        title: `${totals.missingAny} bộ phát hiện thiếu số chương`,
        subtitle: firstGap
          ? `Gần nhất: ${firstGap.novel.title} (thiếu ${firstGap.missingNumbers.length} số)`
          : 'Mở bảng tác phẩm bên dưới để kiểm tra',
        onClick: () => setAuditFilter('issues'),
      });
    }

    if (isAdmin) {
      items.push({
        id: 'cloud',
        tag: 'SYNC',
        metric: totals.unsyncedNovels > 0 ? `${totals.unsyncedNovels}` : 'OK',
        accent: totals.unsyncedNovels > 0 ? '#b76e13' : '#245335',
        title: totals.unsyncedNovels > 0 ? `${totals.unsyncedNovels} bộ chờ đồng bộ Cloud` : 'Dữ liệu đã đồng bộ sạch',
        subtitle: cloudStatusText,
        onClick: onOpenCloudSync || (() => setSubTab('system')),
      });
    }

    if (canManageUsers) {
      items.push({
        id: 'admins',
        tag: 'USER',
        metric: 'RBAC',
        accent: '#3b6ea5',
        title: 'Quản lý tài khoản & Phân quyền',
        subtitle: 'Thêm, khóa hoặc cấp quyền biên tập, dịch, API',
        onClick: () => setSubTab('admins'),
      });
    }

    if (canConfigApi) {
      items.push({
        id: 'ai-link',
        tag: 'AI',
        metric: 'API',
        accent: '#5b5169',
        title: 'Cấu Hình AI & Kho API Key',
        subtitle: aiSummary || 'Quản lý model chính/phụ và test kết nối',
        onClick: () => onNavigateView('settings'),
      });
    }

    return items.slice(0, 5);
  }, [
    totals,
    rows,
    isAdmin,
    canTranslate,
    canManageUsers,
    canConfigApi,
    cloudStatusText,
    aiSummary,
    onOpenRawSource,
    onCheckRawUpdates,
    onOpenBatchNovel,
    onSelectNovelToRead,
    onOpenCloudSync,
    onNavigateView,
  ]);

  const filteredAuditRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return rows.filter((r) => {
      if (auditFilter === 'pending' && r.untranslated <= 0) return false;
      if (auditFilter === 'issues' && r.missingNumbers.length === 0 && r.hanzi === 0) return false;
      if (auditFilter === 'unsynced' && !r.unsynced) return false;
      if (q) {
        const hay = `${r.novel.title} ${r.novel.chineseTitle || ''} ${r.novel.author || ''} ${r.novel.realmTag || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [rows, auditFilter, searchQuery]);

  const subTabs = useMemo(() => {
    const list: Array<{ id: string; label: string; count?: number }> = [
      { id: 'overview', label: 'Tổng quan' },
    ];
    if (isAdmin) {
      const highCount = integrityIssues.filter((i) => i.severity === 'high').length;
      list.push({
        id: 'integrity',
        label: 'Kiểm tra toàn vẹn',
        count: highCount || integrityIssues.length || undefined,
      });
      list.push({
        id: 'trash',
        label: 'Thùng rác (30 ngày)',
        count: trashedItems.length || undefined,
      });
      list.push({ id: 'system', label: 'Hệ thống & Đồng bộ', count: totals.unsyncedNovels || undefined });
    }
    if (canManageUsers) {
      list.push({ id: 'admins', label: 'Tài khoản Admin' });
    }
    return list;
  }, [isAdmin, canManageUsers, totals.unsyncedNovels, integrityIssues, trashedItems.length]);

  const resolvedSubTab: StatsSubTab =
    subTab === 'admins' && !canManageUsers
      ? 'overview'
      : (subTab === 'system' || subTab === 'integrity' || subTab === 'trash') && !isAdmin
      ? 'overview'
      : subTab;

  return (
    <div className="mx-auto max-w-[1440px] px-4 sm:px-7 py-6 sm:py-8 space-y-6">
      {isAdmin && (
        <div className="md:hidden rounded-xl border border-[var(--line)] bg-[var(--card-2)]/75 px-3.5 py-2.5 text-xs text-[var(--muted)] flex items-center justify-between gap-2">
          <span>Quản trị &amp; cấu hình nâng cao nên dùng trên máy tính.</span>
          <button
            type="button"
            onClick={() => setShowAdvancedMobile((v) => !v)}
            className="text-[var(--accent-text)] font-semibold shrink-0 cursor-pointer"
          >
            {showAdvancedMobile ? 'Thu gọn' : 'Chi tiết'}
          </button>
        </div>
      )}
      {/* Header matching crisp dashboard aesthetic */}
      <section className="flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <h1 className="font-display text-3xl sm:text-[2.35rem] font-semibold tracking-tight leading-[1.08] text-[var(--ink)]">
            Thống Kê &amp; Quản Lý
          </h1>
          <p className="text-[13.5px] text-[var(--muted)]">
            Nguồn chuẩn ·{' '}
            <span className="tabular-nums font-medium text-[var(--ink-2)]">{novels.length} tác phẩm</span>
            {' · '}
            <span className="tabular-nums">{totals.totalChapters.toLocaleString('vi-VN')} chương</span>
            {' · '}
            <span className="tabular-nums text-[var(--accent-text)]">{totals.translated.toLocaleString('vi-VN')} đã dịch</span>
            {' · '}
            <span className="text-[11.5px]">Cập nhật {formatSyncTime(latestMetricsTs)}</span>
          </p>
        </div>

        <div className="flex items-center gap-2">
          {isAdmin && onCheckRawUpdates && (
            <button
              type="button"
              disabled={checkingRawUpdates}
              onClick={onCheckRawUpdates}
              className="inline-flex items-center gap-2 h-9 px-3.5 text-xs font-semibold rounded-full border border-[var(--line-2)] bg-[var(--card)] hover:bg-[var(--card-2)] text-[var(--ink)] disabled:opacity-60 whitespace-nowrap cursor-pointer transition-colors"
            >
              <IconsaxIcon name="refresh" className="w-3.5 h-3.5 text-[var(--accent-text)]" />
              <span>{checkingRawUpdates ? 'Đang kiểm tra...' : 'Kiểm tra Raw'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => onNavigateView('library')}
            className="inline-flex items-center gap-1.5 h-9 px-3.5 text-xs font-semibold rounded-full border border-[var(--line-2)] bg-[var(--card)] hover:bg-[var(--card-2)] text-[var(--ink)] whitespace-nowrap cursor-pointer transition-colors"
          >
            <IconsaxIcon name="archive-book" className="w-3.5 h-3.5 text-[var(--accent-text)]" />
            <span>Tàng Kinh Các</span>
          </button>
          {isAdmin && onOpenNewNovel && (
            <button
              type="button"
              onClick={onOpenNewNovel}
              title="Thêm truyện mới"
              aria-label="Thêm truyện mới"
              className="inline-flex items-center justify-center w-9 h-9 rounded-full bg-[var(--accent)] text-[var(--accent-ink)] hover:bg-[var(--accent-hi)] transition-colors cursor-pointer shrink-0 shadow-xs"
            >
              <IconsaxIcon name="add" className="w-4 h-4" />
            </button>
          )}
        </div>
      </section>

      {/* Top Sub-Tab Switcher (Lucian #039) */}
      {subTabs.length > 1 && (
        <div className="overflow-x-auto pb-1">
          <SlidingTabs
            ariaLabel="Chuyển mục Thống kê và Quản lý"
            value={resolvedSubTab}
            onChange={(id) => setSubTab(id as StatsSubTab)}
            items={subTabs}
          />
        </div>
      )}

      {/* ==================== TAB 1: TỔNG QUAN ==================== */}
      {resolvedSubTab === 'overview' && (
        <div className="space-y-5">
          {/* Row 1: 4 Sparkline KPI Cards */}
          <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <SparkKpiCard
              id="novels"
              label="Tác phẩm"
              value={novels.length.toLocaleString('vi-VN')}
              badgeText={`${genreStats.length} thể loại`}
              tone="good"
              icon={<IconsaxIcon name="archive-book" className="w-4 h-4" />}
              series={sparkSeries.novels}
              onClick={() => onNavigateView('library')}
              actionTitle="Mở Tàng Kinh Các"
            />
            <SparkKpiCard
              id="chapters"
              label="Tổng chương"
              value={totals.totalChapters.toLocaleString('vi-VN')}
              badgeText={`${totals.pct}% đã dịch`}
              tone="good"
              icon={<IconsaxIcon name="book-open" className="w-4 h-4" />}
              series={sparkSeries.chapters}
              onClick={() => setChartMode('novels')}
              actionTitle="Xem biểu đồ chương"
            />
            <SparkKpiCard
              id="pending"
              label="Chương chờ dịch"
              value={totals.untranslated.toLocaleString('vi-VN')}
              badgeText={totals.untranslated > 0 ? `${totals.pendingPct}% còn lại` : 'Đã hoàn tất'}
              tone={totals.untranslated > 0 ? 'bad' : 'good'}
              icon={<IconsaxIcon name="translate" className="w-4 h-4" />}
              series={sparkSeries.pending}
              onClick={
                canTranslate ? () => onNavigateView('batch') : () => setAuditFilter('pending')
              }
              actionTitle={canTranslate ? 'Mở Dịch Hàng Loạt' : 'Lọc bộ chờ dịch'}
            />
            <SparkKpiCard
              id="quality"
              label={canTranslate ? 'Hán tự sót' : 'Từ điển thuật ngữ'}
              value={(canTranslate ? totals.hanzi : glossaryCount).toLocaleString('vi-VN')}
              badgeText={
                canTranslate
                  ? `${glossaryCount.toLocaleString('vi-VN')} thuật ngữ`
                  : `${totals.completedNovels} bộ trọn vẹn`
              }
              tone={canTranslate && totals.hanzi > 0 ? 'warn' : 'good'}
              icon={<IconsaxIcon name={canTranslate ? 'search-status' : 'book-saved'} className="w-4 h-4" />}
              series={sparkSeries.issues}
              onClick={
                canTranslate
                  ? () => onNavigateView('auditor')
                  : () => onNavigateView('library')
              }
              actionTitle={canTranslate ? 'Mở Rà Soát Hán Tự' : 'Xem thư viện'}
            />
          </section>

          {/* Compact Translation Quality Summary Card (precomputed once in totals useMemo) */}
          <section className="rounded-2xl border border-[var(--line)] bg-[var(--card)] px-5 py-4 flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-0.5 min-w-0">
              <h2 className="text-xs font-semibold uppercase tracking-[0.08em] text-[var(--muted)]">
                Chất lượng dịch thuật
              </h2>
              <p className="text-xs text-[var(--ink-2)] tabular-nums">
                Thống kê trên {totals.loadedTranslated.toLocaleString('vi-VN')} chương đã tải nội dung trên máy.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-6 text-sm tabular-nums">
              <div>
                <div className="text-[11px] text-[var(--muted)]">Còn sót Hán tự</div>
                <div
                  className={`font-semibold ${
                    totals.hanziPct > 0 ? 'text-[var(--warn)]' : 'text-[var(--good)]'
                  }`}
                >
                  {totals.hanziPct}% ({totals.chaptersWithHanzi} ch)
                </div>
              </div>
              <div>
                <div className="text-[11px] text-[var(--muted)]">Đã rà soát / duyệt</div>
                <div className="font-semibold text-[var(--ink)]">
                  {totals.reviewedChapters.toLocaleString('vi-VN')} ch
                </div>
              </div>
              <div>
                <div className="text-[11px] text-[var(--muted)]">Báo lỗi độc giả</div>
                <div
                  className={`font-semibold ${
                    openReports > 0 ? 'text-[var(--bad)]' : 'text-[var(--good)]'
                  }`}
                >
                  {openReports} chờ xử lý
                </div>
              </div>
              {canTranslate && (openReports > 0 || totals.chaptersWithHanzi > 0) && (
                <button
                  type="button"
                  onClick={() => onNavigateView('auditor')}
                  className="h-8 px-3 rounded-lg border border-[var(--line-2)] text-xs font-semibold text-[var(--accent-text)] hover:bg-[var(--card-2)] cursor-pointer"
                >
                  Mở Rà Soát
                </button>
              )}
            </div>
          </section>

          {/* Row 2: Asymmetric Bento (7 cols Analytics Bar Chart + 5 cols Schedule/Management List) */}
          <section className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* Left: Analytics Column Chart */}
            <div className="lg:col-span-7 rounded-2xl border border-[var(--line)] bg-[var(--card)] shadow-[0_1px_2px_rgba(20,30,22,0.03)] p-5 sm:p-6 flex flex-col gap-5 min-w-0">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="w-8 h-8 rounded-xl bg-[var(--card-2)] text-[var(--accent-text)] inline-flex items-center justify-center shrink-0">
                    <IconsaxIcon name="chart-2" variant="bold" className="w-4 h-4" />
                  </span>
                  <div className="min-w-0">
                    <h2 className="text-[15px] font-semibold text-[var(--ink)] leading-tight">
                      Phân tích tiến độ
                    </h2>
                    <p className="text-[11.5px] text-[var(--muted)]">
                      {chartMode === 'novels'
                        ? 'Top tác phẩm nhiều chương nhất'
                        : chartMode === 'genres'
                        ? 'Tổng số chương theo thể loại'
                        : 'Bấm chú giải để ẩn/hiện từng nhóm'}
                    </p>
                  </div>
                </div>

                <div className="inline-flex items-center p-0.5 rounded-xl bg-[var(--card-2)] border border-[var(--line)]">
                  {(
                    [
                      { id: 'novels', label: 'Truyện' },
                      { id: 'genres', label: 'Thể loại' },
                      { id: 'status', label: 'Trạng thái' },
                    ] as const
                  ).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => {
                        setChartMode(m.id);
                        setHoveredBarId(null);
                      }}
                      className={`px-2.5 py-1 text-[11.5px] font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                        chartMode === m.id
                          ? 'bg-[var(--card)] text-[var(--ink)] shadow-xs'
                          : 'text-[var(--muted)] hover:text-[var(--ink)]'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              </div>

              {chartMode === 'status' ? (
                <InteractiveDonut slices={statusSlices} unit="chương" />
              ) : columnItems.length === 0 ? (
                <div className="flex-1 min-h-[220px] flex items-center justify-center text-xs text-[var(--muted)]">
                  Chưa có dữ liệu chương để hiển thị biểu đồ.
                </div>
              ) : (
                <div className="relative flex-1 min-h-[235px] flex gap-3 pt-6">
                  {/* Y-axis labels */}
                  <div className="flex flex-col justify-between pb-7 text-[11px] font-mono-code text-[var(--muted)] tabular-nums text-right w-10 shrink-0 select-none">
                    <span>{maxColVal.toLocaleString('vi-VN')}</span>
                    <span>{Math.round(maxColVal * 0.66).toLocaleString('vi-VN')}</span>
                    <span>{Math.round(maxColVal * 0.33).toLocaleString('vi-VN')}</span>
                    <span>0</span>
                  </div>

                  {/* Chart columns + horizontal gridlines */}
                  <div className="relative flex-1 min-w-0 flex flex-col">
                    <div className="relative flex-1 flex items-end justify-between gap-2 sm:gap-3.5 pb-0.5">
                      {/* Gridlines */}
                      {[0, 33, 66, 100].map((pct) => (
                        <div
                          key={pct}
                          className="absolute inset-x-0 border-t border-dashed border-[var(--line)] pointer-events-none"
                          style={{ bottom: `${pct}%` }}
                          aria-hidden="true"
                        />
                      ))}

                      {columnItems.map((col) => {
                        const heightPct = Math.max(6, Math.round((col.value / maxColVal) * 100));
                        const isActive = activeColId === col.id;
                        return (
                          <button
                            key={col.id}
                            type="button"
                            onMouseEnter={() => setHoveredBarId(col.id)}
                            onFocus={() => setHoveredBarId(col.id)}
                            onClick={() => {
                              setHoveredBarId(col.id);
                              if (col.novelId) onSelectNovelToRead(col.novelId);
                            }}
                            title={`${col.fullLabel}: ${col.value.toLocaleString('vi-VN')} chương (${col.subLabel})`}
                            className="relative z-10 flex-1 h-full flex flex-col justify-end items-center group cursor-pointer focus:outline-none min-w-0"
                          >
                            {isActive && (
                              <div className="hidden sm:flex flex-col items-center px-2.5 py-1.5 mb-2 rounded-lg border border-[var(--line)] bg-[var(--card)] shadow-[0_6px_18px_rgba(0,0,0,0.08)] pointer-events-none whitespace-nowrap z-20">
                                <span className="text-[12px] font-semibold text-[var(--ink)] tabular-nums leading-none">
                                  {col.value.toLocaleString('vi-VN')} ch
                                </span>
                                <span className="text-[10px] text-[var(--muted)] mt-0.5 max-w-[130px] truncate">
                                  {col.subLabel}
                                </span>
                              </div>
                            )}
                            <div
                              className={`w-full max-w-[34px] rounded-t-md rounded-b-sm transition-all duration-300 ${
                                isActive
                                  ? 'bg-[#245335] dark:bg-[#85b583] shadow-[0_4px_12px_rgba(36,83,53,0.22)]'
                                  : 'bg-[var(--track)] group-hover:bg-[var(--line-2)]'
                              }`}
                              style={{ height: `${heightPct}%` }}
                            />
                          </button>
                        );
                      })}
                    </div>

                    {/* X-axis labels */}
                    <div className="flex items-center justify-between gap-2 sm:gap-3.5 pt-2.5 h-7">
                      {columnItems.map((col) => {
                        const isActive = activeColId === col.id;
                        return (
                          <span
                            key={col.id}
                            className={`flex-1 text-center text-[11px] truncate transition-colors ${
                              isActive
                                ? 'font-semibold text-[var(--ink)]'
                                : 'text-[var(--muted)]'
                            }`}
                          >
                            {col.shortLabel}
                          </span>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Right: Schedule / Management & Reminders Card */}
            <div className="lg:col-span-5 rounded-2xl border border-[var(--line)] bg-[var(--card)] shadow-[0_1px_2px_rgba(20,30,22,0.03)] p-5 sm:p-6 flex flex-col gap-4 min-w-0">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="w-8 h-8 rounded-xl bg-[var(--card-2)] text-[var(--accent-text)] inline-flex items-center justify-center shrink-0">
                    <IconsaxIcon name="clock" variant="bold" className="w-4 h-4" />
                  </span>
                  <div className="min-w-0">
                    <h2 className="text-[15px] font-semibold text-[var(--ink)] leading-tight">
                      Quản lý &amp; Nhắc việc
                    </h2>
                    <p className="text-[11.5px] text-[var(--muted)]">
                      Các đầu việc ưu tiên và lối tắt quản trị
                    </p>
                  </div>
                </div>
                {isAdmin && (
                  <button
                    type="button"
                    onClick={() => setSubTab('system')}
                    className="text-[11.5px] font-medium text-[var(--accent-text)] hover:underline whitespace-nowrap cursor-pointer"
                  >
                    Hệ thống
                  </button>
                )}
              </div>

              <div className="flex-1 divide-y divide-[var(--line)]">
                {agendaItems.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={item.onClick}
                    disabled={!item.onClick}
                    className="w-full py-3 first:pt-1 last:pb-0 flex items-center gap-3.5 text-left group cursor-pointer disabled:cursor-default"
                  >
                    {/* Crisp square badge matching screenshot's date pill */}
                    <div className="w-12 h-12 rounded-xl bg-[var(--card-2)] border border-[var(--line)] flex flex-col items-center justify-center shrink-0">
                      <span className="text-[9.5px] font-semibold tracking-wider text-[var(--muted)] uppercase leading-none">
                        {item.tag}
                      </span>
                      <span className="text-[13px] font-semibold text-[var(--ink)] tabular-nums leading-tight mt-0.5">
                        {item.metric}
                      </span>
                    </div>

                    {/* Thin vertical accent bar */}
                    <span
                      className="w-[3px] h-9 rounded-full shrink-0"
                      style={{ backgroundColor: item.accent }}
                      aria-hidden="true"
                    />

                    {/* Text block */}
                    <div className="flex-1 min-w-0">
                      <div className="text-[13px] font-semibold text-[var(--ink)] truncate group-hover:text-[var(--accent-text)] transition-colors">
                        {item.title}
                      </div>
                      <div className="text-[11.5px] text-[var(--muted)] truncate mt-0.5">
                        {item.subtitle}
                      </div>
                    </div>

                    {item.onClick && (
                      <ChevronRight className="w-4 h-4 text-[var(--muted)] group-hover:text-[var(--ink)] group-hover:translate-x-0.5 transition-all shrink-0" />
                    )}
                  </button>
                ))}
              </div>
            </div>
          </section>

          {/* Row 3: Full-width Clean Data Table (matching Customers table) */}
          <section className="rounded-2xl border border-[var(--line)] bg-[var(--card)] shadow-[0_1px_2px_rgba(20,30,22,0.03)] overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 border-b border-[var(--line)]">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="w-8 h-8 rounded-xl bg-[var(--card-2)] text-[var(--accent-text)] inline-flex items-center justify-center shrink-0">
                  <IconsaxIcon name="book-square" variant="bold" className="w-4 h-4" />
                </span>
                <div>
                  <h2 className="text-[15px] font-semibold text-[var(--ink)] leading-tight">
                    Danh sách tác phẩm
                  </h2>
                  <p className="text-[11.5px] text-[var(--muted)] tabular-nums">
                    {filteredAuditRows.length}/{rows.length} bộ hiển thị
                    {totals.missingAny > 0 ? ` · ${totals.missingAny} bộ thiếu số chương` : ''}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <div className="relative">
                  <IconsaxIcon
                    name="search-normal"
                    className="w-3.5 h-3.5 text-[var(--muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                  />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Tìm tên truyện, tác giả..."
                    className="h-9 pl-8.5 pr-3 w-52 sm:w-60 rounded-xl border border-[var(--line)] bg-[var(--page)] text-xs text-[var(--ink)] placeholder:text-[var(--muted)] focus:outline-none focus:border-[var(--accent)]"
                  />
                </div>

                <SlidingTabs
                  ariaLabel="Lọc danh sách tác phẩm"
                  value={auditFilter}
                  onChange={(id) => setAuditFilter(id as typeof auditFilter)}
                  items={[
                    { id: 'all', label: 'Tất cả', count: rows.length },
                    { id: 'pending', label: 'Chờ dịch', count: rows.filter((r) => r.untranslated > 0).length },
                    {
                      id: 'issues',
                      label: 'Cần rà soát',
                      count: rows.filter((r) => r.missingNumbers.length > 0 || r.hanzi > 0).length,
                    },
                    ...(isAdmin
                      ? [{ id: 'unsynced', label: 'Chờ đồng bộ', count: totals.unsyncedNovels }]
                      : []),
                  ]}
                />
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[var(--line)] bg-[var(--card-2)]/45 text-[var(--muted)]">
                    <th className="py-3 px-5 font-medium whitespace-nowrap">
                      <span className="inline-flex items-center gap-1.5">
                        <IconsaxIcon name="book" className="w-3.5 h-3.5" />
                        Tác phẩm
                      </span>
                    </th>
                    <th className="py-3 px-3 font-medium whitespace-nowrap">
                      <span className="inline-flex items-center gap-1.5">
                        <IconsaxIcon name="category" className="w-3.5 h-3.5" />
                        Thể loại
                      </span>
                    </th>
                    <th className="py-3 px-3 font-medium whitespace-nowrap">
                      <span className="inline-flex items-center gap-1.5">
                        <IconsaxIcon name="chart" className="w-3.5 h-3.5" />
                        Tiến độ
                      </span>
                    </th>
                    <th className="py-3 px-3 font-medium whitespace-nowrap">
                      <span className="inline-flex items-center gap-1.5">
                        <IconsaxIcon name="tick-circle" className="w-3.5 h-3.5" />
                        Trạng thái
                      </span>
                    </th>
                    <th className="py-3 px-5 font-medium text-right whitespace-nowrap">Thao tác</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--line)]">
                  {filteredAuditRows.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-12 text-center text-[var(--muted)]">
                        Không có tác phẩm nào khớp điều kiện tìm kiếm.
                      </td>
                    </tr>
                  ) : (
                    filteredAuditRows.map((r) => {
                      const statusMeta =
                        r.missingNumbers.length > 0
                          ? {
                              label: `Thiếu ${r.missingNumbers.length} số`,
                              dot: 'bg-[#b4432f]',
                              cls: 'bg-[#b4432f]/10 text-[#a63726] dark:text-[#fca596]',
                            }
                          : r.newRaw > 0
                          ? {
                              label: `+${r.newRaw} raw mới`,
                              dot: 'bg-[#245335]',
                              cls: 'bg-[#245335]/10 text-[#224e32] dark:text-[#9fd19b]',
                            }
                          : r.unsynced && isAdmin
                          ? {
                              label: 'Chờ đồng bộ',
                              dot: 'bg-[#b76e13]',
                              cls: 'bg-[#b76e13]/10 text-[#9a5c0a] dark:text-[#f6c478]',
                            }
                          : r.untranslated === 0 && r.total > 0
                          ? {
                              label: 'Hoàn tất',
                              dot: 'bg-[#245335]',
                              cls: 'bg-[#245335]/10 text-[#224e32] dark:text-[#9fd19b]',
                            }
                          : {
                              label: 'Chờ dịch',
                              dot: 'bg-[var(--muted)]',
                              cls: 'bg-[var(--card-2)] text-[var(--ink-2)]',
                            };

                      return (
                        <tr key={r.novel.id} className="hover:bg-[var(--card-2)]/45 transition-colors">
                          <td className="py-3 px-5 min-w-[230px]">
                            <div className="flex items-center gap-3">
                              {r.novel.coverImage ? (
                                <img
                                  src={r.novel.coverImage}
                                  alt={r.novel.title}
                                  loading="lazy"
                                  className="w-8 h-10 rounded-md object-cover border border-[var(--line)] shrink-0 bg-[var(--card-2)]"
                                />
                              ) : (
                                <div className="w-8 h-10 rounded-md border border-[var(--line)] bg-[var(--card-2)] text-[var(--accent-text)] font-display font-semibold text-[11px] flex items-center justify-center shrink-0">
                                  {getBookMonogram(r.novel.title)}
                                </div>
                              )}
                              <div className="min-w-0">
                                <button
                                  type="button"
                                  onClick={() => onSelectNovelToRead(r.novel.id)}
                                  className="font-semibold text-[13px] text-[var(--ink)] hover:text-[var(--accent-text)] truncate block max-w-[260px] text-left cursor-pointer"
                                >
                                  {r.novel.title}
                                </button>
                                <div className="text-[11px] text-[var(--muted)] truncate">
                                  {r.novel.author || 'Khuyết danh'}
                                </div>
                              </div>
                            </div>
                          </td>
                          <td className="py-3 px-3 text-[var(--ink-2)] whitespace-nowrap">
                            {r.novel.realmTag || 'Khác'}
                          </td>
                          <td className="py-3 px-3 min-w-[160px]">
                            <div className="flex items-center justify-between gap-2 text-[11px] font-mono-code tabular-nums mb-1">
                              <span className="text-[var(--ink)] font-medium">
                                {r.translated}/{r.total} ch
                              </span>
                              <span className="text-[var(--muted)]">{r.pct}%</span>
                            </div>
                            <div className="h-1.5 w-full rounded-full bg-[var(--track)] overflow-hidden">
                              <div
                                className="h-full rounded-full bg-[#245335] dark:bg-[#85b583] transition-all duration-300"
                                style={{ width: `${r.pct}%` }}
                              />
                            </div>
                          </td>
                          <td className="py-3 px-3 whitespace-nowrap">
                            <span
                              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold ${statusMeta.cls}`}
                            >
                              <span className={`w-1.5 h-1.5 rounded-full ${statusMeta.dot}`} />
                              {statusMeta.label}
                            </span>
                          </td>
                          <td className="py-3 px-5 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => onSelectNovelToRead(r.novel.id)}
                                title="Mở đọc truyện"
                                aria-label={`Đọc ${r.novel.title}`}
                                className="inline-flex items-center justify-center w-8 h-8 rounded-lg border border-[var(--line)] bg-[var(--card)] hover:bg-[var(--card-2)] text-[var(--ink-2)] hover:text-[var(--accent-text)] transition-colors cursor-pointer"
                              >
                                <IconsaxIcon name="book-open" className="w-3.5 h-3.5" />
                              </button>
                              {canTranslate && onOpenBatchNovel && r.untranslated > 0 && (
                                <button
                                  type="button"
                                  onClick={() => onOpenBatchNovel(r.novel.id)}
                                  title="Dịch hàng loạt bộ này"
                                  aria-label={`Dịch ${r.novel.title}`}
                                  className="inline-flex items-center justify-center w-8 h-8 rounded-lg border border-[var(--line)] bg-[var(--card)] hover:bg-[var(--card-2)] text-[var(--ink-2)] hover:text-[var(--accent-text)] transition-colors cursor-pointer"
                                >
                                  <IconsaxIcon name="translate" className="w-3.5 h-3.5" />
                                </button>
                              )}
                              {isAdmin && onOpenAddChapter && (
                                <button
                                  type="button"
                                  onClick={() => onOpenAddChapter(r.novel.id)}
                                  title="Thêm chương mới"
                                  aria-label={`Thêm chương cho ${r.novel.title}`}
                                  className="inline-flex items-center justify-center w-8 h-8 rounded-lg border border-[var(--line)] bg-[var(--card)] hover:bg-[var(--card-2)] text-[var(--ink-2)] hover:text-[var(--accent-text)] transition-colors cursor-pointer"
                                >
                                  <IconsaxIcon name="add" className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {/* ==================== TAB 2: HỆ THỐNG & ĐỒNG BỘ ==================== */}
      {resolvedSubTab === 'system' && isAdmin && (
        <>
        <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="rounded-2xl border border-[var(--line)] bg-[var(--card)] p-5 sm:p-6 flex flex-col justify-between gap-4">
            <div className="flex items-start gap-3">
              <span className="w-10 h-10 rounded-xl bg-[var(--card-2)] text-[var(--accent-text)] inline-flex items-center justify-center shrink-0">
                <CloudCog className="w-5 h-5" />
              </span>
              <div className="space-y-1">
                <h2 className="text-[15px] font-semibold text-[var(--ink)]">Đồng bộ Cloud</h2>
                <p className="text-xs text-[var(--muted)]">
                  Trạng thái: <strong className="text-[var(--ink-2)]">{cloudStatusText}</strong> ·{' '}
                  {totals.unsyncedNovels > 0
                    ? `${totals.unsyncedNovels} bộ có thay đổi chưa đồng bộ.`
                    : 'Tất cả truyện đang đồng bộ sạch.'}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {onOpenCloudSync && (
                <button
                  type="button"
                  onClick={onOpenCloudSync}
                  disabled={!isSupabaseConfigured}
                  className="inline-flex items-center gap-2 h-9 px-4 text-xs font-semibold rounded-xl bg-[var(--accent)] text-[var(--accent-ink)] hover:bg-[var(--accent-hi)] disabled:opacity-50 cursor-pointer"
                >
                  <IconsaxIcon name="cloud-change" className="w-4 h-4" />
                  <span>Mở Đồng bộ Cloud</span>
                </button>
              )}
            </div>
          </div>

          <div className="rounded-2xl border border-[var(--line)] bg-[var(--card)] p-5 sm:p-6 flex flex-col justify-between gap-4">
            <div className="flex items-start gap-3">
              <span className="w-10 h-10 rounded-xl bg-[var(--card-2)] text-[var(--accent-text)] inline-flex items-center justify-center shrink-0">
                <HardDriveDownload className="w-5 h-5" />
              </span>
              <div className="space-y-1">
                <h2 className="text-[15px] font-semibold text-[var(--ink)]">Sao lưu &amp; Khôi phục</h2>
                <p className="text-xs text-[var(--muted)]">
                  Xuất toàn bộ truyện, từ điển và cài đặt ra file dự phòng cục bộ hoặc khôi phục lại.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {onOpenBackup && (
                <button
                  type="button"
                  onClick={onOpenBackup}
                  className="inline-flex items-center gap-2 h-9 px-4 text-xs font-semibold rounded-xl border border-[var(--line-2)] bg-[var(--card)] hover:bg-[var(--card-2)] text-[var(--ink)] cursor-pointer"
                >
                  <IconsaxIcon name="document-download" className="w-4 h-4 text-[var(--accent-text)]" />
                  <span>Mở Sao lưu dữ liệu</span>
                </button>
              )}
            </div>
          </div>

          <div className="rounded-2xl border border-[var(--line)] bg-[var(--card)] p-5 sm:p-6 flex flex-col justify-between gap-4">
            <div className="flex items-start gap-3">
              <span className="w-10 h-10 rounded-xl bg-[var(--card-2)] text-[var(--accent-text)] inline-flex items-center justify-center shrink-0">
                <Database className="w-5 h-5" />
              </span>
              <div className="space-y-1">
                <h2 className="text-[15px] font-semibold text-[var(--ink)]">Kho Raw &amp; Cập nhật</h2>
                <p className="text-xs text-[var(--muted)]">
                  {totals.rawUpdatesTotal > 0
                    ? `Phát hiện ${totals.rawUpdatesTotal} chương raw mới sẵn sàng kéo về.`
                    : 'Kiểm tra và nhập chương raw mới từ nguồn đã kết nối.'}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {onCheckRawUpdates && (
                <button
                  type="button"
                  disabled={checkingRawUpdates}
                  onClick={onCheckRawUpdates}
                  className="inline-flex items-center gap-2 h-9 px-4 text-xs font-semibold rounded-xl border border-[var(--line-2)] bg-[var(--card)] hover:bg-[var(--card-2)] text-[var(--ink)] disabled:opacity-60 cursor-pointer"
                >
                  <IconsaxIcon name="refresh" className="w-4 h-4 text-[var(--accent-text)]" />
                  <span>{checkingRawUpdates ? 'Đang kiểm tra...' : 'Kiểm tra Raw mới'}</span>
                </button>
              )}
              {onOpenRawSource && (
                <button
                  type="button"
                  onClick={onOpenRawSource}
                  className="inline-flex items-center gap-2 h-9 px-4 text-xs font-semibold rounded-xl border border-[var(--line)] bg-[var(--card-2)] hover:bg-[var(--line)]/60 text-[var(--ink)] cursor-pointer"
                >
                  <span>Mở nguồn Raw</span>
                </button>
              )}
            </div>
          </div>

          <div className="rounded-2xl border border-[var(--line)] bg-[var(--card)] p-5 sm:p-6 flex flex-col justify-between gap-4">
            <div className="flex items-start gap-3">
              <span className="w-10 h-10 rounded-xl bg-[var(--card-2)] text-[var(--accent-text)] inline-flex items-center justify-center shrink-0">
                {canManageUsers ? <Users className="w-5 h-5" /> : <ShieldCheck className="w-5 h-5" />}
              </span>
              <div className="space-y-1">
                <h2 className="text-[15px] font-semibold text-[var(--ink)]">
                  {canManageUsers ? 'Tài khoản Admin & Cấu Hình AI' : 'Liên kết nhanh Cấu Hình AI'}
                </h2>
                <p className="text-xs text-[var(--muted)]">
                  {aiSummary ? `Model chính hiện tại: ${aiSummary}. ` : ''}
                  Tab Cấu Hình AI giờ chỉ giữ API Key, model và công cụ kiểm thử AI.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {canManageUsers && (
                <button
                  type="button"
                  onClick={() => setSubTab('admins')}
                  className="inline-flex items-center gap-2 h-9 px-4 text-xs font-semibold rounded-xl bg-[var(--accent)] text-[var(--accent-ink)] hover:bg-[var(--accent-hi)] cursor-pointer"
                >
                  <ShieldCheck className="w-4 h-4" />
                  <span>Quản lý tài khoản Admin</span>
                </button>
              )}
              {canConfigApi && (
                <button
                  type="button"
                  onClick={() => onNavigateView('settings')}
                  className="inline-flex items-center gap-2 h-9 px-4 text-xs font-semibold rounded-xl border border-[var(--line-2)] bg-[var(--card)] hover:bg-[var(--card-2)] text-[var(--ink)] cursor-pointer"
                >
                  <IconsaxIcon name="setting-4" className="w-4 h-4 text-[var(--accent-text)]" />
                  <span>Mở Cấu Hình AI</span>
                </button>
              )}
            </div>
          </div>
        </section>
        <AdminOpsPanel onOpenBackup={onOpenBackup} />
        </>
      )}

      {/* ==================== TAB 1B: KIỂM TRA TOÀN VẸN ==================== */}
      {resolvedSubTab === 'integrity' && isAdmin && (() => {
        const kindLabels: Record<IntegrityIssueKind, string> = {
          duplicate_number: 'Trùng số chương',
          missing_number: 'Thiếu / nhảy số',
          raw_untranslated: 'Raw chưa dịch',
          translated_missing_raw: 'Dịch mất raw',
          hanzi_in_title: 'Tiêu đề còn Hán',
          hanzi_in_synopsis: 'Giới thiệu còn Hán',
          empty_chapter: 'Chương rỗng',
        };
        const counts = new Map<IntegrityIssueKind, number>();
        for (const it of integrityIssues) counts.set(it.kind, (counts.get(it.kind) || 0) + 1);
        const visible =
          integrityFilter === 'all'
            ? integrityIssues
            : integrityIssues.filter((i) => i.kind === integrityFilter);

        return (
          <section className="rounded-2xl border border-[var(--line)] bg-[var(--card)] overflow-hidden">
            <div className="p-4 sm:p-5 border-b border-[var(--line)] flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="w-5 h-5 text-[var(--warn)] shrink-0 mt-0.5" />
                <div>
                  <h2 className="text-sm font-semibold text-[var(--ink)]">
                    Kiểm tra toàn vẹn dữ liệu ({integrityIssues.length} vấn đề)
                  </h2>
                  <p className="text-xs text-[var(--muted)]">
                    Quét chương trùng số, thiếu số, có raw chưa dịch, có dịch mất raw, Hán tự trong tiêu đề/giới thiệu và chương rỗng. Bấm vào từng dòng để mở đúng chương.
                  </p>
                </div>
              </div>
              <select
                value={integrityFilter}
                onChange={(e) => setIntegrityFilter(e.target.value as 'all' | IntegrityIssueKind)}
                className="px-3 py-1.5 text-xs rounded-lg border border-[var(--line-2)] bg-[var(--page)] text-[var(--ink)] cursor-pointer"
              >
                <option value="all">Tất cả ({integrityIssues.length})</option>
                {(Object.keys(kindLabels) as IntegrityIssueKind[]).map((k) => (
                  <option key={k} value={k}>
                    {kindLabels[k]} ({counts.get(k) || 0})
                  </option>
                ))}
              </select>
            </div>

            {visible.length === 0 ? (
              <div className="py-12 text-center text-sm text-[var(--muted)]">
                Không phát hiện lỗi toàn vẹn nào ở bộ lọc hiện tại.
              </div>
            ) : (
              <div className="max-h-[540px] overflow-y-auto divide-y divide-[var(--line)]">
                {visible.slice(0, 200).map((it) => (
                  <button
                    key={it.id}
                    type="button"
                    onClick={() => {
                      if (it.chapterId && onOpenChapter) {
                        onOpenChapter(
                          it.novelId,
                          it.chapterId,
                          it.kind === 'hanzi_in_title' || it.kind === 'translated_missing_raw'
                            ? 'auditor'
                            : 'reader'
                        );
                      } else {
                        onSelectNovelToRead(it.novelId);
                      }
                    }}
                    className="w-full text-left px-4 sm:px-5 py-3 hover:bg-[var(--card-2)]/70 flex items-center justify-between gap-3 cursor-pointer transition-colors"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span
                          className={`text-[10.5px] font-semibold uppercase tracking-wider ${
                            it.severity === 'high'
                              ? 'text-[var(--bad)]'
                              : it.severity === 'medium'
                              ? 'text-[var(--warn)]'
                              : 'text-[var(--muted)]'
                          }`}
                        >
                          {kindLabels[it.kind]}
                        </span>
                        <span className="font-medium text-[var(--ink)] truncate">
                          {it.novelTitle}
                        </span>
                      </div>
                      <p className="text-xs text-[var(--muted)] truncate">{it.message}</p>
                    </div>
                    <ChevronRight className="w-4 h-4 text-[var(--muted)] shrink-0" />
                  </button>
                ))}
              </div>
            )}
          </section>
        );
      })()}

      {/* ==================== TAB: THÙNG RÁC 30 NGÀY ==================== */}
      {resolvedSubTab === 'trash' && isAdmin && (
        <section className="rounded-2xl border border-[var(--line)] bg-[var(--card)] p-4 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-xl font-semibold text-[var(--ink)] flex items-center gap-2">
                <Trash2 className="w-5 h-5 text-[var(--bad)]" />
                <span>Thùng rác chương (giữ 30 ngày)</span>
              </h2>
              <p className="text-xs text-[var(--muted)] mt-0.5">
                Các chương bị xóa được lưu tạm tại đây để khôi phục nhanh trước khi tự động dọn sau 30 ngày.
              </p>
            </div>
            {trashedItems.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  clearAllTrash();
                  setTrashRevision((r) => r + 1);
                }}
                className="px-3 py-1.5 text-xs font-medium rounded-lg border border-[#9A3412]/35 text-[var(--bad)] hover:bg-[#9A3412]/10 cursor-pointer"
              >
                Dọn sạch thùng rác
              </button>
            )}
          </div>

          {trashedItems.length === 0 ? (
            <div className="py-12 text-center text-sm text-[var(--muted)]">
              Thùng rác đang trống. Không có chương nào bị xóa trong 30 ngày gần đây.
            </div>
          ) : (
            <div className="divide-y divide-[var(--line)] rounded-xl border border-[var(--line)] overflow-hidden">
              {trashedItems.map((entry) => {
                const daysLeft = Math.max(
                  0,
                  Math.ceil((entry.expiresAt - Date.now()) / (24 * 60 * 60 * 1000))
                );
                return (
                  <div
                    key={entry.id}
                    className="px-4 py-3 flex flex-wrap items-center justify-between gap-3 bg-[var(--card)] hover:bg-[var(--card-2)]/60"
                  >
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="text-sm font-medium text-[var(--ink)] truncate">
                        Chương {entry.chapter.number}: {entry.chapter.title}
                      </div>
                      <div className="text-xs text-[var(--muted)] flex flex-wrap items-center gap-2 tabular-nums">
                        <span>{entry.novelTitle}</span>
                        <span>·</span>
                        <span>Xóa lúc {formatSyncTime(entry.deletedAt)}</span>
                        <span>·</span>
                        <span className="text-[#B45309] dark:text-[#FCD34D]">Còn {daysLeft} ngày</span>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {onRestoreTrashedChapter && (
                        <button
                          type="button"
                          onClick={() => {
                            const restored = removeTrashEntry(entry.id);
                            if (restored) {
                              onRestoreTrashedChapter(restored.novelId, {
                                ...restored.chapter,
                                deletedAt: undefined,
                                updatedAt: Date.now(),
                              });
                            }
                            setTrashRevision((r) => r + 1);
                          }}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-[var(--accent)] text-[var(--accent-ink)] hover:bg-[var(--accent-hi)] cursor-pointer"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>Khôi phục</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          removeTrashEntry(entry.id);
                          setTrashRevision((r) => r + 1);
                        }}
                        className="px-2.5 py-1.5 text-xs rounded-lg border border-[var(--line-2)] text-[var(--bad)] hover:bg-[#9A3412]/10 cursor-pointer"
                      >
                        Xóa hẳn
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* ==================== TAB 3: TÀI KHOẢN ADMIN (OWNER ONLY) ==================== */}
      {resolvedSubTab === 'admins' && canManageUsers && (
        <section className="rounded-2xl border border-[var(--line)] bg-[var(--card)] p-4 sm:p-6">
          <AdminUsersPanel />
        </section>
      )}
    </div>
  );
};

export const StatsView = React.memo(StatsViewInner);
export default StatsView;

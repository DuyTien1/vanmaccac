import React, { useMemo, useState } from 'react';
import { BarChart3 } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  LabelList,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { GlossaryEntry } from '../types/xianxia';
import {
  GLOSSARY_CATEGORY_COLORS,
  type GlossaryCategoryStat,
  type HanVietGlossaryAnalysis,
} from '../utils/hanVietGlossaryStats';

interface GlossaryHanVietChartProps {
  analysis: HanVietGlossaryAnalysis;
  activeSearch: string;
  activeCategory: 'all' | GlossaryEntry['category'];
  scopeLabel: string;
  onSelectSearchTerm: (term: string) => void;
  onSelectCategory: (category: 'all' | GlossaryEntry['category']) => void;
  onFocusAddForm?: () => void;
}

type DictionaryChartMode = 'terms' | 'syllables';
type TermMetric = 'count' | 'chapterCount';
type SyllableMetric = 'entryCount' | 'novelHits';
type DonutMetric = 'entryCount' | 'novelHits';

interface HanVietBarDatum {
  id: string;
  label: string;
  shortLabel: string;
  hanzi?: string;
  category: GlossaryEntry['category'];
  value: number;
  entryCount?: number;
  novelHits?: number;
  chapterCount?: number;
  totalChapters?: number;
  filterToken: string;
  hanziVariants?: Array<{ hanzi: string; count: number }>;
  sampleEntries?: Array<{ hanzi: string; vietnamese: string; category: GlossaryEntry['category'] }>;
}

function truncateLabel(text: string, maxLen = 20): string {
  if (text.length <= maxLen) return text;
  return `${text.slice(0, maxLen - 1)}…`;
}

export const GlossaryHanVietChart: React.FC<GlossaryHanVietChartProps> = ({
  analysis,
  activeSearch,
  activeCategory,
  scopeLabel,
  onSelectSearchTerm,
  onSelectCategory,
  onFocusAddForm,
}) => {
  const [userSelectedMode, setUserSelectedMode] = useState<DictionaryChartMode | null>(null);
  const [termMetric, setTermMetric] = useState<TermMetric>('count');
  const [syllableMetric, setSyllableMetric] = useState<SyllableMetric>('entryCount');
  const [donutMetric, setDonutMetric] = useState<DonutMetric>('entryCount');
  const [topLimit, setTopLimit] = useState<8 | 12 | 16>(12);

  const effectiveMode: DictionaryChartMode =
    userSelectedMode ?? (analysis.totalNovelHits > 0 ? 'terms' : 'syllables');

  const barData: HanVietBarDatum[] = useMemo(() => {
    if (effectiveMode === 'syllables') {
      const sorted = [...analysis.syllables].sort((a, b) => {
        if (syllableMetric === 'novelHits') {
          return b.novelHits - a.novelHits || b.entryCount - a.entryCount;
        }
        return b.entryCount - a.entryCount || b.novelHits - a.novelHits;
      });

      return sorted.slice(0, topLimit).map((item) => ({
        id: `syl-${item.id}`,
        label: item.displayLabel,
        shortLabel: truncateLabel(item.displayLabel, 18),
        hanzi: item.topHanzi || undefined,
        category: item.dominantCategory,
        value: syllableMetric === 'novelHits' ? item.novelHits : item.entryCount,
        entryCount: item.entryCount,
        novelHits: item.novelHits,
        filterToken: item.id,
        hanziVariants: item.hanziVariants,
        sampleEntries: item.sampleEntries,
      }));
    }

    const withHits = analysis.termUsages.filter((t) => t.count > 0);
    const sourceList = withHits.length > 0 ? withHits : analysis.termUsages;
    const sorted = [...sourceList].sort((a, b) => {
      if (termMetric === 'chapterCount') {
        return b.chapterCount - a.chapterCount || b.count - a.count;
      }
      return b.count - a.count || b.chapterCount - a.chapterCount;
    });

    return sorted.slice(0, topLimit).map((item) => {
      const fullLabel = item.hanzi ? `${item.displayLabel} · ${item.hanzi}` : item.displayLabel;
      return {
        id: `term-${item.id}`,
        label: fullLabel,
        shortLabel: truncateLabel(item.displayLabel, 19),
        hanzi: item.hanzi,
        category: item.category,
        value: termMetric === 'chapterCount' ? item.chapterCount : item.count,
        novelHits: item.count,
        chapterCount: item.chapterCount,
        totalChapters: item.totalChapters,
        filterToken: item.vietnamese || item.hanzi,
      };
    });
  }, [analysis.syllables, analysis.termUsages, effectiveMode, syllableMetric, termMetric, topLimit]);

  const donutSlices = useMemo(() => {
    const activeSlices = analysis.categories.filter((c) =>
      donutMetric === 'novelHits' ? c.novelHits > 0 : c.entryCount > 0
    );
    return activeSlices.map((c) => ({
      ...c,
      value: donutMetric === 'novelHits' ? c.novelHits : c.entryCount,
      pct: donutMetric === 'novelHits' ? c.hitsPct : c.entryPct,
    }));
  }, [analysis.categories, donutMetric]);

  const donutTotal =
    donutMetric === 'novelHits' ? analysis.totalNovelHits : analysis.totalEntries;

  const topSyllable = analysis.syllables[0];
  const topUsageTerm = analysis.termUsages[0]?.count > 0 ? analysis.termUsages[0] : null;
  const barChartHeight = Math.max(250, barData.length * 30 + 32);
  const activeSearchLower = activeSearch.trim().toLowerCase();

  if (analysis.totalEntries === 0) {
    return (
      <div className="rounded-xl border border-[#E3DDD1] dark:border-[#232725] bg-[#FBF9F5] dark:bg-[#111412] p-6 text-center space-y-2.5">
        <h3 className="font-display text-xl font-semibold text-[#1C1917] dark:text-[#EAE6DF]">
          Chưa có thuật ngữ nào để phân tích Hán-Việt
        </h3>
        <p className="text-xs text-[#666058] dark:text-[#9D978E] max-w-lg mx-auto">
          Hãy thêm cặp Hán tự – Tiếng Việt hoặc nhập danh sách Name.txt để xem biểu đồ tần suất âm tiết Hán-Việt và tỷ trọng từ vựng trong từ điển.
        </p>
        {onFocusAddForm && (
          <button
            type="button"
            onClick={onFocusAddForm}
            className="inline-flex items-center px-3.5 py-1.5 text-xs font-medium rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] text-[#1C1917] dark:text-[#EAE6DF] hover:bg-[#F3EFE6] dark:hover:bg-[#171B19] cursor-pointer"
          >
            Thêm thuật ngữ đầu tiên
          </button>
        )}
      </div>
    );
  }

  return (
    <section className="space-y-4">
      {/* Header & Compact KPI Strip */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2 text-xs text-[#2C5E4F] dark:text-[#6EE7B7] font-medium">
            <BarChart3 className="w-3.5 h-3.5" />
            <span>Phân Tích Từ Điển Hán-Việt</span>
            <span className="text-[#666058] dark:text-[#9D978E] font-normal">
              · {scopeLabel}
            </span>
          </div>
          <h2 className="font-display text-2xl font-semibold text-[#1C1917] dark:text-[#EAE6DF]">
            Tần Suất Từ Vựng Hán-Việt Hay Gặp Trong Từ Điển
          </h2>
        </div>

        {(activeSearch.trim() || activeCategory !== 'all') && (
          <div className="flex items-center gap-3 text-xs text-[#666058] dark:text-[#9D978E]">
            {activeSearch.trim() && (
              <button
                type="button"
                onClick={() => onSelectSearchTerm('')}
                className="text-[#2C5E4F] dark:text-[#6EE7B7] font-medium hover:underline whitespace-nowrap shrink-0 cursor-pointer"
              >
                Bỏ lọc từ “{activeSearch.trim()}”
              </button>
            )}
            {activeCategory !== 'all' && (
              <button
                type="button"
                onClick={() => onSelectCategory('all')}
                className="text-[#9A3412] dark:text-[#E07A5F] font-medium hover:underline whitespace-nowrap shrink-0 cursor-pointer"
              >
                Bỏ lọc nhóm “{activeCategory}”
              </button>
            )}
          </div>
        )}
      </div>

      {/* 4-column Tendly summary */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5">
        <div className="tendly-card p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--muted)]">
            Mục từ điển đang xét
          </div>
          <div className="font-display text-2xl font-semibold text-[var(--ink)] tabular-nums mt-1">
            {analysis.totalEntries.toLocaleString('vi-VN')}
          </div>
          <div className="text-[11px] text-[var(--muted)] tabular-nums">
            {analysis.globalEntries} dùng chung · {analysis.novelScopedEntries} riêng truyện
          </div>
        </div>

        <div className="tendly-card p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--muted)]">
            Âm tiết Hán-Việt
          </div>
          <div className="font-display text-2xl font-semibold text-[var(--accent-text)] tabular-nums mt-1">
            {analysis.uniqueSyllables.toLocaleString('vi-VN')}
          </div>
          <div className="text-[11px] text-[var(--muted)] tabular-nums">
            {analysis.repeatedSyllablesCount} thành tố lặp ≥ 2 mục
          </div>
        </div>

        <div className="tendly-card p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--muted)]">
            Khớp trong truyện
          </div>
          <div className="font-display text-2xl font-semibold text-[var(--bad)] tabular-nums mt-1">
            {analysis.totalNovelHits.toLocaleString('vi-VN')} lượt
          </div>
          <div className="text-[11px] text-[var(--muted)] tabular-nums">
            {analysis.matchedEntriesInNovels}/{analysis.totalEntries} mục có xuất hiện
          </div>
        </div>

        <div className="tendly-card p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--muted)]">
            {topUsageTerm ? 'Từ khóa hay gặp nhất' : 'Thành tố phổ biến nhất'}
          </div>
          <div className="font-display text-2xl font-semibold text-[var(--ink)] truncate mt-1">
            {topUsageTerm
              ? topUsageTerm.displayLabel
              : topSyllable
              ? topSyllable.displayLabel
              : '—'}
          </div>
          <div className="text-[11px] text-[var(--muted)] tabular-nums truncate">
            {topUsageTerm
              ? `${topUsageTerm.hanzi} · ${topUsageTerm.count.toLocaleString('vi-VN')} lần`
              : topSyllable
              ? `${topSyllable.entryCount} mục từ điển`
              : 'Chưa có dữ liệu'}
          </div>
        </div>
      </div>

      {/* Charts Split */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {/* Left 7 cols: Horizontal Bar Chart */}
        <div className="lg:col-span-7 tendly-card p-5 flex flex-col justify-between space-y-4">
          <div className="space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 className="font-display text-xl font-semibold text-[#1C1917] dark:text-[#EAE6DF]">
                  {effectiveMode === 'terms'
                    ? 'Từ Vựng Từ Điển Xuất Hiện Nhiều Nhất'
                    : 'Thành Tố / Âm Tiết Hán-Việt Lặp Nhiều Nhất'}
                </h3>
                <p className="text-xs text-[#666058] dark:text-[#9D978E] mt-0.5">
                  {effectiveMode === 'terms'
                    ? 'Đo tần suất từng mục từ điển Hán-Việt trong các chương truyện · Nhấn vào cột để lọc bảng từ điển'
                    : 'Thống kê các chữ Hán-Việt cấu tạo lặp lại nhiều trong từ điển · Nhấn vào cột để lọc các mục chứa chữ đó'}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex items-center p-0.5 rounded-md bg-[#EFEAE0] dark:bg-[#1C201E] text-[11px]">
                  <button
                    type="button"
                    onClick={() => setUserSelectedMode('terms')}
                    className={`px-2.5 py-1 rounded whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                      effectiveMode === 'terms'
                        ? 'bg-[#FBF9F5] dark:bg-[#272C29] text-[#1C1917] dark:text-[#EAE6DF] font-medium'
                        : 'text-[#666058] dark:text-[#9D978E]'
                    }`}
                  >
                    Từ trong truyện
                  </button>
                  <button
                    type="button"
                    onClick={() => setUserSelectedMode('syllables')}
                    className={`px-2.5 py-1 rounded whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                      effectiveMode === 'syllables'
                        ? 'bg-[#FBF9F5] dark:bg-[#272C29] text-[#1C1917] dark:text-[#EAE6DF] font-medium'
                        : 'text-[#666058] dark:text-[#9D978E]'
                    }`}
                  >
                    Âm tiết Hán-Việt
                  </button>
                </div>

                {effectiveMode === 'terms' ? (
                  <div className="inline-flex items-center p-0.5 rounded-md bg-[#EFEAE0] dark:bg-[#1C201E] text-[11px]">
                    <button
                      type="button"
                      onClick={() => setTermMetric('count')}
                      className={`px-2.5 py-1 rounded whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                        termMetric === 'count'
                          ? 'bg-[#FBF9F5] dark:bg-[#272C29] text-[#1C1917] dark:text-[#EAE6DF] font-medium'
                          : 'text-[#666058] dark:text-[#9D978E]'
                      }`}
                    >
                      Số lần
                    </button>
                    <button
                      type="button"
                      onClick={() => setTermMetric('chapterCount')}
                      className={`px-2.5 py-1 rounded whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                        termMetric === 'chapterCount'
                          ? 'bg-[#FBF9F5] dark:bg-[#272C29] text-[#1C1917] dark:text-[#EAE6DF] font-medium'
                          : 'text-[#666058] dark:text-[#9D978E]'
                      }`}
                    >
                      Số chương
                    </button>
                  </div>
                ) : (
                  <div className="inline-flex items-center p-0.5 rounded-md bg-[#EFEAE0] dark:bg-[#1C201E] text-[11px]">
                    <button
                      type="button"
                      onClick={() => setSyllableMetric('entryCount')}
                      className={`px-2.5 py-1 rounded whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                        syllableMetric === 'entryCount'
                          ? 'bg-[#FBF9F5] dark:bg-[#272C29] text-[#1C1917] dark:text-[#EAE6DF] font-medium'
                          : 'text-[#666058] dark:text-[#9D978E]'
                      }`}
                    >
                      Số mục
                    </button>
                    <button
                      type="button"
                      onClick={() => setSyllableMetric('novelHits')}
                      className={`px-2.5 py-1 rounded whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                        syllableMetric === 'novelHits'
                          ? 'bg-[#FBF9F5] dark:bg-[#272C29] text-[#1C1917] dark:text-[#EAE6DF] font-medium'
                          : 'text-[#666058] dark:text-[#9D978E]'
                      }`}
                    >
                      Lượt gặp
                    </button>
                  </div>
                )}

                <select
                  aria-label="Số lượng từ Hán-Việt hiển thị"
                  value={topLimit}
                  onChange={(e) => setTopLimit(Number(e.target.value) as 8 | 12 | 16)}
                  className="px-2 py-1 text-[11px] rounded-md border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#141715] text-[#1C1917] dark:text-[#EAE6DF]"
                >
                  <option value={8}>Top 8</option>
                  <option value={12}>Top 12</option>
                  <option value={16}>Top 16</option>
                </select>
              </div>
            </div>

            {/* Category Color Legend */}
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-[#666058] dark:text-[#9D978E]">
              {analysis.categories.map((cat) => (
                <span key={cat.category} className="inline-flex items-center gap-1.5">
                  <span
                    aria-hidden="true"
                    className="inline-block w-2.5 h-2.5 rounded-[2px]"
                    style={{ backgroundColor: cat.color }}
                  />
                  <span>{cat.category}</span>
                </span>
              ))}
            </div>
          </div>

          {effectiveMode === 'terms' && analysis.totalNovelHits === 0 ? (
            <div className="py-12 text-center space-y-2.5">
              <p className="text-xs text-[#666058] dark:text-[#9D978E]">
                Chưa phát hiện từ điển nào xuất hiện trong các chương truyện hiện có.
              </p>
              <button
                type="button"
                onClick={() => setUserSelectedMode('syllables')}
                className="inline-flex items-center px-3 py-1.5 text-xs font-medium rounded-md border border-[#D6CFC2] dark:border-[#2B302E] text-[#1C1917] dark:text-[#EAE6DF] hover:bg-[#F3EFE6] dark:hover:bg-[#171B19] cursor-pointer"
              >
                Xem thống kê Âm tiết Hán-Việt trong từ điển
              </button>
            </div>
          ) : (
            <div className="w-full" style={{ height: barChartHeight }}>
              <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                <BarChart
                  data={barData}
                  layout="vertical"
                  margin={{ top: 4, right: 44, left: 6, bottom: 4 }}
                  barCategoryGap="22%"
                >
                  <CartesianGrid
                    horizontal={false}
                    stroke="var(--paper-hairline)"
                    strokeDasharray="3 3"
                  />
                  <XAxis
                    type="number"
                    allowDecimals={false}
                    axisLine={false}
                    tickLine={false}
                    tick={{
                      fill: 'var(--ink-muted)',
                      fontSize: 11,
                      fontFamily: 'var(--font-mono)',
                    }}
                  />
                  <YAxis
                    type="category"
                    dataKey="shortLabel"
                    width={138}
                    axisLine={false}
                    tickLine={false}
                    tick={{
                      fill: 'var(--ink-primary)',
                      fontSize: 12,
                    }}
                  />
                  <Tooltip
                    cursor={{ fill: 'rgba(120, 113, 108, 0.08)' }}
                    content={({ active, payload }) => {
                      if (!active || !payload || payload.length === 0) return null;
                      const d = payload[0]?.payload as HanVietBarDatum | undefined;
                      if (!d) return null;
                      return (
                        <div className="rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#161A18] px-3.5 py-2.5 shadow-sm text-xs space-y-1.5 max-w-[270px]">
                          <div className="flex items-baseline justify-between gap-3">
                            <span className="font-semibold text-[#1C1917] dark:text-[#EAE6DF]">
                              {d.label}
                            </span>
                            <span className="text-[11px] text-[#666058] dark:text-[#9D978E] shrink-0">
                              {d.category}
                            </span>
                          </div>

                          {effectiveMode === 'syllables' ? (
                            <>
                              <div className="pt-1 border-t border-[#E3DDD1] dark:border-[#232725] grid grid-cols-2 gap-x-4 gap-y-0.5 tabular-nums">
                                <span className="text-[#666058] dark:text-[#9D978E]">Số mục từ điển:</span>
                                <span className="text-right font-mono-code font-semibold text-[#1C1917] dark:text-[#EAE6DF]">
                                  {(d.entryCount ?? 0).toLocaleString('vi-VN')} mục
                                </span>
                                <span className="text-[#666058] dark:text-[#9D978E]">Gặp trong truyện:</span>
                                <span className="text-right font-mono-code text-[#1C1917] dark:text-[#EAE6DF]">
                                  {(d.novelHits ?? 0).toLocaleString('vi-VN')} lượt
                                </span>
                              </div>
                              {d.hanziVariants && d.hanziVariants.length > 0 && (
                                <div className="text-[11px] text-[#666058] dark:text-[#9D978E]">
                                  Chữ Hán tương ứng:{' '}
                                  <span className="text-[#9A3412] dark:text-[#E07A5F] font-medium">
                                    {d.hanziVariants.map((hv) => `${hv.hanzi} (${hv.count})`).join(', ')}
                                  </span>
                                </div>
                              )}
                              {d.sampleEntries && d.sampleEntries.length > 0 && (
                                <div className="text-[11px] text-[#666058] dark:text-[#9D978E] leading-snug">
                                  Ví dụ:{' '}
                                  {d.sampleEntries
                                    .slice(0, 3)
                                    .map((s) => `${s.vietnamese} (${s.hanzi})`)
                                    .join(', ')}
                                </div>
                              )}
                            </>
                          ) : (
                            <div className="pt-1 border-t border-[#E3DDD1] dark:border-[#232725] grid grid-cols-2 gap-x-4 gap-y-0.5 tabular-nums">
                              <span className="text-[#666058] dark:text-[#9D978E]">Tần suất:</span>
                              <span className="text-right font-mono-code font-semibold text-[#1C1917] dark:text-[#EAE6DF]">
                                {(d.novelHits ?? 0).toLocaleString('vi-VN')} lần
                              </span>
                              <span className="text-[#666058] dark:text-[#9D978E]">Phủ chương:</span>
                              <span className="text-right font-mono-code text-[#1C1917] dark:text-[#EAE6DF]">
                                {d.chapterCount ?? 0}/{d.totalChapters ?? 0} chương
                              </span>
                            </div>
                          )}
                        </div>
                      );
                    }}
                  />
                  <Bar
                    dataKey="value"
                    radius={[0, 4, 4, 0]}
                    maxBarSize={22}
                    className="cursor-pointer"
                    onClick={(_barItem, index) => {
                      const target = typeof index === 'number' ? barData[index] : undefined;
                      if (!target) return;
                      const tokenLower = target.filterToken.toLowerCase();
                      onSelectSearchTerm(
                        activeSearchLower === tokenLower ? '' : target.filterToken
                      );
                    }}
                  >
                    {barData.map((entry) => {
                      const isSelected =
                        activeSearchLower === entry.filterToken.toLowerCase();
                      const isDimmed = Boolean(activeSearchLower && !isSelected);
                      return (
                        <Cell
                          key={entry.id}
                          fill={GLOSSARY_CATEGORY_COLORS[entry.category]}
                          fillOpacity={isDimmed ? 0.35 : 0.92}
                          stroke={isSelected ? 'var(--ink-primary)' : 'none'}
                          strokeWidth={isSelected ? 1.5 : 0}
                        />
                      );
                    })}
                    <LabelList
                      dataKey="value"
                      position="right"
                      formatter={(val: unknown) =>
                        typeof val === 'number' ? val.toLocaleString('vi-VN') : String(val ?? '')
                      }
                      style={{
                        fill: 'var(--ink-muted)',
                        fontSize: 11,
                        fontFamily: 'var(--font-mono)',
                      }}
                    />
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        {/* Right 5 cols: Category Distribution Donut & Interactive Ledger */}
        <div className="lg:col-span-5 tendly-card p-5 flex flex-col justify-between space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-2.5">
            <div>
              <h3 className="font-display text-xl font-semibold text-[#1C1917] dark:text-[#EAE6DF]">
                Cơ Cấu Từ Vựng Theo Phân Loại
              </h3>
              <p className="text-xs text-[#666058] dark:text-[#9D978E] mt-0.5">
                Nhấn vào từng nhóm bên dưới để lọc nhanh bảng từ điển
              </p>
            </div>

            <div className="inline-flex items-center p-0.5 rounded-md bg-[#EFEAE0] dark:bg-[#1C201E] text-[11px]">
              <button
                type="button"
                onClick={() => setDonutMetric('entryCount')}
                className={`px-2.5 py-1 rounded whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  donutMetric === 'entryCount'
                    ? 'bg-[#FBF9F5] dark:bg-[#272C29] text-[#1C1917] dark:text-[#EAE6DF] font-medium'
                    : 'text-[#666058] dark:text-[#9D978E]'
                }`}
              >
                Theo số mục
              </button>
              <button
                type="button"
                onClick={() => setDonutMetric('novelHits')}
                className={`px-2.5 py-1 rounded whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  donutMetric === 'novelHits'
                    ? 'bg-[#FBF9F5] dark:bg-[#272C29] text-[#1C1917] dark:text-[#EAE6DF] font-medium'
                    : 'text-[#666058] dark:text-[#9D978E]'
                }`}
              >
                Theo lượt gặp
              </button>
            </div>
          </div>

          {donutSlices.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center py-10 text-center space-y-2">
              <p className="text-xs text-[#666058] dark:text-[#9D978E]">
                Chưa có lượt khớp từ điển nào trong các chương truyện hiện tại.
              </p>
              <button
                type="button"
                onClick={() => setDonutMetric('entryCount')}
                className="text-xs font-medium text-[#2C5E4F] dark:text-[#6EE7B7] hover:underline cursor-pointer"
              >
                Chuyển sang xem theo số mục từ điển
              </button>
            </div>
          ) : (
            <div className="flex-1 flex flex-col justify-between space-y-3">
              <div className="relative w-full h-[200px]">
                <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                  <PieChart>
                    <Pie
                      data={donutSlices}
                      dataKey="value"
                      nameKey="category"
                      cx="50%"
                      cy="50%"
                      innerRadius={54}
                      outerRadius={82}
                      paddingAngle={2}
                      stroke="none"
                      className="cursor-pointer"
                      onClick={(_sliceData, index) => {
                        const target = typeof index === 'number' ? donutSlices[index] : undefined;
                        if (!target) return;
                        onSelectCategory(
                          activeCategory === target.category ? 'all' : target.category
                        );
                      }}
                    >
                      {donutSlices.map((slice) => (
                        <Cell
                          key={slice.category}
                          fill={slice.color}
                          fillOpacity={
                            activeCategory !== 'all' && activeCategory !== slice.category ? 0.35 : 0.92
                          }
                        />
                      ))}
                    </Pie>
                    <Tooltip
                      content={({ active, payload }) => {
                        if (!active || !payload || payload.length === 0) return null;
                        const s = payload[0]?.payload as
                          | (GlossaryCategoryStat & { value: number; pct: number })
                          | undefined;
                        if (!s) return null;
                        return (
                          <div className="rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#161A18] px-3 py-2 shadow-sm text-xs tabular-nums">
                            <div className="font-semibold text-[#1C1917] dark:text-[#EAE6DF]">
                              {s.category}
                            </div>
                            <div className="text-[#666058] dark:text-[#9D978E]">
                              {s.entryCount.toLocaleString('vi-VN')} mục ({s.entryPct}%) ·{' '}
                              {s.novelHits.toLocaleString('vi-VN')} lượt gặp
                            </div>
                          </div>
                        );
                      }}
                    />
                  </PieChart>
                </ResponsiveContainer>
                <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
                  <span className="font-display text-2xl font-semibold text-[#1C1917] dark:text-[#EAE6DF] tabular-nums leading-none">
                    {donutTotal.toLocaleString('vi-VN')}
                  </span>
                  <span className="text-[11px] text-[#666058] dark:text-[#9D978E] mt-1">
                    {donutMetric === 'novelHits' ? 'lượt khớp' : 'mục từ điển'}
                  </span>
                </div>
              </div>

              <div className="divide-y divide-[#E3DDD1] dark:divide-[#232725] border-t border-[#E3DDD1] dark:border-[#232725] text-xs">
                {analysis.categories.map((cat) => {
                  const isActiveCat = activeCategory === cat.category;
                  const val = donutMetric === 'novelHits' ? cat.novelHits : cat.entryCount;
                  const pct = donutMetric === 'novelHits' ? cat.hitsPct : cat.entryPct;
                  return (
                    <button
                      key={cat.category}
                      type="button"
                      onClick={() =>
                        onSelectCategory(isActiveCat ? 'all' : cat.category)
                      }
                      className={`w-full py-2 px-1.5 flex items-center justify-between gap-3 tabular-nums text-left transition-colors cursor-pointer ${
                        isActiveCat
                          ? 'bg-[#EFEAE0]/70 dark:bg-[#1C211E]'
                          : 'hover:bg-[#F5F1E8]/70 dark:hover:bg-[#161A18]'
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          aria-hidden="true"
                          className="inline-block w-2.5 h-2.5 rounded-[2px] shrink-0"
                          style={{ backgroundColor: cat.color }}
                        />
                        <span className="font-medium text-[#1C1917] dark:text-[#EAE6DF]">
                          {cat.category}
                        </span>
                        <span className="text-[11px] text-[#666058] dark:text-[#9D978E]">
                          · {cat.entryCount} mục
                        </span>
                      </div>
                      <div className="flex items-baseline gap-2.5 shrink-0">
                        <span className="font-mono-code font-semibold text-[#1C1917] dark:text-[#EAE6DF]">
                          {val.toLocaleString('vi-VN')}
                        </span>
                        <span className="font-mono-code text-[11px] text-[#666058] dark:text-[#9D978E] w-11 text-right">
                          {pct}%
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
};

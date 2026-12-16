import React, { useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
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
import type {
  ChapterFrequencyPoint,
  FrequencySummary,
  TermFrequencyItem,
} from '../utils/novelFrequency';

interface FrequencyChartsProps {
  items: TermFrequencyItem[];
  chapterTimeline: ChapterFrequencyPoint[];
  summary: FrequencySummary;
  selectedTerm: string;
  onSelectTerm: (term: string) => void;
  onResetFilters?: () => void;
}

type ChartFocusGroup = 'both' | 'nhan_vat' | 'canh_gioi';
type ChartMetricMode = 'count' | 'chapterCount';
type CompanionChartMode = 'timeline' | 'distribution';

interface BarChartDatum {
  id: string;
  term: string;
  shortName: string;
  hanzi?: string;
  group: 'nhan_vat' | 'canh_gioi';
  groupLabel: string;
  subLabel: string;
  count: number;
  chapterCount: number;
  totalChapters: number;
  inGlossary: boolean;
  value: number;
}

function truncateLabel(text: string, maxLen = 18): string {
  if (text.length <= maxLen) return text;
  return `${text.slice(0, maxLen - 1)}…`;
}

export const FrequencyCharts: React.FC<FrequencyChartsProps> = ({
  items,
  chapterTimeline,
  summary,
  selectedTerm,
  onSelectTerm,
  onResetFilters,
}) => {
  const [focusGroup, setFocusGroup] = useState<ChartFocusGroup>('both');
  const [metricMode, setMetricMode] = useState<ChartMetricMode>('count');
  const [topLimit, setTopLimit] = useState<8 | 12 | 15>(12);
  const [companionMode, setCompanionMode] = useState<CompanionChartMode>('timeline');

  const entityItems = useMemo(
    () => items.filter((item) => item.group === 'nhan_vat' || item.group === 'canh_gioi'),
    [items]
  );

  const barData: BarChartDatum[] = useMemo(() => {
    const filtered = entityItems.filter((item) =>
      focusGroup === 'both' ? true : item.group === focusGroup
    );
    const sorted = [...filtered].sort((a, b) => {
      if (metricMode === 'chapterCount') {
        return b.chapterCount - a.chapterCount || b.count - a.count;
      }
      return b.count - a.count || b.chapterCount - a.chapterCount;
    });

    return sorted.slice(0, topLimit).map((item) => ({
      id: item.id,
      term: item.term,
      shortName: truncateLabel(item.term, 20),
      hanzi: item.hanzi,
      group: item.group as 'nhan_vat' | 'canh_gioi',
      groupLabel: item.group === 'canh_gioi' ? 'Cảnh giới' : 'Nhân vật',
      subLabel: item.subLabel,
      count: item.count,
      chapterCount: item.chapterCount,
      totalChapters: item.totalChapters,
      inGlossary: item.inGlossary,
      value: metricMode === 'chapterCount' ? item.chapterCount : item.count,
    }));
  }, [entityItems, focusGroup, metricMode, topLimit]);

  const distributionData = useMemo(() => {
    const nhanVatHits = items
      .filter((i) => i.group === 'nhan_vat')
      .reduce((acc, i) => acc + i.count, 0);
    const canhGioiHits = items
      .filter((i) => i.group === 'canh_gioi')
      .reduce((acc, i) => acc + i.count, 0);
    const danhTuHits = items
      .filter((i) => i.group === 'danh_tu')
      .reduce((acc, i) => acc + i.count, 0);

    const total = nhanVatHits + canhGioiHits + danhTuHits;
    return {
      total,
      focusTotal: nhanVatHits + canhGioiHits,
      slices: [
        {
          key: 'nhan_vat',
          name: 'Nhân vật',
          value: nhanVatHits,
          uniqueCount: summary.nhanVatCount,
          color: 'var(--jade-accent)',
          pct: total > 0 ? Math.round((nhanVatHits / total) * 1000) / 10 : 0,
        },
        {
          key: 'canh_gioi',
          name: 'Cảnh giới',
          value: canhGioiHits,
          uniqueCount: summary.canhGioiCount,
          color: 'var(--cinnabar-accent)',
          pct: total > 0 ? Math.round((canhGioiHits / total) * 1000) / 10 : 0,
        },
        {
          key: 'danh_tu',
          name: 'Danh từ khác',
          value: danhTuHits,
          uniqueCount: summary.danhTuCount,
          color: 'var(--ink-muted)',
          pct: total > 0 ? Math.round((danhTuHits / total) * 1000) / 10 : 0,
        },
      ].filter((s) => s.value > 0),
    };
  }, [items, summary.canhGioiCount, summary.danhTuCount, summary.nhanVatCount]);

  const barChartHeight = Math.max(270, barData.length * 32 + 36);
  const selectedLower = selectedTerm.trim().toLowerCase();

  if (entityItems.length === 0) {
    return (
      <div className="rounded-xl border border-[#E3DDD1] dark:border-[#232725] bg-[#FBF9F5] dark:bg-[#111412] p-6 text-center space-y-2.5">
        <h3 className="font-display text-xl font-semibold text-[#1C1917] dark:text-[#EAE6DF]">
          Chưa có dữ liệu biểu đồ Nhân vật &amp; Cảnh giới
        </h3>
        <p className="text-xs text-[#666058] dark:text-[#9D978E] max-w-lg mx-auto">
          Chưa ghi nhận nhân vật hoặc cảnh giới nào trong phạm vi truyện và chế độ quét hiện tại. Hãy chọn chế độ Tổng hợp hoặc thêm chương truyện để dựng biểu đồ trực quan.
        </p>
        {onResetFilters && (
          <button
            type="button"
            onClick={onResetFilters}
            className="inline-flex items-center px-3.5 py-1.5 text-xs font-medium rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] text-[#1C1917] dark:text-[#EAE6DF] hover:bg-[#F3EFE6] dark:hover:bg-[#171B19] cursor-pointer"
          >
            Đặt lại phạm vi quét
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
      {/* Left 7 cols: Horizontal Bar Chart of Top Characters & Realms */}
      <div className="lg:col-span-7 rounded-xl border border-[#E3DDD1] dark:border-[#232725] bg-[#FBF9F5] dark:bg-[#111412] p-5 flex flex-col justify-between space-y-4">
        <div className="space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="font-display text-xl font-semibold text-[#1C1917] dark:text-[#EAE6DF]">
                Xếp Hạng Nhân Vật &amp; Cảnh Giới Nổi Bật
              </h3>
              <p className="text-xs text-[#666058] dark:text-[#9D978E] mt-0.5">
                Nhấn vào cột để lọc nhanh bảng chi tiết bên dưới
                {selectedTerm.trim() && (
                  <>
                    {' · '}
                    <button
                      type="button"
                      onClick={() => onSelectTerm('')}
                      className="text-[#2C5E4F] dark:text-[#6EE7B7] font-medium hover:underline cursor-pointer"
                    >
                      Bỏ chọn “{selectedTerm}”
                    </button>
                  </>
                )}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center p-0.5 rounded-md bg-[#EFEAE0] dark:bg-[#1C201E] text-[11px]">
                {(
                  [
                    { id: 'both', label: 'Cả hai' },
                    { id: 'nhan_vat', label: 'Nhân vật' },
                    { id: 'canh_gioi', label: 'Cảnh giới' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setFocusGroup(tab.id)}
                    className={`px-2.5 py-1 rounded whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                      focusGroup === tab.id
                        ? 'bg-[#FBF9F5] dark:bg-[#272C29] text-[#1C1917] dark:text-[#EAE6DF] font-medium'
                        : 'text-[#666058] dark:text-[#9D978E]'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <div className="inline-flex items-center p-0.5 rounded-md bg-[#EFEAE0] dark:bg-[#1C201E] text-[11px]">
                {(
                  [
                    { id: 'count', label: 'Số lần' },
                    { id: 'chapterCount', label: 'Số chương' },
                  ] as const
                ).map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setMetricMode(m.id)}
                    className={`px-2.5 py-1 rounded whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                      metricMode === m.id
                        ? 'bg-[#FBF9F5] dark:bg-[#272C29] text-[#1C1917] dark:text-[#EAE6DF] font-medium'
                        : 'text-[#666058] dark:text-[#9D978E]'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>

              <select
                aria-label="Số lượng mục hiển thị trên biểu đồ"
                value={topLimit}
                onChange={(e) => setTopLimit(Number(e.target.value) as 8 | 12 | 15)}
                className="px-2 py-1 text-[11px] rounded-md border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#141715] text-[#1C1917] dark:text-[#EAE6DF]"
              >
                <option value={8}>Top 8</option>
                <option value={12}>Top 12</option>
                <option value={15}>Top 15</option>
              </select>
            </div>
          </div>

          {/* Clean inline color key (no pill boxes) */}
          <div className="flex flex-wrap items-center gap-4 text-[11px] text-[#666058] dark:text-[#9D978E]">
            <span className="inline-flex items-center gap-1.5">
              <span
                aria-hidden="true"
                className="inline-block w-2.5 h-2.5 rounded-[2px] bg-[#2C5E4F] dark:bg-[#5B9A84]"
              />
              <span>Nhân vật &amp; xưng danh</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span
                aria-hidden="true"
                className="inline-block w-2.5 h-2.5 rounded-[2px] bg-[#9A3412] dark:bg-[#E07A5F]"
              />
              <span>Cảnh giới tu luyện</span>
            </span>
          </div>
        </div>

        {barData.length === 0 ? (
          <div className="py-12 text-center text-xs text-[#666058] dark:text-[#9D978E]">
            Không có dữ liệu ở nhóm đang chọn.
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
                  dataKey="shortName"
                  width={136}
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
                    const d = payload[0]?.payload as BarChartDatum | undefined;
                    if (!d) return null;
                    return (
                      <div className="rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#161A18] px-3.5 py-2.5 shadow-sm text-xs space-y-1 max-w-[260px]">
                        <div className="flex items-baseline justify-between gap-3">
                          <span className="font-semibold text-[#1C1917] dark:text-[#EAE6DF]">
                            {d.term}
                          </span>
                          {d.hanzi && d.hanzi !== d.term && (
                            <span className="text-[#9A3412] dark:text-[#E07A5F] font-medium">
                              {d.hanzi}
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-[#666058] dark:text-[#9D978E]">
                          {d.groupLabel}
                          {d.subLabel && d.subLabel !== d.groupLabel ? ` · ${d.subLabel}` : ''}
                        </div>
                        <div className="pt-1 border-t border-[#E3DDD1] dark:border-[#232725] grid grid-cols-2 gap-x-4 gap-y-0.5 tabular-nums">
                          <span className="text-[#666058] dark:text-[#9D978E]">Tần suất:</span>
                          <span className="text-right font-mono-code font-semibold text-[#1C1917] dark:text-[#EAE6DF]">
                            {d.count.toLocaleString('vi-VN')} lần
                          </span>
                          <span className="text-[#666058] dark:text-[#9D978E]">Phủ chương:</span>
                          <span className="text-right font-mono-code text-[#1C1917] dark:text-[#EAE6DF]">
                            {d.chapterCount}/{d.totalChapters} chương
                          </span>
                          <span className="text-[#666058] dark:text-[#9D978E]">Từ điển:</span>
                          <span
                            className={`text-right font-medium ${
                              d.inGlossary
                                ? 'text-[#2C5E4F] dark:text-[#6EE7B7]'
                                : 'text-[#9A3412] dark:text-[#E07A5F]'
                            }`}
                          >
                            {d.inGlossary ? 'Đã lưu' : 'Chưa lưu'}
                          </span>
                        </div>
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
                    onSelectTerm(
                      selectedLower === target.term.toLowerCase() ? '' : target.term
                    );
                  }}
                >
                  {barData.map((entry) => {
                    const isSelected = selectedLower === entry.term.toLowerCase();
                    const isDimmed = Boolean(selectedLower && !isSelected);
                    const baseFill =
                      entry.group === 'canh_gioi'
                        ? 'var(--cinnabar-accent)'
                        : 'var(--jade-accent)';
                    return (
                      <Cell
                        key={entry.id}
                        fill={baseFill}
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

      {/* Right 5 cols: Progression by Chapter (AreaChart) & Overall Share (PieChart Donut) */}
      <div className="lg:col-span-5 rounded-xl border border-[#E3DDD1] dark:border-[#232725] bg-[#FBF9F5] dark:bg-[#111412] p-5 flex flex-col justify-between space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-2.5">
          <div>
            <h3 className="font-display text-xl font-semibold text-[#1C1917] dark:text-[#EAE6DF]">
              {companionMode === 'timeline'
                ? 'Nhịp Xuất Hiện Qua Các Chương'
                : 'Cơ Cấu Tỷ Trọng Thuật Ngữ'}
            </h3>
            <p className="text-xs text-[#666058] dark:text-[#9D978E] mt-0.5">
              {companionMode === 'timeline'
                ? 'So sánh mật độ nhắc tới nhân vật và cảnh giới theo tiến trình đọc'
                : 'Tỷ lệ tổng số lần xuất hiện giữa nhân vật, cảnh giới và danh từ'}
            </p>
          </div>

          <div className="inline-flex items-center p-0.5 rounded-md bg-[#EFEAE0] dark:bg-[#1C201E] text-[11px]">
            <button
              type="button"
              onClick={() => setCompanionMode('timeline')}
              className={`px-2.5 py-1 rounded whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                companionMode === 'timeline'
                  ? 'bg-[#FBF9F5] dark:bg-[#272C29] text-[#1C1917] dark:text-[#EAE6DF] font-medium'
                  : 'text-[#666058] dark:text-[#9D978E]'
              }`}
            >
              Theo chương
            </button>
            <button
              type="button"
              onClick={() => setCompanionMode('distribution')}
              className={`px-2.5 py-1 rounded whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                companionMode === 'distribution'
                  ? 'bg-[#FBF9F5] dark:bg-[#272C29] text-[#1C1917] dark:text-[#EAE6DF] font-medium'
                  : 'text-[#666058] dark:text-[#9D978E]'
              }`}
            >
              Tỷ trọng
            </button>
          </div>
        </div>

        {companionMode === 'timeline' ? (
          chapterTimeline.length === 0 ? (
            <div className="flex-1 flex items-center justify-center py-12 text-xs text-[#666058] dark:text-[#9D978E]">
              Chưa có chương nào để dựng biểu đồ tiến trình.
            </div>
          ) : (
            <div className="flex-1 flex flex-col justify-between space-y-3">
              <div className="flex items-center gap-4 text-[11px] text-[#666058] dark:text-[#9D978E]">
                <span className="inline-flex items-center gap-1.5">
                  <span
                    aria-hidden="true"
                    className="inline-block w-2.5 h-2.5 rounded-[2px] bg-[#2C5E4F] dark:bg-[#5B9A84]"
                  />
                  <span>Nhân vật</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span
                    aria-hidden="true"
                    className="inline-block w-2.5 h-2.5 rounded-[2px] bg-[#9A3412] dark:bg-[#E07A5F]"
                  />
                  <span>Cảnh giới</span>
                </span>
              </div>

              <div className="w-full h-[250px]">
                <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                  <AreaChart
                    data={chapterTimeline}
                    margin={{ top: 8, right: 10, left: -18, bottom: 0 }}
                  >
                    <defs>
                      <linearGradient id="jadeTimelineFill" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="var(--jade-accent)" stopOpacity={0.28} />
                        <stop offset="95%" stopColor="var(--jade-accent)" stopOpacity={0.02} />
                      </linearGradient>
                      <linearGradient id="cinnabarTimelineFill" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="var(--cinnabar-accent)" stopOpacity={0.26} />
                        <stop offset="95%" stopColor="var(--cinnabar-accent)" stopOpacity={0.02} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid
                      vertical={false}
                      stroke="var(--paper-hairline)"
                      strokeDasharray="3 3"
                    />
                    <XAxis
                      dataKey="shortLabel"
                      axisLine={false}
                      tickLine={false}
                      interval="preserveStartEnd"
                      tick={{
                        fill: 'var(--ink-muted)',
                        fontSize: 11,
                        fontFamily: 'var(--font-mono)',
                      }}
                    />
                    <YAxis
                      allowDecimals={false}
                      axisLine={false}
                      tickLine={false}
                      tick={{
                        fill: 'var(--ink-muted)',
                        fontSize: 11,
                        fontFamily: 'var(--font-mono)',
                      }}
                    />
                    <Tooltip
                      content={({ active, payload }) => {
                        if (!active || !payload || payload.length === 0) return null;
                        const point = payload[0]?.payload as ChapterFrequencyPoint | undefined;
                        if (!point) return null;
                        return (
                          <div className="rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#161A18] px-3.5 py-2.5 shadow-sm text-xs space-y-1.5 max-w-[260px]">
                            <div className="font-medium text-[#1C1917] dark:text-[#EAE6DF] leading-snug">
                              {point.fullLabel}
                            </div>
                            <div className="pt-1 border-t border-[#E3DDD1] dark:border-[#232725] space-y-0.5 tabular-nums">
                              <div className="flex items-center justify-between gap-4">
                                <span className="text-[#2C5E4F] dark:text-[#6EE7B7]">Nhân vật</span>
                                <span className="font-mono-code font-semibold text-[#1C1917] dark:text-[#EAE6DF]">
                                  {point.nhanVatHits.toLocaleString('vi-VN')} lượt
                                </span>
                              </div>
                              <div className="flex items-center justify-between gap-4">
                                <span className="text-[#9A3412] dark:text-[#E07A5F]">Cảnh giới</span>
                                <span className="font-mono-code font-semibold text-[#1C1917] dark:text-[#EAE6DF]">
                                  {point.canhGioiHits.toLocaleString('vi-VN')} lượt
                                </span>
                              </div>
                            </div>
                          </div>
                        );
                      }}
                    />
                    <Area
                      type="monotone"
                      dataKey="nhanVatHits"
                      name="Nhân vật"
                      stroke="var(--jade-accent)"
                      strokeWidth={2}
                      fill="url(#jadeTimelineFill)"
                      activeDot={{ r: 4 }}
                    />
                    <Area
                      type="monotone"
                      dataKey="canhGioiHits"
                      name="Cảnh giới"
                      stroke="var(--cinnabar-accent)"
                      strokeWidth={2}
                      fill="url(#cinnabarTimelineFill)"
                      activeDot={{ r: 4 }}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </div>
          )
        ) : (
          <div className="flex-1 flex flex-col justify-between space-y-3">
            <div className="relative w-full h-[210px]">
              <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                <PieChart>
                  <Pie
                    data={distributionData.slices}
                    dataKey="value"
                    nameKey="name"
                    cx="50%"
                    cy="50%"
                    innerRadius={56}
                    outerRadius={84}
                    paddingAngle={2}
                    stroke="none"
                  >
                    {distributionData.slices.map((slice) => (
                      <Cell key={slice.key} fill={slice.color} />
                    ))}
                  </Pie>
                  <Tooltip
                    content={({ active, payload }) => {
                      if (!active || !payload || payload.length === 0) return null;
                      const s = payload[0]?.payload as
                        | (typeof distributionData.slices)[number]
                        | undefined;
                      if (!s) return null;
                      return (
                        <div className="rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#161A18] px-3 py-2 shadow-sm text-xs tabular-nums">
                          <div className="font-semibold text-[#1C1917] dark:text-[#EAE6DF]">
                            {s.name}
                          </div>
                          <div className="text-[#666058] dark:text-[#9D978E]">
                            {s.value.toLocaleString('vi-VN')} lượt ({s.pct}%) · {s.uniqueCount} mục
                          </div>
                        </div>
                      );
                    }}
                  />
                </PieChart>
              </ResponsiveContainer>
              <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
                <span className="font-display text-2xl font-semibold text-[#1C1917] dark:text-[#EAE6DF] tabular-nums leading-none">
                  {distributionData.total.toLocaleString('vi-VN')}
                </span>
                <span className="text-[11px] text-[#666058] dark:text-[#9D978E] mt-1">
                  tổng lượt quét
                </span>
              </div>
            </div>

            <div className="divide-y divide-[#E3DDD1] dark:divide-[#232725] border-t border-[#E3DDD1] dark:border-[#232725] text-xs">
              {distributionData.slices.map((slice) => (
                <div
                  key={slice.key}
                  className="py-2 flex items-center justify-between gap-3 tabular-nums"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      aria-hidden="true"
                      className="inline-block w-2.5 h-2.5 rounded-[2px] shrink-0"
                      style={{ backgroundColor: slice.color }}
                    />
                    <span className="font-medium text-[#1C1917] dark:text-[#EAE6DF]">
                      {slice.name}
                    </span>
                    <span className="text-[11px] text-[#666058] dark:text-[#9D978E]">
                      · {slice.uniqueCount} mục
                    </span>
                  </div>
                  <div className="flex items-baseline gap-2.5 shrink-0">
                    <span className="font-mono-code font-semibold text-[#1C1917] dark:text-[#EAE6DF]">
                      {slice.value.toLocaleString('vi-VN')}
                    </span>
                    <span className="font-mono-code text-[11px] text-[#666058] dark:text-[#9D978E] w-11 text-right">
                      {slice.pct}%
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

import React, { useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BookOpen,
  Gauge,
  Loader2,
  Play,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Sliders,
} from 'lucide-react';
import type { AIConfig, AIModelSlot, AIProviderType, IndexTranslateConfig } from '../types/xianxia';
import {
  DEFAULT_INDEX_TRANSLATE_BASE_URL,
  DEFAULT_INDEX_TRANSLATE_MODEL,
  INDEX_TRANSLATE_PRESET_MODELS,
  INDEX_TRANSLATE_PRESETS,
  type IndexTranslateBenchmarkResult,
  isBilibiliPublicIndexTranslate,
  normalizeIndexTranslateConfig,
  resolveEffectiveIndexTranslateChunkChars,
  runIndexTranslateBenchmark,
} from '../services/aiClient';

interface IndexTranslateSettingsPanelProps {
  aiConfig: AIConfig;
  onChangeConfig: (updater: (prev: AIConfig) => AIConfig) => void;
  testingProvider: AIProviderType | null;
  onTestQuick: () => void;
  onSetPrimary: (provider: AIProviderType, model: string) => void;
  onSetSecondary: (provider: AIProviderType, model: string) => void;
  onStatus: (msg: string | null) => void;
  onError: (msg: string | null) => void;
}

export const IndexTranslateSettingsPanel: React.FC<IndexTranslateSettingsPanelProps> = ({
  aiConfig,
  onChangeConfig,
  testingProvider,
  onTestQuick,
  onSetPrimary,
  onSetSecondary,
  onStatus,
  onError,
}) => {
  const cfg = normalizeIndexTranslateConfig(aiConfig.indexTranslate);
  const isPublic = isBilibiliPublicIndexTranslate(cfg.baseUrl);
  const effectiveChunk = resolveEffectiveIndexTranslateChunkChars(
    cfg.baseUrl,
    cfg.chunkChars,
    cfg.unlockSafetyCap
  );
  const maxSliderChunk = isPublic && !cfg.unlockSafetyCap ? 600 : 4000;
  const maxAllowedConcurrency = isPublic && !cfg.unlockSafetyCap ? 5 : 8;

  const [benchmarking, setBenchmarking] = useState(false);
  const [benchResult, setBenchResult] = useState<IndexTranslateBenchmarkResult | null>(null);

  const patchIndex = (partial: Partial<IndexTranslateConfig>) => {
    onChangeConfig((prev) => ({
      ...prev,
      indexTranslate: {
        ...normalizeIndexTranslateConfig(prev.indexTranslate),
        ...partial,
      },
    }));
  };

  const applyPreset = (presetId: string) => {
    const preset = INDEX_TRANSLATE_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    patchIndex(preset.config);
    onError(null);
    onStatus(`Đã áp dụng preset "${preset.label}" cho Index-Translate.`);
  };

  const handleBenchmark = async () => {
    setBenchmarking(true);
    onError(null);
    onStatus(null);
    try {
      const report = await runIndexTranslateBenchmark(aiConfig);
      setBenchResult(report);
      onStatus('Đã hoàn tất đo tốc độ thực tế Index-Translate.');
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Không thể đo tốc độ Index-Translate.');
    } finally {
      setBenchmarking(false);
    }
  };

  // Estimate processing time for a typical 2,500-char Chinese chapter
  const sampleChapterChars = 2500;
  const estChunks = Math.max(1, Math.ceil(sampleChapterChars / Math.max(180, effectiveChunk)));
  const estWaves = Math.ceil(estChunks / Math.max(1, cfg.maxConcurrency ?? 3));
  const estSecPerChunkBase =
    cfg.model === 'Index-Translate-2B'
      ? Math.max(3, effectiveChunk * 0.013)
      : Math.max(6, effectiveChunk * 0.043);
  const estLow = Math.round(estWaves * estSecPerChunkBase * 0.8);
  const estHigh = Math.round(estWaves * estSecPerChunkBase * 1.35);

  const chunkZone =
    !isPublic || effectiveChunk <= 400
      ? {
          label: 'Ổn định',
          cls: 'text-emerald-700 dark:text-emerald-400 bg-emerald-500/10 border-emerald-500/30',
        }
      : effectiveChunk <= 500
      ? {
          label: 'Cận timeout giờ cao điểm',
          cls: 'text-amber-700 dark:text-amber-400 bg-amber-500/10 border-amber-500/30',
        }
      : {
          label: 'Rủi ro timeout cao',
          cls: 'text-rose-700 dark:text-rose-400 bg-rose-500/10 border-rose-500/30',
        };

  return (
    <div className="space-y-5">
      <div className="p-5 sm:p-6 rounded-xl border border-[#E5DFD3] dark:border-[#242826] bg-[#F7F4EE]/60 dark:bg-[#141715] space-y-6">
        {/* Header */}
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-[#1C1917] dark:text-[#EAE6DF]">
              Index-Translate (Bilibili · Tùy chỉnh chuyên sâu)
            </h2>
            <p className="text-xs text-[#6B655E] dark:text-[#9D978E] max-w-2xl leading-relaxed">
              Endpoint công khai miễn phí không cần API key (<code className="font-mono-code">Index-Translate-35B-A3B</code>).
              Hệ thống tự bật stream SSE, giới hạn <code className="font-mono-code">max_tokens</code> và chạy song song nhiều mảnh nhỏ theo đúng kiến trúc vLLM của Bilibili.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleBenchmark}
              disabled={benchmarking || testingProvider === 'index_translate'}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-[#2C5E4F]/40 text-[#2C5E4F] dark:text-[#6EE7B7] hover:bg-[#2C5E4F]/10 cursor-pointer disabled:opacity-50"
            >
              {benchmarking ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Gauge className="w-3.5 h-3.5" />
              )}
              <span>Đo tốc độ nhanh</span>
            </button>
            <button
              type="button"
              onClick={onTestQuick}
              disabled={testingProvider === 'index_translate' || benchmarking}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] text-[#1C1917] dark:text-[#EAE6DF] hover:bg-[#EFEAE0] dark:hover:bg-[#1E2320] cursor-pointer disabled:opacity-50"
            >
              {testingProvider === 'index_translate' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Play className="w-3.5 h-3.5" />
              )}
              <span>Thử dịch nhanh Trung → Việt</span>
            </button>
          </div>
        </div>

        {/* Benchmark Report */}
        {benchResult && (
          <div className="p-4 rounded-xl border border-[#2C5E4F]/30 bg-[#2C5E4F]/5 space-y-2.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex items-center gap-1.5 font-semibold text-[#2C5E4F] dark:text-[#6EE7B7]">
                <Activity className="w-4 h-4" />
                <span>Kết quả đo thực tế ({benchResult.model})</span>
              </div>
              <button
                type="button"
                onClick={() => applyPreset(benchResult.recommendedPresetId)}
                className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-[#2C5E4F] text-[#FBF9F5] dark:bg-[#4D8B76] dark:text-[#0D0F0E] font-medium hover:opacity-90 cursor-pointer"
              >
                <Sparkles className="w-3 h-3" />
                <span>Áp dụng gợi ý tối ưu</span>
              </button>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
              <div className="p-2.5 rounded-lg bg-[#FBF9F5] dark:bg-[#0D0F0E] border border-[#E5DFD3] dark:border-[#242826]">
                <div className="text-[#78716C] dark:text-[#9D978E]">1 mảnh ~300 chữ</div>
                <div className="font-mono-code font-semibold text-[#1C1917] dark:text-[#EAE6DF] mt-0.5">
                  {(benchResult.singleLatencyMs / 1000).toFixed(1)}s
                </div>
              </div>
              <div className="p-2.5 rounded-lg bg-[#FBF9F5] dark:bg-[#0D0F0E] border border-[#E5DFD3] dark:border-[#242826]">
                <div className="text-[#78716C] dark:text-[#9D978E]">Tốc độ ước tính</div>
                <div className="font-mono-code font-semibold text-[#1C1917] dark:text-[#EAE6DF] mt-0.5">
                  ~{benchResult.singleTokPerSec} tok/s
                </div>
              </div>
              <div className="p-2.5 rounded-lg bg-[#FBF9F5] dark:bg-[#0D0F0E] border border-[#E5DFD3] dark:border-[#242826]">
                <div className="text-[#78716C] dark:text-[#9D978E]">3 mảnh song song</div>
                <div className="font-mono-code font-semibold text-[#1C1917] dark:text-[#EAE6DF] mt-0.5">
                  {benchResult.parallelOkCount}/{benchResult.parallelTotal} · {(benchResult.parallelWallMs / 1000).toFixed(1)}s
                </div>
              </div>
              <div className="p-2.5 rounded-lg bg-[#FBF9F5] dark:bg-[#0D0F0E] border border-[#E5DFD3] dark:border-[#242826]">
                <div className="text-[#78716C] dark:text-[#9D978E]">Tăng tốc batch</div>
                <div className="font-mono-code font-semibold text-[#1C1917] dark:text-[#EAE6DF] mt-0.5">
                  {benchResult.speedupRatio}×
                </div>
              </div>
            </div>
            <p className="text-[11.5px] text-[#57524C] dark:text-[#A8A29B] leading-relaxed">
              {benchResult.summary}
            </p>
          </div>
        )}

        {/* Section 1: One-click Presets */}
        <div className="space-y-2.5">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-[#1C1917] dark:text-[#EAE6DF]">
            <Sparkles className="w-3.5 h-3.5 text-[#2C5E4F] dark:text-[#6EE7B7]" />
            <span>1. Preset 1-chạm (khuyên dùng để không chỉnh sai)</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
            {INDEX_TRANSLATE_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => applyPreset(preset.id)}
                className="text-left p-3 rounded-xl border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E] hover:border-[#2C5E4F] dark:hover:border-[#4D8B76] hover:bg-[#2C5E4F]/5 transition-colors cursor-pointer space-y-1"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#1C1917] dark:text-[#EAE6DF]">
                    {preset.label}
                  </span>
                  <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-[#2C5E4F]/10 text-[#2C5E4F] dark:text-[#6EE7B7]">
                    {preset.badge}
                  </span>
                </div>
                <p className="text-[11px] leading-snug text-[#6B655E] dark:text-[#9D978E]">
                  {preset.description}
                </p>
              </button>
            ))}
          </div>
        </div>

        {/* Core Endpoint & Model */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 pt-1 border-t border-[#E5DFD3] dark:border-[#242826]">
          <div className="lg:col-span-5">
            <label className="block text-xs font-medium text-[#57524C] dark:text-[#A8A29B] mb-1">
              Base URL (bắt buộc HTTPS)
            </label>
            <input
              type="url"
              value={cfg.baseUrl}
              onChange={(e) => patchIndex({ baseUrl: e.target.value })}
              placeholder={DEFAULT_INDEX_TRANSLATE_BASE_URL}
              className="w-full px-3 py-2 text-xs font-mono-code rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E] text-[#1C1917] dark:text-[#EAE6DF]"
            />
          </div>

          <div className="lg:col-span-4">
            <label className="block text-xs font-medium text-[#57524C] dark:text-[#A8A29B] mb-1">
              Tên Model
            </label>
            <div className="flex gap-2">
              <select
                value={
                  INDEX_TRANSLATE_PRESET_MODELS.some((m) => m.id === cfg.model)
                    ? cfg.model
                    : '__custom__'
                }
                onChange={(e) => {
                  if (e.target.value !== '__custom__') patchIndex({ model: e.target.value });
                }}
                className="w-36 px-2 py-2 text-xs font-mono-code rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E] text-[#1C1917] dark:text-[#EAE6DF]"
              >
                {INDEX_TRANSLATE_PRESET_MODELS.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.id.replace('Index-Translate-', '')}
                  </option>
                ))}
                <option value="__custom__">Tùy chỉnh</option>
              </select>
              <input
                type="text"
                value={cfg.model}
                onChange={(e) => patchIndex({ model: e.target.value })}
                placeholder={DEFAULT_INDEX_TRANSLATE_MODEL}
                className="flex-1 min-w-0 px-3 py-2 text-xs font-mono-code rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E] text-[#1C1917] dark:text-[#EAE6DF]"
              />
            </div>
          </div>

          <div className="lg:col-span-3">
            <label className="block text-xs font-medium text-[#57524C] dark:text-[#A8A29B] mb-1">
              API Key (chỉ khi tự host)
            </label>
            <input
              type="password"
              autoComplete="off"
              value={cfg.apiKey}
              onChange={(e) => patchIndex({ apiKey: e.target.value })}
              placeholder="Bỏ trống với Bilibili"
              className="w-full px-3 py-2 text-xs font-mono-code rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E] text-[#1C1917] dark:text-[#EAE6DF]"
            />
          </div>
        </div>

        {/* Section 2: Hanzi Limit & Quality */}
        <div className="space-y-4 pt-4 border-t border-[#E5DFD3] dark:border-[#242826]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-[#1C1917] dark:text-[#EAE6DF]">
              <Sliders className="w-3.5 h-3.5 text-[#2C5E4F] dark:text-[#6EE7B7]" />
              <span>2. Giới hạn Hán tự & chất lượng bản dịch</span>
            </div>
            <span className={`text-[11px] font-medium px-2 py-0.5 rounded border ${chunkZone.cls}`}>
              Đang áp dụng: {effectiveChunk} chữ Hán/mảnh · {chunkZone.label}
            </span>
          </div>

          {/* Chunk Size Slider + Safety Toggle */}
          <div className="p-4 rounded-xl bg-[#FBF9F5] dark:bg-[#0D0F0E] border border-[#E5DFD3] dark:border-[#242826] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-xs font-medium text-[#1C1917] dark:text-[#EAE6DF]">
                Giới hạn ký tự Hán / mảnh (<span className="font-mono-code">{cfg.chunkChars}</span>)
              </label>
              {isPublic && (
                <label className="inline-flex items-center gap-2 text-[11px] text-[#57524C] dark:text-[#A8A29B] cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={Boolean(cfg.unlockSafetyCap)}
                    onChange={(e) => patchIndex({ unlockSafetyCap: e.target.checked })}
                    className="accent-[#2C5E4F]"
                  />
                  <span>Mở khóa trần an toàn 450 chữ</span>
                </label>
              )}
            </div>

            <div className="flex items-center gap-3">
              <input
                type="range"
                min={180}
                max={maxSliderChunk}
                step={10}
                value={Math.min(maxSliderChunk, cfg.chunkChars)}
                onChange={(e) => patchIndex({ chunkChars: Number(e.target.value) })}
                className="flex-1 accent-[#2C5E4F] cursor-pointer"
              />
              <input
                type="number"
                min={180}
                max={6000}
                step={10}
                value={cfg.chunkChars}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  if (Number.isFinite(v)) {
                    patchIndex({ chunkChars: Math.min(6000, Math.max(180, Math.round(v))) });
                  }
                }}
                className="w-20 px-2 py-1 text-xs font-mono-code rounded border border-[#D6CFC2] dark:border-[#2B302E] bg-[#F7F4EE] dark:bg-[#141715] text-[#1C1917] dark:text-[#EAE6DF]"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#6B655E] dark:text-[#9D978E]">
              <span>
                🟢 280–400 ổn định · 🟡 400–500 cận timeout · 🔴 &gt;500 dễ lỗi trên Bilibili public
              </span>
              <span className="font-mono-code text-[#1C1917] dark:text-[#EAE6DF]">
                Chương 2.500 chữ → ~{estChunks} mảnh · ~{estWaves} đợt · ước tính {estLow}–{estHigh}s
              </span>
            </div>

            {isPublic && cfg.unlockSafetyCap && cfg.chunkChars > 500 && (
              <div className="flex items-start gap-2 text-[11px] text-amber-800 dark:text-amber-300 bg-amber-500/10 border border-amber-500/25 rounded-lg p-2.5">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span>
                  Bạn đang đặt {cfg.chunkChars} chữ Hán/mảnh trên endpoint công khai Bilibili. Model{' '}
                  <code className="font-mono-code">35B-A3B</code> thường vượt 40s ở mảnh &gt;600 chữ và model{' '}
                  <code className="font-mono-code">2B</code> có thể lặp chữ ở mảnh &gt;500 chữ.
                </span>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
            <div className="space-y-1">
              <label className="block text-xs font-medium text-[#57524C] dark:text-[#A8A29B]">
                Hán tự sót tối đa / chương ({cfg.maxLeftoverHanzi ?? 0})
              </label>
              <input
                type="number"
                min={0}
                max={50}
                step={1}
                value={cfg.maxLeftoverHanzi ?? 0}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  if (Number.isFinite(v)) {
                    patchIndex({ maxLeftoverHanzi: Math.min(50, Math.max(0, Math.round(v))) });
                  }
                }}
                className="w-full px-3 py-2 text-xs font-mono-code rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E] text-[#1C1917] dark:text-[#EAE6DF]"
              />
              <p className="text-[10.5px] text-[#78716C] dark:text-[#9D978E]">
                Đặt <strong>0</strong> = yêu cầu sạch tuyệt đối; vượt ngưỡng sẽ tự sửa lại phần sót.
              </p>
            </div>

            <div className="space-y-1">
              <label className="block text-xs font-medium text-[#57524C] dark:text-[#A8A29B]">
                Ngữ cảnh nối mảnh ({cfg.contextChars ?? 320} ký tự)
              </label>
              <input
                type="number"
                min={0}
                max={800}
                step={40}
                value={cfg.contextChars ?? 320}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  if (Number.isFinite(v)) {
                    patchIndex({ contextChars: Math.min(800, Math.max(0, Math.round(v))) });
                  }
                }}
                className="w-full px-3 py-2 text-xs font-mono-code rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E] text-[#1C1917] dark:text-[#EAE6DF]"
              />
              <p className="text-[10.5px] text-[#78716C] dark:text-[#9D978E]">
                0 = nhanh nhất · 320 = khuyên dùng · 600 = nối xưng hô chặt hơn.
              </p>
            </div>

            <div className="space-y-1">
              <label className="block text-xs font-medium text-[#57524C] dark:text-[#A8A29B]">
                Định dạng Prompt
              </label>
              <select
                value={cfg.promptFormat || 'standard'}
                onChange={(e) =>
                  patchIndex({
                    promptFormat: e.target.value === 'inst_trans' ? 'inst_trans' : 'standard',
                  })
                }
                className="w-full px-3 py-2 text-xs rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E] text-[#1C1917] dark:text-[#EAE6DF]"
              >
                <option value="standard">Chuẩn tiếng Việt (Vân Mặc Các)</option>
                <option value="inst_trans">instTrans gốc Bilibili (【源文 / 约束要求】)</option>
              </select>
              <p className="text-[10.5px] text-[#78716C] dark:text-[#9D978E]">
                <code className="font-mono-code">instTrans</code> bám từ điển cứng & giảm sót Hán tự tốt.
              </p>
            </div>
          </div>
        </div>

        {/* Section 3: Concurrency & Timeout */}
        <div className="space-y-3.5 pt-4 border-t border-[#E5DFD3] dark:border-[#242826]">
          <div className="text-xs font-semibold text-[#1C1917] dark:text-[#EAE6DF]">
            3. Hiệu suất song song & chống timeout
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
            <div className="space-y-1">
              <label className="block text-xs font-medium text-[#57524C] dark:text-[#A8A29B]">
                Số luồng song song ({cfg.maxConcurrency ?? 3})
              </label>
              <input
                type="number"
                min={1}
                max={maxAllowedConcurrency}
                step={1}
                value={Math.min(maxAllowedConcurrency, cfg.maxConcurrency ?? 3)}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  if (Number.isFinite(v)) {
                    patchIndex({
                      maxConcurrency: Math.min(maxAllowedConcurrency, Math.max(1, Math.round(v))),
                    });
                  }
                }}
                className="w-full px-3 py-2 text-xs font-mono-code rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E] text-[#1C1917] dark:text-[#EAE6DF]"
              />
              <p className="text-[10.5px] text-[#78716C] dark:text-[#9D978E]">
                Khuyên dùng <strong>3 luồng</strong> trên Bilibili public.
              </p>
            </div>

            <div className="space-y-1">
              <label className="block text-xs font-medium text-[#57524C] dark:text-[#A8A29B]">
                Timeout mỗi mảnh ({cfg.timeoutSec ?? 38}s)
              </label>
              <input
                type="number"
                min={15}
                max={55}
                step={1}
                value={cfg.timeoutSec ?? 38}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  if (Number.isFinite(v)) {
                    patchIndex({ timeoutSec: Math.min(55, Math.max(15, Math.round(v))) });
                  }
                }}
                className="w-full px-3 py-2 text-xs font-mono-code rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E] text-[#1C1917] dark:text-[#EAE6DF]"
              />
              <p className="text-[10.5px] text-[#78716C] dark:text-[#9D978E]">
                Nên giữ <strong>≤45s</strong> để nằm dưới trần 60s của Vercel.
              </p>
            </div>

            <div className="space-y-1">
              <label className="block text-xs font-medium text-[#57524C] dark:text-[#A8A29B]">
                Cấp tự chia đôi khi timeout
              </label>
              <select
                value={cfg.maxSplitDepth ?? 1}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  patchIndex({ maxSplitDepth: v === 0 ? 0 : v === 2 ? 2 : 1 });
                }}
                className="w-full px-3 py-2 text-xs rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E] text-[#1C1917] dark:text-[#EAE6DF]"
              >
                <option value={0}>0 — Bỏ qua / chuyển dự phòng ngay</option>
                <option value={1}>1 — Chia tối đa 2 mảnh con (Khuyên dùng)</option>
                <option value={2}>2 — Chia tối đa 4 mảnh con (Chậm hơn)</option>
              </select>
            </div>

            <div className="space-y-1">
              <label className="block text-xs font-medium text-[#57524C] dark:text-[#A8A29B]">
                Hệ số max_tokens ({(cfg.maxTokensFactor ?? 1.8).toFixed(2)}×)
              </label>
              <input
                type="number"
                min={1.2}
                max={3.0}
                step={0.1}
                value={cfg.maxTokensFactor ?? 1.8}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  if (Number.isFinite(v)) {
                    patchIndex({ maxTokensFactor: Math.min(3.0, Math.max(1.2, v)) });
                  }
                }}
                className="w-full px-3 py-2 text-xs font-mono-code rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E] text-[#1C1917] dark:text-[#EAE6DF]"
              />
              <p className="text-[10.5px] text-[#78716C] dark:text-[#9D978E]">
                Chặn lặp vô hạn (trần cứng 4.096 tokens).
              </p>
            </div>
          </div>

          <label className="inline-flex items-center gap-2 text-xs text-[#57524C] dark:text-[#A8A29B] cursor-pointer select-none">
            <input
              type="checkbox"
              checked={cfg.adaptiveThrottle !== false}
              onChange={(e) => patchIndex({ adaptiveThrottle: e.target.checked })}
              className="accent-[#2C5E4F]"
            />
            <span>Tự hạ luồng thông minh (AIMD) khi gặp lỗi 429 / 504 / timeout — khuyên bật</span>
          </label>
        </div>

        {/* Section 4: Decoding Parameters */}
        <div className="space-y-3.5 pt-4 border-t border-[#E5DFD3] dark:border-[#242826]">
          <div className="text-xs font-semibold text-[#1C1917] dark:text-[#EAE6DF]">
            4. Tham số sinh chữ nâng cao (vLLM / Qwen)
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
            <div className="space-y-1">
              <label className="block text-xs font-medium text-[#57524C] dark:text-[#A8A29B]">
                Temperature ({cfg.temperature.toFixed(2)})
              </label>
              <input
                type="number"
                min={0}
                max={1.2}
                step={0.05}
                value={cfg.temperature}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  if (Number.isFinite(v)) {
                    patchIndex({ temperature: Math.min(1.2, Math.max(0, v)) });
                  }
                }}
                className="w-full px-3 py-2 text-xs font-mono-code rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E] text-[#1C1917] dark:text-[#EAE6DF]"
              />
              <p className="text-[10.5px] text-[#78716C] dark:text-[#9D978E]">
                0.15–0.25 chính xác · 0.30–0.40 mềm văn phong.
              </p>
            </div>

            <div className="space-y-1">
              <label className="block text-xs font-medium text-[#57524C] dark:text-[#A8A29B]">
                top_p ({(cfg.topP ?? 0.9).toFixed(2)})
              </label>
              <input
                type="number"
                min={0.5}
                max={1.0}
                step={0.02}
                value={cfg.topP ?? 0.9}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  if (Number.isFinite(v)) {
                    patchIndex({ topP: Math.min(1.0, Math.max(0.5, v)) });
                  }
                }}
                className="w-full px-3 py-2 text-xs font-mono-code rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E] text-[#1C1917] dark:text-[#EAE6DF]"
              />
              <p className="text-[10.5px] text-[#78716C] dark:text-[#9D978E]">
                Khuyên dùng <strong>0.88–0.92</strong>.
              </p>
            </div>

            <div className="space-y-1">
              <label className="block text-xs font-medium text-[#57524C] dark:text-[#A8A29B]">
                repetition_penalty ({(cfg.repetitionPenalty ?? 1.05).toFixed(2)})
              </label>
              <input
                type="number"
                min={1.0}
                max={1.3}
                step={0.01}
                value={cfg.repetitionPenalty ?? 1.05}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  if (Number.isFinite(v)) {
                    patchIndex({ repetitionPenalty: Math.min(1.3, Math.max(1.0, v)) });
                  }
                }}
                className="w-full px-3 py-2 text-xs font-mono-code rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E] text-[#1C1917] dark:text-[#EAE6DF]"
              />
              <p className="text-[10.5px] text-[#78716C] dark:text-[#9D978E]">
                1.05–1.08 giúp chặn lặp chữ trên model 2B.
              </p>
            </div>
          </div>

          <label className="inline-flex items-center gap-2 text-xs text-[#57524C] dark:text-[#A8A29B] cursor-pointer select-none">
            <input
              type="checkbox"
              checked={cfg.disableThinking !== false}
              onChange={(e) => patchIndex({ disableThinking: e.target.checked })}
              className="accent-[#2C5E4F]"
            />
            <span>
              Tắt chế độ suy nghĩ (<code className="font-mono-code">enable_thinking: false</code>) — khuyên bật để dịch nhanh và không tốn token
            </span>
          </label>
        </div>

        {/* Actions */}
        <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-[#E5DFD3] dark:border-[#242826]">
          <button
            type="button"
            onClick={() => onSetPrimary('index_translate', cfg.model)}
            className="px-3 py-2 text-xs font-medium rounded-lg border border-[#2C5E4F] text-[#2C5E4F] dark:border-[#4D8B76] dark:text-[#6EE7B7] hover:bg-[#2C5E4F]/10 cursor-pointer"
          >
            Đặt làm Model Chính
          </button>
          <button
            type="button"
            onClick={() => onSetSecondary('index_translate', cfg.model)}
            className="px-3 py-2 text-xs font-medium rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] text-[#57524C] dark:text-[#A8A29B] hover:bg-[#EFEAE0] dark:hover:bg-[#1E2320] cursor-pointer"
          >
            Đặt làm Model Phụ
          </button>
          <button
            type="button"
            onClick={() => applyPreset('balanced')}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] text-[#57524C] dark:text-[#A8A29B] hover:bg-[#EFEAE0] dark:hover:bg-[#1E2320] cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Khôi phục chuẩn Bilibili</span>
          </button>
        </div>
      </div>

      {/* Section 5: Built-in Usage Guide */}
      <div className="p-5 rounded-xl border border-[#2C5E4F]/25 bg-[#2C5E4F]/[0.03] space-y-3 text-xs leading-relaxed text-[#57524C] dark:text-[#A8A29B]">
        <div className="flex items-center gap-2 font-semibold text-[#1C1917] dark:text-[#EAE6DF]">
          <BookOpen className="w-4 h-4 text-[#2C5E4F] dark:text-[#6EE7B7]" />
          <span>Hướng dẫn sử dụng nhanh & mẹo chạy mượt</span>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-[11.5px]">
          <div className="space-y-1.5">
            <p className="font-semibold text-[#1C1917] dark:text-[#EAE6DF] inline-flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-[#2C5E4F] dark:text-[#6EE7B7]" />
              Cách dịch nhanh & không bao giờ treo
            </p>
            <ul className="list-disc pl-4 space-y-1">
              <li>
                <strong>Đừng tăng mảnh lên 1.000 chữ</strong> trên Bilibili public — dùng <strong>300–400 chữ/mảnh</strong> và <strong>song song 3 luồng</strong> sẽ nhanh hơn gấp ~3×.
              </li>
              <li>
                Trước khi dịch loạt lớn, bấm <strong>“Đo tốc độ nhanh”</strong> để biết giờ đó server thoáng hay nghẽn và áp dụng preset gợi ý.
              </li>
              <li>
                Luôn đặt thêm <strong>Gemini</strong> làm <strong>Model Phụ</strong> để tự đỡ khi Bilibili quá tải tạm thời.
              </li>
            </ul>
          </div>
          <div className="space-y-1.5">
            <p className="font-semibold text-[#1C1917] dark:text-[#EAE6DF]">
              Mẹo chỉnh Hán tự & chất lượng dịch
            </p>
            <ul className="list-disc pl-4 space-y-1">
              <li>
                Nếu hay sót chữ Hán hoặc lệch thuật ngữ, chuyển <strong>Định dạng Prompt</strong> sang <strong>instTrans gốc Bilibili</strong> và để <strong>Hán tự sót tối đa = 0</strong>.
              </li>
              <li>
                Nếu dùng <strong>Index-Translate-2B</strong> để cày nhanh, giữ mảnh <strong>≤350 chữ</strong> và bật <strong>repetition_penalty = 1.08</strong> để chặn lặp từ.
              </li>
              <li>
                Khi tự host bằng vLLM/SGLang riêng, đổi Base URL HTTPS rồi chọn preset <strong>“Tự host GPU”</strong> để mở khóa 1.800 chữ/mảnh & 6 luồng.
              </li>
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
};

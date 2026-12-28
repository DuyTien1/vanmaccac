import React, { useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  KeyRound,
  Loader2,
  Play,
  Plus,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import type { AIConfig, FreeOpenAIPresetId, GeminiKeyItem } from '../types/xianxia';
import { maskKeyString, parseBulkApiKeys } from '../utils/hanziScanner';
import {
  FREE_OPENAI_PRESETS,
  getFreeOpenAIPreset,
  switchFreeOpenAIPreset,
} from '../utils/freeOpenAIPresets';

interface FreeOpenAISettingsPanelProps {
  aiConfig: AIConfig;
  testingProvider: boolean;
  onChangeConfig: (updater: (prev: AIConfig) => AIConfig) => void;
  onTest: () => void;
  onSetPrimary: (model: string) => void;
  onSetSecondary: (model: string) => void;
  onStatus: (msg: string | null) => void;
  onError: (msg: string | null) => void;
}

export const FreeOpenAISettingsPanel: React.FC<FreeOpenAISettingsPanelProps> = ({
  aiConfig,
  testingProvider,
  onChangeConfig,
  onTest,
  onSetPrimary,
  onSetSecondary,
  onStatus,
  onError,
}) => {
  const [bulkKeysText, setBulkKeysText] = useState('');
  const freeCfg = aiConfig.freeOpenAI;
  const activePreset = getFreeOpenAIPreset(freeCfg?.presetId);
  const currentKeys = freeCfg?.apiKeys || [];
  const [guideOpenMap, setGuideOpenMap] = useState<Partial<Record<FreeOpenAIPresetId, boolean>>>({});
  const isGuideOpen =
    guideOpenMap[activePreset.id] !== undefined
      ? Boolean(guideOpenMap[activePreset.id])
      : currentKeys.length === 0;

  const toggleGuide = () => {
    setGuideOpenMap((prev) => ({
      ...prev,
      [activePreset.id]: !isGuideOpen,
    }));
  };

  const handleApplyAltEndpoint = (url: string, label: string) => {
    onChangeConfig((prev) => ({
      ...prev,
      freeOpenAI: {
        ...prev.freeOpenAI,
        baseUrl: url,
      },
    }));
    onError(null);
    onStatus(`Đã đổi Base URL sang ${label}: ${url}`);
  };

  const handleApplyModelTip = (modelId: string) => {
    onChangeConfig((prev) => ({
      ...prev,
      freeOpenAI: {
        ...prev.freeOpenAI,
        model: modelId,
      },
    }));
    onError(null);
    onStatus(`Đã chọn model ${modelId} cho ${activePreset.shortName}.`);
  };

  const handleSelectPreset = (nextId: FreeOpenAIPresetId) => {
    onChangeConfig((prev) => ({
      ...prev,
      freeOpenAI: switchFreeOpenAIPreset(prev.freeOpenAI, nextId),
    }));
    onError(null);
    const meta = getFreeOpenAIPreset(nextId);
    onStatus(`Đã chuyển sang preset ${meta.name}. Cấu hình & key của từng nền tảng được giữ riêng.`);
  };

  const handleAddKeys = () => {
    const parsed = parseBulkApiKeys(bulkKeysText);
    if (parsed.length === 0) {
      onError('Vui lòng dán ít nhất 1 API key hợp lệ (mỗi dòng hoặc cách nhau bằng dấu phẩy).');
      return;
    }

    onChangeConfig((prev) => {
      const existing = prev.freeOpenAI.apiKeys || [];
      const seen = new Set(existing.map((k) => (k.key || '').trim()).filter(Boolean));
      const added: GeminiKeyItem[] = [];
      for (const rawKey of parsed) {
        const clean = rawKey.trim();
        if (!clean || seen.has(clean)) continue;
        seen.add(clean);
        added.push({
          id: `fo-${prev.freeOpenAI.presetId}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          key: clean,
          masked: maskKeyString(clean),
          status: existing.length === 0 && added.length === 0 ? 'active' : 'ready',
          usageCount: 0,
          createdAt: Date.now(),
          source: 'local',
        });
      }
      return {
        ...prev,
        freeOpenAI: {
          ...prev.freeOpenAI,
          apiKeys: [...existing, ...added],
        },
      };
    });

    setBulkKeysText('');
    onError(null);
    onStatus(`Đã thêm API key mới cho ${activePreset.shortName} (lưu cục bộ trên trình duyệt).`);
  };

  const handleRemoveKey = (id: string) => {
    onChangeConfig((prev) => ({
      ...prev,
      freeOpenAI: {
        ...prev.freeOpenAI,
        apiKeys: (prev.freeOpenAI.apiKeys || []).filter((k) => k.id !== id),
      },
    }));
  };

  const handleResetKeyStatuses = () => {
    onChangeConfig((prev) => ({
      ...prev,
      freeOpenAI: {
        ...prev.freeOpenAI,
        apiKeys: (prev.freeOpenAI.apiKeys || []).map((k, i) => ({
          ...k,
          status: i === 0 ? 'active' : 'ready',
          lastError: undefined,
        })),
      },
    }));
    onError(null);
    onStatus(`Đã đặt lại trạng thái sẵn sàng cho toàn bộ key ${activePreset.shortName}.`);
  };

  const handleResetPresetDefaults = () => {
    onChangeConfig((prev) => ({
      ...prev,
      freeOpenAI: {
        ...prev.freeOpenAI,
        baseUrl: activePreset.baseUrl,
        model: activePreset.defaultModel,
        temperature: activePreset.recommendedTemperature,
        chunkChars: activePreset.recommendedChunkChars,
      },
    }));
    onError(null);
    onStatus(`Đã khôi phục URL, model và thông số mặc định cho ${activePreset.name}.`);
  };

  const healthyCount = currentKeys.filter(
    (k) => k.status === 'active' || k.status === 'ready'
  ).length;

  return (
    <div className="space-y-6">
      <div className="p-6 rounded-xl border border-[#E5DFD3] dark:border-[#242826] bg-[#F7F4EE]/60 dark:bg-[#141715] space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-[#1C1917] dark:text-[#EAE6DF]">
              Kho API Miễn Phí (Chuẩn OpenAI Chat Completions)
            </h2>
            <p className="text-xs text-[#6B655E] dark:text-[#9D978E] max-w-2xl leading-relaxed">
              Tích hợp sẵn 6 nền tảng có hạn mức miễn phí tương tự Bilibili Index-Translate (xoay vòng nhiều key,
              tự nghỉ ngắn khi gặp <code className="font-mono-code">429</code>, đổi qua lại vẫn giữ nguyên key của từng nơi).
            </p>
          </div>
          <button
            type="button"
            onClick={onTest}
            disabled={testingProvider}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] text-[#1C1917] dark:text-[#EAE6DF] hover:bg-[#EFEAE0] dark:hover:bg-[#1E2320] cursor-pointer disabled:opacity-50"
          >
            {testingProvider ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Play className="w-3.5 h-3.5" />
            )}
            <span>Thử dịch nhanh Trung → Việt</span>
          </button>
        </div>

        {/* Auto-failover toggle across configured free presets */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-lg border border-[#E5DFD3] dark:border-[#242826] bg-[#FBF9F5] dark:bg-[#0D0F0E] text-xs">
          <label className="inline-flex items-center gap-2 cursor-pointer select-none text-[#1C1917] dark:text-[#EAE6DF]">
            <input
              type="checkbox"
              checked={freeCfg.autoRotatePresets !== false}
              onChange={(e) =>
                onChangeConfig((prev) => ({
                  ...prev,
                  freeOpenAI: {
                    ...prev.freeOpenAI,
                    autoRotatePresets: e.target.checked,
                  },
                }))
              }
              className="accent-[#2C5E4F] w-3.5 h-3.5"
            />
            <span className="font-medium">
              Tự động xoay sang API miễn phí khác khi gặp lỗi / 429 / 504
            </span>
          </label>
          <span className="text-[11px] text-[#6B655E] dark:text-[#9D978E] tabular-nums">
            {(() => {
              const readyProviders = FREE_OPENAI_PRESETS.filter((p) => {
                const keys =
                  p.id === freeCfg.presetId
                    ? currentKeys
                    : freeCfg.profiles?.[p.id]?.apiKeys || [];
                return keys.some((k) => k && k.key?.trim() && k.status !== 'invalid');
              }).length;
              return readyProviders > 1
                ? `${readyProviders} nền tảng có key — sẵn sàng xoay dự phòng`
                : readyProviders === 1
                ? '1 nền tảng có key — thêm key ở preset khác để xoay dự phòng'
                : 'Chưa có key ở nền tảng nào';
            })()}
          </span>
        </div>

        {/* Preset cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
          {FREE_OPENAI_PRESETS.map((preset) => {
            const isSelected = activePreset.id === preset.id;
            const presetKeyCount =
              preset.id === freeCfg.presetId
                ? currentKeys.length
                : (freeCfg.profiles?.[preset.id]?.apiKeys || []).length;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => handleSelectPreset(preset.id)}
                className={`text-left p-3 rounded-lg border transition-colors cursor-pointer space-y-1 ${
                  isSelected
                    ? 'border-[#2C5E4F] bg-[#2C5E4F]/8 dark:border-[#4D8B76] dark:bg-[#2C5E4F]/15'
                    : 'border-[#E5DFD3] dark:border-[#242826] bg-[#FBF9F5] dark:bg-[#0D0F0E] hover:border-[#CFC6B8] dark:hover:border-[#343A37]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#1C1917] dark:text-[#EAE6DF] truncate">
                    {preset.shortName}
                  </span>
                  {isSelected && (
                    <CheckCircle2 className="w-3.5 h-3.5 text-[#2C5E4F] dark:text-[#6EE7B7] shrink-0" />
                  )}
                </div>
                <div className="text-[10.5px] text-[#6B655E] dark:text-[#9D978E] truncate">
                  {preset.badge}
                  {presetKeyCount > 0 ? ` · ${presetKeyCount} key` : ''}
                </div>
              </button>
            );
          })}
        </div>

        {/* Active preset guidance + collapsible detailed guide */}
        <div className="rounded-lg border border-[#2C5E4F]/25 bg-[#2C5E4F]/5 overflow-hidden">
          <div className="p-3.5 text-xs leading-relaxed text-[#57524C] dark:text-[#A8A29B] flex flex-wrap items-center justify-between gap-3">
            <div className="max-w-2xl space-y-0.5">
              <div>
                <strong className="text-[#1C1917] dark:text-[#EAE6DF]">{activePreset.name}:</strong>{' '}
                {activePreset.note}
              </div>
              <div className="text-[11px] text-[#6B655E] dark:text-[#9D978E]">
                Hạn mức: {activePreset.guide.quotaHint}
                {activePreset.guide.keyPrefix && (
                  <>
                    {' · '}Định dạng key:{' '}
                    <code className="font-mono-code text-[#1C1917] dark:text-[#EAE6DF]">
                      {activePreset.guide.keyPrefix}
                    </code>
                  </>
                )}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {activePreset.signupUrl && (
                <a
                  href={activePreset.signupUrl}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#2C5E4F]/35 bg-[#FBF9F5] dark:bg-[#0D0F0E] text-xs font-medium text-[#2C5E4F] dark:text-[#6EE7B7] hover:bg-[#2C5E4F]/10"
                >
                  <span>Mở trang lấy key</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              )}
              <button
                type="button"
                onClick={toggleGuide}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E] text-xs font-medium text-[#1C1917] dark:text-[#EAE6DF] hover:bg-[#EFEAE0] dark:hover:bg-[#1E2320] cursor-pointer"
              >
                <BookOpen className="w-3.5 h-3.5 text-[#2C5E4F] dark:text-[#6EE7B7]" />
                <span>{isGuideOpen ? 'Ẩn hướng dẫn' : 'Hướng dẫn lấy API'}</span>
                {isGuideOpen ? (
                  <ChevronUp className="w-3.5 h-3.5" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5" />
                )}
              </button>
            </div>
          </div>

          {isGuideOpen && (
            <div className="px-4 py-3.5 border-t border-[#2C5E4F]/20 bg-[#FBF9F5]/90 dark:bg-[#0D0F0E]/80 space-y-4 text-xs text-[#57524C] dark:text-[#A8A29B]">
              {/* Region / Endpoint quick switch (SiliconFlow .cn vs .com, Z.ai vs BigModel) */}
              {activePreset.guide.altEndpoints && activePreset.guide.altEndpoints.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[11px] font-semibold text-[#1C1917] dark:text-[#EAE6DF]">
                    Chọn đúng cổng API (1 chạm đổi Base URL):
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {activePreset.guide.altEndpoints.map((ep) => {
                      const isCurrent =
                        (freeCfg.baseUrl || '').replace(/\/+$/, '') === ep.url.replace(/\/+$/, '');
                      return (
                        <button
                          key={ep.url}
                          type="button"
                          onClick={() => handleApplyAltEndpoint(ep.url, ep.label)}
                          className={`text-left p-2.5 rounded-lg border transition-colors cursor-pointer ${
                            isCurrent
                              ? 'border-[#2C5E4F] bg-[#2C5E4F]/10 dark:border-[#4D8B76] dark:bg-[#2C5E4F]/20'
                              : 'border-[#D6CFC2] dark:border-[#2B302E] hover:bg-[#EFEAE0]/70 dark:hover:bg-[#171B19]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-[#1C1917] dark:text-[#EAE6DF]">
                              {ep.label}
                            </span>
                            {isCurrent && (
                              <span className="text-[10px] font-semibold text-[#2C5E4F] dark:text-[#6EE7B7]">
                                Đang chọn
                              </span>
                            )}
                          </div>
                          <div className="font-mono-code text-[10.5px] text-[#2C5E4F] dark:text-[#6EE7B7] truncate mt-0.5">
                            {ep.url}
                          </div>
                          <div className="text-[10.5px] text-[#6B655E] dark:text-[#9D978E] mt-0.5">
                            {ep.hint}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Quick direct links */}
              {activePreset.guide.quickLinks && activePreset.guide.quickLinks.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {activePreset.guide.quickLinks.map((lnk) => (
                    <a
                      key={lnk.url}
                      href={lnk.url}
                      target="_blank"
                      rel="noreferrer noopener"
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-[#F7F4EE] dark:bg-[#141715] hover:border-[#2C5E4F] text-[11px] text-[#1C1917] dark:text-[#EAE6DF]"
                    >
                      <span className="font-medium">{lnk.label}</span>
                      {lnk.note && (
                        <span className="text-[#6B655E] dark:text-[#9D978E]">({lnk.note})</span>
                      )}
                      <ExternalLink className="w-3 h-3 text-[#2C5E4F] dark:text-[#6EE7B7] shrink-0" />
                    </a>
                  ))}
                </div>
              )}

              {/* Step-by-step instructions */}
              <div className="space-y-1.5">
                <div className="text-[11px] font-semibold text-[#1C1917] dark:text-[#EAE6DF]">
                  Các bước lấy & cài đặt API key:
                </div>
                <ol className="space-y-1.5 pl-4 list-decimal marker:font-semibold marker:text-[#2C5E4F] dark:marker:text-[#6EE7B7]">
                  {activePreset.guide.steps.map((step, idx) => (
                    <li key={idx} className="leading-relaxed">
                      {step}
                    </li>
                  ))}
                </ol>
              </div>

              {/* Model tips with 1-click apply */}
              {activePreset.guide.modelTips && activePreset.guide.modelTips.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[11px] font-semibold text-[#1C1917] dark:text-[#EAE6DF]">
                    Gợi ý chọn model miễn phí tốt nhất (nhấp để dùng ngay):
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                    {activePreset.guide.modelTips.map((tip) => {
                      const activeModel = (freeCfg.model || '').trim() === tip.id;
                      return (
                        <button
                          key={tip.id}
                          type="button"
                          onClick={() => handleApplyModelTip(tip.id)}
                          className={`text-left p-2.5 rounded-lg border transition-colors cursor-pointer ${
                            activeModel
                              ? 'border-[#2C5E4F] bg-[#2C5E4F]/10 dark:border-[#4D8B76] dark:bg-[#2C5E4F]/20'
                              : 'border-[#E5DFD3] dark:border-[#242826] hover:bg-[#F3EFE6] dark:hover:bg-[#171B19]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <code className="font-mono-code text-[11px] font-semibold text-[#1C1917] dark:text-[#EAE6DF] truncate">
                              {tip.id}
                            </code>
                            <span className="text-[10px] font-semibold text-[#2C5E4F] dark:text-[#6EE7B7] shrink-0">
                              {activeModel ? 'Đang dùng' : 'Chọn'}
                            </span>
                          </div>
                          <p className="text-[10.5px] text-[#6B655E] dark:text-[#9D978E] mt-0.5 leading-snug">
                            {tip.desc}
                          </p>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Warnings */}
              {activePreset.guide.warnings && activePreset.guide.warnings.length > 0 && (
                <div className="p-3 rounded-lg border border-amber-500/35 bg-amber-500/8 text-[11px] text-amber-900 dark:text-amber-200 space-y-1">
                  <div className="font-semibold flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    <span>Lưu ý quan trọng:</span>
                  </div>
                  <ul className="list-disc pl-4 space-y-0.5 leading-relaxed">
                    {activePreset.guide.warnings.map((w, idx) => (
                      <li key={idx}>{w}</li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Troubleshooting */}
              {activePreset.guide.troubleshooting && activePreset.guide.troubleshooting.length > 0 && (
                <div className="space-y-1 text-[11px]">
                  <div className="font-semibold text-[#1C1917] dark:text-[#EAE6DF]">
                    Xử lý lỗi thường gặp:
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                    {activePreset.guide.troubleshooting.map((item) => (
                      <div
                        key={item.code}
                        className="p-2 rounded-lg border border-[#E5DFD3] dark:border-[#242826] bg-[#F7F4EE]/70 dark:bg-[#141715]"
                      >
                        <div className="font-mono-code font-semibold text-[#9A3412] dark:text-[#FCA5A5]">
                          HTTP {item.code}
                        </div>
                        <div className="text-[10.5px] text-[#57524C] dark:text-[#A8A29B] mt-0.5 leading-snug">
                          {item.fix}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Endpoint & Model form */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-6">
            <label className="block text-xs font-medium text-[#57524C] dark:text-[#A8A29B] mb-1">
              Base URL (bắt buộc HTTPS)
            </label>
            <input
              type="url"
              value={freeCfg.baseUrl}
              onChange={(e) =>
                onChangeConfig((prev) => ({
                  ...prev,
                  freeOpenAI: {
                    ...prev.freeOpenAI,
                    baseUrl: e.target.value,
                  },
                }))
              }
              placeholder={activePreset.baseUrl || 'https://api.example.com/v1'}
              className="w-full px-3 py-2 text-xs font-mono-code rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E] text-[#1C1917] dark:text-[#EAE6DF]"
            />
          </div>

          <div className="lg:col-span-6">
            <label className="block text-xs font-medium text-[#57524C] dark:text-[#A8A29B] mb-1">
              Tên Model
            </label>
            <div className="flex flex-col sm:flex-row gap-2">
              {activePreset.suggestedModels.length > 0 && (
                <select
                  value={
                    activePreset.suggestedModels.some((m) => m.id === freeCfg.model)
                      ? freeCfg.model
                      : '__custom__'
                  }
                  onChange={(e) => {
                    if (e.target.value === '__custom__') return;
                    onChangeConfig((prev) => ({
                      ...prev,
                      freeOpenAI: {
                        ...prev.freeOpenAI,
                        model: e.target.value,
                      },
                    }));
                  }}
                  className="sm:w-56 px-2.5 py-2 text-xs font-mono-code rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E] text-[#1C1917] dark:text-[#EAE6DF]"
                >
                  {activePreset.suggestedModels.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.id}
                    </option>
                  ))}
                  <option value="__custom__">Tùy chỉnh…</option>
                </select>
              )}
              <input
                type="text"
                value={freeCfg.model}
                onChange={(e) =>
                  onChangeConfig((prev) => ({
                    ...prev,
                    freeOpenAI: {
                      ...prev.freeOpenAI,
                      model: e.target.value,
                    },
                  }))
                }
                placeholder={activePreset.defaultModel || 'ten-model'}
                className="flex-1 px-3 py-2 text-xs font-mono-code rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E] text-[#1C1917] dark:text-[#EAE6DF]"
              />
            </div>
          </div>

          <div className="lg:col-span-3">
            <label className="block text-xs font-medium text-[#57524C] dark:text-[#A8A29B] mb-1">
              Temperature ({(freeCfg.temperature ?? 0.25).toFixed(2)})
            </label>
            <input
              type="number"
              min={0}
              max={1.5}
              step={0.05}
              value={freeCfg.temperature ?? 0.25}
              onChange={(e) => {
                const nextVal = Number(e.target.value);
                onChangeConfig((prev) => ({
                  ...prev,
                  freeOpenAI: {
                    ...prev.freeOpenAI,
                    temperature: Number.isFinite(nextVal)
                      ? Math.min(1.5, Math.max(0, nextVal))
                      : activePreset.recommendedTemperature,
                  },
                }));
              }}
              className="w-full px-3 py-2 text-xs font-mono-code rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E] text-[#1C1917] dark:text-[#EAE6DF]"
            />
          </div>

          <div className="lg:col-span-3">
            <label className="block text-xs font-medium text-[#57524C] dark:text-[#A8A29B] mb-1">
              Ký tự tối đa / mảnh
            </label>
            <input
              type="number"
              min={600}
              max={8000}
              step={200}
              value={freeCfg.chunkChars ?? 2400}
              onChange={(e) => {
                const nextVal = Number(e.target.value);
                onChangeConfig((prev) => ({
                  ...prev,
                  freeOpenAI: {
                    ...prev.freeOpenAI,
                    chunkChars: Number.isFinite(nextVal)
                      ? Math.min(8000, Math.max(600, Math.round(nextVal)))
                      : activePreset.recommendedChunkChars,
                  },
                }));
              }}
              className="w-full px-3 py-2 text-xs font-mono-code rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E] text-[#1C1917] dark:text-[#EAE6DF]"
            />
          </div>

          <div className="lg:col-span-6 flex flex-wrap items-end gap-2">
            <button
              type="button"
              onClick={() => onSetPrimary(freeCfg.model || activePreset.defaultModel)}
              className="px-3 py-2 text-xs font-medium rounded-lg border border-[#2C5E4F] text-[#2C5E4F] dark:border-[#4D8B76] dark:text-[#6EE7B7] hover:bg-[#2C5E4F]/10 cursor-pointer"
            >
              Đặt làm Model Chính
            </button>
            <button
              type="button"
              onClick={() => onSetSecondary(freeCfg.model || activePreset.defaultModel)}
              className="px-3 py-2 text-xs font-medium rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] text-[#57524C] dark:text-[#A8A29B] hover:bg-[#EFEAE0] dark:hover:bg-[#1E2320] cursor-pointer"
            >
              Đặt làm Model Phụ
            </button>
            <button
              type="button"
              onClick={handleResetPresetDefaults}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] text-[#57524C] dark:text-[#A8A29B] hover:bg-[#EFEAE0] dark:hover:bg-[#1E2320] cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Mặc định preset</span>
            </button>
          </div>
        </div>

        {/* Multi-key section */}
        <div className="pt-4 border-t border-[#E5DFD3] dark:border-[#242826] space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-[#2C5E4F] dark:text-[#6EE7B7]" />
              <h3 className="text-sm font-semibold text-[#1C1917] dark:text-[#EAE6DF]">
                Danh sách API Key — {activePreset.shortName} ({healthyCount}/{currentKeys.length} sẵn sàng)
              </h3>
            </div>
            {currentKeys.length > 0 && (
              <button
                type="button"
                onClick={handleResetKeyStatuses}
                className="text-xs text-[#2C5E4F] dark:text-[#6EE7B7] hover:underline cursor-pointer"
              >
                Đặt lại trạng thái key
              </button>
            )}
          </div>

          <div className="flex flex-col sm:flex-row gap-2">
            <textarea
              rows={2}
              value={bulkKeysText}
              onChange={(e) => setBulkKeysText(e.target.value)}
              placeholder={`Dán 1 hoặc nhiều API key ${activePreset.shortName} (mỗi dòng 1 key)...`}
              className="flex-1 px-3 py-2 text-xs font-mono-code rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E] text-[#1C1917] dark:text-[#EAE6DF]"
            />
            <button
              type="button"
              onClick={handleAddKeys}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-[#2C5E4F] text-[#FBF9F5] hover:bg-[#234B3F] cursor-pointer shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Thêm key</span>
            </button>
          </div>
          <p className="text-[10.5px] text-[#78716C] dark:text-[#9D978E]">
            Key được lưu cục bộ trên trình duyệt của bạn, chỉ gửi qua route máy chủ bảo mật khi gọi dịch và không ghi vào bảng cấu hình chung.
          </p>

          {currentKeys.length > 0 && (
            <div className="border border-[#E5DFD3] dark:border-[#242826] rounded-lg overflow-hidden bg-[#FBF9F5] dark:bg-[#0D0F0E]">
              <table className="w-full text-xs">
                <thead className="bg-[#EFEAE0]/60 dark:bg-[#1A1E1C] text-[#6B655E] dark:text-[#9D978E]">
                  <tr>
                    <th className="text-left px-3 py-2 font-medium">#</th>
                    <th className="text-left px-3 py-2 font-medium">Key (ẩn)</th>
                    <th className="text-left px-3 py-2 font-medium">Trạng thái</th>
                    <th className="text-left px-3 py-2 font-medium">Lượt dùng</th>
                    <th className="text-right px-3 py-2 font-medium">Thao tác</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5DFD3] dark:divide-[#242826]">
                  {currentKeys.map((item, idx) => (
                    <tr key={item.id}>
                      <td className="px-3 py-2 font-mono-code text-[#78716C]">{idx + 1}</td>
                      <td className="px-3 py-2 font-mono-code text-[#1C1917] dark:text-[#EAE6DF]">
                        <div>{item.masked}</div>
                        {item.lastError && (
                          <div className="text-[10.5px] text-[#9A3412] dark:text-[#FCA5A5] truncate max-w-xs">
                            {item.lastError}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2">
                        <span
                          className={`text-[11px] font-medium ${
                            item.status === 'active'
                              ? 'text-[#2C5E4F] dark:text-[#6EE7B7]'
                              : item.status === 'ready'
                              ? 'text-[#57524C] dark:text-[#A8A29B]'
                              : item.status === 'quota_exhausted'
                              ? 'text-amber-700 dark:text-amber-400'
                              : 'text-[#9A3412] dark:text-[#FCA5A5]'
                          }`}
                        >
                          {item.status === 'active'
                            ? 'Đang dùng'
                            : item.status === 'ready'
                            ? 'Sẵn sàng'
                            : item.status === 'quota_exhausted'
                            ? 'Chạm hạn mức'
                            : 'Không hợp lệ'}
                        </span>
                      </td>
                      <td className="px-3 py-2 font-mono-code text-[#57524C] dark:text-[#A8A29B]">
                        {item.usageCount || 0}
                      </td>
                      <td className="px-3 py-2 text-right">
                        <button
                          type="button"
                          onClick={() => handleRemoveKey(item.id)}
                          className="inline-flex items-center gap-1 text-[#9A3412] dark:text-[#FCA5A5] hover:underline cursor-pointer"
                          title="Xóa key"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

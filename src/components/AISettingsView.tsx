import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  FileCode2,
  KeyRound,
  Loader2,
  Play,
  RefreshCw,
  RotateCcw,
  Trash2,
  Upload,
} from 'lucide-react';
import type { AIConfig, AIModelSlot, AIProviderType, GeminiKeyItem } from '../types/xianxia';
import { maskKeyString, parseBulkApiKeys, parseCodexToml } from '../utils/hanziScanner';
import {
  DEFAULT_XINGCHI_MODELS,
  discoverXingchiModels,
  type KeyAttemptLog,
  runAICompletion,
  runSlotCompletion,
} from '../services/aiClient';

interface AISettingsViewProps {
  aiConfig: AIConfig;
  onChangeConfig: (updater: (prev: AIConfig) => AIConfig) => void;
  onKeyAttempts: (attempts: KeyAttemptLog[]) => void;
}

const GEMINI_MODELS = [
  { id: 'gemini-4-hydrogen', label: 'gemini-4-hydrogen (Nhanh & Cân bằng)' },
  { id: 'gemini-3.5-flash-lite', label: 'gemini-3.5-flash-lite (Siêu nhẹ & Tiết kiệm)' },
  { id: 'gemini-4-neon', label: 'gemini-4-neon (Văn phong sâu sắc)' },
  { id: 'gemini-4-carbon', label: 'gemini-4-carbon (Phân tích chuyên sâu)' },
];

export const AISettingsView: React.FC<AISettingsViewProps> = ({
  aiConfig,
  onChangeConfig,
  onKeyAttempts,
}) => {
  const [activeTab, setActiveTab] = useState<AIProviderType>(aiConfig.activeProvider);
  const [bulkKeysInput, setBulkKeysInput] = useState('');
  const [xingchiBulkKeysInput, setXingchiBulkKeysInput] = useState('');
  const [quickXingchiToken, setQuickXingchiToken] = useState('');
  const [tomlInput, setTomlInput] = useState('');
  const [showTomlBox, setShowTomlBox] = useState(false);
  const [customHeaderKey, setCustomHeaderKey] = useState('');
  const [customHeaderVal, setCustomHeaderVal] = useState('');

  const [discoveringXingchi, setDiscoveringXingchi] = useState(false);
  const [testingProvider, setTestingProvider] = useState<AIProviderType | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [healthInfo, setHealthInfo] = useState<{
    hasServerGeminiKey: boolean;
    hasServerXingchiKey: boolean;
  } | null>(null);

  useEffect(() => {
    fetch('/api/health')
      .then((r) => r.json())
      .then((d) => setHealthInfo(d))
      .catch(() => setHealthInfo(null));
  }, []);

  const handleImportBulkKeys = () => {
    const parsed = parseBulkApiKeys(bulkKeysInput);
    if (parsed.length === 0) {
      setErrorMsg('Không tìm thấy API Key hợp lệ nào (mỗi key tối thiểu 12 ký tự).');
      return;
    }

    onChangeConfig((prev) => {
      const existingSet = new Set(prev.geminiKeys.map((k) => k.key));
      const newItems: GeminiKeyItem[] = parsed
        .filter((k) => !existingSet.has(k))
        .map((k, idx) => ({
          id: `gk-${Date.now()}-${idx}`,
          key: k,
          masked: maskKeyString(k),
          status: prev.geminiKeys.length === 0 && idx === 0 ? 'active' : 'ready',
          usageCount: 0,
        }));

      return {
        ...prev,
        geminiKeys: [...prev.geminiKeys, ...newItems],
      };
    });

    setBulkKeysInput('');
    setErrorMsg(null);
    setStatusMsg(`Đã nhập thành công danh sách API Key vào Kho Key Gemini.`);
  };

  const handleImportXingchiKeys = (rawInput: string, clearQuick = false) => {
    const parsed = parseBulkApiKeys(rawInput);
    if (parsed.length === 0) {
      setErrorMsg('Không tìm thấy XingchiAPI Key hợp lệ nào (mỗi key tối thiểu 12 ký tự).');
      return;
    }

    let addedCount = 0;
    onChangeConfig((prev) => {
      const currentKeys = prev.xingchi.apiKeys || [];
      const existingSet = new Set(currentKeys.map((k) => k.key));
      const hasActive = currentKeys.some((k) => k.status === 'active');
      const newItems: GeminiKeyItem[] = parsed
        .filter((k) => !existingSet.has(k))
        .map((k, idx) => ({
          id: `xk-${Date.now()}-${idx}`,
          key: k,
          masked: maskKeyString(k),
          status: !hasActive && idx === 0 ? 'active' : 'ready',
          usageCount: 0,
        }));

      addedCount = newItems.length;
      const merged = [...currentKeys, ...newItems];
      const nextBearer =
        merged.find((k) => k.status === 'active')?.key ||
        merged[0]?.key ||
        prev.xingchi.bearerToken;

      return {
        ...prev,
        xingchi: {
          ...prev.xingchi,
          apiKeys: merged,
          bearerToken: nextBearer,
        },
      };
    });

    if (clearQuick) setQuickXingchiToken('');
    else setXingchiBulkKeysInput('');
    setErrorMsg(null);
    setStatusMsg(
      addedCount > 0
        ? `Đã thêm ${addedCount} key mới vào Kho Key XingchiAPI.`
        : 'Các key vừa nhập đã có sẵn trong Kho Key XingchiAPI.'
    );
  };

  const handleKeyFileUpload = (
    e: React.ChangeEvent<HTMLInputElement>,
    target: 'gemini' | 'xingchi' = 'gemini'
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const text = typeof reader.result === 'string' ? reader.result : '';
      if (target === 'xingchi') {
        setXingchiBulkKeysInput((prev) => (prev ? `${prev}\n${text}` : text));
      } else {
        setBulkKeysInput((prev) => (prev ? `${prev}\n${text}` : text));
      }
    };
    reader.readAsText(file, 'utf-8');
  };

  const [testingPipeline, setTestingPipeline] = useState(false);

  const getDefaultModelForProvider = (cfg: AIConfig, provider: AIProviderType): string => {
    if (provider === 'gemini') return cfg.geminiModel || 'gemini-4-hydrogen';
    return cfg.xingchi.model || 'gpt-6.1-sol';
  };

  const getProviderDisplayName = (provider: AIProviderType): string => {
    if (provider === 'gemini') return 'Gemini';
    return 'XingchiAPI';
  };

  const handleApplyToml = () => {
    const parsed = parseCodexToml(tomlInput);
    if (Object.keys(parsed).length === 0) {
      setErrorMsg('Không nhận diện được cấu hình TOML hợp lệ.');
      return;
    }
    onChangeConfig((prev) => {
      const nextModel = parsed.model || prev.xingchi.model || 'gpt-6.1-sol';
      const currentKeys = prev.xingchi.apiKeys || [];
      let nextApiKeys = currentKeys;
      const token = parsed.bearerToken?.trim();
      if (token) {
        const exists = currentKeys.some((k) => k.key === token);
        if (exists) {
          nextApiKeys = currentKeys.map((k) => ({
            ...k,
            status: k.key === token ? 'active' : k.status === 'active' ? 'ready' : k.status,
            lastError: k.key === token ? undefined : k.lastError,
          }));
        } else {
          nextApiKeys = [
            ...currentKeys.map((k) => ({
              ...k,
              status: k.status === 'active' ? ('ready' as const) : k.status,
            })),
            {
              id: `xk-${Date.now()}-toml`,
              key: token,
              masked: maskKeyString(token),
              status: 'active' as const,
              usageCount: 0,
            },
          ];
        }
      }

      return {
        ...prev,
        xingchi: {
          ...prev.xingchi,
          ...parsed,
          apiKeys: nextApiKeys,
          httpHeaders: parsed.httpHeaders
            ? { ...prev.xingchi.httpHeaders, ...parsed.httpHeaders }
            : prev.xingchi.httpHeaders,
        },
        primarySlot:
          prev.primarySlot.provider === 'xingchi'
            ? { provider: 'xingchi', model: nextModel }
            : prev.primarySlot,
      };
    });
    setShowTomlBox(false);
    setErrorMsg(null);
    setStatusMsg('Đã nạp cấu hình Codex TOML và đưa Token vào Kho Key XingchiAPI.');
  };

  const handleFetchXingchiModels = async () => {
    setDiscoveringXingchi(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const models = await discoverXingchiModels(aiConfig.xingchi);
      const mergedModels = Array.from(new Set([...models, ...DEFAULT_XINGCHI_MODELS]));
      onChangeConfig((prev) => ({
        ...prev,
        xingchi: {
          ...prev.xingchi,
          discoveredModels: mergedModels,
          model: prev.xingchi.model || mergedModels[0] || 'gpt-6.1-sol',
        },
      }));
      setStatusMsg(
        models.length > 0
          ? `Đã tải ${models.length} model từ máy chủ XingchiAPI (${models.join(', ')}), tổng danh sách hiện có ${mergedModels.length} model.`
          : `Không nhận thêm model mới từ máy chủ; giữ nguyên ${mergedModels.length} model mặc định (${mergedModels.join(', ')}).`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Lỗi tải danh mục model XingchiAPI.');
    } finally {
      setDiscoveringXingchi(false);
    }
  };

  const handleTestProvider = async (provider: AIProviderType) => {
    setTestingProvider(provider);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const model = getDefaultModelForProvider(aiConfig, provider);
      const res = await runSlotCompletion(
        { provider, model },
        'Dịch nhanh cụm Tiên Hiệp sau sang tiếng Việt: "剑气纵横三万里"',
        'Chỉ trả lời ngắn gọn đúng 1 câu tiếng Việt.',
        aiConfig,
        onKeyAttempts
      );
      setStatusMsg(
        `Kết nối ${getProviderDisplayName(provider)} (${res.model}) thành công: "${res.text.trim()}"`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : `Kiểm tra ${provider} thất bại.`);
    } finally {
      setTestingProvider(null);
    }
  };

  const handleTestWebsitePipeline = async () => {
    setTestingPipeline(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await runAICompletion(
        'Dịch nhanh cụm Tiên Hiệp sau sang tiếng Việt: "剑气纵横三万里"',
        'Chỉ trả lời ngắn gọn đúng 1 câu tiếng Việt.',
        aiConfig,
        onKeyAttempts
      );
      if (res.usedFallback) {
        setStatusMsg(
          `Model chính gặp lỗi (${res.fallbackReason || 'không phản hồi'}). Đã tự chuyển sang Model phụ ${getProviderDisplayName(res.provider)} (${res.model}) thành công: "${res.text.trim()}"`
        );
      } else {
        setStatusMsg(
          `Model chính ${getProviderDisplayName(res.provider)} (${res.model}) hoạt động tốt: "${res.text.trim()}"`
        );
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Thử luồng Model chính → phụ thất bại.');
    } finally {
      setTestingPipeline(false);
    }
  };

  const setAsPrimarySlot = (provider: AIProviderType, model: string) => {
    const cleanModel = model.trim() || getDefaultModelForProvider(aiConfig, provider);
    onChangeConfig((prev) => ({
      ...prev,
      activeProvider: provider,
      primarySlot: { provider, model: cleanModel },
    }));
    setErrorMsg(null);
    setStatusMsg(
      `Đã đặt ${getProviderDisplayName(provider)} (${cleanModel}) làm Model AI Chính cho toàn website.`
    );
  };

  const setAsSecondarySlot = (provider: AIProviderType, model: string) => {
    const cleanModel = model.trim() || getDefaultModelForProvider(aiConfig, provider);
    onChangeConfig((prev) => ({
      ...prev,
      autoFallback: true,
      secondarySlot: { provider, model: cleanModel },
    }));
    setErrorMsg(null);
    setStatusMsg(
      `Đã đặt ${getProviderDisplayName(provider)} (${cleanModel}) làm Model AI Phụ cho toàn website.`
    );
  };

  const renderSlotModelControl = (
    slot: AIModelSlot,
    onChangeModel: (model: string) => void
  ) => {
    if (slot.provider === 'gemini') {
      const options = GEMINI_MODELS.some((m) => m.id === slot.model)
        ? GEMINI_MODELS
        : [{ id: slot.model, label: slot.model }, ...GEMINI_MODELS];
      return (
        <select
          value={slot.model}
          onChange={(e) => onChangeModel(e.target.value)}
          className="w-full px-3 py-2 text-xs font-mono-code rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E] text-[#1C1917] dark:text-[#EAE6DF]"
        >
          {options.map((m) => (
            <option key={m.id} value={m.id}>
              {m.label}
            </option>
          ))}
        </select>
      );
    }

    const discovered = Array.from(
      new Set([...(aiConfig.xingchi.discoveredModels || []), ...DEFAULT_XINGCHI_MODELS])
    );
    return (
      <div className="space-y-1.5">
        <select
          value={discovered.includes(slot.model) ? slot.model : '__custom__'}
          onChange={(e) => {
            if (e.target.value !== '__custom__') onChangeModel(e.target.value);
          }}
          className="w-full px-3 py-2 text-xs font-mono-code rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E] text-[#1C1917] dark:text-[#EAE6DF]"
        >
          {discovered.map((m) => (
            <option key={m} value={m}>
              {m}
            </option>
          ))}
          {!discovered.includes(slot.model) && slot.model && (
            <option value="__custom__">{slot.model} (tùy chỉnh)</option>
          )}
        </select>
        <input
          type="text"
          value={slot.model}
          onChange={(e) => onChangeModel(e.target.value)}
          placeholder="Nhập tên model XingchiAPI, vd: gpt-6.1-sol hoặc gpt-6.3-astra"
          className="w-full px-3 py-1.5 text-xs font-mono-code rounded-lg border border-[#E5DFD3] dark:border-[#242826] bg-[#FBF9F5] dark:bg-[#0D0F0E] text-[#1C1917] dark:text-[#EAE6DF]"
        />
      </div>
    );
  };

  const getKeyStatusLabel = (status: GeminiKeyItem['status']) => {
    switch (status) {
      case 'active':
        return { text: 'Đang dùng', cls: 'text-[#2C5E4F] dark:text-[#6EE7B7]' };
      case 'ready':
        return { text: 'Sẵn sàng', cls: 'text-[#57524C] dark:text-[#A8A29B]' };
      case 'quota_exhausted':
        return { text: 'Hết quota', cls: 'text-[#9A3412] dark:text-[#E07A5F]' };
      case 'invalid':
        return { text: 'Không hợp lệ', cls: 'text-[#9A3412] dark:text-[#FCA5A5]' };
    }
  };

  return (
    <div className="mx-auto max-w-[1200px] px-6 py-8 space-y-8">
      <div className="editorial-rule-top pt-4 flex flex-wrap items-end justify-between gap-4 pb-5 border-b border-[#E3DDD1] dark:border-[#232725]">
        <div className="space-y-1.5">
          <div className="flex items-center gap-2 text-xs text-[#666058] dark:text-[#9D978E]">
            <span className="font-medium text-[#2C5E4F] dark:text-[#5B9A84]">Thiết Lập Thư Phòng</span>
            <span aria-hidden="true">·</span>
            <span>Dự Phòng Hai Tầng</span>
          </div>
          <h1 className="font-display text-3xl sm:text-4xl font-semibold text-[#1C1917] dark:text-[#EAE6DF]">
            Cấu Hình AI Toàn Website &amp; Kho Key
          </h1>
          <p className="text-sm text-[#666058] dark:text-[#9D978E]">
            Chọn 1 <strong>Model AI Chính</strong> và 1 <strong>Model AI Phụ</strong> từ các provider đã kết nối. Mọi tác vụ dịch truyện và sửa lỗi Hán tự sẽ chạy Model Chính trước, nếu gặp lỗi tự động gọi Model Phụ.
          </p>
        </div>

        <button
          type="button"
          onClick={handleTestWebsitePipeline}
          disabled={testingPipeline}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-[#2C5E4F] text-[#FBF9F5] hover:bg-[#234C40] disabled:opacity-50 dark:bg-[#4D8B76] dark:text-[#0D0F0E] cursor-pointer"
        >
          {testingPipeline ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <Play className="w-3.5 h-3.5" />
          )}
          <span>Thử luồng Chính → Phụ</span>
        </button>
      </div>

      {/* Global Website Primary & Secondary AI Selector */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* PRIMARY SLOT */}
        <div className="p-5 rounded-xl border-2 border-[#2C5E4F] dark:border-[#4D8B76] bg-[#2C5E4F]/[0.04] dark:bg-[#4D8B76]/[0.08] space-y-3.5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[#2C5E4F] dark:text-[#6EE7B7]">
                Ưu tiên 1 · Model Chính
              </span>
              <h2 className="text-base font-semibold text-[#1C1917] dark:text-[#EAE6DF]">
                Model AI Chính cho Website
              </h2>
            </div>
            <button
              type="button"
              onClick={() => setActiveTab(aiConfig.primarySlot.provider)}
              className="text-xs text-[#2C5E4F] dark:text-[#6EE7B7] hover:underline cursor-pointer"
            >
              Mở cấu hình →
            </button>
          </div>

          <div className="space-y-2.5">
            <div>
              <label className="block text-xs font-medium text-[#57524C] dark:text-[#A8A29B] mb-1">
                Provider
              </label>
              <select
                value={aiConfig.primarySlot.provider}
                onChange={(e) => {
                  const nextProvider = e.target.value as AIProviderType;
                  const nextModel = getDefaultModelForProvider(aiConfig, nextProvider);
                  onChangeConfig((prev) => ({
                    ...prev,
                    activeProvider: nextProvider,
                    primarySlot: { provider: nextProvider, model: nextModel },
                  }));
                }}
                className="w-full px-3 py-2 text-xs font-medium rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E] text-[#1C1917] dark:text-[#EAE6DF]"
              >
                <option value="gemini">Gemini Đa Key</option>
                <option value="xingchi">XingchiAPI (Codex)</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-[#57524C] dark:text-[#A8A29B] mb-1">
                Model chính
              </label>
              {renderSlotModelControl(aiConfig.primarySlot, (model) =>
                onChangeConfig((prev) => ({
                  ...prev,
                  primarySlot: { ...prev.primarySlot, model },
                }))
              )}
            </div>
          </div>

          <p className="text-[11px] text-[#6B655E] dark:text-[#9D978E]">
            Mọi tác vụ dịch chương, dịch hàng loạt, sửa lỗi chữ Hán đều gọi model này đầu tiên.
          </p>
        </div>

        {/* SECONDARY SLOT */}
        <div className="p-5 rounded-xl border border-[#D6CFC2] dark:border-[#2B302E] bg-[#F7F4EE]/70 dark:bg-[#141715] space-y-3.5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[#78716C] dark:text-[#A8A29B]">
                Dự phòng · Model Phụ
              </span>
              <h2 className="text-base font-semibold text-[#1C1917] dark:text-[#EAE6DF]">
                Model AI Phụ (Chạy khi Model Chính lỗi)
              </h2>
            </div>
            {aiConfig.secondarySlot && (
              <button
                type="button"
                onClick={() => setActiveTab(aiConfig.secondarySlot!.provider)}
                className="text-xs text-[#2C5E4F] dark:text-[#6EE7B7] hover:underline cursor-pointer"
              >
                Mở cấu hình →
              </button>
            )}
          </div>

          <div className="space-y-2.5">
            <div>
              <label className="block text-xs font-medium text-[#57524C] dark:text-[#A8A29B] mb-1">
                Provider dự phòng
              </label>
              <select
                value={aiConfig.secondarySlot?.provider || ''}
                onChange={(e) => {
                  const val = e.target.value as AIProviderType | '';
                  if (!val) {
                    onChangeConfig((prev) => ({
                      ...prev,
                      secondarySlot: null,
                    }));
                    return;
                  }
                  const nextModel = getDefaultModelForProvider(aiConfig, val);
                  onChangeConfig((prev) => ({
                    ...prev,
                    autoFallback: true,
                    secondarySlot: { provider: val, model: nextModel },
                  }));
                }}
                className="w-full px-3 py-2 text-xs font-medium rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E] text-[#1C1917] dark:text-[#EAE6DF]"
              >
                <option value="">-- Không dùng Model phụ --</option>
                <option value="gemini">Gemini Đa Key</option>
                <option value="xingchi">XingchiAPI (Codex)</option>
              </select>
            </div>

            {aiConfig.secondarySlot ? (
              <div>
                <label className="block text-xs font-medium text-[#57524C] dark:text-[#A8A29B] mb-1">
                  Model phụ
                </label>
                {renderSlotModelControl(aiConfig.secondarySlot, (model) =>
                  onChangeConfig((prev) => ({
                    ...prev,
                    autoFallback: true,
                    secondarySlot: prev.secondarySlot
                      ? { ...prev.secondarySlot, model }
                      : null,
                  }))
                )}
              </div>
            ) : (
              <div className="px-3 py-3 rounded-lg border border-dashed border-[#D6CFC2] dark:border-[#2B302E] text-xs text-[#78716C] dark:text-[#9D978E]">
                Chưa chọn Model phụ. Nếu Model chính gặp lỗi, hệ thống sẽ báo lỗi trực tiếp.
              </div>
            )}
          </div>

          <label className="inline-flex items-center gap-2 text-[11px] text-[#57524C] dark:text-[#A8A29B] cursor-pointer">
            <input
              type="checkbox"
              checked={aiConfig.autoFallback}
              onChange={(e) =>
                onChangeConfig((prev) => ({ ...prev, autoFallback: e.target.checked }))
              }
              className="rounded accent-[#2C5E4F]"
            />
            <span>Kích hoạt tự động chuyển sang Model phụ khi Model chính lỗi</span>
          </label>
        </div>
      </div>

      {statusMsg && (
        <div className="px-4 py-2.5 text-xs rounded-lg border border-[#2C5E4F]/30 bg-[#2C5E4F]/5 text-[#2C5E4F] dark:text-[#6EE7B7]">
          {statusMsg}
        </div>
      )}
      {errorMsg && (
        <div className="px-4 py-2.5 text-xs rounded-lg border border-[#9A3412]/30 bg-[#9A3412]/5 text-[#9A3412] dark:text-[#FCA5A5]">
          {errorMsg}
        </div>
      )}

      {/* Detailed Tab Switcher */}
      <div className="space-y-1.5">
        <div className="text-xs font-medium text-[#6B655E] dark:text-[#9D978E]">
          Cài đặt kết nối &amp; danh sách model của từng Provider:
        </div>
        <div className="inline-flex items-center p-1 rounded-lg bg-[#EFEAE0] dark:bg-[#1C201E]">
          {(
            [
              { id: 'gemini', label: `Kho Key Gemini (${aiConfig.geminiKeys.length})` },
              {
                id: 'xingchi',
                label: `Kho Key XingchiAPI (${(aiConfig.xingchi.apiKeys || []).length})`,
              },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`px-4 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                activeTab === tab.id
                  ? 'bg-[#FBF9F5] dark:bg-[#272C29] text-[#1C1917] dark:text-[#EAE6DF]'
                  : 'text-[#6B655E] dark:text-[#9D978E]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* TAB 1: GEMINI MULTI-KEY VAULT */}
      {activeTab === 'gemini' && (
        <div className="space-y-6">
          <div className="p-6 rounded-xl border border-[#E5DFD3] dark:border-[#242826] bg-[#F7F4EE]/60 dark:bg-[#141715] space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <h2 className="text-base font-semibold text-[#1C1917] dark:text-[#EAE6DF]">
                  Model &amp; Cơ chế xoay vòng API Key
                </h2>
                <p className="text-xs text-[#6B655E] dark:text-[#9D978E] mt-0.5">
                  Khi key đang chạy gặp lỗi hết quota (429 / RESOURCE_EXHAUSTED) hoặc từ chối, hệ thống tự động nhảy sang key kế tiếp mà không ngắt quãng quá trình dịch.
                </p>
              </div>
              <button
                onClick={() => handleTestProvider('gemini')}
                disabled={testingProvider === 'gemini'}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] text-[#1C1917] dark:text-[#EAE6DF] hover:bg-[#EFEAE0] dark:hover:bg-[#1E2320] cursor-pointer"
              >
                {testingProvider === 'gemini' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Play className="w-3.5 h-3.5" />
                )}
                <span>Thử kết nối Gemini</span>
              </button>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-end">
              <div className="lg:col-span-6">
                <label className="block text-xs font-medium text-[#57524C] dark:text-[#A8A29B] mb-1">
                  Model Gemini
                </label>
                <select
                  value={aiConfig.geminiModel}
                  onChange={(e) =>
                    onChangeConfig((prev) => ({ ...prev, geminiModel: e.target.value }))
                  }
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E] text-[#1C1917] dark:text-[#EAE6DF]"
                >
                  {GEMINI_MODELS.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="lg:col-span-6 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setAsPrimarySlot('gemini', aiConfig.geminiModel)}
                  className="px-3 py-2 text-xs font-medium rounded-lg border border-[#2C5E4F] text-[#2C5E4F] dark:border-[#4D8B76] dark:text-[#6EE7B7] hover:bg-[#2C5E4F]/10 cursor-pointer"
                >
                  Đặt làm Model Chính
                </button>
                <button
                  type="button"
                  onClick={() => setAsSecondarySlot('gemini', aiConfig.geminiModel)}
                  className="px-3 py-2 text-xs font-medium rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] text-[#57524C] dark:text-[#A8A29B] hover:bg-[#EFEAE0] dark:hover:bg-[#1E2320] cursor-pointer"
                >
                  Đặt làm Model Phụ
                </button>
              </div>
            </div>

            <div className="text-xs text-[#6B655E] dark:text-[#9D978E]">
              {healthInfo?.hasServerGeminiKey ? (
                <span className="inline-flex items-center gap-1.5 text-[#2C5E4F] dark:text-[#6EE7B7]">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>Đã có GEMINI_API_KEY dự phòng trên máy chủ.</span>
                </span>
              ) : (
                <span>Nhập danh sách API key bên dưới để kích hoạt xoay vòng.</span>
              )}
            </div>

            {/* Bulk Key Import */}
            <div className="space-y-2 pt-2 border-t border-[#E5DFD3] dark:border-[#242826]">
              <div className="flex items-center justify-between">
                <label className="text-xs font-medium text-[#1C1917] dark:text-[#EAE6DF]">
                  Import hàng loạt Gemini API Key (mỗi dòng 1 key hoặc cách nhau bằng dấu phẩy)
                </label>
                <label className="inline-flex items-center gap-1 text-xs text-[#2C5E4F] dark:text-[#4D8B76] hover:underline cursor-pointer">
                  <Upload className="w-3.5 h-3.5" />
                  <span>Nạp từ file .txt / .csv</span>
                  <input
                    type="file"
                    accept=".txt,.csv"
                    className="hidden"
                    onChange={handleKeyFileUpload}
                  />
                </label>
              </div>
              <textarea
                rows={4}
                value={bulkKeysInput}
                onChange={(e) => setBulkKeysInput(e.target.value)}
                placeholder={`AIzaSyA...\nAIzaSyB...\nAIzaSyC...`}
                className="w-full px-3 py-2 text-xs font-mono-code rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E] text-[#1C1917] dark:text-[#EAE6DF]"
              />
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={handleImportBulkKeys}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-[#2C5E4F] text-[#FBF9F5] dark:bg-[#4D8B76] dark:text-[#0D0F0E] cursor-pointer"
                >
                  <KeyRound className="w-3.5 h-3.5" />
                  <span>Import vào hàng đợi Key</span>
                </button>
              </div>
            </div>
          </div>

          {/* Key Queue Table */}
          <div className="rounded-xl border border-[#E5DFD3] dark:border-[#242826] overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 bg-[#F7F4EE] dark:bg-[#161A18] border-b border-[#E5DFD3] dark:border-[#242826]">
              <span className="text-xs font-semibold text-[#1C1917] dark:text-[#EAE6DF] tabular-nums">
                Hàng đợi Key ({aiConfig.geminiKeys.length})
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    onChangeConfig((prev) => ({
                      ...prev,
                      geminiKeys: prev.geminiKeys.map((k, idx) => ({
                        ...k,
                        status: idx === 0 ? 'active' : 'ready',
                        lastError: undefined,
                      })),
                    }))
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded border border-[#D6CFC2] dark:border-[#2B302E] text-[#57524C] dark:text-[#A8A29B] hover:text-[#1C1917] cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Khôi phục tất cả</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onChangeConfig((prev) => ({
                      ...prev,
                      geminiKeys: prev.geminiKeys.filter(
                        (k) => k.status !== 'quota_exhausted' && k.status !== 'invalid'
                      ),
                    }))
                  }
                  className="px-2.5 py-1 text-[11px] font-medium rounded border border-[#D6CFC2] dark:border-[#2B302E] text-[#9A3412] dark:text-[#E07A5F] cursor-pointer"
                >
                  Xóa key hết quota / lỗi
                </button>
              </div>
            </div>

            {aiConfig.geminiKeys.length === 0 ? (
              <div className="py-10 text-center text-xs text-[#6B655E] dark:text-[#9D978E]">
                Chưa có API Key nào trong kho. Hãy dán danh sách key ở khung trên để bắt đầu.
              </div>
            ) : (
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[#E5DFD3] dark:border-[#242826] text-[#6B655E] dark:text-[#9D978E]">
                    <th className="py-2.5 px-4">#</th>
                    <th className="py-2.5 px-4">API Key</th>
                    <th className="py-2.5 px-4">Trạng Thái</th>
                    <th className="py-2.5 px-4 text-right">Đã gọi</th>
                    <th className="py-2.5 px-4">Ghi chú</th>
                    <th className="py-2.5 px-4 text-right">Thao tác</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5DFD3] dark:divide-[#242826]">
                  {aiConfig.geminiKeys.map((item, idx) => {
                    const st = getKeyStatusLabel(item.status);
                    return (
                      <tr key={item.id}>
                        <td className="py-2.5 px-4 font-mono-code text-[#6B655E]">{idx + 1}</td>
                        <td className="py-2.5 px-4 font-mono-code text-[#1C1917] dark:text-[#EAE6DF]">
                          {item.masked}
                        </td>
                        <td className={`py-2.5 px-4 font-medium ${st.cls}`}>{st.text}</td>
                        <td className="py-2.5 px-4 text-right font-mono-code">
                          {item.usageCount}
                        </td>
                        <td className="py-2.5 px-4 text-[#6B655E] dark:text-[#9D978E] max-w-[200px] truncate">
                          {item.lastError || '—'}
                        </td>
                        <td className="py-2.5 px-4 text-right space-x-2 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() =>
                              onChangeConfig((prev) => ({
                                ...prev,
                                geminiKeys: prev.geminiKeys.map((k) => ({
                                  ...k,
                                  status:
                                    k.id === item.id
                                      ? 'active'
                                      : k.status === 'active'
                                      ? 'ready'
                                      : k.status,
                                  lastError: k.id === item.id ? undefined : k.lastError,
                                })),
                              }))
                            }
                            className="text-[#2C5E4F] dark:text-[#4D8B76] hover:underline cursor-pointer"
                          >
                            Ưu tiên
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              onChangeConfig((prev) => ({
                                ...prev,
                                geminiKeys: prev.geminiKeys.filter((k) => k.id !== item.id),
                              }))
                            }
                            className="text-[#78716C] hover:text-[#9A3412] cursor-pointer"
                            title="Xóa key"
                          >
                            <Trash2 className="w-3.5 h-3.5 inline" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: XINGCHIAPI */}
      {activeTab === 'xingchi' && (
        <div className="p-6 rounded-xl border border-[#E5DFD3] dark:border-[#242826] bg-[#F7F4EE]/60 dark:bg-[#141715] space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-[#1C1917] dark:text-[#EAE6DF]">
                XingchiAPI (OpenAI Wire API: responses)
              </h2>
              <p className="text-xs text-[#6B655E] dark:text-[#9D978E] mt-0.5">
                Hỗ trợ giao thức `responses`, các model `gpt-6.1-sol` và `gpt-6.3-astra`, tự động gửi header nhận diện Codex CLI (`codex_cli_rs`), lấy danh mục từ `/v1/models` và `x-openai-actor-authorization`.
              </p>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowTomlBox((v) => !v)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] text-[#1C1917] dark:text-[#EAE6DF] hover:bg-[#EFEAE0] cursor-pointer"
              >
                <FileCode2 className="w-3.5 h-3.5" />
                <span>Dán cấu hình Codex TOML</span>
              </button>
              <button
                type="button"
                onClick={() => handleTestProvider('xingchi')}
                disabled={testingProvider === 'xingchi'}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-lg bg-[#2C5E4F] text-[#FBF9F5] dark:bg-[#4D8B76] dark:text-[#0D0F0E] cursor-pointer"
              >
                {testingProvider === 'xingchi' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Play className="w-3.5 h-3.5" />
                )}
                <span>Kiểm tra kết nối</span>
              </button>
            </div>
          </div>

          {showTomlBox && (
            <div className="p-4 rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E] space-y-3">
              <p className="text-xs text-[#57524C] dark:text-[#A8A29B]">
                Dán trực tiếp đoạn cấu hình Codex (`model`, `base_url`, `wire_api`, `experimental_bearer_token`, `http_headers`):
              </p>
              <textarea
                rows={7}
                value={tomlInput}
                onChange={(e) => setTomlInput(e.target.value)}
                placeholder={`model = "gpt-6.1-sol"\nbase_url = "https://api.xingchiapi.com/v1"\nmodel_catalog_url = "https://api.xingchiapi.com/v1/models"\nwire_api = "responses"\nexperimental_bearer_token = "sk-..."\nhttp_headers = { "x-openai-actor-authorization" = "local-image-extension" }`}
                className="w-full px-3 py-2 text-xs font-mono-code rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-transparent text-[#1C1917] dark:text-[#EAE6DF]"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowTomlBox(false)}
                  className="px-3 py-1.5 text-xs rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] cursor-pointer"
                >
                  Đóng
                </button>
                <button
                  type="button"
                  onClick={handleApplyToml}
                  className="px-4 py-1.5 text-xs font-medium rounded-lg bg-[#2C5E4F] text-[#FBF9F5] dark:bg-[#4D8B76] dark:text-[#0D0F0E] cursor-pointer"
                >
                  Áp dụng cấu hình TOML
                </button>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-[#57524C] dark:text-[#A8A29B] mb-1">
                Base URL
              </label>
              <input
                type="text"
                value={aiConfig.xingchi.baseUrl}
                onChange={(e) =>
                  onChangeConfig((prev) => ({
                    ...prev,
                    xingchi: { ...prev.xingchi, baseUrl: e.target.value },
                  }))
                }
                className="w-full px-3 py-2 text-xs font-mono-code rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E] text-[#1C1917] dark:text-[#EAE6DF]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#57524C] dark:text-[#A8A29B] mb-1">
                Model Catalog URL
              </label>
              <input
                type="text"
                value={aiConfig.xingchi.modelCatalogUrl}
                onChange={(e) =>
                  onChangeConfig((prev) => ({
                    ...prev,
                    xingchi: { ...prev.xingchi, modelCatalogUrl: e.target.value },
                  }))
                }
                className="w-full px-3 py-2 text-xs font-mono-code rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E] text-[#1C1917] dark:text-[#EAE6DF]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#57524C] dark:text-[#A8A29B] mb-1">
                Thêm nhanh 1 Bearer Token (`sk-...`)
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="password"
                  value={quickXingchiToken}
                  onChange={(e) => setQuickXingchiToken(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleImportXingchiKeys(quickXingchiToken, true);
                    }
                  }}
                  placeholder="Nhập 1 key sk-... rồi bấm Thêm"
                  className="flex-1 px-3 py-2 text-xs font-mono-code rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E] text-[#1C1917] dark:text-[#EAE6DF]"
                />
                <button
                  type="button"
                  onClick={() => handleImportXingchiKeys(quickXingchiToken, true)}
                  className="px-3 py-2 text-xs font-medium rounded-lg border border-[#2C5E4F] text-[#2C5E4F] dark:border-[#4D8B76] dark:text-[#6EE7B7] hover:bg-[#2C5E4F]/10 whitespace-nowrap cursor-pointer"
                >
                  Thêm vào kho
                </button>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-[#57524C] dark:text-[#A8A29B] mb-1">
                Wire API
              </label>
              <select
                value={aiConfig.xingchi.wireApi}
                onChange={(e) =>
                  onChangeConfig((prev) => ({
                    ...prev,
                    xingchi: {
                      ...prev.xingchi,
                      wireApi: e.target.value as 'responses' | 'chat',
                    },
                  }))
                }
                className="w-full px-3 py-2 text-xs font-mono-code rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E] text-[#1C1917] dark:text-[#EAE6DF]"
              >
                <option value="responses">responses (/v1/responses — Bắt buộc cho XingchiAPI)</option>
                <option value="chat">chat (/v1/chat/completions — Chỉ cho relay khác)</option>
              </select>
            </div>
          </div>

          <div className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
              <div className="sm:col-span-5">
                <label className="block text-xs font-medium text-[#57524C] dark:text-[#A8A29B] mb-1">
                  Model XingchiAPI
                </label>
                <input
                  type="text"
                  value={aiConfig.xingchi.model}
                  onChange={(e) =>
                    onChangeConfig((prev) => ({
                      ...prev,
                      xingchi: { ...prev.xingchi, model: e.target.value },
                    }))
                  }
                  placeholder="gpt-6.1-sol hoặc gpt-6.3-astra"
                  className="w-full px-3 py-2 text-xs font-mono-code rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E] text-[#1C1917] dark:text-[#EAE6DF]"
                />
              </div>

              {(() => {
                const xingchiModels = Array.from(
                  new Set([...(aiConfig.xingchi.discoveredModels || []), ...DEFAULT_XINGCHI_MODELS])
                );
                return (
                  <div className="sm:col-span-4">
                    <label className="block text-xs font-medium text-[#57524C] dark:text-[#A8A29B] mb-1">
                      Chọn từ danh mục ({xingchiModels.length})
                    </label>
                    <select
                      value={xingchiModels.includes(aiConfig.xingchi.model) ? aiConfig.xingchi.model : ''}
                      onChange={(e) => {
                        if (!e.target.value) return;
                        onChangeConfig((prev) => ({
                          ...prev,
                          xingchi: { ...prev.xingchi, model: e.target.value },
                        }));
                      }}
                      className="w-full px-3 py-2 text-xs font-mono-code rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E] text-[#1C1917] dark:text-[#EAE6DF]"
                    >
                      <option value="">-- Chọn model --</option>
                      {xingchiModels.map((m) => (
                        <option key={m} value={m}>
                          {m}
                        </option>
                      ))}
                    </select>
                  </div>
                );
              })()}

              <div className="sm:col-span-3">
                <button
                  type="button"
                  onClick={handleFetchXingchiModels}
                  disabled={discoveringXingchi}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] text-[#1C1917] dark:text-[#EAE6DF] hover:bg-[#EFEAE0] cursor-pointer"
                >
                  {discoveringXingchi ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="w-3.5 h-3.5" />
                  )}
                  <span>Tải danh sách model</span>
                </button>
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setAsPrimarySlot('xingchi', aiConfig.xingchi.model)}
                className="px-3 py-1.5 text-xs font-medium rounded-lg border border-[#2C5E4F] text-[#2C5E4F] dark:border-[#4D8B76] dark:text-[#6EE7B7] hover:bg-[#2C5E4F]/10 cursor-pointer"
              >
                Đặt làm Model Chính
              </button>
              <button
                type="button"
                onClick={() => setAsSecondarySlot('xingchi', aiConfig.xingchi.model)}
                className="px-3 py-1.5 text-xs font-medium rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] text-[#57524C] dark:text-[#A8A29B] hover:bg-[#EFEAE0] dark:hover:bg-[#1E2320] cursor-pointer"
              >
                Đặt làm Model Phụ
              </button>
            </div>
          </div>

          {/* Custom HTTP Headers */}
          <div className="pt-3 border-t border-[#E5DFD3] dark:border-[#242826] space-y-2">
            <div className="text-xs font-medium text-[#57524C] dark:text-[#A8A29B]">
              HTTP Headers tùy chỉnh (`http_headers`)
            </div>
            <div className="space-y-1.5">
              {Object.entries(aiConfig.xingchi.httpHeaders).map(([k, v]) => (
                <div
                  key={k}
                  className="flex items-center justify-between gap-3 px-3 py-1.5 rounded-md bg-[#FBF9F5] dark:bg-[#0D0F0E] border border-[#E5DFD3] dark:border-[#242826] text-xs font-mono-code"
                >
                  <span className="truncate">
                    {k}: {v}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      onChangeConfig((prev) => {
                        const copy = { ...prev.xingchi.httpHeaders };
                        delete copy[k];
                        return { ...prev, xingchi: { ...prev.xingchi, httpHeaders: copy } };
                      })
                    }
                    className="text-[#78716C] hover:text-[#9A3412] cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <input
                type="text"
                value={customHeaderKey}
                onChange={(e) => setCustomHeaderKey(e.target.value)}
                placeholder="Header key"
                className="flex-1 min-w-[140px] px-2.5 py-1.5 text-xs font-mono-code rounded-md border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E]"
              />
              <input
                type="text"
                value={customHeaderVal}
                onChange={(e) => setCustomHeaderVal(e.target.value)}
                placeholder="Header value"
                className="flex-1 min-w-[140px] px-2.5 py-1.5 text-xs font-mono-code rounded-md border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E]"
              />
              <button
                type="button"
                onClick={() => {
                  if (!customHeaderKey.trim()) return;
                  onChangeConfig((prev) => ({
                    ...prev,
                    xingchi: {
                      ...prev.xingchi,
                      httpHeaders: {
                        ...prev.xingchi.httpHeaders,
                        [customHeaderKey.trim()]: customHeaderVal.trim(),
                      },
                    },
                  }));
                  setCustomHeaderKey('');
                  setCustomHeaderVal('');
                }}
                className="px-3 py-1.5 text-xs font-medium rounded-md border border-[#D6CFC2] dark:border-[#2B302E] cursor-pointer"
              >
                Thêm Header
              </button>
            </div>
          </div>

          {/* XingchiAPI Multi-Key Bulk Importer */}
          <div className="pt-4 border-t border-[#E5DFD3] dark:border-[#242826] space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <label className="text-xs font-medium text-[#1C1917] dark:text-[#EAE6DF]">
                  Import hàng loạt XingchiAPI Key (mỗi dòng 1 key hoặc cách nhau bằng dấu phẩy)
                </label>
                <p className="text-[11px] text-[#6B655E] dark:text-[#9D978E]">
                  Khi key đang chạy hết quota (429), hết credit (402) hoặc bị từ chối (401/403), hệ thống tự động chuyển tuần tự sang key kế tiếp.
                </p>
              </div>
              <label className="inline-flex items-center gap-1 text-xs text-[#2C5E4F] dark:text-[#4D8B76] hover:underline cursor-pointer">
                <Upload className="w-3.5 h-3.5" />
                <span>Nạp từ file .txt / .csv</span>
                <input
                  type="file"
                  accept=".txt,.csv"
                  className="hidden"
                  onChange={(e) => handleKeyFileUpload(e, 'xingchi')}
                />
              </label>
            </div>

            {healthInfo?.hasServerXingchiKey && (
              <div className="text-xs inline-flex items-center gap-1.5 text-[#2C5E4F] dark:text-[#6EE7B7]">
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>Đã có XINGCHI_API_KEY dự phòng trên máy chủ.</span>
              </div>
            )}

            <textarea
              rows={4}
              value={xingchiBulkKeysInput}
              onChange={(e) => setXingchiBulkKeysInput(e.target.value)}
              placeholder={`sk-xingchi-key-1...\nsk-xingchi-key-2...\nsk-xingchi-key-3...`}
              className="w-full px-3 py-2 text-xs font-mono-code rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E] text-[#1C1917] dark:text-[#EAE6DF]"
            />
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => handleImportXingchiKeys(xingchiBulkKeysInput, false)}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-[#2C5E4F] text-[#FBF9F5] dark:bg-[#4D8B76] dark:text-[#0D0F0E] cursor-pointer"
              >
                <KeyRound className="w-3.5 h-3.5" />
                <span>Import vào hàng đợi Key XingchiAPI</span>
              </button>
            </div>
          </div>

          {/* XingchiAPI Key Queue Table */}
          <div className="rounded-xl border border-[#E5DFD3] dark:border-[#242826] bg-[#FBF9F5] dark:bg-[#111412] overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 bg-[#F7F4EE] dark:bg-[#161A18] border-b border-[#E5DFD3] dark:border-[#242826]">
              <span className="text-xs font-semibold text-[#1C1917] dark:text-[#EAE6DF] tabular-nums">
                Hàng đợi Key XingchiAPI ({(aiConfig.xingchi.apiKeys || []).length})
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    onChangeConfig((prev) => {
                      const restored = (prev.xingchi.apiKeys || []).map((k, idx) => ({
                        ...k,
                        status: idx === 0 ? ('active' as const) : ('ready' as const),
                        lastError: undefined,
                      }));
                      return {
                        ...prev,
                        xingchi: {
                          ...prev.xingchi,
                          apiKeys: restored,
                          bearerToken: restored[0]?.key || prev.xingchi.bearerToken,
                        },
                      };
                    })
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded border border-[#D6CFC2] dark:border-[#2B302E] text-[#57524C] dark:text-[#A8A29B] hover:text-[#1C1917] cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Khôi phục tất cả</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onChangeConfig((prev) => {
                      const kept = (prev.xingchi.apiKeys || []).filter(
                        (k) => k.status !== 'quota_exhausted' && k.status !== 'invalid'
                      );
                      return {
                        ...prev,
                        xingchi: {
                          ...prev.xingchi,
                          apiKeys: kept,
                          bearerToken:
                            kept.find((k) => k.status === 'active')?.key || kept[0]?.key || '',
                        },
                      };
                    })
                  }
                  className="px-2.5 py-1 text-[11px] font-medium rounded border border-[#D6CFC2] dark:border-[#2B302E] text-[#9A3412] dark:text-[#E07A5F] cursor-pointer"
                >
                  Xóa key hết quota / lỗi
                </button>
              </div>
            </div>

            {(aiConfig.xingchi.apiKeys || []).length === 0 ? (
              <div className="py-10 text-center text-xs text-[#6B655E] dark:text-[#9D978E]">
                Chưa có API Key XingchiAPI nào trong kho. Hãy dán danh sách key hoặc cấu hình TOML ở trên để bắt đầu.
              </div>
            ) : (
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[#E5DFD3] dark:border-[#242826] text-[#6B655E] dark:text-[#9D978E]">
                    <th className="py-2.5 px-4">#</th>
                    <th className="py-2.5 px-4">API Key</th>
                    <th className="py-2.5 px-4">Trạng Thái</th>
                    <th className="py-2.5 px-4 text-right">Đã gọi</th>
                    <th className="py-2.5 px-4">Ghi chú</th>
                    <th className="py-2.5 px-4 text-right">Thao tác</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5DFD3] dark:divide-[#242826]">
                  {(aiConfig.xingchi.apiKeys || []).map((item, idx) => {
                    const st = getKeyStatusLabel(item.status);
                    return (
                      <tr key={item.id}>
                        <td className="py-2.5 px-4 font-mono-code text-[#6B655E]">{idx + 1}</td>
                        <td className="py-2.5 px-4 font-mono-code text-[#1C1917] dark:text-[#EAE6DF]">
                          {item.masked}
                        </td>
                        <td className={`py-2.5 px-4 font-medium ${st.cls}`}>{st.text}</td>
                        <td className="py-2.5 px-4 text-right font-mono-code">
                          {item.usageCount}
                        </td>
                        <td className="py-2.5 px-4 text-[#6B655E] dark:text-[#9D978E] max-w-[200px] truncate">
                          {item.lastError || '—'}
                        </td>
                        <td className="py-2.5 px-4 text-right space-x-2 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() =>
                              onChangeConfig((prev) => ({
                                ...prev,
                                xingchi: {
                                  ...prev.xingchi,
                                  bearerToken: item.key,
                                  apiKeys: (prev.xingchi.apiKeys || []).map((k) => ({
                                    ...k,
                                    status:
                                      k.id === item.id
                                        ? ('active' as const)
                                        : k.status === 'active'
                                        ? ('ready' as const)
                                        : k.status,
                                    lastError: k.id === item.id ? undefined : k.lastError,
                                  })),
                                },
                              }))
                            }
                            className="text-[#2C5E4F] dark:text-[#4D8B76] hover:underline cursor-pointer"
                          >
                            Ưu tiên
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              onChangeConfig((prev) => {
                                const remaining = (prev.xingchi.apiKeys || []).filter(
                                  (k) => k.id !== item.id
                                );
                                return {
                                  ...prev,
                                  xingchi: {
                                    ...prev.xingchi,
                                    apiKeys: remaining,
                                    bearerToken:
                                      remaining.find((k) => k.status === 'active')?.key ||
                                      remaining[0]?.key ||
                                      '',
                                  },
                                };
                              })
                            }
                            className="text-[#78716C] hover:text-[#9A3412] cursor-pointer"
                            title="Xóa key"
                          >
                            <Trash2 className="w-3.5 h-3.5 inline" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

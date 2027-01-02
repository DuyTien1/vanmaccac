import React, { useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowUpDown,
  Ban,
  CheckCircle2,
  Database,
  Download,
  FileCode2,
  KeyRound,
  Loader2,
  Lock,
  Pencil,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Upload,
  X,
  Zap,
} from 'lucide-react';
import type { AIConfig, AIModelSlot, AIProviderType, GeminiKeyItem } from '../types/xianxia';
import { maskKeyString, parseBulkApiKeys, parseCodexToml } from '../utils/hanziScanner';
import { FreeOpenAISettingsPanel } from './FreeOpenAISettingsPanel';
import { IndexTranslateSettingsPanel } from './IndexTranslateSettingsPanel';
import { DEFAULT_FREE_OPENAI_MODEL, getFreeOpenAIPreset } from '../utils/freeOpenAIPresets';
import {
  type ApiKeyTestResult,
  clearLocalKeyCache,
  type DbKeyVaultState,
  DEFAULT_INDEX_TRANSLATE_BASE_URL,
  DEFAULT_INDEX_TRANSLATE_CHUNK_CHARS,
  DEFAULT_INDEX_TRANSLATE_MODEL,
  DEFAULT_XINGCHI_MODELS,
  deleteDbKeys,
  discoverXingchiModels,
  exportDbKeysToLocalCache,
  getLocalKeyCache,
  importKeysToDbVault,
  INDEX_TRANSLATE_PRESET_MODELS,
  isolateErroredDbKeys,
  type KeyAttemptLog,
  type LocalKeyCacheState,
  resetAllDbKeys,
  resetDbKeyStats,
  runAICompletion,
  runSlotCompletion,
  saveLocalKeyCache,
  testAllApiKeys,
  updateDbKey,
  updateDbKeyStatus,
} from '../services/aiClient';
import {
  clearAllKeyCooldowns,
  getAiPerformanceSnapshot,
  removeKeyStatsLocal,
  resetAllAiStats,
  resetKeyStatsLocal,
  setKeyIsolatedLocal,
  type AiPerformanceStore,
} from '../utils/keyStats';

interface AISettingsViewProps {
  aiConfig: AIConfig;
  onChangeConfig: (updater: (prev: AIConfig) => AIConfig) => void;
  onKeyAttempts: (attempts: KeyAttemptLog[]) => void;
  dbVaultInfo?: DbKeyVaultState | null;
  dbVaultError?: string | null;
  dbVaultLoading?: boolean;
  onRefreshDbVault?: () => Promise<void>;
  isActive?: boolean;
  canConfigApi?: boolean;
}

const GEMINI_MODELS = [
  { id: 'gemini-4-hydrogen', label: 'gemini-4-hydrogen (Nhanh & Cân bằng)' },
  { id: 'gemini-helium', label: 'gemini-helium (Tốc độ cao · Hỗ trợ Free)' },
  { id: 'gemini-3.5-flash-lite', label: 'gemini-3.5-flash-lite (Siêu nhẹ & Tiết kiệm)' },
  { id: 'gemini-3.1-flash-lite', label: 'gemini-3.1-flash-lite (Nhẹ & Ổn định · Hỗ trợ Free)' },
  { id: 'gemini-4-neon', label: 'gemini-4-neon (Văn phong sâu sắc)' },
  { id: 'gemini-4-carbon', label: 'gemini-4-carbon (Phân tích chuyên sâu)' },
];

const AISettingsViewInner: React.FC<AISettingsViewProps> = ({
  aiConfig,
  onChangeConfig,
  onKeyAttempts,
  dbVaultInfo,
  dbVaultError = null,
  dbVaultLoading = false,
  onRefreshDbVault,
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
  const [vaultBusy, setVaultBusy] = useState(false);
  const [migratingLegacy, setMigratingLegacy] = useState(false);
  const [pullingLocalCache, setPullingLocalCache] = useState(false);
  const [testingAllKeys, setTestingAllKeys] = useState(false);
  const [applyingTestAction, setApplyingTestAction] = useState<'flag' | 'fastest' | null>(null);
  const [keyTestReport, setKeyTestReport] = useState<{
    testedAt: number;
    source: 'local_cache' | 'db';
    results: ApiKeyTestResult[];
  } | null>(null);
  const [localCache, setLocalCache] = useState<LocalKeyCacheState | null>(() => getLocalKeyCache());
  const [perfSnapshot, setPerfSnapshot] = useState<AiPerformanceStore>(() =>
    getAiPerformanceSnapshot()
  );
  const [geminiSortMode, setGeminiSortMode] = useState<
    'errors_desc' | 'isolated_first' | 'calls_desc' | 'original'
  >('errors_desc');
  const [geminiFilterMode, setGeminiFilterMode] = useState<
    'all' | 'errored' | 'isolated' | 'healthy'
  >('all');
  const [editingKeyId, setEditingKeyId] = useState<string | null>(null);
  const [editLabel, setEditLabel] = useState('');
  const [editNewKey, setEditNewKey] = useState('');
  const [editResetStats, setEditResetStats] = useState(false);
  const [confirmDeleteIsolated, setConfirmDeleteIsolated] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    setPerfSnapshot(getAiPerformanceSnapshot());
  }, [aiConfig.geminiKeys]);

  const handlePullKeysToLocalStorage = async () => {
    setPullingLocalCache(false);
    clearLocalKeyCache();
    setLocalCache(null);
    setStatusMsg(
      'Vì lý do bảo mật, API Key không còn được kéo về localStorage. Mọi lời gọi AI đều đi qua máy chủ với kho khóa đã mã hóa.'
    );
  };

  const handleClearLocalKeyCache = () => {
    clearLocalKeyCache();
    setLocalCache(null);
    setStatusMsg('Đã xóa bản lưu API Key trên localStorage. Hệ thống quay lại lấy key trực tiếp từ Database.');
  };

  const handleTestAllKeys = async () => {
    setTestingAllKeys(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const report = await testAllApiKeys({
        geminiModel: aiConfig.geminiModel || 'gemini-3.5-flash-lite',
        xingchiBaseUrl: aiConfig.xingchi.baseUrl,
        xingchiModel: aiConfig.xingchi.model,
        useLocalCache: true,
      });
      setKeyTestReport(report);
      if (report.results.length === 0) {
        setStatusMsg('Chưa tìm thấy API Key nào trong kho hoặc localStorage để kiểm tra.');
      } else {
        const alive = report.results.filter((r) => r.status === 'ok').length;
        const dead = report.results.length - alive;
        setStatusMsg(
          `Đã kiểm tra xong ${report.results.length} key (${
            report.source === 'local_cache' ? 'từ localStorage' : 'từ Database'
          }): ${alive} sống · ${dead} lỗi/hết quota.`
        );
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Không thể kiểm tra sống/chết API Key.');
    } finally {
      setTestingAllKeys(false);
    }
  };

  const handleFlagDeadKeysFromReport = async () => {
    if (!keyTestReport) return;
    const deadItems = keyTestReport.results.filter(
      (r) => r.status === 'invalid' || r.status === 'quota_exhausted'
    );
    if (deadItems.length === 0) {
      setStatusMsg('Không có key nào ở trạng thái sai key hoặc hết quota 429 để đánh dấu.');
      return;
    }

    setApplyingTestAction('flag');
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      let updatedDbCount = 0;
      const deadStatusByKeyId = new Map<string, GeminiKeyItem['status']>();

      for (const item of deadItems) {
        const nextStatus: GeminiKeyItem['status'] =
          item.status === 'invalid' ? 'invalid' : 'quota_exhausted';
        deadStatusByKeyId.set(`${item.provider}:${item.id}`, nextStatus);

        const knownKeys =
          item.provider === 'gemini' ? aiConfig.geminiKeys : aiConfig.xingchi.apiKeys || [];
        const matched = knownKeys.find((k) => k.id === item.id || k.masked === item.masked);
        if (isDbVaultReady && matched?.source === 'db') {
          const refreshed = await updateDbKeyStatus(item.provider, matched.id, nextStatus);
          replaceProviderKeys(item.provider, refreshed, true);
          updatedDbCount++;
        }
      }

      const currentCache = getLocalKeyCache();
      if (currentCache) {
        const nextCache: LocalKeyCacheState = {
          ...currentCache,
          syncedAt: Date.now(),
          geminiKeys: currentCache.geminiKeys.map((k) => ({
            ...k,
            status: deadStatusByKeyId.get(`gemini:${k.id}`) || k.status,
          })),
          xingchiKeys: currentCache.xingchiKeys.map((k) => ({
            ...k,
            status: deadStatusByKeyId.get(`xingchi:${k.id}`) || k.status,
          })),
        };
        saveLocalKeyCache(nextCache);
        setLocalCache(nextCache);
      }

      setStatusMsg(
        `Đã đánh dấu ${deadItems.length} key lỗi/hết quota${
          updatedDbCount > 0 ? ` (đồng bộ ${updatedDbCount} key trên Database)` : ' trên bộ nhớ nhanh localStorage'
        }.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Không thể đánh dấu các key lỗi.');
    } finally {
      setApplyingTestAction(null);
    }
  };

  const handlePromoteFastestKeysFromReport = async () => {
    if (!keyTestReport) return;
    const providers: Array<'gemini' | 'xingchi'> = ['gemini', 'xingchi'];
    const winners: Array<{ provider: 'gemini' | 'xingchi'; item: ApiKeyTestResult }> = [];

    for (const provider of providers) {
      const alive = keyTestReport.results
        .filter((r) => r.provider === provider && r.status === 'ok')
        .sort((a, b) => a.latencyMs - b.latencyMs);
      if (alive.length > 0) {
        winners.push({ provider, item: alive[0] });
      }
    }

    if (winners.length === 0) {
      setStatusMsg('Không có key nào đang sống để đẩy lên ưu tiên.');
      return;
    }

    setApplyingTestAction('fastest');
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const notes: string[] = [];
      let nextCache = getLocalKeyCache();

      for (const { provider, item } of winners) {
        const knownKeys =
          provider === 'gemini' ? aiConfig.geminiKeys : aiConfig.xingchi.apiKeys || [];
        const matched = knownKeys.find((k) => k.id === item.id || k.masked === item.masked);
        if (isDbVaultReady && matched?.source === 'db') {
          const refreshed = await updateDbKeyStatus(provider, matched.id, 'active');
          replaceProviderKeys(provider, refreshed, true);
        }

        if (nextCache) {
          const listKey = provider === 'gemini' ? 'geminiKeys' : 'xingchiKeys';
          const list = nextCache[listKey];
          const winnerIdx = list.findIndex((k) => k.id === item.id || k.masked === item.masked);
          if (winnerIdx >= 0) {
            const promoted = list.map((k, idx) => ({
              ...k,
              status:
                idx === winnerIdx
                  ? ('active' as const)
                  : k.status === 'active'
                  ? ('ready' as const)
                  : k.status,
            }));
            const [first] = promoted.splice(winnerIdx, 1);
            nextCache = {
              ...nextCache,
              syncedAt: Date.now(),
              [listKey]: [first, ...promoted],
            };
          }
        }
        notes.push(`${provider.toUpperCase()}: ${item.masked} (${item.latencyMs}ms)`);
      }

      if (nextCache) {
        saveLocalKeyCache(nextCache);
        setLocalCache(nextCache);
      }

      setStatusMsg(`Đã ưu tiên key phản hồi nhanh nhất — ${notes.join(' · ')}.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Không thể đẩy key nhanh nhất lên ưu tiên.');
    } finally {
      setApplyingTestAction(null);
    }
  };
  const [healthInfo, setHealthInfo] = useState<{
    hasServerGeminiKey: boolean;
    hasServerXingchiKey: boolean;
    hasSupabaseUrl?: boolean;
    hasServiceRoleKey?: boolean;
    hasDatabaseUrl?: boolean;
    hasSupabaseServiceRole?: boolean;
    hasDedicatedEncryptionSecret?: boolean;
    hasKeyVaultEncryption?: boolean;
  } | null>(null);

  const loadHealthInfo = () => {
    fetch('/api/health')
      .then((r) => r.json())
      .then((d) => setHealthInfo(d))
      .catch(() => setHealthInfo(null));
  };

  useEffect(() => {
    loadHealthInfo();
  }, []);

  const isDbVaultReady = Boolean(
    dbVaultInfo?.configured && !dbVaultInfo?.missingTable && dbVaultInfo?.encryptionReady
  );

  const legacyGeminiKeys = aiConfig.geminiKeys.filter(
    (k) => k.source !== 'db' && Boolean(k.key?.trim())
  );
  const legacyXingchiKeys = (aiConfig.xingchi.apiKeys || []).filter(
    (k) => k.source !== 'db' && Boolean(k.key?.trim())
  );
  const totalLegacyKeys = legacyGeminiKeys.length + legacyXingchiKeys.length;

  const replaceProviderKeys = (
    provider: 'gemini' | 'xingchi',
    dbKeys: GeminiKeyItem[],
    keepLocal = true
  ) => {
    onChangeConfig((prev) => {
      if (provider === 'gemini') {
        const localRemaining = keepLocal
          ? prev.geminiKeys.filter((k) => k.source !== 'db' && Boolean(k.key?.trim()))
          : [];
        return {
          ...prev,
          geminiKeys: [...dbKeys, ...localRemaining],
        };
      }
      const localRemaining = keepLocal
        ? (prev.xingchi.apiKeys || []).filter((k) => k.source !== 'db' && Boolean(k.key?.trim()))
        : [];
      return {
        ...prev,
        xingchi: {
          ...prev.xingchi,
          apiKeys: [...dbKeys, ...localRemaining],
          bearerToken: localRemaining.length > 0 ? prev.xingchi.bearerToken : '',
        },
      };
    });
  };

  const handleMigrateLegacyKeys = async () => {
    if (!isDbVaultReady || totalLegacyKeys === 0) return;
    setMigratingLegacy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      let addedTotal = 0;
      if (legacyGeminiKeys.length > 0) {
        const res = await importKeysToDbVault(
          'gemini',
          legacyGeminiKeys.map((k) => (k.key || '').trim()).filter(Boolean)
        );
        addedTotal += res.addedCount;
        replaceProviderKeys('gemini', res.keys, false);
      }
      if (legacyXingchiKeys.length > 0) {
        const res = await importKeysToDbVault(
          'xingchi',
          legacyXingchiKeys.map((k) => (k.key || '').trim()).filter(Boolean)
        );
        addedTotal += res.addedCount;
        replaceProviderKeys('xingchi', res.keys, false);
      }
      setStatusMsg(
        `Đã mã hóa & di chuyển ${totalLegacyKeys} key (${addedTotal} key mới) từ trình duyệt lên Database an toàn, đồng thời xóa sạch bản plaintext khỏi localStorage.`
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Không thể di chuyển key cũ lên Database.'
      );
    } finally {
      setMigratingLegacy(false);
    }
  };

  const handleImportBulkKeys = async () => {
    const parsed = parseBulkApiKeys(bulkKeysInput);
    if (parsed.length === 0) {
      setErrorMsg('Không tìm thấy API Key hợp lệ nào (mỗi key tối thiểu 12 ký tự).');
      return;
    }

    if (isDbVaultReady) {
      setVaultBusy(true);
      setErrorMsg(null);
      setStatusMsg(null);
      try {
        const res = await importKeysToDbVault('gemini', parsed);
        replaceProviderKeys('gemini', res.keys, true);
        setBulkKeysInput('');
        setStatusMsg(
          res.addedCount > 0
            ? `Đã mã hóa & lưu ${res.addedCount} Gemini Key mới vào Database${res.skippedCount > 0 ? ` (bỏ qua ${res.skippedCount} key trùng)` : ''}.`
            : 'Tất cả key vừa nhập đã tồn tại trong Kho Key Database.'
        );
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Lỗi khi lưu key vào Database.');
      } finally {
        setVaultBusy(false);
      }
      return;
    }

    onChangeConfig((prev) => {
      const existingSet = new Set(prev.geminiKeys.map((k) => k.key).filter(Boolean));
      const newItems: GeminiKeyItem[] = parsed
        .filter((k) => !existingSet.has(k))
        .map((k, idx) => ({
          id: `gk-${Date.now()}-${idx}`,
          key: k,
          masked: maskKeyString(k),
          status: prev.geminiKeys.length === 0 && idx === 0 ? 'active' : 'ready',
          usageCount: 0,
          source: 'local',
        }));

      return {
        ...prev,
        geminiKeys: [...prev.geminiKeys, ...newItems],
      };
    });

    setBulkKeysInput('');
    setErrorMsg(null);
    setStatusMsg('Đã nạp tạm danh sách API Key vào trình duyệt (Database Vault chưa kích hoạt).');
  };

  const handleImportXingchiKeys = async (rawInput: string, clearQuick = false) => {
    const parsed = parseBulkApiKeys(rawInput);
    if (parsed.length === 0) {
      setErrorMsg('Không tìm thấy XingchiAPI Key hợp lệ nào (mỗi key tối thiểu 12 ký tự).');
      return;
    }

    if (isDbVaultReady) {
      setVaultBusy(true);
      setErrorMsg(null);
      setStatusMsg(null);
      try {
        const res = await importKeysToDbVault('xingchi', parsed, { activateFirst: clearQuick });
        replaceProviderKeys('xingchi', res.keys, true);
        if (clearQuick) setQuickXingchiToken('');
        else setXingchiBulkKeysInput('');
        setStatusMsg(
          res.addedCount > 0
            ? `Đã mã hóa & lưu ${res.addedCount} XingchiAPI Key mới vào Database.`
            : 'Các key vừa nhập đã tồn tại trong Kho Key Database.'
        );
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Lỗi khi lưu XingchiAPI Key vào Database.');
      } finally {
        setVaultBusy(false);
      }
      return;
    }

    let addedCount = 0;
    onChangeConfig((prev) => {
      const currentKeys = prev.xingchi.apiKeys || [];
      const existingSet = new Set(currentKeys.map((k) => k.key).filter(Boolean));
      const hasActive = currentKeys.some((k) => k.status === 'active');
      const newItems: GeminiKeyItem[] = parsed
        .filter((k) => !existingSet.has(k))
        .map((k, idx) => ({
          id: `xk-${Date.now()}-${idx}`,
          key: k,
          masked: maskKeyString(k),
          status: !hasActive && idx === 0 ? 'active' : 'ready',
          usageCount: 0,
          source: 'local',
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
        ? `Đã thêm ${addedCount} key mới vào Kho Key XingchiAPI tạm trên trình duyệt.`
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
    if (provider === 'index_translate') {
      return cfg.indexTranslate?.model || DEFAULT_INDEX_TRANSLATE_MODEL;
    }
    if (provider === 'free_openai') {
      return cfg.freeOpenAI?.model || DEFAULT_FREE_OPENAI_MODEL;
    }
    return cfg.xingchi.model || 'gpt-6.1-sol';
  };

  const getProviderDisplayName = (provider: AIProviderType): string => {
    if (provider === 'gemini') return 'Gemini';
    if (provider === 'index_translate') return 'Index-Translate';
    if (provider === 'free_openai') {
      return getFreeOpenAIPreset(aiConfig.freeOpenAI?.presetId).shortName;
    }
    return 'XingchiAPI';
  };

  const handleApplyToml = async () => {
    const parsed = parseCodexToml(tomlInput);
    if (Object.keys(parsed).length === 0) {
      setErrorMsg('Không nhận diện được cấu hình TOML hợp lệ.');
      return;
    }

    const token = parsed.bearerToken?.trim();
    let importedDbKeys: GeminiKeyItem[] | null = null;
    if (token && isDbVaultReady) {
      setVaultBusy(true);
      try {
        const res = await importKeysToDbVault('xingchi', [token], { activateFirst: true });
        importedDbKeys = res.keys;
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Lỗi lưu token từ Codex TOML lên Database.');
        setVaultBusy(false);
        return;
      } finally {
        setVaultBusy(false);
      }
    }

    onChangeConfig((prev) => {
      const nextModel = parsed.model || prev.xingchi.model || 'gpt-6.1-sol';
      const currentKeys = prev.xingchi.apiKeys || [];
      let nextApiKeys = currentKeys;

      if (importedDbKeys) {
        const localRemaining = currentKeys.filter(
          (k) => k.source !== 'db' && Boolean(k.key?.trim())
        );
        nextApiKeys = [...importedDbKeys, ...localRemaining];
      } else if (token) {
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
              source: 'local' as const,
            },
          ];
        }
      }

      const { bearerToken: _omitted, ...parsedWithoutToken } = parsed;

      return {
        ...prev,
        xingchi: {
          ...prev.xingchi,
          ...(isDbVaultReady ? parsedWithoutToken : parsed),
          apiKeys: nextApiKeys,
          bearerToken: isDbVaultReady ? '' : parsed.bearerToken || prev.xingchi.bearerToken,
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
    setStatusMsg(
      isDbVaultReady
        ? 'Đã nạp cấu hình Codex TOML và mã hóa Token vào Database Vault.'
        : 'Đã nạp cấu hình Codex TOML và đưa Token vào Kho Key XingchiAPI.'
    );
  };

  const syncLocalCacheStatus = (
    provider: 'gemini' | 'xingchi',
    matcher: (masked: string, id: string) => boolean,
    patch: { status?: GeminiKeyItem['status']; masked?: string; key?: string; remove?: boolean }
  ) => {
    const cache = getLocalKeyCache();
    if (!cache) return;
    const listKey = provider === 'gemini' ? 'geminiKeys' : 'xingchiKeys';
    const nextList = cache[listKey].flatMap((entry) => {
      if (!matcher(entry.masked, entry.id)) return [entry];
      if (patch.remove) return [];
      return [
        {
          ...entry,
          ...(patch.status ? { status: patch.status } : {}),
          ...(patch.masked ? { masked: patch.masked } : {}),
          ...(patch.key ? { key: patch.key } : {}),
        },
      ];
    });
    const updated = { ...cache, [listKey]: nextList, syncedAt: Date.now() };
    saveLocalKeyCache(updated);
    setLocalCache(updated.geminiKeys.length > 0 || updated.xingchiKeys.length > 0 ? updated : null);
  };

  const getMergedKeyMetrics = (provider: 'gemini' | 'xingchi', item: GeminiKeyItem, origIndex: number) => {
    const localStat = perfSnapshot.keys?.[`${provider}:${item.masked}`];
    const successCount = Math.max(item.usageCount || 0, localStat?.successCount || 0);
    const errorCount = Math.max(item.errorCount || 0, localStat?.errorCount || 0);
    const totalCalls = successCount + errorCount;
    const errorRate = totalCalls > 0 ? Math.round((errorCount / totalCalls) * 100) : 0;
    const isIsolated = item.status === 'isolated' || Boolean(localStat?.isolated);
    const effectiveStatus: GeminiKeyItem['status'] = isIsolated ? 'isolated' : item.status;
    const lastError = item.lastError || localStat?.lastError || '';
    const lastErrorAt = Math.max(item.lastErrorAt || 0, localStat?.lastErrorAt || 0);
    const isolatedReason = item.isolatedReason || localStat?.isolatedReason || '';
    const isolatedAt = Math.max(item.isolatedAt || 0, localStat?.isolatedAt || 0);
    const cooldownRec = perfSnapshot.cooldowns?.[`${provider}:${item.masked}`];
    const cooldownSec =
      cooldownRec && cooldownRec.cooldownUntil > Date.now()
        ? Math.ceil((cooldownRec.cooldownUntil - Date.now()) / 1000)
        : 0;
    const hasProblem =
      errorCount > 0 ||
      effectiveStatus === 'invalid' ||
      effectiveStatus === 'quota_exhausted';
    return {
      item,
      origIndex,
      successCount,
      errorCount,
      totalCalls,
      errorRate,
      isIsolated,
      effectiveStatus,
      lastError,
      lastErrorAt,
      isolatedReason,
      isolatedAt,
      rateLimitCount: localStat?.rateLimitCount || 0,
      cooldownSec,
      hasProblem,
    };
  };

  const formatRelativeTime = (ts?: number): string => {
    if (!ts || !Number.isFinite(ts)) return '';
    const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
    if (diffSec < 60) return `${diffSec}s trước`;
    if (diffSec < 3600) return `${Math.floor(diffSec / 60)}p trước`;
    if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}g trước`;
    return `${Math.floor(diffSec / 86400)} ngày trước`;
  };

  const handlePrioritizeKey = async (provider: 'gemini' | 'xingchi', item: GeminiKeyItem) => {
    setErrorMsg(null);
    setKeyIsolatedLocal(provider, item.masked, false);
    if (item.source === 'db') {
      setVaultBusy(true);
      try {
        const updated = await updateDbKeyStatus(provider, item.id, 'active');
        replaceProviderKeys(provider, updated, true);
        syncLocalCacheStatus(provider, (m, id) => id === item.id || m === item.masked, { status: 'active' });
        setPerfSnapshot(getAiPerformanceSnapshot());
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Không thể đổi key ưu tiên.');
      } finally {
        setVaultBusy(false);
      }
      return;
    }

    onChangeConfig((prev) => {
      if (provider === 'gemini') {
        return {
          ...prev,
          geminiKeys: prev.geminiKeys.map((k) => ({
            ...k,
            status: k.id === item.id ? 'active' : k.status === 'active' ? 'ready' : k.status,
            lastError: k.id === item.id ? undefined : k.lastError,
            isolatedAt: k.id === item.id ? undefined : k.isolatedAt,
            isolatedReason: k.id === item.id ? undefined : k.isolatedReason,
          })),
        };
      }
      return {
        ...prev,
        xingchi: {
          ...prev.xingchi,
          bearerToken: item.key || prev.xingchi.bearerToken,
          apiKeys: (prev.xingchi.apiKeys || []).map((k) => ({
            ...k,
            status: k.id === item.id ? 'active' : k.status === 'active' ? 'ready' : k.status,
            lastError: k.id === item.id ? undefined : k.lastError,
            isolatedAt: k.id === item.id ? undefined : k.isolatedAt,
            isolatedReason: k.id === item.id ? undefined : k.isolatedReason,
          })),
        },
      };
    });
    setPerfSnapshot(getAiPerformanceSnapshot());
  };

  const handleToggleIsolateKey = async (
    provider: 'gemini' | 'xingchi',
    item: GeminiKeyItem,
    currentlyIsolated: boolean,
    reason?: string
  ) => {
    setErrorMsg(null);
    setStatusMsg(null);
    const nextIsolate = !currentlyIsolated;
    const finalReason = nextIsolate
      ? reason || item.lastError?.slice(0, 120) || 'Cô lập thủ công'
      : undefined;

    setKeyIsolatedLocal(provider, item.masked, nextIsolate, finalReason);
    syncLocalCacheStatus(provider, (m, id) => id === item.id || m === item.masked, {
      status: nextIsolate ? 'isolated' : 'ready',
    });

    if (item.source === 'db') {
      setVaultBusy(true);
      try {
        const updated = await updateDbKeyStatus(
          provider,
          item.id,
          nextIsolate ? 'isolated' : 'ready',
          finalReason
        );
        replaceProviderKeys(provider, updated, true);
        setPerfSnapshot(getAiPerformanceSnapshot());
        setStatusMsg(
          nextIsolate
            ? `Đã cô lập key ${item.masked}. Hệ thống sẽ bỏ qua key này khi xoay vòng dịch.`
            : `Đã bỏ cô lập key ${item.masked} và đưa về trạng thái Sẵn sàng.`
        );
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Không thể thay đổi trạng thái cô lập key.');
      } finally {
        setVaultBusy(false);
      }
      return;
    }

    onChangeConfig((prev) => {
      const updateList = (list: GeminiKeyItem[]) =>
        list.map((k) =>
          k.id === item.id
            ? {
                ...k,
                status: nextIsolate ? ('isolated' as const) : ('ready' as const),
                isolatedAt: nextIsolate ? Date.now() : undefined,
                isolatedReason: nextIsolate ? finalReason : undefined,
                ...(nextIsolate ? {} : { lastError: undefined }),
              }
            : k
        );
      if (provider === 'gemini') {
        return { ...prev, geminiKeys: updateList(prev.geminiKeys) };
      }
      const nextXingchi = updateList(prev.xingchi.apiKeys || []);
      return {
        ...prev,
        xingchi: {
          ...prev.xingchi,
          apiKeys: nextXingchi,
          bearerToken:
            nextXingchi.find((k) => k.status === 'active' || k.status === 'ready')?.key || '',
        },
      };
    });
    setPerfSnapshot(getAiPerformanceSnapshot());
    setStatusMsg(
      nextIsolate
        ? `Đã cô lập key ${item.masked}. Hệ thống sẽ bỏ qua key này khi dịch.`
        : `Đã bỏ cô lập key ${item.masked}.`
    );
  };

  const handleStartEditKey = (item: GeminiKeyItem) => {
    setEditingKeyId(item.id);
    setEditLabel(item.label || '');
    setEditNewKey('');
    setEditResetStats(false);
    setErrorMsg(null);
  };

  const handleSaveEditKey = async (provider: 'gemini' | 'xingchi', item: GeminiKeyItem) => {
    setErrorMsg(null);
    setStatusMsg(null);
    const trimmedNewKey = editNewKey.trim();
    if (trimmedNewKey && trimmedNewKey.length < 12) {
      setErrorMsg('API Key mới phải có ít nhất 12 ký tự.');
      return;
    }
    const cleanLabel = editLabel.trim().slice(0, 80);

    if (item.source === 'db') {
      setVaultBusy(true);
      try {
        const updated = await updateDbKey(provider, {
          id: item.id,
          label: cleanLabel,
          ...(trimmedNewKey ? { newKey: trimmedNewKey } : {}),
          resetStats: editResetStats,
        });
        replaceProviderKeys(provider, updated, true);
        if (editResetStats) {
          resetKeyStatsLocal(provider, item.masked);
        }
        if (trimmedNewKey) {
          const nextMask = maskKeyString(trimmedNewKey);
          syncLocalCacheStatus(provider, (m, id) => id === item.id || m === item.masked, {
            masked: nextMask,
            key: trimmedNewKey,
          });
        }
        setEditingKeyId(null);
        setEditNewKey('');
        setPerfSnapshot(getAiPerformanceSnapshot());
        setStatusMsg(`Đã cập nhật thông tin cho key ${trimmedNewKey ? maskKeyString(trimmedNewKey) : item.masked}.`);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Không thể lưu chỉnh sửa key.');
      } finally {
        setVaultBusy(false);
      }
      return;
    }

    const nextMasked = trimmedNewKey ? maskKeyString(trimmedNewKey) : item.masked;
    if (editResetStats) {
      resetKeyStatsLocal(provider, item.masked);
    }
    onChangeConfig((prev) => {
      const updateList = (list: GeminiKeyItem[]) =>
        list.map((k) =>
          k.id === item.id
            ? {
                ...k,
                label: cleanLabel,
                ...(trimmedNewKey ? { key: trimmedNewKey, masked: nextMasked } : {}),
                ...(editResetStats
                  ? { errorCount: 0, totalCalls: k.usageCount, lastError: undefined, lastErrorAt: undefined }
                  : {}),
              }
            : k
        );
      if (provider === 'gemini') {
        return { ...prev, geminiKeys: updateList(prev.geminiKeys) };
      }
      const nextXingchi = updateList(prev.xingchi.apiKeys || []);
      return {
        ...prev,
        xingchi: {
          ...prev.xingchi,
          apiKeys: nextXingchi,
          bearerToken:
            nextXingchi.find((k) => k.status === 'active')?.key || nextXingchi[0]?.key || '',
        },
      };
    });
    setEditingKeyId(null);
    setEditNewKey('');
    setPerfSnapshot(getAiPerformanceSnapshot());
    setStatusMsg(`Đã cập nhật key ${nextMasked}.`);
  };

  const handleResetSingleKeyStats = async (provider: 'gemini' | 'xingchi', item: GeminiKeyItem) => {
    setErrorMsg(null);
    resetKeyStatsLocal(provider, item.masked);
    if (item.source === 'db') {
      setVaultBusy(true);
      try {
        const updated = await resetDbKeyStats(provider, item.id);
        replaceProviderKeys(provider, updated, true);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Không thể đặt lại thống kê lỗi.');
      } finally {
        setVaultBusy(false);
      }
    } else {
      onChangeConfig((prev) => ({
        ...prev,
        ...(provider === 'gemini'
          ? {
              geminiKeys: prev.geminiKeys.map((k) =>
                k.id === item.id
                  ? { ...k, errorCount: 0, totalCalls: k.usageCount, lastError: undefined, lastErrorAt: undefined }
                  : k
              ),
            }
          : {
              xingchi: {
                ...prev.xingchi,
                apiKeys: (prev.xingchi.apiKeys || []).map((k) =>
                  k.id === item.id
                    ? { ...k, errorCount: 0, totalCalls: k.usageCount, lastError: undefined, lastErrorAt: undefined }
                    : k
                ),
              },
            }),
      }));
    }
    setPerfSnapshot(getAiPerformanceSnapshot());
    setStatusMsg(`Đã xóa thống kê lỗi của key ${item.masked}.`);
  };

  const handleIsolateErroredKeys = async (provider: 'gemini' | 'xingchi') => {
    setErrorMsg(null);
    setStatusMsg(null);
    const sourceList = provider === 'gemini' ? aiConfig.geminiKeys : aiConfig.xingchi.apiKeys || [];
    const targets = sourceList
      .map((k, idx) => getMergedKeyMetrics(provider, k, idx))
      .filter((m) => m.hasProblem && !m.isIsolated);

    if (targets.length === 0) {
      setStatusMsg('Không còn key báo lỗi nào chưa được cô lập.');
      return;
    }

    for (const t of targets) {
      setKeyIsolatedLocal(provider, t.item.masked, true, t.lastError || 'Cô lập hàng loạt key lỗi');
      syncLocalCacheStatus(provider, (m, id) => id === t.item.id || m === t.item.masked, {
        status: 'isolated',
      });
    }

    const dbIds = targets.filter((t) => t.item.source === 'db').map((t) => t.item.id);
    if (isDbVaultReady && dbIds.length > 0) {
      setVaultBusy(true);
      try {
        const updated = await isolateErroredDbKeys(provider, dbIds, 'Cô lập hàng loạt key báo lỗi');
        replaceProviderKeys(provider, updated, true);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Không thể cô lập hàng loạt key trên Database.');
      } finally {
        setVaultBusy(false);
      }
    }

    const targetIdSet = new Set(targets.map((t) => t.item.id));
    onChangeConfig((prev) => {
      const updateList = (list: GeminiKeyItem[]) =>
        list.map((k) =>
          targetIdSet.has(k.id)
            ? {
                ...k,
                status: 'isolated' as const,
                isolatedAt: Date.now(),
                isolatedReason: k.lastError || 'Cô lập hàng loạt key báo lỗi',
              }
            : k
        );
      return provider === 'gemini'
        ? { ...prev, geminiKeys: updateList(prev.geminiKeys) }
        : { ...prev, xingchi: { ...prev.xingchi, apiKeys: updateList(prev.xingchi.apiKeys || []) } };
    });

    setPerfSnapshot(getAiPerformanceSnapshot());
    setStatusMsg(`Đã cô lập ${targets.length} key đang báo lỗi / hết quota.`);
  };

  const handleResetAllKeyStats = async (provider: 'gemini' | 'xingchi') => {
    setErrorMsg(null);
    setStatusMsg(null);
    resetKeyStatsLocal(provider);
    if (isDbVaultReady) {
      setVaultBusy(true);
      try {
        const updated = await resetDbKeyStats(provider);
        replaceProviderKeys(provider, updated, true);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Không thể xóa thống kê lỗi trên Database.');
      } finally {
        setVaultBusy(false);
      }
    }
    onChangeConfig((prev) => {
      const clearList = (list: GeminiKeyItem[]) =>
        list.map((k) => ({
          ...k,
          errorCount: 0,
          totalCalls: k.usageCount,
          lastError: undefined,
          lastErrorAt: undefined,
        }));
      return provider === 'gemini'
        ? { ...prev, geminiKeys: clearList(prev.geminiKeys) }
        : { ...prev, xingchi: { ...prev.xingchi, apiKeys: clearList(prev.xingchi.apiKeys || []) } };
    });
    setPerfSnapshot(getAiPerformanceSnapshot());
    setStatusMsg('Đã đặt lại toàn bộ thống kê số lần lỗi & cooldown.');
  };

  const handleDeleteIsolatedKeys = async (provider: 'gemini' | 'xingchi') => {
    setErrorMsg(null);
    setStatusMsg(null);
    const sourceList = provider === 'gemini' ? aiConfig.geminiKeys : aiConfig.xingchi.apiKeys || [];
    const isolatedTargets = sourceList
      .map((k, idx) => getMergedKeyMetrics(provider, k, idx))
      .filter((m) => m.isIsolated);

    if (isolatedTargets.length === 0) {
      setConfirmDeleteIsolated(false);
      setStatusMsg('Hiện không có key nào đang cô lập để xóa.');
      return;
    }

    const dbIds = isolatedTargets.filter((t) => t.item.source === 'db').map((t) => t.item.id);
    if (isDbVaultReady && dbIds.length > 0) {
      setVaultBusy(true);
      try {
        const updated = await deleteDbKeys(provider, 'isolated', undefined, dbIds);
        replaceProviderKeys(provider, updated, true);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Không thể xóa key cô lập khỏi Database.');
        setConfirmDeleteIsolated(false);
        setVaultBusy(false);
        return;
      } finally {
        setVaultBusy(false);
      }
    }

    for (const t of isolatedTargets) {
      removeKeyStatsLocal(provider, t.item.masked);
      syncLocalCacheStatus(provider, (m, id) => id === t.item.id || m === t.item.masked, {
        remove: true,
      });
    }

    const isolatedIds = new Set(isolatedTargets.map((t) => t.item.id));
    onChangeConfig((prev) => {
      if (provider === 'gemini') {
        return {
          ...prev,
          geminiKeys: prev.geminiKeys.filter((k) => !isolatedIds.has(k.id)),
        };
      }
      const kept = (prev.xingchi.apiKeys || []).filter((k) => !isolatedIds.has(k.id));
      return {
        ...prev,
        xingchi: {
          ...prev.xingchi,
          apiKeys: kept,
          bearerToken: kept.find((k) => k.status === 'active')?.key || kept[0]?.key || '',
        },
      };
    });

    setConfirmDeleteIsolated(false);
    setPerfSnapshot(getAiPerformanceSnapshot());
    setStatusMsg(`Đã xóa ${isolatedTargets.length} key đang cô lập.`);
  };

  const handleDeleteSingleKey = async (provider: 'gemini' | 'xingchi', item: GeminiKeyItem) => {
    setErrorMsg(null);
    removeKeyStatsLocal(provider, item.masked);
    syncLocalCacheStatus(provider, (m, id) => id === item.id || m === item.masked, { remove: true });
    if (item.source === 'db') {
      setVaultBusy(true);
      try {
        const updated = await deleteDbKeys(provider, 'single', item.id);
        replaceProviderKeys(provider, updated, true);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Không thể xóa key khỏi Database.');
      } finally {
        setVaultBusy(false);
      }
      setPerfSnapshot(getAiPerformanceSnapshot());
      return;
    }

    onChangeConfig((prev) => {
      if (provider === 'gemini') {
        return {
          ...prev,
          geminiKeys: prev.geminiKeys.filter((k) => k.id !== item.id),
        };
      }
      const remaining = (prev.xingchi.apiKeys || []).filter((k) => k.id !== item.id);
      return {
        ...prev,
        xingchi: {
          ...prev.xingchi,
          apiKeys: remaining,
          bearerToken:
            remaining.find((k) => k.source !== 'db' && k.status === 'active')?.key ||
            remaining.find((k) => k.source !== 'db')?.key ||
            '',
        },
      };
    });
    setPerfSnapshot(getAiPerformanceSnapshot());
  };

  const handleResetAllKeys = async (provider: 'gemini' | 'xingchi') => {
    setErrorMsg(null);
    const sourceList = provider === 'gemini' ? aiConfig.geminiKeys : aiConfig.xingchi.apiKeys || [];
    for (const k of sourceList) {
      setKeyIsolatedLocal(provider, k.masked, false);
    }
    if (isDbVaultReady) {
      setVaultBusy(true);
      try {
        const updated = await resetAllDbKeys(provider);
        replaceProviderKeys(provider, updated, true);
        setPerfSnapshot(getAiPerformanceSnapshot());
        setStatusMsg(`Đã khôi phục & bỏ cô lập toàn bộ key ${provider === 'gemini' ? 'Gemini' : 'XingchiAPI'} trong Database.`);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Không thể khôi phục kho key.');
      } finally {
        setVaultBusy(false);
      }
      return;
    }

    onChangeConfig((prev) => {
      if (provider === 'gemini') {
        return {
          ...prev,
          geminiKeys: prev.geminiKeys.map((k, idx) => ({
            ...k,
            status: idx === 0 ? 'active' : 'ready',
            lastError: undefined,
            isolatedAt: undefined,
            isolatedReason: undefined,
          })),
        };
      }
      const restored = (prev.xingchi.apiKeys || []).map((k, idx) => ({
        ...k,
        status: idx === 0 ? ('active' as const) : ('ready' as const),
        lastError: undefined,
        isolatedAt: undefined,
        isolatedReason: undefined,
      }));
      return {
        ...prev,
        xingchi: {
          ...prev.xingchi,
          apiKeys: restored,
          bearerToken: restored[0]?.key || prev.xingchi.bearerToken,
        },
      };
    });
    setPerfSnapshot(getAiPerformanceSnapshot());
  };

  const handleDeleteExhaustedKeys = async (provider: 'gemini' | 'xingchi') => {
    setErrorMsg(null);
    const sourceList = provider === 'gemini' ? aiConfig.geminiKeys : aiConfig.xingchi.apiKeys || [];
    const doomed = sourceList
      .map((k, idx) => getMergedKeyMetrics(provider, k, idx))
      .filter(
        (m) =>
          m.effectiveStatus === 'quota_exhausted' ||
          m.effectiveStatus === 'invalid' ||
          m.effectiveStatus === 'isolated'
      );
    for (const d of doomed) {
      removeKeyStatsLocal(provider, d.item.masked);
      syncLocalCacheStatus(provider, (m, id) => id === d.item.id || m === d.item.masked, {
        remove: true,
      });
    }

    if (isDbVaultReady) {
      setVaultBusy(true);
      try {
        const updated = await deleteDbKeys(provider, 'exhausted');
        replaceProviderKeys(provider, updated, true);
        setPerfSnapshot(getAiPerformanceSnapshot());
        setStatusMsg('Đã dọn dẹp các key hết quota / cô lập / không hợp lệ khỏi Database.');
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Không thể dọn key lỗi.');
      } finally {
        setVaultBusy(false);
      }
      return;
    }

    const doomedIds = new Set(doomed.map((d) => d.item.id));
    onChangeConfig((prev) => {
      if (provider === 'gemini') {
        return {
          ...prev,
          geminiKeys: prev.geminiKeys.filter((k) => !doomedIds.has(k.id)),
        };
      }
      const kept = (prev.xingchi.apiKeys || []).filter((k) => !doomedIds.has(k.id));
      return {
        ...prev,
        xingchi: {
          ...prev.xingchi,
          apiKeys: kept,
          bearerToken:
            kept.find((k) => k.status === 'active')?.key || kept[0]?.key || '',
        },
      };
    });
    setPerfSnapshot(getAiPerformanceSnapshot());
  };

  const handleFetchXingchiModels = async () => {
    setDiscoveringXingchi(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const models = await discoverXingchiModels(aiConfig.xingchi);
      const nextCatalog =
        models.length > 0 ? Array.from(new Set(models)) : [...DEFAULT_XINGCHI_MODELS];
      const currentMissing =
        models.length > 0 &&
        Boolean(aiConfig.xingchi.model) &&
        !nextCatalog.includes(aiConfig.xingchi.model);
      onChangeConfig((prev) => ({
        ...prev,
        xingchi: {
          ...prev.xingchi,
          discoveredModels: nextCatalog,
          model: prev.xingchi.model || nextCatalog[0] || 'gpt-6.1-sol',
        },
      }));
      setStatusMsg(
        models.length > 0
          ? currentMissing
            ? `Đã tải ${models.length} model từ XingchiAPI (${models.join(', ')}). Lưu ý: model đang chọn "${aiConfig.xingchi.model}" KHÔNG có trong danh mục key hiện tại — nên đổi sang "${nextCatalog[0]}".`
            : `Đã tải ${models.length} model từ máy chủ XingchiAPI (${models.join(', ')}).`
          : `Không nhận được danh mục model mới từ máy chủ; giữ mặc định (${nextCatalog.join(', ')}).`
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
          className="w-full px-3 py-2 text-xs font-mono-code rounded-lg border border-[var(--line-2)] bg-[var(--page)] text-[var(--ink)]"
        >
          {options.map((m) => (
            <option key={m.id} value={m.id}>
              {m.label}
            </option>
          ))}
        </select>
      );
    }

    if (slot.provider === 'index_translate') {
      const presetIds = INDEX_TRANSLATE_PRESET_MODELS.map((m) => m.id as string);
      return (
        <div className="space-y-1.5">
          <select
            value={presetIds.includes(slot.model) ? slot.model : '__custom__'}
            onChange={(e) => {
              if (e.target.value !== '__custom__') onChangeModel(e.target.value);
            }}
            className="w-full px-3 py-2 text-xs font-mono-code rounded-lg border border-[var(--line-2)] bg-[var(--page)] text-[var(--ink)]"
          >
            {INDEX_TRANSLATE_PRESET_MODELS.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
            {!presetIds.includes(slot.model) && slot.model && (
              <option value="__custom__">{slot.model} (tùy chỉnh)</option>
            )}
          </select>
          <input
            type="text"
            value={slot.model}
            onChange={(e) => onChangeModel(e.target.value)}
            placeholder="Mặc định: Index-Translate-35B-A3B"
            className="w-full px-3 py-1.5 text-xs font-mono-code rounded-lg border border-[var(--line)] bg-[var(--page)] text-[var(--ink)]"
          />
        </div>
      );
    }

    if (slot.provider === 'free_openai') {
      const preset = getFreeOpenAIPreset(aiConfig.freeOpenAI?.presetId);
      const suggested = preset.suggestedModels.map((m) => m.id);
      return (
        <div className="space-y-1.5">
          {suggested.length > 0 && (
            <select
              value={suggested.includes(slot.model) ? slot.model : '__custom__'}
              onChange={(e) => {
                if (e.target.value !== '__custom__') onChangeModel(e.target.value);
              }}
              className="w-full px-3 py-2 text-xs font-mono-code rounded-lg border border-[var(--line-2)] bg-[var(--page)] text-[var(--ink)]"
            >
              {preset.suggestedModels.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
              {!suggested.includes(slot.model) && slot.model && (
                <option value="__custom__">{slot.model} (tùy chỉnh)</option>
              )}
            </select>
          )}
          <input
            type="text"
            value={slot.model}
            onChange={(e) => onChangeModel(e.target.value)}
            placeholder={preset.defaultModel || DEFAULT_FREE_OPENAI_MODEL}
            className="w-full px-3 py-1.5 text-xs font-mono-code rounded-lg border border-[var(--line)] bg-[var(--page)] text-[var(--ink)]"
          />
        </div>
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
          className="w-full px-3 py-2 text-xs font-mono-code rounded-lg border border-[var(--line-2)] bg-[var(--page)] text-[var(--ink)]"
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
          placeholder="Nhập tên model XingchiAPI, vd: gpt-6.1-sol"
          className="w-full px-3 py-1.5 text-xs font-mono-code rounded-lg border border-[var(--line)] bg-[var(--page)] text-[var(--ink)]"
        />
      </div>
    );
  };

  const getKeyStatusLabel = (status: GeminiKeyItem['status']) => {
    switch (status) {
      case 'active':
        return { text: 'Đang dùng', cls: 'text-[var(--accent-text)]' };
      case 'ready':
        return { text: 'Sẵn sàng', cls: 'text-[var(--muted)]' };
      case 'quota_exhausted':
        return { text: 'Hết quota', cls: 'text-[#9A3412] dark:text-[#E07A5F]' };
      case 'invalid':
        return { text: 'Không hợp lệ', cls: 'text-[var(--bad)]' };
      case 'isolated':
        return { text: 'Đang cô lập', cls: 'text-[#7C2D12] dark:text-[#FDBA74]' };
    }
  };

  return (
    <div className="mx-auto max-w-[1440px] px-4 sm:px-7 py-6 sm:py-8 space-y-7">
      <div className="flex flex-wrap items-end justify-between gap-4 pb-5 border-b border-[var(--line)]">
        <div className="space-y-1.5">
          <div className="flex items-center gap-2 text-xs font-medium text-[var(--muted)]">
            <span className="font-semibold uppercase tracking-[0.06em] text-[var(--accent-text)]">
              Thiết Lập Thư Phòng
            </span>
            <span aria-hidden="true">·</span>
            <span>Dự Phòng Hai Tầng</span>
          </div>
          <h1 className="font-display text-3xl sm:text-4xl font-semibold tracking-tight text-[var(--ink)]">
            Cấu Hình AI Toàn Website &amp; Kho Key
          </h1>
          <p className="text-sm text-[var(--muted)]">
            Chọn 1 <strong>Model AI Chính</strong> và 1 <strong>Model AI Phụ</strong> từ các provider đã kết nối. Mọi tác vụ dịch truyện và sửa lỗi Hán tự sẽ chạy Model Chính trước, nếu gặp lỗi tự động gọi Model Phụ.
          </p>
        </div>

        <button
          type="button"
          onClick={handleTestWebsitePipeline}
          disabled={testingPipeline}
          className="inline-flex items-center gap-1.5 h-10 px-5 text-xs font-semibold rounded-full bg-[var(--accent)] text-[var(--accent-ink)] hover:bg-[var(--accent-hi)] disabled:opacity-50 cursor-pointer transition-colors"
        >
          {testingPipeline ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <Play className="w-3.5 h-3.5" />
          )}
          <span>Thử luồng Chính → Phụ</span>
        </button>
      </div>

      {/* Model Latency / Reliability & 429 Cooldown Pool */}
      {(() => {
        const modelStats = Object.values(perfSnapshot.models).sort(
          (a, b) => b.lastUsedAt - a.lastUsedAt
        );
        const now = Date.now();
        const cooldownEntries = Object.entries(perfSnapshot.cooldowns)
          .map(([id, rec]) => ({
            id,
            remainingSec: Math.max(0, Math.ceil((rec.cooldownUntil - now) / 1000)),
            strikes: rec.strikes,
          }))
          .filter((e) => e.remainingSec > 0)
          .sort((a, b) => b.remainingSec - a.remainingSec);

        return (
          <div className="tendly-card p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <Activity className="w-4 h-4 text-[var(--accent-text)]" />
                <div>
                  <h2 className="text-sm font-semibold text-[var(--ink)]">
                    Hiệu suất Model &amp; Cooldown 429
                  </h2>
                  <p className="text-[11.5px] text-[var(--muted)]">
                    Theo dõi độ trễ trung bình, tỷ lệ thành công và các API Key đang tạm nghỉ do chạm giới hạn 429.
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setPerfSnapshot(getAiPerformanceSnapshot())}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs rounded-lg border border-[var(--line)] text-[var(--ink)] hover:bg-[var(--card)] cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Làm mới</span>
                </button>
                {cooldownEntries.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      clearAllKeyCooldowns();
                      setPerfSnapshot(getAiPerformanceSnapshot());
                      setStatusMsg('Đã xóa toàn bộ thời gian tạm nghỉ (cooldown 429) của API Key.');
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs rounded-lg border border-[#9A3412]/30 text-[var(--bad)] hover:bg-[#9A3412]/10 cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Xóa cooldown ({cooldownEntries.length})</span>
                  </button>
                )}
                {modelStats.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      resetAllAiStats();
                      setPerfSnapshot(getAiPerformanceSnapshot());
                      setStatusMsg('Đã đặt lại thống kê hiệu suất model.');
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs rounded-lg border border-[var(--line)] text-[var(--muted)] hover:text-[var(--ink)] cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Đặt lại thống kê</span>
                  </button>
                )}
              </div>
            </div>

            {modelStats.length === 0 && cooldownEntries.length === 0 ? (
              <p className="text-xs text-[var(--muted)] py-1">
                Chưa có số liệu cuộc gọi nào trên trình duyệt này. Thống kê sẽ tự cập nhật sau khi bạn dịch hoặc kiểm tra AI.
              </p>
            ) : (
              <div className="space-y-3">
                {modelStats.length > 0 && (
                  <div className="overflow-x-auto border border-[var(--line)] rounded-lg">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="bg-[var(--card)]/70 border-b border-[var(--line)] text-[var(--muted)]">
                          <th className="text-left px-3 py-2 font-medium">Provider</th>
                          <th className="text-left px-3 py-2 font-medium">Model</th>
                          <th className="text-right px-3 py-2 font-medium">Độ trễ TB</th>
                          <th className="text-right px-3 py-2 font-medium">Thành công</th>
                          <th className="text-right px-3 py-2 font-medium">Lỗi</th>
                          <th className="text-right px-3 py-2 font-medium">429</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--line)]">
                        {modelStats.slice(0, 12).map((st) => {
                          const avgMs =
                            st.successCount > 0
                              ? Math.round(st.totalLatencyMs / st.successCount)
                              : null;
                          return (
                            <tr key={st.key}>
                              <td className="px-3 py-2 uppercase text-[10.5px] font-semibold text-[var(--muted)]">
                                {st.provider}
                              </td>
                              <td className="px-3 py-2 font-mono-code text-[11.5px] text-[var(--ink)]">
                                {st.model}
                              </td>
                              <td className="px-3 py-2 text-right tabular-nums text-[var(--ink)]">
                                {avgMs !== null ? `${avgMs} ms` : '—'}
                              </td>
                              <td className="px-3 py-2 text-right tabular-nums text-[var(--accent-text)] font-medium">
                                {st.successCount}
                              </td>
                              <td className="px-3 py-2 text-right tabular-nums text-[var(--muted)]">
                                {st.failCount}
                              </td>
                              <td className="px-3 py-2 text-right tabular-nums text-[var(--bad)]">
                                {st.rateLimitCount}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}

                {cooldownEntries.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2 text-[11px]">
                    <span className="font-medium text-[var(--bad)]">
                      Key đang tạm nghỉ 429:
                    </span>
                    {cooldownEntries.slice(0, 10).map((entry) => (
                      <span
                        key={entry.id}
                        className="px-2 py-0.5 rounded border border-[#9A3412]/30 bg-[#9A3412]/5 text-[var(--bad)] font-mono-code tabular-nums"
                      >
                        {entry.id} · {entry.remainingSec}s (×{entry.strikes})
                      </span>
                    ))}
                    {cooldownEntries.length > 10 && (
                      <span className="text-[var(--muted)]">
                        +{cooldownEntries.length - 10} key khác
                      </span>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        );
      })()}

      {/* Database Key Vault & Zero Plaintext Security Banner */}
      <div className="tendly-card p-5 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div
              className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                isDbVaultReady
                  ? 'bg-[#213a26]/10 text-[#213a26] dark:bg-[#8ec99a]/15 dark:text-[#8ec99a]'
                  : 'bg-[#9A3412]/10 text-[#9A3412] dark:text-[#E07A5F]'
              }`}
            >
              {isDbVaultReady ? (
                <ShieldCheck className="w-5 h-5" />
              ) : (
                <Database className="w-5 h-5" />
              )}
            </div>
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-semibold text-[var(--ink)]">
                  Kho Lưu Trữ API Key Trong Database (Zero Plaintext)
                </h2>
                {isDbVaultReady ? (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-[#213a26] text-[#fdfbf3] dark:bg-[#8ec99a] dark:text-[#0d1910]">
                    <Lock className="w-3 h-3" />
                    <span>
                      Đã bật AES-256-GCM ·{' '}
                      {dbVaultInfo?.mode === 'postgres' ? 'PostgreSQL Direct' : 'RLS Locked'}
                    </span>
                  </span>
                ) : dbVaultError ? (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-[#9A3412]/12 text-[var(--bad)]">
                    Lỗi kết nối Kho Key
                  </span>
                ) : dbVaultInfo?.missingTable ? (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-[#9A3412]/12 text-[var(--bad)]">
                    Chưa chạy SQL Schema
                  </span>
                ) : dbVaultInfo?.configured && !dbVaultInfo?.encryptionReady ? (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-[#9A3412]/12 text-[var(--bad)]">
                    Thiếu khóa mã hóa
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-[#9A3412]/12 text-[var(--bad)]">
                    Chưa kết nối Database Key Vault
                  </span>
                )}
              </div>

              {isDbVaultReady ? (
                <p className="text-xs text-[var(--muted)] leading-relaxed">
                  API Key được mã hóa bằng <strong>AES-256-GCM</strong> trên máy chủ trước khi ghi vào bảng{' '}
                  <code className="font-mono-code text-[11px]">public.ai_provider_keys</code> (RLS chặn toàn bộ truy cập từ trình duyệt). Trình duyệt chỉ nhận chuỗi che dấu (<code className="font-mono-code text-[11px]">AIza••••1234</code>).
                  {!dbVaultInfo?.hasDedicatedEncryptionSecret && (
                    <span className="block mt-1 text-[#9A3412] dark:text-[#E07A5F]">
                      Khuyên dùng: Hãy thêm biến môi trường <code className="font-mono-code">API_KEY_ENCRYPTION_SECRET</code> trên máy chủ để tách biệt khóa mã hóa khỏi Database key.
                    </span>
                  )}
                </p>
              ) : dbVaultError ? (
                <div className="text-xs text-[var(--bad)] leading-relaxed space-y-1">
                  <p>
                    <strong>Chi tiết lỗi từ máy chủ:</strong> {dbVaultError}
                  </p>
                  <p className="text-[var(--muted)]">
                    Kiểm tra lại giá trị <code className="font-mono-code">SUPABASE_SERVICE_ROLE_KEY</code>,{' '}
                    <code className="font-mono-code">VITE_SUPABASE_URL</code> (dạng <code className="font-mono-code">https://xxx.supabase.co</code>) hoặc{' '}
                    <code className="font-mono-code">DATABASE_URL</code> (Pooler IPv4 port 6543), và đảm bảo đã <strong>Redeploy</strong> sau khi lưu biến trên Vercel.
                  </p>
                </div>
              ) : dbVaultInfo?.missingTable ? (
                <p className="text-xs text-[var(--bad)] leading-relaxed">
                  Supabase thiếu bảng <code className="font-mono-code">ai_provider_keys</code> /{' '}
                  <code className="font-mono-code">ai_settings</code>. Hãy mở Supabase SQL Editor và chạy toàn bộ file{' '}
                  <code className="font-mono-code">supabase/shared_schema.sql</code> rồi bấm Làm mới.
                </p>
              ) : dbVaultInfo?.configured && !dbVaultInfo?.encryptionReady ? (
                <p className="text-xs text-[var(--bad)] leading-relaxed">
                  Máy chủ đã kết nối Database nhưng chưa có <code className="font-mono-code">API_KEY_ENCRYPTION_SECRET</code> hợp lệ (cần tối thiểu 16 ký tự) để mã hóa AES-256-GCM.
                </p>
              ) : (
                <div className="text-xs text-[var(--muted)] leading-relaxed space-y-2">
                  <p>
                    Để lưu API Key trực tiếp vào Supabase an toàn, máy chủ cần nhận được{' '}
                    <code className="font-mono-code">SUPABASE_SERVICE_ROLE_KEY</code> (+{' '}
                    <code className="font-mono-code">VITE_SUPABASE_URL</code>) hoặc{' '}
                    <code className="font-mono-code">DATABASE_URL</code> cùng với{' '}
                    <code className="font-mono-code">API_KEY_ENCRYPTION_SECRET</code>.
                  </p>
                  {healthInfo && (
                    <div className="p-2.5 rounded-lg bg-[var(--card-2)] border border-[var(--line)] text-[11px] font-mono-code space-y-1">
                      <div className="font-sans font-semibold text-[var(--ink)]">
                        Trạng thái biến môi trường bản build hiện tại đang nhận:
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1">
                        <span>VITE_SUPABASE_URL: {healthInfo.hasSupabaseUrl ? '✓ Đã nhận' : '✗ Chưa có'}</span>
                        <span>SUPABASE_SERVICE_ROLE_KEY: {healthInfo.hasServiceRoleKey ? '✓ Đã nhận' : '✗ Chưa có'}</span>
                        <span>DATABASE_URL: {healthInfo.hasDatabaseUrl ? '✓ Đã nhận' : '✗ Chưa có'}</span>
                        <span>API_KEY_ENCRYPTION_SECRET: {healthInfo.hasDedicatedEncryptionSecret ? '✓ Đã nhận (>=16 ký tự)' : '✗ Chưa có / quá ngắn'}</span>
                      </div>
                      <div className="font-sans text-[11px] text-[var(--bad)] pt-0.5">
                        Nếu bạn mới thêm/sửa trên Vercel (mục Environment Variables chỉ áp dụng sau khi build lại), hãy vào Vercel → Deployments → <strong>Redeploy</strong> và kiểm tra biến đã bật cho cả Production/Preview chưa.
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {(isDbVaultReady ||
              Boolean(
                localCache &&
                  (localCache.geminiKeys.length > 0 || localCache.xingchiKeys.length > 0)
              )) && (
              <button
                type="button"
                onClick={() => void handleTestAllKeys()}
                disabled={testingAllKeys}
                className="inline-flex items-center gap-1.5 h-8 px-3.5 text-xs font-semibold rounded-full border border-[var(--accent)]/45 bg-[var(--card)] text-[var(--accent-text)] hover:bg-[var(--accent-soft)] disabled:opacity-60 cursor-pointer shrink-0 transition-colors"
                title="Ping kiểm tra sống/chết và độ trễ của toàn bộ API key Gemini & XingchiAPI"
              >
                {testingAllKeys ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Activity className="w-3.5 h-3.5" />
                )}
                <span>{testingAllKeys ? 'Đang kiểm tra...' : 'Kiểm tra tất cả key'}</span>
              </button>
            )}
            {isDbVaultReady && (
              <span
                className="inline-flex items-center gap-1.5 h-8 px-3 text-[11px] font-medium rounded-full border border-[var(--accent)]/30 bg-[var(--accent-soft)]/50 text-[var(--accent-text)] shrink-0"
                title="API Key chỉ lưu mã hóa trên máy chủ và không bao giờ tải dạng rõ về trình duyệt"
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>Chỉ lưu mã hóa trên máy chủ</span>
              </span>
            )}
            {onRefreshDbVault && (
              <button
                type="button"
                onClick={() => {
                  loadHealthInfo();
                  void onRefreshDbVault();
                }}
                disabled={dbVaultLoading}
                className="inline-flex items-center gap-1.5 h-8 px-3.5 text-xs font-medium rounded-full border border-[var(--line-2)] text-[var(--ink)] hover:bg-[var(--card-2)] cursor-pointer shrink-0"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${dbVaultLoading ? 'animate-spin' : ''}`} />
                <span>Làm mới kho</span>
              </button>
            )}
          </div>
        </div>

        {keyTestReport && keyTestReport.results.length > 0 && (
          <div className="p-3.5 rounded-xl border border-[var(--line)] bg-[var(--card-2)] space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="font-semibold text-[var(--ink)] flex flex-wrap items-center gap-2">
                <span>
                  Kết quả kiểm tra {keyTestReport.results.length} API Key (
                  {keyTestReport.source === 'local_cache' ? 'localStorage' : 'Database'})
                </span>
                <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-[var(--accent)]/15 text-[var(--accent-text)]">
                  {keyTestReport.results.filter((r) => r.status === 'ok').length} sống
                </span>
                {keyTestReport.results.some((r) => r.status !== 'ok') && (
                  <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-[#9A3412]/15 text-[var(--bad)]">
                    {keyTestReport.results.filter((r) => r.status !== 'ok').length} lỗi / hết quota
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2 text-[11px] text-[var(--muted)]">
                {keyTestReport.results.some((r) => r.status === 'ok') && (
                  <button
                    type="button"
                    disabled={applyingTestAction !== null}
                    onClick={() => void handlePromoteFastestKeysFromReport()}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full border border-[var(--accent)]/40 bg-[var(--card)] text-[var(--accent-text)] font-medium hover:bg-[var(--accent-soft)] disabled:opacity-50 cursor-pointer"
                  >
                    {applyingTestAction === 'fastest' ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <Zap className="w-3 h-3" />
                    )}
                    <span>Ưu tiên key nhanh nhất</span>
                  </button>
                )}
                {keyTestReport.results.some(
                  (r) => r.status === 'invalid' || r.status === 'quota_exhausted'
                ) && (
                  <button
                    type="button"
                    disabled={applyingTestAction !== null}
                    onClick={() => void handleFlagDeadKeysFromReport()}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full border border-[#9A3412]/35 bg-[var(--card)] text-[var(--bad)] font-medium hover:bg-[#9A3412]/10 disabled:opacity-50 cursor-pointer"
                  >
                    {applyingTestAction === 'flag' ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <Ban className="w-3 h-3" />
                    )}
                    <span>Đánh dấu key lỗi</span>
                  </button>
                )}
                <span>Lúc {new Date(keyTestReport.testedAt).toLocaleTimeString('vi-VN')}</span>
                <button
                  type="button"
                  onClick={() => setKeyTestReport(null)}
                  className="p-1 rounded-md hover:bg-[var(--card-3)] cursor-pointer"
                  aria-label="Đóng kết quả kiểm tra"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-2 max-h-60 overflow-y-auto pr-0.5">
              {keyTestReport.results.map((item) => {
                const badgeClass =
                  item.status === 'ok'
                    ? 'bg-[var(--accent)]/15 text-[var(--accent-text)]'
                    : item.status === 'quota_exhausted' || item.status === 'unavailable_503'
                    ? 'bg-[#B45309]/15 text-[#92400E] dark:text-[#FCD34D]'
                    : 'bg-[#9A3412]/15 text-[var(--bad)]';
                const statusLabel =
                  item.status === 'ok'
                    ? 'Sống'
                    : item.status === 'quota_exhausted'
                    ? '429 Hết quota'
                    : item.status === 'invalid'
                    ? 'Sai key'
                    : item.status === 'unavailable_503'
                    ? '503 Quá tải'
                    : item.status === 'timeout'
                    ? 'Timeout'
                    : 'Lỗi';
                return (
                  <div
                    key={`${item.provider}-${item.id}`}
                    className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--card)] text-[11px]"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="font-semibold uppercase text-[10px] text-[var(--muted)]">
                          {item.provider}
                        </span>
                        <span className="font-mono-code font-medium text-[var(--ink)] truncate">
                          {item.masked}
                        </span>
                      </div>
                      <div className="text-[var(--muted)] truncate mt-0.5">{item.message}</div>
                    </div>
                    <div className="flex flex-col items-end gap-0.5 shrink-0">
                      <span className={`px-2 py-0.5 rounded-full font-semibold ${badgeClass}`}>
                        {statusLabel}
                      </span>
                      <span className="font-mono-code tabular-nums text-[10px] text-[var(--muted)]">
                        {item.latencyMs} ms
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {localCache && (localCache.geminiKeys.length > 0 || localCache.xingchiKeys.length > 0) && (
          <div className="p-3.5 rounded-xl border border-[var(--accent)]/35 bg-[var(--accent-soft)]/60 flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs text-[var(--ink)] space-y-0.5">
              <div className="font-semibold text-[var(--accent-text)] flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                <span>
                  Chế độ gọi nhanh (localStorage) đang bật — {localCache.geminiKeys.length} Gemini ·{' '}
                  {localCache.xingchiKeys.length} XingchiAPI
                </span>
              </div>
              <div className="text-[11px] text-[var(--muted)]">
                Lưu lúc {new Date(localCache.syncedAt).toLocaleString('vi-VN')} · Bỏ qua truy vấn Database khi gọi AI. Chỉ dùng trên thiết bị cá nhân tin cậy.
              </div>
            </div>
            <button
              type="button"
              onClick={handleClearLocalKeyCache}
              className="inline-flex items-center gap-1.5 h-8 px-3 text-xs font-medium rounded-full border border-[var(--line-2)] bg-[var(--card)] text-[var(--ink)] hover:text-[#9A3412] hover:border-[#9A3412]/40 cursor-pointer shrink-0"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Xóa bản lưu máy</span>
            </button>
          </div>
        )}

        {isDbVaultReady && totalLegacyKeys > 0 && (
          <div className="p-3.5 rounded-xl border border-[#9A3412]/30 bg-[#9A3412]/5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-start gap-2.5 text-xs text-[var(--bad)]">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                Phát hiện <strong>{totalLegacyKeys} API Key</strong> cũ đang lưu dạng plaintext trong trình duyệt (<code className="font-mono-code">localStorage</code>). Bấm nút bên cạnh để mã hóa đẩy lên Database và xóa khỏi trình duyệt.
              </span>
            </div>
            <button
              type="button"
              onClick={() => void handleMigrateLegacyKeys()}
              disabled={migratingLegacy}
              className="inline-flex items-center gap-1.5 h-8 px-4 text-xs font-semibold rounded-full bg-[#213a26] text-[#fdfbf3] dark:bg-[#8ec99a] dark:text-[#0d1910] hover:opacity-90 cursor-pointer shrink-0"
            >
              {migratingLegacy ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Lock className="w-3.5 h-3.5" />
              )}
              <span>Mã hóa &amp; Chuyển lên Database ngay</span>
            </button>
          </div>
        )}
      </div>

      {/* Global Website Primary & Secondary AI Selector */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        {/* PRIMARY SLOT */}
        <div className="tendly-card p-5 border-2 border-[var(--accent)] space-y-3.5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--accent-text)]">
                Ưu tiên 1 · Model Chính
              </span>
              <h2 className="text-base font-semibold text-[var(--ink)]">
                Model AI Chính cho Website
              </h2>
            </div>
            <button
              type="button"
              onClick={() => setActiveTab(aiConfig.primarySlot.provider)}
              className="text-xs text-[var(--accent-text)] hover:underline cursor-pointer"
            >
              Mở cấu hình →
            </button>
          </div>

          <div className="space-y-2.5">
            <div>
              <label className="block text-xs font-medium text-[var(--muted)] mb-1">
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
                className="w-full px-3 py-2 text-xs font-medium rounded-lg border border-[var(--line-2)] bg-[var(--page)] text-[var(--ink)]"
              >
                <option value="gemini">Gemini Đa Key</option>
                <option value="xingchi">XingchiAPI (Codex)</option>
                <option value="index_translate">Index-Translate (Bilibili · Miễn phí)</option>
                <option value="free_openai">
                  API Miễn Phí ({getFreeOpenAIPreset(aiConfig.freeOpenAI?.presetId).shortName})
                </option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-[var(--muted)] mb-1">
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

          <p className="text-[11px] text-[var(--muted)]">
            Mọi tác vụ dịch chương, dịch hàng loạt, sửa lỗi chữ Hán đều gọi model này đầu tiên.
          </p>
        </div>

        {/* SECONDARY SLOT */}
        <div className="p-5 rounded-xl border border-[var(--line-2)] bg-[var(--card-2)]/70 space-y-3.5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[#78716C] dark:text-[#A8A29B]">
                Dự phòng · Model Phụ
              </span>
              <h2 className="text-base font-semibold text-[var(--ink)]">
                Model AI Phụ (Chạy khi Model Chính lỗi)
              </h2>
            </div>
            {aiConfig.secondarySlot && (
              <button
                type="button"
                onClick={() => setActiveTab(aiConfig.secondarySlot!.provider)}
                className="text-xs text-[var(--accent-text)] hover:underline cursor-pointer"
              >
                Mở cấu hình →
              </button>
            )}
          </div>

          <div className="space-y-2.5">
            <div>
              <label className="block text-xs font-medium text-[var(--muted)] mb-1">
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
                className="w-full px-3 py-2 text-xs font-medium rounded-lg border border-[var(--line-2)] bg-[var(--page)] text-[var(--ink)]"
              >
                <option value="">-- Không dùng Model phụ --</option>
                <option value="gemini">Gemini Đa Key</option>
                <option value="xingchi">XingchiAPI (Codex)</option>
                <option value="index_translate">Index-Translate (Bilibili · Miễn phí)</option>
                <option value="free_openai">
                  API Miễn Phí ({getFreeOpenAIPreset(aiConfig.freeOpenAI?.presetId).shortName})
                </option>
              </select>
            </div>

            {aiConfig.secondarySlot ? (
              <div>
                <label className="block text-xs font-medium text-[var(--muted)] mb-1">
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
              <div className="px-3 py-3 rounded-lg border border-dashed border-[var(--line-2)] text-xs text-[#78716C] dark:text-[#9D978E]">
                Chưa chọn Model phụ. Nếu Model chính gặp lỗi, hệ thống sẽ báo lỗi trực tiếp.
              </div>
            )}
          </div>

          <label className="inline-flex items-center gap-2 text-[11px] text-[var(--muted)] cursor-pointer">
            <input
              type="checkbox"
              checked={aiConfig.autoFallback}
              onChange={(e) =>
                onChangeConfig((prev) => ({ ...prev, autoFallback: e.target.checked }))
              }
              className="rounded accent-[var(--accent)]"
            />
            <span>Kích hoạt tự động chuyển sang Model phụ khi Model chính lỗi</span>
          </label>

          {aiConfig.autoFallback &&
            aiConfig.secondarySlot &&
            aiConfig.secondarySlot.provider === aiConfig.primarySlot.provider &&
            aiConfig.secondarySlot.model.trim() === aiConfig.primarySlot.model.trim() && (
              <div className="px-3 py-2 rounded-lg border border-[#B45309]/40 bg-[#FEF3C7]/60 dark:bg-[#451A03]/30 text-[11px] text-[#92400E] dark:text-[#FCD34D] flex items-start gap-2">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span>
                  Cảnh báo: Model phụ đang trùng cả <strong>provider</strong> và <strong>model</strong> với Model chính. Khi gặp lỗi quota/503, cơ chế dự phòng sẽ kém hiệu quả — nên chọn provider hoặc model khác.
                </span>
              </div>
            )}
        </div>
      </div>

      {statusMsg && (
        <div className="px-4 py-2.5 text-xs rounded-lg border border-[var(--accent)]/30 bg-[var(--accent)]/5 text-[var(--accent-text)]">
          {statusMsg}
        </div>
      )}
      {errorMsg && (
        <div className="px-4 py-2.5 text-xs rounded-lg border border-[#9A3412]/30 bg-[#9A3412]/5 text-[var(--bad)]">
          {errorMsg}
        </div>
      )}

      {/* Detailed Tab Switcher */}
      <div className="space-y-1.5">
        <div className="text-xs font-medium text-[var(--muted)]">
          Cài đặt kết nối &amp; danh sách model của từng Provider:
        </div>
        <div className="inline-flex flex-wrap items-center p-1 gap-0.5 rounded-lg bg-[var(--card-2)]">
          {(
            [
              { id: 'gemini' as const, label: `Kho Key Gemini (${aiConfig.geminiKeys.length})` },
              {
                id: 'xingchi' as const,
                label: `Kho Key XingchiAPI (${(aiConfig.xingchi.apiKeys || []).length})`,
              },
              {
                id: 'index_translate' as const,
                label: 'Index-Translate (Miễn phí)',
              },
              {
                id: 'free_openai' as const,
                label: `API Miễn Phí (${getFreeOpenAIPreset(aiConfig.freeOpenAI?.presetId).shortName})`,
              },
            ]
          ).map((tab) => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`px-4 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                activeTab === tab.id
                  ? 'bg-[var(--card)] text-[var(--ink)]'
                  : 'text-[var(--muted)]'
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
          <div className="p-6 rounded-xl border border-[var(--line)] bg-[var(--card-2)]/60 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <h2 className="text-base font-semibold text-[var(--ink)]">
                  Model &amp; Cơ chế xoay vòng API Key
                </h2>
                <p className="text-xs text-[var(--muted)] mt-0.5">
                  Khi key đang chạy gặp lỗi hết quota (429 / RESOURCE_EXHAUSTED) hoặc từ chối, hệ thống tự động nhảy sang key kế tiếp mà không ngắt quãng quá trình dịch.
                </p>
              </div>
              <button
                onClick={() => handleTestProvider('gemini')}
                disabled={testingProvider === 'gemini'}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-[var(--line-2)] text-[var(--ink)] hover:bg-[var(--card-2)] dark:hover:bg-[#1E2320] cursor-pointer"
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
                <label className="block text-xs font-medium text-[var(--muted)] mb-1">
                  Model Gemini
                </label>
                <select
                  value={aiConfig.geminiModel}
                  onChange={(e) =>
                    onChangeConfig((prev) => ({ ...prev, geminiModel: e.target.value }))
                  }
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[var(--line-2)] bg-[var(--page)] text-[var(--ink)]"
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
                  className="px-3 py-2 text-xs font-medium rounded-lg border border-[var(--accent)] text-[var(--accent-text)] hover:bg-[var(--accent)]/10 cursor-pointer"
                >
                  Đặt làm Model Chính
                </button>
                <button
                  type="button"
                  onClick={() => setAsSecondarySlot('gemini', aiConfig.geminiModel)}
                  className="px-3 py-2 text-xs font-medium rounded-lg border border-[var(--line-2)] text-[var(--muted)] hover:bg-[var(--card-2)] dark:hover:bg-[#1E2320] cursor-pointer"
                >
                  Đặt làm Model Phụ
                </button>
              </div>
            </div>

            <div className="text-xs text-[var(--muted)]">
              {healthInfo?.hasServerGeminiKey ? (
                <span className="inline-flex items-center gap-1.5 text-[var(--accent-text)]">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>Đã có GEMINI_API_KEY dự phòng trên máy chủ.</span>
                </span>
              ) : (
                <span>Nhập danh sách API key bên dưới để kích hoạt xoay vòng.</span>
              )}
            </div>

            {/* Bulk Key Import */}
            <div className="space-y-2 pt-2 border-t border-[var(--line)]">
              <div className="flex items-center justify-between">
                <label className="text-xs font-medium text-[var(--ink)]">
                  Import hàng loạt Gemini API Key (mỗi dòng 1 key hoặc cách nhau bằng dấu phẩy)
                </label>
                <label className="inline-flex items-center gap-1 text-xs text-[var(--accent-text)] hover:underline cursor-pointer">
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
                className="w-full px-3 py-2 text-xs font-mono-code rounded-lg border border-[var(--line-2)] bg-[var(--page)] text-[var(--ink)]"
              />
              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={vaultBusy}
                  onClick={() => void handleImportBulkKeys()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-[var(--accent)] text-[var(--accent-ink)] disabled:opacity-50 cursor-pointer"
                >
                  {vaultBusy ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <KeyRound className="w-3.5 h-3.5" />
                  )}
                  <span>{isDbVaultReady ? 'Mã hóa & Lưu vào Database' : 'Import vào hàng đợi Key'}</span>
                </button>
              </div>
            </div>
          </div>

          {/* Key Queue Table with Isolation, Per-Key Stats, Inline Edit & Error-First Sorting */}
          {(() => {
            const enrichedGemini = aiConfig.geminiKeys.map((item, idx) =>
              getMergedKeyMetrics('gemini', item, idx)
            );
            const totalKeys = enrichedGemini.length;
            const healthyCount = enrichedGemini.filter(
              (m) => m.effectiveStatus === 'active' || m.effectiveStatus === 'ready'
            ).length;
            const isolatedCount = enrichedGemini.filter((m) => m.isIsolated).length;
            const problemCount = enrichedGemini.filter((m) => m.hasProblem).length;
            const unisolatedProblemCount = enrichedGemini.filter(
              (m) => m.hasProblem && !m.isIsolated
            ).length;
            const totalCallsAll = enrichedGemini.reduce((acc, m) => acc + m.totalCalls, 0);
            const totalErrorsAll = enrichedGemini.reduce((acc, m) => acc + m.errorCount, 0);

            const statusRank = (s: GeminiKeyItem['status']): number => {
              switch (s) {
                case 'invalid':
                  return 0;
                case 'isolated':
                  return 1;
                case 'quota_exhausted':
                  return 2;
                case 'ready':
                  return 3;
                case 'active':
                  return 4;
              }
            };

            const filteredGemini = enrichedGemini.filter((m) => {
              if (geminiFilterMode === 'isolated') return m.isIsolated;
              if (geminiFilterMode === 'errored') return m.hasProblem;
              if (geminiFilterMode === 'healthy') {
                return m.effectiveStatus === 'active' || m.effectiveStatus === 'ready';
              }
              return true;
            });

            const sortedGemini = [...filteredGemini].sort((a, b) => {
              if (geminiSortMode === 'original') {
                return a.origIndex - b.origIndex;
              }
              if (geminiSortMode === 'isolated_first') {
                if (a.isIsolated !== b.isIsolated) return a.isIsolated ? -1 : 1;
                if (b.errorCount !== a.errorCount) return b.errorCount - a.errorCount;
                return statusRank(a.effectiveStatus) - statusRank(b.effectiveStatus);
              }
              if (geminiSortMode === 'calls_desc') {
                if (b.totalCalls !== a.totalCalls) return b.totalCalls - a.totalCalls;
                return b.errorCount - a.errorCount;
              }
              // Default: 'errors_desc' — keys with the most errors at the top
              if (b.errorCount !== a.errorCount) return b.errorCount - a.errorCount;
              const rankDiff = statusRank(a.effectiveStatus) - statusRank(b.effectiveStatus);
              if (rankDiff !== 0) return rankDiff;
              if (b.lastErrorAt !== a.lastErrorAt) return b.lastErrorAt - a.lastErrorAt;
              if (b.totalCalls !== a.totalCalls) return b.totalCalls - a.totalCalls;
              return a.origIndex - b.origIndex;
            });

            return (
              <div className="rounded-xl border border-[var(--line)] overflow-hidden">
                {/* Summary Strip */}
                <div className="grid grid-cols-2 sm:grid-cols-5 divide-y sm:divide-y-0 sm:divide-x divide-[var(--line)] bg-[var(--page)]/80 border-b border-[var(--line)] text-xs">
                  <div className="px-4 py-2.5 flex items-center justify-between sm:block">
                    <div className="text-[10.5px] uppercase tracking-wider text-[var(--muted)]">Tổng Key</div>
                    <div className="font-mono-code font-semibold text-sm text-[var(--ink)] tabular-nums">{totalKeys}</div>
                  </div>
                  <div className="px-4 py-2.5 flex items-center justify-between sm:block">
                    <div className="text-[10.5px] uppercase tracking-wider text-[var(--muted)]">Khả dụng</div>
                    <div className="font-mono-code font-semibold text-sm text-[var(--accent-text)] tabular-nums">{healthyCount}</div>
                  </div>
                  <div className="px-4 py-2.5 flex items-center justify-between sm:block">
                    <div className="text-[10.5px] uppercase tracking-wider text-[var(--muted)]">Đang cô lập</div>
                    <div className="font-mono-code font-semibold text-sm text-[#7C2D12] dark:text-[#FDBA74] tabular-nums">{isolatedCount}</div>
                  </div>
                  <div className="px-4 py-2.5 flex items-center justify-between sm:block">
                    <div className="text-[10.5px] uppercase tracking-wider text-[var(--muted)]">Có lỗi / Quota</div>
                    <div className="font-mono-code font-semibold text-sm text-[var(--bad)] tabular-nums">{problemCount}</div>
                  </div>
                  <div className="col-span-2 sm:col-span-1 px-4 py-2.5 flex items-center justify-between sm:block">
                    <div className="text-[10.5px] uppercase tracking-wider text-[var(--muted)]">Tổng gọi / Lỗi</div>
                    <div className="font-mono-code font-semibold text-sm tabular-nums text-[var(--ink)]">
                      {totalCallsAll}
                      <span className="text-[var(--muted)] font-normal"> / </span>
                      <span className={totalErrorsAll > 0 ? 'text-[var(--bad)]' : 'text-[var(--muted)]'}>
                        {totalErrorsAll}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Controls & Bulk Actions Bar */}
                <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 bg-[var(--card-2)] dark:bg-[#161A18] border-b border-[var(--line)]">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-semibold text-[var(--ink)] tabular-nums mr-1">
                      Hàng đợi ({sortedGemini.length}/{totalKeys})
                    </span>
                    <div className="inline-flex rounded-lg border border-[var(--line)] bg-[var(--page)] p-0.5 text-[11px]">
                      {(
                        [
                          { id: 'all', label: `Tất cả` },
                          { id: 'errored', label: `Có lỗi (${problemCount})` },
                          { id: 'isolated', label: `Cô lập (${isolatedCount})` },
                          { id: 'healthy', label: `Sống (${healthyCount})` },
                        ] as const
                      ).map((tab) => (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => setGeminiFilterMode(tab.id)}
                          className={`px-2 py-1 rounded-md font-medium transition-colors cursor-pointer whitespace-nowrap ${
                            geminiFilterMode === tab.id
                              ? 'bg-[var(--card)] text-[var(--ink)] shadow-sm'
                              : 'text-[var(--muted)] hover:text-[var(--ink)]'
                          }`}
                        >
                          {tab.label}
                        </button>
                      ))}
                    </div>
                    <label className="inline-flex items-center gap-1.5 text-[11px] text-[var(--muted)]">
                      <ArrowUpDown className="w-3 h-3" />
                      <select
                        value={geminiSortMode}
                        onChange={(e) =>
                          setGeminiSortMode(
                            e.target.value as 'errors_desc' | 'isolated_first' | 'calls_desc' | 'original'
                          )
                        }
                        className="px-2 py-1 rounded-md border border-[var(--line)] bg-[var(--page)] text-[var(--ink)] text-[11px] cursor-pointer"
                        aria-label="Sắp xếp danh sách Gemini API Key"
                      >
                        <option value="errors_desc">Lỗi nhiều nhất lên đầu</option>
                        <option value="isolated_first">Đang cô lập lên đầu</option>
                        <option value="calls_desc">Gọi nhiều nhất lên đầu</option>
                        <option value="original">Thứ tự nhập gốc</option>
                      </select>
                    </label>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {unisolatedProblemCount > 0 && (
                      <button
                        type="button"
                        disabled={vaultBusy}
                        onClick={() => void handleIsolateErroredKeys('gemini')}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded border border-[#9A3412]/40 bg-[#9A3412]/10 text-[#9A3412] dark:text-[#FDBA74] hover:bg-[#9A3412]/15 cursor-pointer"
                      >
                        <ShieldAlert className="w-3 h-3" />
                        <span>Cô lập key lỗi ({unisolatedProblemCount})</span>
                      </button>
                    )}
                    {isolatedCount > 0 && !confirmDeleteIsolated && (
                      <button
                        type="button"
                        disabled={vaultBusy}
                        onClick={() => setConfirmDeleteIsolated(true)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded border border-[var(--bad)]/40 text-[var(--bad)] hover:bg-[var(--bad)]/10 cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>Xóa cô lập ({isolatedCount})</span>
                      </button>
                    )}
                    {confirmDeleteIsolated && (
                      <span className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          disabled={vaultBusy}
                          onClick={() => void handleDeleteIsolatedKeys('gemini')}
                          className="px-2.5 py-1 text-[11px] font-semibold rounded bg-[var(--bad)] text-white cursor-pointer"
                        >
                          Xác nhận xóa {isolatedCount} key?
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteIsolated(false)}
                          className="px-2 py-1 text-[11px] rounded border border-[var(--line-2)] text-[var(--muted)] cursor-pointer"
                        >
                          Hủy
                        </button>
                      </span>
                    )}
                    {totalErrorsAll > 0 && (
                      <button
                        type="button"
                        disabled={vaultBusy}
                        onClick={() => void handleResetAllKeyStats('gemini')}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded border border-[var(--line-2)] text-[var(--muted)] hover:text-[var(--ink)] cursor-pointer"
                      >
                        <Activity className="w-3 h-3" />
                        <span>Xóa thống kê lỗi</span>
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={vaultBusy}
                      onClick={() => void handleResetAllKeys('gemini')}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded border border-[var(--line-2)] text-[var(--muted)] hover:text-[var(--ink)] cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>Khôi phục tất cả</span>
                    </button>
                    <button
                      type="button"
                      disabled={vaultBusy}
                      onClick={() => void handleDeleteExhaustedKeys('gemini')}
                      className="px-2.5 py-1 text-[11px] font-medium rounded border border-[var(--line-2)] text-[#9A3412] dark:text-[#E07A5F] cursor-pointer"
                    >
                      Xóa key lỗi / quota
                    </button>
                  </div>
                </div>

                {totalKeys === 0 ? (
                  <div className="py-10 text-center text-xs text-[var(--muted)]">
                    Chưa có API Key nào trong kho. Hãy dán danh sách key ở khung trên để bắt đầu.
                  </div>
                ) : sortedGemini.length === 0 ? (
                  <div className="py-10 text-center text-xs text-[var(--muted)]">
                    Không có Gemini API Key nào khớp bộ lọc hiện tại.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-[var(--line)] text-[var(--muted)]">
                          <th className="py-2.5 px-3 w-10">#</th>
                          <th className="py-2.5 px-3">API Key / Nhãn</th>
                          <th className="py-2.5 px-3">Trạng thái</th>
                          <th className="py-2.5 px-3 text-right">Gọi / Lỗi</th>
                          <th className="py-2.5 px-3">Lỗi gần nhất / Lý do</th>
                          <th className="py-2.5 px-3 text-right">Thao tác</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E5DFD3] dark:divide-[#242826]">
                        {sortedGemini.map((m, idx) => {
                          const { item } = m;
                          const st = getKeyStatusLabel(m.effectiveStatus);
                          const isEditing = editingKeyId === item.id;
                          return (
                            <React.Fragment key={item.id}>
                              <tr
                                className={
                                  m.isIsolated
                                    ? 'bg-[#9A3412]/[0.05] dark:bg-[#E07A5F]/[0.07]'
                                    : m.errorCount > 0
                                    ? 'bg-[#9A3412]/[0.025] dark:bg-[#E07A5F]/[0.035]'
                                    : ''
                                }
                              >
                                <td className="py-2.5 px-3 font-mono-code text-[var(--muted)] tabular-nums">
                                  {idx + 1}
                                </td>
                                <td className="py-2.5 px-3">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="font-mono-code text-[var(--ink)]">{item.masked}</span>
                                    {item.source === 'db' ? (
                                      <span
                                        className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[9.5px] font-semibold bg-[#213a26]/10 text-[#213a26] dark:bg-[#8ec99a]/15 dark:text-[#8ec99a]"
                                        title="Mã hóa AES-256 trong Database"
                                      >
                                        <Lock className="w-2.5 h-2.5" />
                                        DB
                                      </span>
                                    ) : (
                                      <span
                                        className="inline-flex items-center px-1.5 py-0.5 rounded text-[9.5px] font-medium bg-[#9A3412]/10 text-[var(--bad)]"
                                        title="Chỉ lưu cục bộ trình duyệt"
                                      >
                                        Local
                                      </span>
                                    )}
                                  </div>
                                  {item.label && (
                                    <div className="text-[11px] text-[var(--muted)] mt-0.5 truncate max-w-[200px]">
                                      {item.label}
                                    </div>
                                  )}
                                </td>
                                <td className="py-2.5 px-3 whitespace-nowrap">
                                  <div className={`font-medium flex items-center gap-1 ${st.cls}`}>
                                    {m.isIsolated && <ShieldAlert className="w-3.5 h-3.5 shrink-0" />}
                                    <span>{st.text}</span>
                                  </div>
                                  {m.cooldownSec > 0 && (
                                    <div className="text-[10.5px] font-mono-code text-[#9A3412] dark:text-[#FDBA74] tabular-nums mt-0.5">
                                      Cooldown {m.cooldownSec}s
                                    </div>
                                  )}
                                </td>
                                <td className="py-2.5 px-3 text-right font-mono-code tabular-nums whitespace-nowrap">
                                  <div className="text-[var(--ink)]">
                                    <span>{m.totalCalls}</span>
                                    <span className="text-[var(--muted)]"> gọi</span>
                                  </div>
                                  <div
                                    className={`text-[11px] ${
                                      m.errorCount > 0 ? 'text-[var(--bad)] font-semibold' : 'text-[var(--muted)]'
                                    }`}
                                  >
                                    {m.errorCount} lỗi
                                    {m.errorCount > 0 && (
                                      <span className="font-normal"> ({m.errorRate}%)</span>
                                    )}
                                  </div>
                                </td>
                                <td className="py-2.5 px-3 max-w-[260px]">
                                  {m.isIsolated && m.isolatedReason ? (
                                    <div
                                      className="text-[11px] text-[#7C2D12] dark:text-[#FDBA74] truncate"
                                      title={m.isolatedReason}
                                    >
                                      {m.isolatedReason}
                                    </div>
                                  ) : null}
                                  {m.lastError ? (
                                    <div
                                      className="text-[11px] text-[var(--muted)] truncate"
                                      title={m.lastError}
                                    >
                                      {m.lastError}
                                    </div>
                                  ) : !m.isIsolated ? (
                                    <span className="text-[var(--muted)]">—</span>
                                  ) : null}
                                  {m.lastErrorAt > 0 && (
                                    <div className="text-[10px] text-[var(--muted)]/80 mt-0.5">
                                      Lỗi cuối: {formatRelativeTime(m.lastErrorAt)}
                                    </div>
                                  )}
                                </td>
                                <td className="py-2.5 px-3 text-right whitespace-nowrap">
                                  <div className="inline-flex items-center gap-2">
                                    <button
                                      type="button"
                                      disabled={vaultBusy}
                                      onClick={() =>
                                        void handleToggleIsolateKey(
                                          'gemini',
                                          item,
                                          m.isIsolated,
                                          m.lastError
                                        )
                                      }
                                      className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded border cursor-pointer transition-colors ${
                                        m.isIsolated
                                          ? 'border-[#213a26]/40 text-[#213a26] dark:border-[#8ec99a]/40 dark:text-[#8ec99a] hover:bg-[#213a26]/10'
                                          : 'border-[#9A3412]/35 text-[#9A3412] dark:text-[#FDBA74] hover:bg-[#9A3412]/10'
                                      }`}
                                      title={
                                        m.isIsolated
                                          ? 'Bỏ cô lập để dùng lại key khi dịch'
                                          : 'Cô lập để hệ thống tạm bỏ qua key này'
                                      }
                                    >
                                      {m.isIsolated ? (
                                        <ShieldCheck className="w-3 h-3" />
                                      ) : (
                                        <Ban className="w-3 h-3" />
                                      )}
                                      <span>{m.isIsolated ? 'Khôi phục' : 'Cô lập'}</span>
                                    </button>
                                    {!m.isIsolated && (
                                      <button
                                        type="button"
                                        disabled={vaultBusy}
                                        onClick={() => void handlePrioritizeKey('gemini', item)}
                                        className="text-[11px] text-[var(--accent-text)] hover:underline cursor-pointer"
                                      >
                                        Ưu tiên
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      disabled={vaultBusy}
                                      onClick={() =>
                                        isEditing ? setEditingKeyId(null) : handleStartEditKey(item)
                                      }
                                      className="text-[var(--muted)] hover:text-[var(--ink)] cursor-pointer"
                                      title="Sửa nhãn hoặc thay API Key"
                                    >
                                      <Pencil className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      disabled={vaultBusy}
                                      onClick={() => void handleDeleteSingleKey('gemini', item)}
                                      className="text-[var(--muted)] hover:text-[var(--bad)] cursor-pointer"
                                      title="Xóa key"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                </td>
                              </tr>
                              {isEditing && (
                                <tr className="bg-[var(--page)]/90">
                                  <td colSpan={6} className="px-4 py-3 border-t border-dashed border-[var(--line)]">
                                    <div className="flex flex-wrap items-end gap-3">
                                      <div className="min-w-[180px] flex-1">
                                        <label className="block text-[10.5px] font-medium text-[var(--muted)] mb-1">
                                          Nhãn / Ghi chú
                                        </label>
                                        <input
                                          type="text"
                                          value={editLabel}
                                          onChange={(e) => setEditLabel(e.target.value)}
                                          placeholder="VD: Key Gmail phụ #2"
                                          maxLength={80}
                                          className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-[var(--line-2)] bg-[var(--card)] text-[var(--ink)]"
                                        />
                                      </div>
                                      <div className="min-w-[220px] flex-1">
                                        <label className="block text-[10.5px] font-medium text-[var(--muted)] mb-1">
                                          Thay API Key mới (bỏ trống nếu giữ nguyên)
                                        </label>
                                        <input
                                          type="password"
                                          value={editNewKey}
                                          onChange={(e) => setEditNewKey(e.target.value)}
                                          placeholder="AIza... (mã hóa trước khi lưu)"
                                          className="w-full px-2.5 py-1.5 text-xs font-mono-code rounded-lg border border-[var(--line-2)] bg-[var(--card)] text-[var(--ink)]"
                                        />
                                      </div>
                                      <label className="inline-flex items-center gap-1.5 text-xs text-[var(--ink)] pb-1.5 cursor-pointer">
                                        <input
                                          type="checkbox"
                                          checked={editResetStats}
                                          onChange={(e) => setEditResetStats(e.target.checked)}
                                          className="rounded border-[var(--line-2)]"
                                        />
                                        <span>Đặt lại số lỗi về 0</span>
                                      </label>
                                      <div className="flex items-center gap-2 pb-0.5">
                                        {m.errorCount > 0 && (
                                          <button
                                            type="button"
                                            disabled={vaultBusy}
                                            onClick={() => void handleResetSingleKeyStats('gemini', item)}
                                            className="px-2.5 py-1.5 text-[11px] rounded-lg border border-[var(--line-2)] text-[var(--muted)] hover:text-[var(--ink)] cursor-pointer"
                                          >
                                            Xóa lỗi ngay
                                          </button>
                                        )}
                                        <button
                                          type="button"
                                          onClick={() => setEditingKeyId(null)}
                                          className="px-2.5 py-1.5 text-xs rounded-lg border border-[var(--line-2)] text-[var(--muted)] hover:text-[var(--ink)] cursor-pointer"
                                        >
                                          Hủy
                                        </button>
                                        <button
                                          type="button"
                                          disabled={vaultBusy}
                                          onClick={() => void handleSaveEditKey('gemini', item)}
                                          className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-[var(--accent)] text-[var(--accent-ink)] hover:bg-[var(--accent-hi)] disabled:opacity-50 cursor-pointer"
                                        >
                                          Lưu thay đổi
                                        </button>
                                      </div>
                                    </div>
                                  </td>
                                </tr>
                              )}
                            </React.Fragment>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            );
          })()}
        </div>
      )}

      {/* TAB 2: XINGCHIAPI */}
      {activeTab === 'xingchi' && (
        <div className="p-6 rounded-xl border border-[var(--line)] bg-[var(--card-2)]/60 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-[var(--ink)]">
                XingchiAPI (OpenAI Wire API: responses)
              </h2>
              <p className="text-xs text-[var(--muted)] mt-0.5">
                Hỗ trợ giao thức `responses`, các model `gpt-6.1-sol` và `gpt-6.3-astra`, tự động gửi header nhận diện Codex CLI (`codex_cli_rs`), lấy danh mục từ `/v1/models` và `x-openai-actor-authorization`.
              </p>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowTomlBox((v) => !v)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-[var(--line-2)] text-[var(--ink)] hover:bg-[var(--card-2)] cursor-pointer"
              >
                <FileCode2 className="w-3.5 h-3.5" />
                <span>Dán cấu hình Codex TOML</span>
              </button>
              <button
                type="button"
                onClick={() => handleTestProvider('xingchi')}
                disabled={testingProvider === 'xingchi'}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-lg bg-[var(--accent)] text-[var(--accent-ink)] cursor-pointer"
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
            <div className="p-4 rounded-lg border border-[var(--line-2)] bg-[var(--page)] space-y-3">
              <p className="text-xs text-[var(--muted)]">
                Dán trực tiếp đoạn cấu hình Codex (`model`, `base_url`, `wire_api`, `experimental_bearer_token`, `http_headers`):
              </p>
              <textarea
                rows={7}
                value={tomlInput}
                onChange={(e) => setTomlInput(e.target.value)}
                placeholder={`model = "gpt-6.1-sol"\nbase_url = "https://api.xingchiapi.com/v1"\nmodel_catalog_url = "https://api.xingchiapi.com/v1/models"\nwire_api = "responses"\nexperimental_bearer_token = "sk-..."\nhttp_headers = { "x-openai-actor-authorization" = "local-image-extension" }`}
                className="w-full px-3 py-2 text-xs font-mono-code rounded-lg border border-[var(--line-2)] bg-transparent text-[var(--ink)]"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowTomlBox(false)}
                  className="px-3 py-1.5 text-xs rounded-lg border border-[var(--line-2)] cursor-pointer"
                >
                  Đóng
                </button>
                <button
                  type="button"
                  disabled={vaultBusy}
                  onClick={() => void handleApplyToml()}
                  className="px-4 py-1.5 text-xs font-medium rounded-lg bg-[var(--accent)] text-[var(--accent-ink)] disabled:opacity-50 cursor-pointer"
                >
                  Áp dụng cấu hình TOML
                </button>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-[var(--muted)] mb-1">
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
                className="w-full px-3 py-2 text-xs font-mono-code rounded-lg border border-[var(--line-2)] bg-[var(--page)] text-[var(--ink)]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[var(--muted)] mb-1">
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
                className="w-full px-3 py-2 text-xs font-mono-code rounded-lg border border-[var(--line-2)] bg-[var(--page)] text-[var(--ink)]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[var(--muted)] mb-1">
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
                      void handleImportXingchiKeys(quickXingchiToken, true);
                    }
                  }}
                  placeholder="Nhập 1 key sk-... rồi bấm Thêm"
                  className="flex-1 px-3 py-2 text-xs font-mono-code rounded-lg border border-[var(--line-2)] bg-[var(--page)] text-[var(--ink)]"
                />
                <button
                  type="button"
                  disabled={vaultBusy}
                  onClick={() => void handleImportXingchiKeys(quickXingchiToken, true)}
                  className="px-3 py-2 text-xs font-medium rounded-lg border border-[var(--accent)] text-[var(--accent-text)] hover:bg-[var(--accent)]/10 whitespace-nowrap disabled:opacity-50 cursor-pointer"
                >
                  Thêm vào kho
                </button>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-[var(--muted)] mb-1">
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
                className="w-full px-3 py-2 text-xs font-mono-code rounded-lg border border-[var(--line-2)] bg-[var(--page)] text-[var(--ink)]"
              >
                <option value="responses">responses (/v1/responses — Bắt buộc cho XingchiAPI)</option>
                <option value="chat">chat (/v1/chat/completions — Chỉ cho relay khác)</option>
              </select>
            </div>
          </div>

          <div className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
              <div className="sm:col-span-5">
                <label className="block text-xs font-medium text-[var(--muted)] mb-1">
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
                  placeholder="vd: gpt-6.1-sol"
                  className="w-full px-3 py-2 text-xs font-mono-code rounded-lg border border-[var(--line-2)] bg-[var(--page)] text-[var(--ink)]"
                />
              </div>

              {(() => {
                const xingchiModels = Array.from(
                  new Set([...(aiConfig.xingchi.discoveredModels || []), ...DEFAULT_XINGCHI_MODELS])
                );
                return (
                  <div className="sm:col-span-4">
                    <label className="block text-xs font-medium text-[var(--muted)] mb-1">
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
                      className="w-full px-3 py-2 text-xs font-mono-code rounded-lg border border-[var(--line-2)] bg-[var(--page)] text-[var(--ink)]"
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
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-[var(--line-2)] text-[var(--ink)] hover:bg-[var(--card-2)] cursor-pointer"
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

            {(() => {
              const catalog = aiConfig.xingchi.discoveredModels || [];
              const curModel = (aiConfig.xingchi.model || '').trim();
              const isMissing = catalog.length > 0 && curModel && !catalog.includes(curModel);
              const suggested = catalog.includes('gpt-6.1-sol') ? 'gpt-6.1-sol' : catalog[0];
              if (!isMissing || !suggested) return null;
              return (
                <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg border border-[#9A3412]/35 bg-[#9A3412]/8 text-xs text-[var(--bad)]">
                  <span>
                    Model <strong>{curModel}</strong> không có trong danh mục <code>/v1/models</code> đã tải (dễ gặp lỗi HTTP 404).
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      onChangeConfig((prev) => ({
                        ...prev,
                        xingchi: { ...prev.xingchi, model: suggested },
                      }))
                    }
                    className="px-2.5 py-1 rounded-md border border-[#9A3412]/40 hover:bg-[#9A3412]/15 font-medium cursor-pointer"
                  >
                    Đổi sang {suggested}
                  </button>
                </div>
              );
            })()}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              <label className="flex items-start gap-2.5 p-2.5 rounded-lg border border-[var(--line)] bg-[var(--page)] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={aiConfig.xingchi.stream !== false}
                  onChange={(e) =>
                    onChangeConfig((prev) => ({
                      ...prev,
                      xingchi: { ...prev.xingchi, stream: e.target.checked },
                    }))
                  }
                  className="mt-0.5 rounded accent-[var(--accent)]"
                />
                <span className="text-xs leading-snug">
                  <strong className="text-[var(--ink)]">
                    Bật Streaming (<code>stream=true</code>)
                  </strong>
                  <br />
                  <span className="text-[11px] text-[#666058] dark:text-[#9D978E]">
                    Khuyên dùng (bắt buộc trên api.xingchiapi.com để tránh lỗi HTTP 403).
                  </span>
                </span>
              </label>

              <div className="p-2.5 rounded-lg border border-[var(--line)] bg-[var(--page)] space-y-1">
                <label className="block text-xs font-medium text-[var(--ink)]">
                  Mức suy nghĩ (<code>reasoning.effort</code>)
                </label>
                <select
                  value={aiConfig.xingchi.reasoningEffort || 'auto'}
                  onChange={(e) =>
                    onChangeConfig((prev) => ({
                      ...prev,
                      xingchi: {
                        ...prev.xingchi,
                        reasoningEffort: e.target.value as
                          | 'auto'
                          | 'none'
                          | 'minimal'
                          | 'low'
                          | 'medium',
                      },
                    }))
                  }
                  className="w-full px-2.5 py-1.5 text-xs rounded-md border border-[var(--line-2)] bg-white  text-[var(--ink)]"
                >
                  <option value="auto">Tự động (theo mặc định server)</option>
                  <option value="low">Thấp (low — nhanh, đỡ tốn token)</option>
                  <option value="minimal">Tối thiểu (minimal — siêu nhanh nếu hỗ trợ)</option>
                  <option value="none">Tắt (none — tự bỏ qua nếu model không hỗ trợ)</option>
                  <option value="medium">Trung bình (medium)</option>
                </select>
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setAsPrimarySlot('xingchi', aiConfig.xingchi.model)}
                className="px-3 py-1.5 text-xs font-medium rounded-lg border border-[var(--accent)] text-[var(--accent-text)] hover:bg-[var(--accent)]/10 cursor-pointer"
              >
                Đặt làm Model Chính
              </button>
              <button
                type="button"
                onClick={() => setAsSecondarySlot('xingchi', aiConfig.xingchi.model)}
                className="px-3 py-1.5 text-xs font-medium rounded-lg border border-[var(--line-2)] text-[var(--muted)] hover:bg-[var(--card-2)] dark:hover:bg-[#1E2320] cursor-pointer"
              >
                Đặt làm Model Phụ
              </button>
            </div>
          </div>

          {/* Custom HTTP Headers */}
          <div className="pt-3 border-t border-[var(--line)] space-y-2">
            <div className="text-xs font-medium text-[var(--muted)]">
              HTTP Headers tùy chỉnh (`http_headers`)
            </div>
            <div className="space-y-1.5">
              {Object.entries(aiConfig.xingchi.httpHeaders).map(([k, v]) => (
                <div
                  key={k}
                  className="flex items-center justify-between gap-3 px-3 py-1.5 rounded-md bg-[var(--page)] border border-[var(--line)] text-xs font-mono-code"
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
                className="flex-1 min-w-[140px] px-2.5 py-1.5 text-xs font-mono-code rounded-md border border-[var(--line-2)] bg-[var(--page)]"
              />
              <input
                type="text"
                value={customHeaderVal}
                onChange={(e) => setCustomHeaderVal(e.target.value)}
                placeholder="Header value"
                className="flex-1 min-w-[140px] px-2.5 py-1.5 text-xs font-mono-code rounded-md border border-[var(--line-2)] bg-[var(--page)]"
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
                className="px-3 py-1.5 text-xs font-medium rounded-md border border-[var(--line-2)] cursor-pointer"
              >
                Thêm Header
              </button>
            </div>
          </div>

          {/* XingchiAPI Multi-Key Bulk Importer */}
          <div className="pt-4 border-t border-[var(--line)] space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <label className="text-xs font-medium text-[var(--ink)]">
                  Import hàng loạt XingchiAPI Key (mỗi dòng 1 key hoặc cách nhau bằng dấu phẩy)
                </label>
                <p className="text-[11px] text-[var(--muted)]">
                  Khi key đang chạy hết quota (429), hết credit (402) hoặc bị từ chối (401/403), hệ thống tự động chuyển tuần tự sang key kế tiếp.
                </p>
              </div>
              <label className="inline-flex items-center gap-1 text-xs text-[var(--accent-text)] hover:underline cursor-pointer">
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
              <div className="text-xs inline-flex items-center gap-1.5 text-[var(--accent-text)]">
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>Đã có XINGCHI_API_KEY dự phòng trên máy chủ.</span>
              </div>
            )}

            <textarea
              rows={4}
              value={xingchiBulkKeysInput}
              onChange={(e) => setXingchiBulkKeysInput(e.target.value)}
              placeholder={`sk-xingchi-key-1...\nsk-xingchi-key-2...\nsk-xingchi-key-3...`}
              className="w-full px-3 py-2 text-xs font-mono-code rounded-lg border border-[var(--line-2)] bg-[var(--page)] text-[var(--ink)]"
            />
            <div className="flex justify-end">
              <button
                type="button"
                disabled={vaultBusy}
                onClick={() => void handleImportXingchiKeys(xingchiBulkKeysInput, false)}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-[var(--accent)] text-[var(--accent-ink)] disabled:opacity-50 cursor-pointer"
              >
                {vaultBusy ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <KeyRound className="w-3.5 h-3.5" />
                )}
                <span>
                  {isDbVaultReady ? 'Mã hóa & Lưu vào Database' : 'Import vào hàng đợi Key XingchiAPI'}
                </span>
              </button>
            </div>
          </div>

          {/* XingchiAPI Key Queue Table */}
          <div className="rounded-xl border border-[var(--line)] bg-[var(--card)] dark:bg-[#111412] overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 bg-[var(--card-2)] dark:bg-[#161A18] border-b border-[var(--line)]">
              <span className="text-xs font-semibold text-[var(--ink)] tabular-nums">
                Hàng đợi Key XingchiAPI ({(aiConfig.xingchi.apiKeys || []).length})
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={vaultBusy}
                  onClick={() => void handleResetAllKeys('xingchi')}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded border border-[var(--line-2)] text-[var(--muted)] hover:text-[#1C1917] cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Khôi phục tất cả</span>
                </button>
                <button
                  type="button"
                  disabled={vaultBusy}
                  onClick={() => void handleDeleteExhaustedKeys('xingchi')}
                  className="px-2.5 py-1 text-[11px] font-medium rounded border border-[var(--line-2)] text-[#9A3412] dark:text-[#E07A5F] cursor-pointer"
                >
                  Xóa key hết quota / lỗi
                </button>
              </div>
            </div>

            {(aiConfig.xingchi.apiKeys || []).length === 0 ? (
              <div className="py-10 text-center text-xs text-[var(--muted)]">
                Chưa có API Key XingchiAPI nào trong kho. Hãy dán danh sách key hoặc cấu hình TOML ở trên để bắt đầu.
              </div>
            ) : (
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[var(--line)] text-[var(--muted)]">
                    <th className="py-2.5 px-4">#</th>
                    <th className="py-2.5 px-4">API Key</th>
                    <th className="py-2.5 px-4">Lưu trữ</th>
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
                        <td className="py-2.5 px-4 font-mono-code text-[var(--ink)]">
                          {item.masked}
                        </td>
                        <td className="py-2.5 px-4">
                          {item.source === 'db' ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-[#213a26]/10 text-[#213a26] dark:bg-[#8ec99a]/15 dark:text-[#8ec99a]">
                              <Lock className="w-2.5 h-2.5" />
                              Database
                            </span>
                          ) : (
                            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-medium bg-[#9A3412]/10 text-[var(--bad)]">
                              Trình duyệt
                            </span>
                          )}
                        </td>
                        <td className={`py-2.5 px-4 font-medium ${st.cls}`}>{st.text}</td>
                        <td className="py-2.5 px-4 text-right font-mono-code">
                          {item.usageCount}
                        </td>
                        <td className="py-2.5 px-4 text-[var(--muted)] max-w-[200px] truncate">
                          {item.lastError || '—'}
                        </td>
                        <td className="py-2.5 px-4 text-right space-x-2 whitespace-nowrap">
                          <button
                            type="button"
                            disabled={vaultBusy}
                            onClick={() => void handlePrioritizeKey('xingchi', item)}
                            className="text-[var(--accent-text)] hover:underline cursor-pointer"
                          >
                            Ưu tiên
                          </button>
                          <button
                            type="button"
                            disabled={vaultBusy}
                            onClick={() => void handleDeleteSingleKey('xingchi', item)}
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

      {/* TAB 3: INDEX-TRANSLATE (BILIBILI PUBLIC / SELF-HOSTED) */}
      {activeTab === 'index_translate' && (
        <IndexTranslateSettingsPanel
          aiConfig={aiConfig}
          onChangeConfig={onChangeConfig}
          testingProvider={testingProvider}
          onTestQuick={() => handleTestProvider('index_translate')}
          onSetPrimary={setAsPrimarySlot}
          onSetSecondary={setAsSecondarySlot}
          onStatus={setStatusMsg}
          onError={setErrorMsg}
        />
      )}

      {/* TAB 4: FREE OPENAI-COMPATIBLE POOL */}
      {activeTab === 'free_openai' && (
        <FreeOpenAISettingsPanel
          aiConfig={aiConfig}
          testingProvider={testingProvider === 'free_openai'}
          onChangeConfig={onChangeConfig}
          onTest={() => handleTestProvider('free_openai')}
          onSetPrimary={(model) => setAsPrimarySlot('free_openai', model)}
          onSetSecondary={(model) => setAsSecondarySlot('free_openai', model)}
          onStatus={setStatusMsg}
          onError={setErrorMsg}
        />
      )}
    </div>
  );
};

export const AISettingsView = React.memo(
  AISettingsViewInner,
  (prev, next) =>
    !prev.isActive &&
    !next.isActive &&
    prev.dbVaultLoading === next.dbVaultLoading
);

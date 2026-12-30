import React, { useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Ban,
  CheckCircle2,
  Database,
  Download,
  FileCode2,
  KeyRound,
  Loader2,
  Lock,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Trash2,
  Upload,
  X,
  Zap,
} from 'lucide-react';
import type { AIConfig, AIModelSlot, AIProviderType, GeminiKeyItem } from '../types/xianxia';
import { maskKeyString, parseBulkApiKeys, parseCodexToml } from '../utils/hanziScanner';
import { AdminUsersPanel } from './AdminUsersPanel';
import { FreeOpenAISettingsPanel } from './FreeOpenAISettingsPanel';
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
  type KeyAttemptLog,
  type LocalKeyCacheState,
  resetAllDbKeys,
  runAICompletion,
  runSlotCompletion,
  saveLocalKeyCache,
  testAllApiKeys,
  updateDbKeyStatus,
} from '../services/aiClient';
import {
  clearAllKeyCooldowns,
  getAiPerformanceSnapshot,
  resetAllAiStats,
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
  canManageUsers?: boolean;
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
  canConfigApi = true,
  canManageUsers = true,
}) => {
  const [activeTab, setActiveTab] = useState<AIProviderType | 'admins'>(
    canConfigApi ? aiConfig.activeProvider : 'admins'
  );
  useEffect(() => {
    if (!canConfigApi && activeTab !== 'admins') {
      setActiveTab('admins');
    } else if (!canManageUsers && activeTab === 'admins') {
      setActiveTab(aiConfig.activeProvider);
    }
  }, [canConfigApi, canManageUsers, activeTab, aiConfig.activeProvider]);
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
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handlePullKeysToLocalStorage = async () => {
    setPullingLocalCache(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const next = await exportDbKeysToLocalCache();
      setLocalCache(next.geminiKeys.length > 0 || next.xingchiKeys.length > 0 ? next : null);
      if (next.geminiKeys.length === 0 && next.xingchiKeys.length === 0) {
        setStatusMsg('Kho Database hiện chưa có API Key khả dụng nào để kéo về localStorage.');
      } else {
        setStatusMsg(
          `Đã kéo ${next.geminiKeys.length} key Gemini và ${next.xingchiKeys.length} key XingchiAPI về localStorage. Từ giờ khi gọi AI sẽ bỏ qua truy vấn Database để phản hồi nhanh hơn.`
        );
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Không thể kéo API Key về localStorage.');
    } finally {
      setPullingLocalCache(false);
    }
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

  const handlePrioritizeKey = async (provider: 'gemini' | 'xingchi', item: GeminiKeyItem) => {
    setErrorMsg(null);
    if (item.source === 'db') {
      setVaultBusy(true);
      try {
        const updated = await updateDbKeyStatus(provider, item.id, 'active');
        replaceProviderKeys(provider, updated, true);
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
          })),
        },
      };
    });
  };

  const handleDeleteSingleKey = async (provider: 'gemini' | 'xingchi', item: GeminiKeyItem) => {
    setErrorMsg(null);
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
  };

  const handleResetAllKeys = async (provider: 'gemini' | 'xingchi') => {
    setErrorMsg(null);
    if (isDbVaultReady) {
      setVaultBusy(true);
      try {
        const updated = await resetAllDbKeys(provider);
        replaceProviderKeys(provider, updated, true);
        setStatusMsg(`Đã khôi phục toàn bộ key ${provider === 'gemini' ? 'Gemini' : 'XingchiAPI'} trong Database.`);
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
          })),
        };
      }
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
    });
  };

  const handleDeleteExhaustedKeys = async (provider: 'gemini' | 'xingchi') => {
    setErrorMsg(null);
    if (isDbVaultReady) {
      setVaultBusy(true);
      try {
        const updated = await deleteDbKeys(provider, 'exhausted');
        replaceProviderKeys(provider, updated, true);
        setStatusMsg('Đã dọn dẹp các key hết quota / không hợp lệ khỏi Database.');
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Không thể dọn key lỗi.');
      } finally {
        setVaultBusy(false);
      }
      return;
    }

    onChangeConfig((prev) => {
      if (provider === 'gemini') {
        return {
          ...prev,
          geminiKeys: prev.geminiKeys.filter(
            (k) => k.status !== 'quota_exhausted' && k.status !== 'invalid'
          ),
        };
      }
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
    });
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

    if (slot.provider === 'index_translate') {
      const presetIds = INDEX_TRANSLATE_PRESET_MODELS.map((m) => m.id as string);
      return (
        <div className="space-y-1.5">
          <select
            value={presetIds.includes(slot.model) ? slot.model : '__custom__'}
            onChange={(e) => {
              if (e.target.value !== '__custom__') onChangeModel(e.target.value);
            }}
            className="w-full px-3 py-2 text-xs font-mono-code rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E] text-[#1C1917] dark:text-[#EAE6DF]"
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
            className="w-full px-3 py-1.5 text-xs font-mono-code rounded-lg border border-[#E5DFD3] dark:border-[#242826] bg-[#FBF9F5] dark:bg-[#0D0F0E] text-[#1C1917] dark:text-[#EAE6DF]"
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
              className="w-full px-3 py-2 text-xs font-mono-code rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E] text-[#1C1917] dark:text-[#EAE6DF]"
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
            className="w-full px-3 py-1.5 text-xs font-mono-code rounded-lg border border-[#E5DFD3] dark:border-[#242826] bg-[#FBF9F5] dark:bg-[#0D0F0E] text-[#1C1917] dark:text-[#EAE6DF]"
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
    <div className="mx-auto max-w-[1440px] px-4 sm:px-7 py-6 sm:py-8 space-y-7">
      {canConfigApi ? (
        <>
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
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs rounded-lg border border-[#9A3412]/30 text-[#9A3412] dark:text-[#FCA5A5] hover:bg-[#9A3412]/10 cursor-pointer"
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
                              <td className="px-3 py-2 text-right tabular-nums text-[#2C5E4F] dark:text-[#6EE7B7] font-medium">
                                {st.successCount}
                              </td>
                              <td className="px-3 py-2 text-right tabular-nums text-[var(--muted)]">
                                {st.failCount}
                              </td>
                              <td className="px-3 py-2 text-right tabular-nums text-[#9A3412] dark:text-[#FCA5A5]">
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
                    <span className="font-medium text-[#9A3412] dark:text-[#FCA5A5]">
                      Key đang tạm nghỉ 429:
                    </span>
                    {cooldownEntries.slice(0, 10).map((entry) => (
                      <span
                        key={entry.id}
                        className="px-2 py-0.5 rounded border border-[#9A3412]/30 bg-[#9A3412]/5 text-[#9A3412] dark:text-[#FCA5A5] font-mono-code tabular-nums"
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
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-[#9A3412]/12 text-[#9A3412] dark:text-[#FCA5A5]">
                    Lỗi kết nối Kho Key
                  </span>
                ) : dbVaultInfo?.missingTable ? (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-[#9A3412]/12 text-[#9A3412] dark:text-[#FCA5A5]">
                    Chưa chạy SQL Schema
                  </span>
                ) : dbVaultInfo?.configured && !dbVaultInfo?.encryptionReady ? (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-[#9A3412]/12 text-[#9A3412] dark:text-[#FCA5A5]">
                    Thiếu khóa mã hóa
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-[#9A3412]/12 text-[#9A3412] dark:text-[#FCA5A5]">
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
                <div className="text-xs text-[#9A3412] dark:text-[#FCA5A5] leading-relaxed space-y-1">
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
                <p className="text-xs text-[#9A3412] dark:text-[#FCA5A5] leading-relaxed">
                  Supabase thiếu bảng <code className="font-mono-code">ai_provider_keys</code> /{' '}
                  <code className="font-mono-code">ai_settings</code>. Hãy mở Supabase SQL Editor và chạy toàn bộ file{' '}
                  <code className="font-mono-code">supabase/shared_schema.sql</code> rồi bấm Làm mới.
                </p>
              ) : dbVaultInfo?.configured && !dbVaultInfo?.encryptionReady ? (
                <p className="text-xs text-[#9A3412] dark:text-[#FCA5A5] leading-relaxed">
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
                      <div className="font-sans text-[11px] text-[#9A3412] dark:text-[#FCA5A5] pt-0.5">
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
              <button
                type="button"
                onClick={() => void handlePullKeysToLocalStorage()}
                disabled={pullingLocalCache}
                className="inline-flex items-center gap-1.5 h-8 px-3.5 text-xs font-semibold rounded-full bg-[var(--accent)] text-[var(--accent-ink)] hover:bg-[var(--accent-hi)] disabled:opacity-60 cursor-pointer shrink-0 transition-colors"
                title="Kéo toàn bộ API key từ Database về localStorage trên trình duyệt này để gọi AI nhanh, bỏ qua truy vấn DB"
              >
                {pullingLocalCache ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Download className="w-3.5 h-3.5" />
                )}
                <span>Kéo key về localStorage</span>
              </button>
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
                <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-[#2C5E4F]/15 text-[#2C5E4F] dark:text-[#6EE7B7]">
                  {keyTestReport.results.filter((r) => r.status === 'ok').length} sống
                </span>
                {keyTestReport.results.some((r) => r.status !== 'ok') && (
                  <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-[#9A3412]/15 text-[#9A3412] dark:text-[#FCA5A5]">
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
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full border border-[#9A3412]/35 bg-[var(--card)] text-[#9A3412] dark:text-[#FCA5A5] font-medium hover:bg-[#9A3412]/10 disabled:opacity-50 cursor-pointer"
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
                    ? 'bg-[#2C5E4F]/15 text-[#2C5E4F] dark:text-[#6EE7B7]'
                    : item.status === 'quota_exhausted' || item.status === 'unavailable_503'
                    ? 'bg-[#B45309]/15 text-[#92400E] dark:text-[#FCD34D]'
                    : 'bg-[#9A3412]/15 text-[#9A3412] dark:text-[#FCA5A5]';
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
            <div className="flex items-start gap-2.5 text-xs text-[#9A3412] dark:text-[#FCA5A5]">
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
                <option value="index_translate">Index-Translate (Bilibili · Miễn phí)</option>
                <option value="free_openai">
                  API Miễn Phí ({getFreeOpenAIPreset(aiConfig.freeOpenAI?.presetId).shortName})
                </option>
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
                <option value="index_translate">Index-Translate (Bilibili · Miễn phí)</option>
                <option value="free_openai">
                  API Miễn Phí ({getFreeOpenAIPreset(aiConfig.freeOpenAI?.presetId).shortName})
                </option>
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
        </>
      ) : (
        <div className="space-y-1.5 pb-5 border-b border-[var(--line)]">
          <div className="flex items-center gap-2 text-xs font-medium text-[var(--muted)]">
            <span className="font-semibold uppercase tracking-[0.06em] text-[var(--accent-text)]">
              Quản Trị Hệ Thống
            </span>
          </div>
          <h1 className="font-display text-3xl sm:text-4xl font-semibold tracking-tight text-[var(--ink)]">
            Tài khoản &amp; Phân quyền
          </h1>
          <p className="text-sm text-[var(--muted)]">
            Quản lý tài khoản quản trị và cấp từng quyền độc lập: Biên tập, Dịch thuật, Cấu hình API.
          </p>
        </div>
      )}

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
        <div className="inline-flex flex-wrap items-center p-1 gap-0.5 rounded-lg bg-[#EFEAE0] dark:bg-[#1C201E]">
          {(
            [
              ...(canConfigApi
                ? [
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
                : []),
              ...(canManageUsers
                ? [
                    {
                      id: 'admins' as const,
                      label: 'Tài khoản & Phân quyền',
                    },
                  ]
                : []),
            ]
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
                  disabled={vaultBusy}
                  onClick={() => void handleImportBulkKeys()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-[#2C5E4F] text-[#FBF9F5] dark:bg-[#4D8B76] dark:text-[#0D0F0E] disabled:opacity-50 cursor-pointer"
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

          {/* Key Queue Table */}
          <div className="rounded-xl border border-[#E5DFD3] dark:border-[#242826] overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 bg-[#F7F4EE] dark:bg-[#161A18] border-b border-[#E5DFD3] dark:border-[#242826]">
              <span className="text-xs font-semibold text-[#1C1917] dark:text-[#EAE6DF] tabular-nums">
                Hàng đợi Key ({aiConfig.geminiKeys.length})
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={vaultBusy}
                  onClick={() => void handleResetAllKeys('gemini')}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded border border-[#D6CFC2] dark:border-[#2B302E] text-[#57524C] dark:text-[#A8A29B] hover:text-[#1C1917] cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Khôi phục tất cả</span>
                </button>
                <button
                  type="button"
                  disabled={vaultBusy}
                  onClick={() => void handleDeleteExhaustedKeys('gemini')}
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
                    <th className="py-2.5 px-4">Lưu trữ</th>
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
                        <td className="py-2.5 px-4">
                          {item.source === 'db' ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-[#213a26]/10 text-[#213a26] dark:bg-[#8ec99a]/15 dark:text-[#8ec99a]">
                              <Lock className="w-2.5 h-2.5" />
                              Database
                            </span>
                          ) : (
                            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-medium bg-[#9A3412]/10 text-[#9A3412] dark:text-[#FCA5A5]">
                              Trình duyệt
                            </span>
                          )}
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
                            disabled={vaultBusy}
                            onClick={() => void handlePrioritizeKey('gemini', item)}
                            className="text-[#2C5E4F] dark:text-[#4D8B76] hover:underline cursor-pointer"
                          >
                            Ưu tiên
                          </button>
                          <button
                            type="button"
                            disabled={vaultBusy}
                            onClick={() => void handleDeleteSingleKey('gemini', item)}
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
                  disabled={vaultBusy}
                  onClick={() => void handleApplyToml()}
                  className="px-4 py-1.5 text-xs font-medium rounded-lg bg-[#2C5E4F] text-[#FBF9F5] dark:bg-[#4D8B76] dark:text-[#0D0F0E] disabled:opacity-50 cursor-pointer"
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
                      void handleImportXingchiKeys(quickXingchiToken, true);
                    }
                  }}
                  placeholder="Nhập 1 key sk-... rồi bấm Thêm"
                  className="flex-1 px-3 py-2 text-xs font-mono-code rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E] text-[#1C1917] dark:text-[#EAE6DF]"
                />
                <button
                  type="button"
                  disabled={vaultBusy}
                  onClick={() => void handleImportXingchiKeys(quickXingchiToken, true)}
                  className="px-3 py-2 text-xs font-medium rounded-lg border border-[#2C5E4F] text-[#2C5E4F] dark:border-[#4D8B76] dark:text-[#6EE7B7] hover:bg-[#2C5E4F]/10 whitespace-nowrap disabled:opacity-50 cursor-pointer"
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
                disabled={vaultBusy}
                onClick={() => void handleImportXingchiKeys(xingchiBulkKeysInput, false)}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-[#2C5E4F] text-[#FBF9F5] dark:bg-[#4D8B76] dark:text-[#0D0F0E] disabled:opacity-50 cursor-pointer"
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
          <div className="rounded-xl border border-[#E5DFD3] dark:border-[#242826] bg-[#FBF9F5] dark:bg-[#111412] overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 bg-[#F7F4EE] dark:bg-[#161A18] border-b border-[#E5DFD3] dark:border-[#242826]">
              <span className="text-xs font-semibold text-[#1C1917] dark:text-[#EAE6DF] tabular-nums">
                Hàng đợi Key XingchiAPI ({(aiConfig.xingchi.apiKeys || []).length})
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={vaultBusy}
                  onClick={() => void handleResetAllKeys('xingchi')}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded border border-[#D6CFC2] dark:border-[#2B302E] text-[#57524C] dark:text-[#A8A29B] hover:text-[#1C1917] cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Khôi phục tất cả</span>
                </button>
                <button
                  type="button"
                  disabled={vaultBusy}
                  onClick={() => void handleDeleteExhaustedKeys('xingchi')}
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
                        <td className="py-2.5 px-4 font-mono-code text-[#1C1917] dark:text-[#EAE6DF]">
                          {item.masked}
                        </td>
                        <td className="py-2.5 px-4">
                          {item.source === 'db' ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-[#213a26]/10 text-[#213a26] dark:bg-[#8ec99a]/15 dark:text-[#8ec99a]">
                              <Lock className="w-2.5 h-2.5" />
                              Database
                            </span>
                          ) : (
                            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-medium bg-[#9A3412]/10 text-[#9A3412] dark:text-[#FCA5A5]">
                              Trình duyệt
                            </span>
                          )}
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
                            disabled={vaultBusy}
                            onClick={() => void handlePrioritizeKey('xingchi', item)}
                            className="text-[#2C5E4F] dark:text-[#4D8B76] hover:underline cursor-pointer"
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
        <div className="space-y-6">
          <div className="p-6 rounded-xl border border-[#E5DFD3] dark:border-[#242826] bg-[#F7F4EE]/60 dark:bg-[#141715] space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="space-y-1">
                <h2 className="text-base font-semibold text-[#1C1917] dark:text-[#EAE6DF]">
                  Index-Translate (Bilibili · Chuẩn OpenAI Chat Completions)
                </h2>
                <p className="text-xs text-[#6B655E] dark:text-[#9D978E] max-w-2xl leading-relaxed">
                  Endpoint công khai miễn phí không cần API key (<code className="font-mono-code">Index-Translate-35B-A3B</code>).
                  Máy chủ sẽ tự gắn header <code className="font-mono-code">User-Agent: Index-Translate-Client/1.0</code>, thử lại ngắn khi gặp <code className="font-mono-code">429/502/504</code> và hỗ trợ đổi URL nếu bạn tự host bằng vLLM/SGLang.
                </p>
              </div>
              <button
                type="button"
                onClick={() => handleTestProvider('index_translate')}
                disabled={testingProvider === 'index_translate'}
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

            <div className="p-3.5 rounded-lg border border-amber-600/25 bg-amber-500/5 text-xs leading-relaxed text-[#57524C] dark:text-[#A8A29B]">
              <strong className="text-[#1C1917] dark:text-[#EAE6DF]">Gợi ý vận hành ổn định:</strong>{' '}
              Server công khai Bilibili chạy vLLM continuous batching nên <strong>chia mảnh nhỏ 350–400 ký tự Hán và chạy song song 3 luồng</strong> nhanh hơn gấp ~3× so với gửi 1 mảnh dài (hệ thống tự giới hạn tối đa <strong>450 ký tự/mảnh</strong> và tự giảm luồng nếu gặp 429/504).
              Khuyên dùng <code className="font-mono-code">Index-Translate-35B-A3B</code> (<code className="font-mono-code">2B</code> nhanh hơn nhưng dễ lặp nếu mảnh dài &gt;500 chữ). Nên đặt thêm <strong>Gemini</strong> làm <strong>Model Phụ</strong> để đỡ lỗi khi quá tải.
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              <div className="lg:col-span-6">
                <label className="block text-xs font-medium text-[#57524C] dark:text-[#A8A29B] mb-1">
                  Base URL (bắt buộc HTTPS)
                </label>
                <input
                  type="url"
                  value={aiConfig.indexTranslate?.baseUrl || DEFAULT_INDEX_TRANSLATE_BASE_URL}
                  onChange={(e) =>
                    onChangeConfig((prev) => ({
                      ...prev,
                      indexTranslate: {
                        ...prev.indexTranslate,
                        baseUrl: e.target.value,
                      },
                    }))
                  }
                  placeholder={DEFAULT_INDEX_TRANSLATE_BASE_URL}
                  className="w-full px-3 py-2 text-xs font-mono-code rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E] text-[#1C1917] dark:text-[#EAE6DF]"
                />
              </div>

              <div className="lg:col-span-6">
                <label className="block text-xs font-medium text-[#57524C] dark:text-[#A8A29B] mb-1">
                  Tên Model
                </label>
                <div className="flex flex-col sm:flex-row gap-2">
                  <select
                    value={
                      INDEX_TRANSLATE_PRESET_MODELS.some(
                        (m) => m.id === (aiConfig.indexTranslate?.model || DEFAULT_INDEX_TRANSLATE_MODEL)
                      )
                        ? aiConfig.indexTranslate?.model || DEFAULT_INDEX_TRANSLATE_MODEL
                        : '__custom__'
                    }
                    onChange={(e) => {
                      if (e.target.value === '__custom__') return;
                      onChangeConfig((prev) => ({
                        ...prev,
                        indexTranslate: {
                          ...prev.indexTranslate,
                          model: e.target.value,
                        },
                      }));
                    }}
                    className="sm:w-52 px-2.5 py-2 text-xs font-mono-code rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E] text-[#1C1917] dark:text-[#EAE6DF]"
                  >
                    {INDEX_TRANSLATE_PRESET_MODELS.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.id}
                      </option>
                    ))}
                    <option value="__custom__">Tùy chỉnh…</option>
                  </select>
                  <input
                    type="text"
                    value={aiConfig.indexTranslate?.model || DEFAULT_INDEX_TRANSLATE_MODEL}
                    onChange={(e) =>
                      onChangeConfig((prev) => ({
                        ...prev,
                        indexTranslate: {
                          ...prev.indexTranslate,
                          model: e.target.value,
                        },
                      }))
                    }
                    placeholder={DEFAULT_INDEX_TRANSLATE_MODEL}
                    className="flex-1 px-3 py-2 text-xs font-mono-code rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E] text-[#1C1917] dark:text-[#EAE6DF]"
                  />
                </div>
              </div>

              <div className="lg:col-span-6">
                <label className="block text-xs font-medium text-[#57524C] dark:text-[#A8A29B] mb-1">
                  API Key (tùy chọn — để trống với Bilibili public)
                </label>
                <input
                  type="password"
                  autoComplete="off"
                  value={aiConfig.indexTranslate?.apiKey || ''}
                  onChange={(e) =>
                    onChangeConfig((prev) => ({
                      ...prev,
                      indexTranslate: {
                        ...prev.indexTranslate,
                        apiKey: e.target.value,
                      },
                    }))
                  }
                  placeholder="Không bắt buộc (chỉ nhập nếu tự host có khóa)"
                  className="w-full px-3 py-2 text-xs font-mono-code rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E] text-[#1C1917] dark:text-[#EAE6DF]"
                />
                <p className="text-[10.5px] text-[#78716C] dark:text-[#9D978E] mt-1">
                  Key tùy chọn này chỉ lưu cục bộ trên trình duyệt, không ghi vào bảng cấu hình chung.
                </p>
              </div>

              <div className="lg:col-span-3">
                <label className="block text-xs font-medium text-[#57524C] dark:text-[#A8A29B] mb-1">
                  Temperature ({(aiConfig.indexTranslate?.temperature ?? 0.25).toFixed(2)})
                </label>
                <input
                  type="number"
                  min={0}
                  max={1.2}
                  step={0.05}
                  value={aiConfig.indexTranslate?.temperature ?? 0.25}
                  onChange={(e) => {
                    const nextVal = Number(e.target.value);
                    onChangeConfig((prev) => ({
                      ...prev,
                      indexTranslate: {
                        ...prev.indexTranslate,
                        temperature: Number.isFinite(nextVal)
                          ? Math.min(1.2, Math.max(0, nextVal))
                          : 0.25,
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
                  min={180}
                  max={6000}
                  step={20}
                  value={aiConfig.indexTranslate?.chunkChars ?? DEFAULT_INDEX_TRANSLATE_CHUNK_CHARS}
                  onChange={(e) => {
                    const nextVal = Number(e.target.value);
                    onChangeConfig((prev) => ({
                      ...prev,
                      indexTranslate: {
                        ...prev.indexTranslate,
                        chunkChars: Number.isFinite(nextVal)
                          ? Math.min(6000, Math.max(180, Math.round(nextVal)))
                          : DEFAULT_INDEX_TRANSLATE_CHUNK_CHARS,
                      },
                    }));
                  }}
                  className="w-full px-3 py-2 text-xs font-mono-code rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E] text-[#1C1917] dark:text-[#EAE6DF]"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() =>
                  setAsPrimarySlot(
                    'index_translate',
                    aiConfig.indexTranslate?.model || DEFAULT_INDEX_TRANSLATE_MODEL
                  )
                }
                className="px-3 py-2 text-xs font-medium rounded-lg border border-[#2C5E4F] text-[#2C5E4F] dark:border-[#4D8B76] dark:text-[#6EE7B7] hover:bg-[#2C5E4F]/10 cursor-pointer"
              >
                Đặt làm Model Chính
              </button>
              <button
                type="button"
                onClick={() =>
                  setAsSecondarySlot(
                    'index_translate',
                    aiConfig.indexTranslate?.model || DEFAULT_INDEX_TRANSLATE_MODEL
                  )
                }
                className="px-3 py-2 text-xs font-medium rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] text-[#57524C] dark:text-[#A8A29B] hover:bg-[#EFEAE0] dark:hover:bg-[#1E2320] cursor-pointer"
              >
                Đặt làm Model Phụ
              </button>
              <button
                type="button"
                onClick={() => {
                  onChangeConfig((prev) => ({
                    ...prev,
                    indexTranslate: {
                      baseUrl: DEFAULT_INDEX_TRANSLATE_BASE_URL,
                      model: DEFAULT_INDEX_TRANSLATE_MODEL,
                      apiKey: '',
                      temperature: 0.25,
                      chunkChars: DEFAULT_INDEX_TRANSLATE_CHUNK_CHARS,
                    },
                  }));
                  setErrorMsg(null);
                  setStatusMsg(
                    `Đã khôi phục cấu hình tối ưu Index-Translate (${DEFAULT_INDEX_TRANSLATE_CHUNK_CHARS} ký tự/mảnh · song song 3 luồng).`
                  );
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] text-[#57524C] dark:text-[#A8A29B] hover:bg-[#EFEAE0] dark:hover:bg-[#1E2320] cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Khôi phục mặc định tối ưu</span>
              </button>
            </div>
          </div>
        </div>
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

      {/* TAB 5: MULTI-ADMIN ACCOUNTS & PERMISSIONS (OWNER ONLY) */}
      {activeTab === 'admins' && canManageUsers && <AdminUsersPanel />}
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

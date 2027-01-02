export type AIProviderType = 'gemini' | 'xingchi' | 'index_translate' | 'free_openai';

export type TranslationStyle =
  | 'chinh_van'
  | 'hai_huoc'
  | 'sat_khi'
  | 'uyen_chuyen'
  | 'hanviet'
  | 'concise'
  | 'literary';

export type PronounMode = 'co_trang' | 'kiem_hiep' | 'linh_hoat' | 'do_thi';
export type HanVietLevel = 'thuan_viet' | 'can_bang' | 'dam_han_viet';
export type PacingMode = 'mac_dinh' | 'cham_rai' | 'nhanh_gon';
export type ChapterDeleteMode = 'chapter' | 'translated' | 'raw';

export interface CharacterPairRule {
  id: string;
  charA: string;
  charB: string;
  aToB: string;
  bToA: string;
  note?: string;
}

export interface NovelTranslationProfile {
  novelId: string;
  style: TranslationStyle;
  pronounMode: PronounMode;
  hanVietLevel: HanVietLevel;
  pacingMode: PacingMode;
  characterVoices: string;
  customRules: string;
  storyBible?: string;
  autoUpdateStoryBible?: boolean;
  characterPairs?: CharacterPairRule[];
  referenceNovelId: string;
  referenceChapterId: string;
  referenceMaxChars: number;
  includeReferenceRawPair: boolean;
  chunkMaxChars: number;
  contextChars: number;
  autoRepairLeftover: boolean;
}

export type ChapterWorkflowStatus = 'raw' | 'translated' | 'reviewed' | 'approved';
export type ChapterQaSeverity = 'none' | 'medium' | 'high';

export interface Chapter {
  id: string;
  number: number;
  subPart?: string;
  title: string;
  rawText: string;
  translatedText: string;
  rawChapterId?: number;
  sourceUrl?: string;
  updatedAt: number;
  /** Workflow status: raw -> translated -> reviewed -> approved */
  status?: ChapterWorkflowStatus;
  /** Automated post-translation QA metadata */
  qaFlags?: string[];
  qaSeverity?: ChapterQaSeverity;
  qaScannedAt?: number;
  /** Soft-delete timestamp for 30-day Trash */
  deletedAt?: number | null;
  /** Lazy-loading metadata: server-computed flags when body text hasn't been fetched yet */
  hasRaw?: boolean;
  hasTranslated?: boolean;
  rawLoaded?: boolean;
  translatedLoaded?: boolean;
}

export type NovelSyncStatus = 'local_only' | 'dirty' | 'synced';
export type LibraryReadingStatus = 'unread' | 'reading' | 'completed' | 'paused';

export interface NovelMediaItem {
  id: string;
  url: string;
  width?: number;
  height?: number;
  caption?: string;
  isCover?: boolean;
  createdAt: number;
}

export interface Novel {
  id: string;
  title: string;
  chineseTitle: string;
  author: string;
  realmTag: string;
  synopsis: string;
  coverImage?: string;
  coverWidth?: number;
  coverHeight?: number;
  media?: NovelMediaItem[];
  novelSlug?: string;
  sourceUrl?: string;
  isPublished?: boolean;
  syncStatus?: NovelSyncStatus;
  lastSyncedAt?: number;
  chapters: Chapter[];
  updatedAt: number;
  /** Tier-1 fast catalog counts (used before chapters/TOC are loaded) */
  chapterCount?: number;
  translatedCount?: number;
  rawCount?: number;
  latestChapterNumber?: number;
  /** Tier-2 flag: true once chapter TOC list is loaded */
  tocLoaded?: boolean;
  /** Tier-3 flag: true once ALL chapter bodies for this novel are hydrated in memory */
  chaptersHydrated?: boolean;
}

export type GlossaryMatchMode = 'exact' | 'contextual' | 'pinned';

export type GlossaryCategory =
  | 'Cảnh Giới'
  | 'Nhân Vật'
  | 'Tông Môn'
  | 'Địa Danh'
  | 'Công Pháp'
  | 'Pháp Bảo'
  | 'Danh Xưng'
  | 'Khác';

export type GlossaryStatus = 'approved' | 'pending' | 'ignored';
export type GlossaryGender = 'nam' | 'nu' | 'khac' | '';

export interface GlossaryEntry {
  id: string;
  hanzi: string;
  vietnamese: string;
  category: GlossaryCategory;
  /** Undefined or empty string means shared across all novels; otherwise scoped to that novelId */
  novelId?: string;
  /** 'exact' = match when raw contains hanzi (default); 'contextual' = soft context hint; 'pinned' = always include in prompt */
  mode?: GlossaryMatchMode;
  /** Review status; undefined is treated as 'approved' for full backward compatibility */
  status?: GlossaryStatus;
  /** Character gender hint for accurate Vietnamese pronouns */
  gender?: GlossaryGender;
  /** Alternate Hanzi aliases / nicknames pointing to this entry */
  aliases?: string[];
  /** Short editorial / context note */
  note?: string;
  /** Origin of the entry */
  source?: 'manual' | 'ai_extracted' | 'imported';
  /** Confidence score (0–100) from extraction scanner */
  confidence?: number;
  /** Occurrence count seen during Raw scanning */
  occurrences?: number;
  /** Distinct chapters containing this term during Raw scanning */
  chapterCount?: number;
  /** Short sample Raw snippet showing usage context */
  sampleContext?: string;
  updatedAt?: number;
}

export interface BatchCheckpoint {
  novelId: string;
  novelTitle?: string;
  pendingChapterIds: string[];
  completedChapterIds: string[];
  failedChapterIds: string[];
  totalCount: number;
  delayMs?: number;
  updatedAt: number;
}

export interface EpubCustomOptions {
  translatorName?: string;
  preface?: string;
  coverDataUrl?: string;
}

export interface GeminiKeyItem {
  id: string;
  /** Chỉ tồn tại tạm ở localStorage trước khi di chuyển lên Database; luôn rỗng với key đã lưu trong DB */
  key?: string;
  masked: string;
  status: 'ready' | 'active' | 'quota_exhausted' | 'invalid' | 'isolated';
  usageCount: number;
  errorCount?: number;
  totalCalls?: number;
  lastError?: string;
  lastErrorAt?: number;
  lastUsedAt?: number;
  isolatedAt?: number;
  isolatedReason?: string;
  createdAt?: number;
  label?: string;
  source?: 'db' | 'local';
  cooldownUntil?: number;
}

export type APIKeyItem = GeminiKeyItem;

export interface XingchiConfig {
  baseUrl: string;
  modelCatalogUrl: string;
  model: string;
  wireApi: 'responses' | 'chat';
  bearerToken: string;
  apiKeys: GeminiKeyItem[];
  httpHeaders: Record<string, string>;
  discoveredModels: string[];
  /** Mặc định bật stream=true để tránh lỗi HTTP 403 của XingchiAPI */
  stream?: boolean;
  /** Giảm mức suy nghĩ để tăng tốc dịch & tiết kiệm token trên model reasoning */
  reasoningEffort?: 'auto' | 'none' | 'minimal' | 'low' | 'medium';
}

export interface IndexTranslateConfig {
  baseUrl: string;
  model: string;
  /** Tùy chọn: bỏ trống khi dùng endpoint công khai của Bilibili; chỉ nhập nếu tự host/proxy riêng */
  apiKey: string;
  temperature: number;
  chunkChars: number;
  /** Mở khóa trần an toàn 450 chữ/mảnh trên endpoint công khai Bilibili */
  unlockSafetyCap?: boolean;
  /** Số Hán tự sót tối đa chấp nhận được mỗi chương (0 = yêu cầu sạch tuyệt đối) */
  maxLeftoverHanzi?: number;
  /** Số ký tự ngữ cảnh nối giữa các mảnh liên tiếp (0..800) */
  contextChars?: number;
  /** Định dạng prompt: standard (tiếng Việt) hoặc inst_trans (cấu trúc gốc Bilibili) */
  promptFormat?: 'standard' | 'inst_trans';
  /** Số luồng dịch song song tối đa (1..8; khuyên dùng 3 trên Bilibili public) */
  maxConcurrency?: number;
  /** Tự động hạ luồng khi gặp 429/504/timeout (AIMD) */
  adaptiveThrottle?: boolean;
  /** Timeout mỗi mảnh tính bằng giây (15..55) */
  timeoutSec?: number;
  /** Số cấp tự chia đôi khi timeout (0 = không chia, 1 = tối đa 2 mảnh con, 2 = tối đa 4) */
  maxSplitDepth?: 0 | 1 | 2;
  /** Hệ số giới hạn max_tokens đầu ra theo số ký tự mảnh gốc (1.2..3.0; trần 4096) */
  maxTokensFactor?: number;
  /** Tham số lấy mẫu top_p (0.5..1.0) */
  topP?: number;
  /** Hệ số phạt lặp từ repetition_penalty (1.0..1.3; hữu ích với model 2B) */
  repetitionPenalty?: number;
  /** Gửi chat_template_kwargs.enable_thinking = false cho model Qwen/vLLM */
  disableThinking?: boolean;
}

export type FreeOpenAIPresetId =
  | 'siliconflow'
  | 'zhipu'
  | 'openrouter'
  | 'modelscope'
  | 'nvidia'
  | 'sambanova'
  | 'custom';

export interface FreeOpenAIProfile {
  baseUrl: string;
  model: string;
  apiKeys: GeminiKeyItem[];
  temperature: number;
  chunkChars: number;
}

export interface FreeOpenAIConfig {
  presetId: FreeOpenAIPresetId;
  baseUrl: string;
  model: string;
  /** Lưu cục bộ trên trình duyệt, không đồng bộ vào bảng ai_settings chung */
  apiKeys: GeminiKeyItem[];
  temperature: number;
  chunkChars: number;
  /** Snapshot riêng cho từng preset để đổi qua lại không bị mất URL / model / danh sách key */
  profiles?: Partial<Record<FreeOpenAIPresetId, FreeOpenAIProfile>>;
  /** Tự động xoay sang preset miễn phí khác đã có key khi gặp lỗi / 429 / 504 */
  autoRotatePresets?: boolean;
}

export interface AIModelSlot {
  provider: AIProviderType;
  model: string;
}

export interface AIConfig {
  activeProvider: AIProviderType;
  autoFallback: boolean;
  primarySlot: AIModelSlot;
  secondarySlot: AIModelSlot | null;
  geminiModel: string;
  geminiKeys: GeminiKeyItem[];
  xingchi: XingchiConfig;
  indexTranslate: IndexTranslateConfig;
  freeOpenAI: FreeOpenAIConfig;
}

export type HanziIssueKind = 'hanzi' | 'punctuation' | 'parenthetical_note' | 'signature';

export interface HanziMatch {
  id: string;
  text: string;
  start: number;
  end: number;
  line: number;
  paragraphIndex: number;
  contextBefore: string;
  contextAfter: string;
  kind: HanziIssueKind;
  glossaryMatch?: string;
}

export interface RangeAuditIssue extends HanziMatch {
  novelId: string;
  chapterId: string;
  chapterNumber: number;
  chapterTitle: string;
  paragraphNumber: number;
  paragraphText: string;
  prevParagraph: string;
  nextParagraph: string;
}

export interface HanziGroup {
  key: string;
  text: string;
  kind: HanziIssueKind;
  count: number;
  matchIds: string[];
  firstLine: number;
  sampleBefore: string;
  sampleAfter: string;
  glossaryMatch?: string;
}

export interface ScanStats {
  totalChars: number;
  totalOccurrences: number;
  totalGroups: number;
  hanziOccurrences: number;
  parentheticalOccurrences: number;
  punctOccurrences: number;
  signatureOccurrences: number;
  cleanPercentage: number;
}

export type AppView = 'library' | 'reader' | 'stats' | 'batch' | 'auditor' | 'glossary' | 'settings';

export type ReaderThemeId = 'auto' | 'xuan' | 'sepia' | 'bamboo' | 'stone' | 'inkstone' | 'midnight';

export type ReaderFontId = 'cormorant' | 'lora' | 'merriweather' | 'jakarta' | 'system-serif' | string;

export type ReaderTextAlign = 'left' | 'justify';

export type BilingualLayout = 'side-by-side' | 'interleaved';

export type ReaderPageMode = 'scroll' | 'single' | 'double';

export interface ReaderSettings {
  theme: ReaderThemeId;
  fontFamily: ReaderFontId;
  fontSize: number;
  lineHeight: number;
  paragraphSpacing: number;
  letterSpacing: number;
  maxWidth: number; // 0 means full container width
  fontWeight: 400 | 500;
  textAlign: ReaderTextAlign;
  textIndent: boolean;
  dropCap: boolean;
  bilingualLayout: BilingualLayout;
  pageMode: ReaderPageMode;
  highlightHanzi: boolean;
  showProgressBar: boolean;
  zenMode: boolean;
  autoScrollSpeed: number;
  autoScrollAutoNextChapter: boolean;
  keepScreenAwake?: boolean;
}

export interface CustomFontMeta {
  id: string;
  name: string;
  family: string;
  format: string;
  addedAt: number;
}

export type BookmarkCategory =
  | 'Thơ / Danh ngôn'
  | 'Tình tiết đắt giá'
  | 'Phục bút / Cảnh giới'
  | 'Ghi chú';

export interface ReadingBookmark {
  id: string;
  chapterId: string;
  paragraphIndex: number;
  excerpt: string;
  note?: string;
  category?: BookmarkCategory;
  updatedAt?: number;
  createdAt: number;
}

export interface NovelReadingProgress {
  novelId: string;
  lastChapterId: string;
  scrollByChapter: Record<string, number>;
  paraByChapter?: Record<string, number>;
  readChapterIds: string[];
  bookmarks: ReadingBookmark[];
  updatedAt: number;
}


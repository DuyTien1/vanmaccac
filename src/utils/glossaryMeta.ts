import type {
  GlossaryCategory,
  GlossaryEntry,
  GlossaryGender,
  GlossaryMatchMode,
  GlossaryStatus,
} from '../types/xianxia';

export const GLOSSARY_CATEGORIES: GlossaryCategory[] = [
  'Nhân Vật',
  'Tông Môn',
  'Địa Danh',
  'Cảnh Giới',
  'Công Pháp',
  'Pháp Bảo',
  'Danh Xưng',
  'Khác',
];

export const PROPER_NOUN_CATEGORIES: GlossaryCategory[] = [
  'Nhân Vật',
  'Tông Môn',
  'Địa Danh',
];

export const TERM_CATEGORIES: GlossaryCategory[] = [
  'Cảnh Giới',
  'Công Pháp',
  'Pháp Bảo',
  'Danh Xưng',
  'Khác',
];

export const GLOSSARY_CATEGORY_META: Record<
  GlossaryCategory,
  { color: string; short: string; group: 'proper' | 'term' }
> = {
  'Nhân Vật': { color: '#2C5E4F', short: 'Nhân vật', group: 'proper' },
  'Tông Môn': { color: '#B45309', short: 'Tông môn', group: 'proper' },
  'Địa Danh': { color: '#0F766E', short: 'Địa danh', group: 'proper' },
  'Cảnh Giới': { color: '#9A3412', short: 'Cảnh giới', group: 'term' },
  'Công Pháp': { color: '#3B5B75', short: 'Công pháp', group: 'term' },
  'Pháp Bảo': { color: '#6D28D9', short: 'Pháp bảo', group: 'term' },
  'Danh Xưng': { color: '#854D0E', short: 'Danh xưng', group: 'term' },
  'Khác': { color: '#666058', short: 'Khác', group: 'term' },
};

export interface GlossaryEntrySidecarMeta {
  mode?: GlossaryMatchMode;
  status?: GlossaryStatus;
  gender?: GlossaryGender;
  aliases?: string[];
  note?: string;
  source?: 'manual' | 'ai_extracted' | 'imported';
  confidence?: number;
  occurrences?: number;
  chapterCount?: number;
  sampleContext?: string;
  updatedAt?: number;
}

export interface NovelGlossaryPref {
  /** Whether this novel inherits shared global entries (default true for backward compatibility) */
  inheritGlobal: boolean;
  /** Last chapter number scanned by the 2-stage Raw extractor */
  lastScannedChapter?: number;
}

const META_STORAGE_KEY = 'vanmaccac_glossary_meta_v1';
const LOCAL_EXTRA_ENTRIES_KEY = 'vanmaccac_glossary_local_inbox_v1';
const NOVEL_GLOSSARY_PREFS_KEY = 'vanmaccac_novel_glossary_prefs_v1';

export function normalizeGlossaryCategory(raw?: string): GlossaryCategory {
  const clean = (raw || '').trim().toLowerCase();
  if (!clean) return 'Khác';
  if (clean.includes('nhân') || clean.includes('tên người') || clean.includes('character')) return 'Nhân Vật';
  if (clean.includes('tông') || clean.includes('môn') || clean.includes('phái') || clean.includes('thế lực') || clean.includes('gia tộc') || clean.includes('tổ chức')) return 'Tông Môn';
  if (clean.includes('địa') || clean.includes('vùng') || clean.includes('nơi') || clean.includes('thành') || clean.includes('núi') || clean.includes('location') || clean.includes('place')) return 'Địa Danh';
  if (clean.includes('cảnh') || clean.includes('cấp') || clean.includes('realm')) return 'Cảnh Giới';
  if (clean.includes('công') || clean.includes('kỹ') || clean.includes('thuật') || clean.includes('chiêu') || clean.includes('skill')) return 'Công Pháp';
  if (clean.includes('pháp bảo') || clean.includes('bảo vật') || clean.includes('binh') || clean.includes('vũ khí') || clean.includes('đan') || clean.includes('item') || clean.includes('pill')) return 'Pháp Bảo';
  if (clean.includes('danh xưng') || clean.includes('xưng hô') || clean.includes('chức') || clean.includes('title')) return 'Danh Xưng';
  return 'Khác';
}

export function normalizeGlossaryGender(raw?: string): GlossaryGender {
  const clean = (raw || '').trim().toLowerCase();
  if (!clean) return '';
  if (clean === 'nam' || clean === 'male' || clean === 'm' || clean.includes('nam')) return 'nam';
  if (clean === 'nu' || clean === 'nữ' || clean === 'female' || clean === 'f' || clean.includes('nữ')) return 'nu';
  if (clean === 'khac' || clean === 'khác' || clean === 'other') return 'khac';
  return '';
}

export function formatGenderLabel(gender?: GlossaryGender): string {
  if (gender === 'nam') return 'Nam';
  if (gender === 'nu') return 'Nữ';
  if (gender === 'khac') return 'Khác';
  return '';
}

export function parseAliasesInput(raw: string): string[] {
  if (!raw.trim()) return [];
  return Array.from(
    new Set(
      raw
        .split(/[,，;；、/|]+/)
        .map((s) => s.trim())
        .filter(Boolean)
    )
  ).slice(0, 12);
}

function readMetaStore(): Record<string, GlossaryEntrySidecarMeta> {
  try {
    const raw = localStorage.getItem(META_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, GlossaryEntrySidecarMeta>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeMetaStore(store: Record<string, GlossaryEntrySidecarMeta>): void {
  try {
    localStorage.setItem(META_STORAGE_KEY, JSON.stringify(store));
  } catch {
    // ignore storage quota errors
  }
}

/**
 * Persist sidecar metadata keyed by both `id` and `${novelId}::${hanzi}` so metadata survives
 * Supabase reloads (where the remote table only stores id/novel_id/hanzi/vietnamese/category).
 */
export function saveGlossaryEntryMeta(entry: GlossaryEntry): void {
  const meta: GlossaryEntrySidecarMeta = {};
  if (entry.mode && entry.mode !== 'exact') meta.mode = entry.mode;
  if (entry.status && entry.status !== 'approved') meta.status = entry.status;
  if (entry.gender) meta.gender = entry.gender;
  if (entry.aliases && entry.aliases.length > 0) meta.aliases = entry.aliases;
  if (entry.note && entry.note.trim()) meta.note = entry.note.trim();
  if (entry.source) meta.source = entry.source;
  if (typeof entry.confidence === 'number') meta.confidence = entry.confidence;
  if (typeof entry.occurrences === 'number') meta.occurrences = entry.occurrences;
  if (typeof entry.chapterCount === 'number') meta.chapterCount = entry.chapterCount;
  if (entry.sampleContext) meta.sampleContext = entry.sampleContext;
  if (entry.updatedAt) meta.updatedAt = entry.updatedAt;

  const store = readMetaStore();
  const compositeKey = `${entry.novelId || ''}::${entry.hanzi.trim()}`;
  if (Object.keys(meta).length === 0) {
    delete store[entry.id];
    delete store[compositeKey];
  } else {
    store[entry.id] = meta;
    store[compositeKey] = meta;
  }
  writeMetaStore(store);
}

export function saveGlossaryBatchMeta(entries: GlossaryEntry[]): void {
  if (entries.length === 0) return;
  const store = readMetaStore();
  for (const entry of entries) {
    const meta: GlossaryEntrySidecarMeta = {};
    if (entry.mode && entry.mode !== 'exact') meta.mode = entry.mode;
    if (entry.status && entry.status !== 'approved') meta.status = entry.status;
    if (entry.gender) meta.gender = entry.gender;
    if (entry.aliases && entry.aliases.length > 0) meta.aliases = entry.aliases;
    if (entry.note && entry.note.trim()) meta.note = entry.note.trim();
    if (entry.source) meta.source = entry.source;
    if (typeof entry.confidence === 'number') meta.confidence = entry.confidence;
    if (typeof entry.occurrences === 'number') meta.occurrences = entry.occurrences;
    if (typeof entry.chapterCount === 'number') meta.chapterCount = entry.chapterCount;
    if (entry.sampleContext) meta.sampleContext = entry.sampleContext;
    if (entry.updatedAt) meta.updatedAt = entry.updatedAt;
    const compositeKey = `${entry.novelId || ''}::${entry.hanzi.trim()}`;
    if (Object.keys(meta).length === 0) {
      delete store[entry.id];
      delete store[compositeKey];
    } else {
      store[entry.id] = meta;
      store[compositeKey] = meta;
    }
  }
  writeMetaStore(store);
}

export function removeGlossaryEntryMeta(entryId: string, novelId?: string, hanzi?: string): void {
  const store = readMetaStore();
  let changed = false;
  if (store[entryId]) {
    delete store[entryId];
    changed = true;
  }
  if (hanzi) {
    const compositeKey = `${novelId || ''}::${hanzi.trim()}`;
    if (store[compositeKey]) {
      delete store[compositeKey];
      changed = true;
    }
  }
  if (changed) writeMetaStore(store);
}

export function hydrateGlossaryEntries(entries: GlossaryEntry[]): GlossaryEntry[] {
  const store = readMetaStore();
  return entries.map((g) => {
    const compositeKey = `${g.novelId || ''}::${g.hanzi.trim()}`;
    const meta = store[g.id] || store[compositeKey];
    if (!meta) return g;
    return {
      ...meta,
      ...g,
      mode: g.mode || meta.mode,
      status: g.status || meta.status,
      gender: g.gender || meta.gender,
      aliases: g.aliases && g.aliases.length > 0 ? g.aliases : meta.aliases,
      note: g.note || meta.note,
      source: g.source || meta.source,
      confidence: typeof g.confidence === 'number' ? g.confidence : meta.confidence,
      occurrences: typeof g.occurrences === 'number' ? g.occurrences : meta.occurrences,
      chapterCount: typeof g.chapterCount === 'number' ? g.chapterCount : meta.chapterCount,
      sampleContext: g.sampleContext || meta.sampleContext,
      updatedAt: g.updatedAt || meta.updatedAt,
    };
  });
}

/**
 * Local inbox keeps pending / ignored terms in browser storage so unapproved noise never pollutes
 * Supabase's shared `glossary_entries` table.
 */
export function loadLocalInboxEntries(): GlossaryEntry[] {
  try {
    const raw = localStorage.getItem(LOCAL_EXTRA_ENTRIES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as GlossaryEntry[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveLocalInboxEntries(entries: GlossaryEntry[]): void {
  try {
    const inboxOnly = entries.filter(
      (g) => g.status === 'pending' || g.status === 'ignored'
    );
    localStorage.setItem(LOCAL_EXTRA_ENTRIES_KEY, JSON.stringify(inboxOnly));
  } catch {
    // ignore storage quota errors
  }
}

export function readAllNovelGlossaryPrefs(): Record<string, NovelGlossaryPref> {
  try {
    const raw = localStorage.getItem(NOVEL_GLOSSARY_PREFS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, NovelGlossaryPref>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function getNovelGlossaryPref(novelId?: string): NovelGlossaryPref {
  if (!novelId) return { inheritGlobal: true };
  const all = readAllNovelGlossaryPrefs();
  return all[novelId] || { inheritGlobal: true };
}

export function updateNovelGlossaryPref(
  novelId: string,
  patch: Partial<NovelGlossaryPref>
): NovelGlossaryPref {
  const all = readAllNovelGlossaryPrefs();
  const prev = all[novelId] || { inheritGlobal: true };
  const next: NovelGlossaryPref = { ...prev, ...patch };
  all[novelId] = next;
  try {
    localStorage.setItem(NOVEL_GLOSSARY_PREFS_KEY, JSON.stringify(all));
  } catch {
    // ignore
  }
  return next;
}

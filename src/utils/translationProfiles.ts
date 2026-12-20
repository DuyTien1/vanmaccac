import type { Novel, NovelTranslationProfile } from '../types/xianxia';

export const STORAGE_NOVEL_PROFILES_KEY = 'vanmaccac_novel_translation_profiles_v1';
const LEGACY_CUSTOM_RULES_KEY = 'vanmaccac_custom_prompt_rules_v1';

export function createDefaultNovelProfile(novelId: string): NovelTranslationProfile {
  let legacyRules = '';
  try {
    legacyRules = localStorage.getItem(LEGACY_CUSTOM_RULES_KEY) || '';
  } catch {
    legacyRules = '';
  }
  return {
    novelId,
    style: 'chinh_van',
    pronounMode: 'co_trang',
    hanVietLevel: 'can_bang',
    pacingMode: 'mac_dinh',
    characterVoices: '',
    customRules: legacyRules,
    storyBible: '',
    autoUpdateStoryBible: false,
    characterPairs: [],
    referenceNovelId: '',
    referenceChapterId: '',
    referenceMaxChars: 1600,
    includeReferenceRawPair: true,
    chunkMaxChars: 3200,
    contextChars: 800,
    autoRepairLeftover: false,
  };
}

export function loadAllNovelProfiles(): Record<string, NovelTranslationProfile> {
  try {
    const raw = localStorage.getItem(STORAGE_NOVEL_PROFILES_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, Partial<NovelTranslationProfile>>;
    if (!parsed || typeof parsed !== 'object') return {};
    const out: Record<string, NovelTranslationProfile> = {};
    for (const [id, item] of Object.entries(parsed)) {
      if (!item || typeof item !== 'object') continue;
      out[id] = {
        ...createDefaultNovelProfile(id),
        ...item,
        novelId: id,
      };
    }
    return out;
  } catch {
    return {};
  }
}

export function getNovelProfile(
  profiles: Record<string, NovelTranslationProfile>,
  novelId: string
): NovelTranslationProfile {
  if (profiles[novelId]) return profiles[novelId];
  return createDefaultNovelProfile(novelId);
}

export function saveAllNovelProfiles(profiles: Record<string, NovelTranslationProfile>): void {
  try {
    localStorage.setItem(STORAGE_NOVEL_PROFILES_KEY, JSON.stringify(profiles));
  } catch {
    // ignore storage quota errors
  }
}

function sliceByParagraphs(text: string, maxChars: number): string {
  const clean = text.trim();
  if (!clean) return '';
  if (clean.length <= maxChars) return clean;
  const paragraphs = clean.split(/\n+/).map((p) => p.trim()).filter(Boolean);
  const picked: string[] = [];
  let len = 0;
  for (const p of paragraphs) {
    if (len + p.length + 2 > maxChars && picked.length > 0) break;
    picked.push(p);
    len += p.length + 2;
  }
  return picked.join('\n\n') || clean.slice(0, maxChars);
}

export function resolveReferenceStyleSample(
  novels: Novel[],
  profile: NovelTranslationProfile
): {
  novelTitle: string;
  chapterTitle: string;
  translatedSample: string;
  rawSample?: string;
} | null {
  if (!profile.referenceNovelId || profile.referenceNovelId === profile.novelId) {
    return null;
  }
  const refNovel = novels.find((n) => n.id === profile.referenceNovelId);
  if (!refNovel) return null;

  const translatedChapters = refNovel.chapters.filter((c) => c.translatedText.trim().length > 0);
  if (translatedChapters.length === 0) return null;

  const chosenChapter =
    translatedChapters.find((c) => c.id === profile.referenceChapterId) || translatedChapters[0];
  if (!chosenChapter) return null;

  const maxChars = Math.max(400, Math.min(4000, profile.referenceMaxChars || 1600));
  const translatedSample = sliceByParagraphs(chosenChapter.translatedText, maxChars);
  if (!translatedSample) return null;

  const rawSample =
    profile.includeReferenceRawPair && chosenChapter.rawText.trim().length > 0
      ? sliceByParagraphs(chosenChapter.rawText, Math.round(maxChars * 0.75))
      : undefined;

  return {
    novelTitle: refNovel.title,
    chapterTitle: chosenChapter.title,
    translatedSample,
    rawSample,
  };
}

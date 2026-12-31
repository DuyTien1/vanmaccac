import type { Chapter, GlossaryEntry, Novel } from '../types/xianxia';

export interface CloudNovelMetaManifest {
  id: string;
  userId: string;
  title: string;
  chineseTitle: string;
  author: string;
  realmTag: string;
  synopsis: string;
  coverImage: string | null;
  novelSlug: string | null;
  sourceUrl: string | null;
  isPublished: boolean;
  updatedAt: number;
}

export interface CloudChapterMetaManifest {
  id: string;
  number: number;
  title: string;
  updatedAt: number;
  rawLen: number | null;
  translatedLen: number | null;
  revision?: number;
}

export interface CloudGlossaryMetaManifest {
  id: string;
  novelId: string | null;
  hanzi: string;
  vietnamese: string;
  category: string;
  updatedAt: number;
}

export interface CloudNovelDiffManifest {
  exists: boolean;
  matchedBy?: 'id' | 'slug' | 'title';
  novel?: CloudNovelMetaManifest;
  chapters: CloudChapterMetaManifest[];
}

export interface CloudWorkspaceDiffManifest {
  novels: CloudNovelMetaManifest[];
  chaptersByNovelKey: Record<string, CloudChapterMetaManifest[]>;
  glossary: CloudGlossaryMetaManifest[];
  supportsContentLength: boolean;
}

export type ChapterDiffKind = 'added' | 'modified' | 'deleted' | 'conflict';
export type ChapterDiffFields = 'translated' | 'raw' | 'both' | 'title';

export interface ChapterDiffItem {
  id: string;
  number: number;
  title: string;
  kind: ChapterDiffKind;
  fields: ChapterDiffFields;
  reason: string;
  localChapter?: Chapter;
  cloudMeta?: CloudChapterMetaManifest;
}

export interface NovelDiffPlan {
  localNovelId: string;
  cloudNovelId: string;
  cloudOwnerUserId?: string;
  matchedBy?: 'id' | 'slug' | 'title';
  existsOnCloud: boolean;
  title: string;
  metaChanged: boolean;
  metaChangedFields: string[];
  coverNeedsUpload: boolean;
  added: ChapterDiffItem[];
  modified: ChapterDiffItem[];
  deleted: ChapterDiffItem[];
  conflicts: ChapterDiffItem[];
  unchangedCount: number;
  skippedUnloadedCount: number;
}

export interface GlossaryDiffPlan {
  added: GlossaryEntry[];
  modified: GlossaryEntry[];
  deleted: CloudGlossaryMetaManifest[];
  unchangedCount: number;
}

export interface WorkspaceDiffPlan {
  novels: NovelDiffPlan[];
  cloudOnlyNovels: CloudNovelMetaManifest[];
  glossary: GlossaryDiffPlan;
  totalAdded: number;
  totalModified: number;
  totalDeleted: number;
  totalConflicts: number;
  totalUnchanged: number;
}

const TS_TOLERANCE_MS = 1500;

function matchCloudNovel(
  cloudNovels: CloudNovelMetaManifest[],
  local: Novel
): { matched?: CloudNovelMetaManifest; matchedBy?: 'id' | 'slug' | 'title' } {
  const byId = cloudNovels.find((r) => r.id === local.id);
  if (byId) return { matched: byId, matchedBy: 'id' };

  const slug = (local.novelSlug || '').trim().toLowerCase();
  if (slug) {
    const bySlug = cloudNovels.find((r) => (r.novelSlug || '').trim().toLowerCase() === slug);
    if (bySlug) return { matched: bySlug, matchedBy: 'slug' };
  }

  const title = local.title.trim().toLowerCase();
  if (title) {
    const byTitle = cloudNovels.find((r) => r.title.trim().toLowerCase() === title);
    if (byTitle) return { matched: byTitle, matchedBy: 'title' };
  }

  return {};
}

function getChangedMetaFields(
  local: Novel,
  cloud: CloudNovelMetaManifest
): { fields: string[]; coverNeedsUpload: boolean } {
  const fields: string[] = [];
  let coverNeedsUpload = false;

  if (local.title.trim() !== cloud.title.trim()) fields.push('tên truyện');
  if ((local.chineseTitle || '').trim() !== (cloud.chineseTitle || '').trim()) {
    fields.push('tên Hán');
  }
  if ((local.author || '').trim() !== (cloud.author || '').trim()) fields.push('tác giả');
  if ((local.realmTag || 'Tiên Hiệp').trim() !== (cloud.realmTag || 'Tiên Hiệp').trim()) {
    fields.push('thể loại');
  }
  if ((local.synopsis || '').trim() !== (cloud.synopsis || '').trim()) fields.push('giới thiệu');
  if ((local.novelSlug || null) !== (cloud.novelSlug || null)) fields.push('slug');
  if ((local.sourceUrl || null) !== (cloud.sourceUrl || null)) fields.push('nguồn');
  if ((local.isPublished ?? true) !== (cloud.isPublished ?? true)) fields.push('trạng thái');

  const localCover = local.coverImage || null;
  const cloudCover = cloud.coverImage || null;
  if (localCover !== cloudCover) {
    fields.push('ảnh bìa');
    if (localCover && localCover.startsWith('data:')) {
      coverNeedsUpload = true;
    }
  }

  return { fields, coverNeedsUpload };
}

function isApprovedGlossary(g: GlossaryEntry): boolean {
  return !g.status || g.status === 'approved';
}

export function buildNovelDiffPlan(
  local: Novel,
  cloudNovel: CloudNovelMetaManifest | undefined,
  cloudChapters: CloudChapterMetaManifest[],
  matchedBy?: 'id' | 'slug' | 'title'
): NovelDiffPlan {
  if (!cloudNovel) {
    const added: ChapterDiffItem[] = local.chapters
      .filter((ch) => {
        // Skip empty unloaded placeholder chapters
        const unloaded = ch.rawLoaded === false && ch.translatedLoaded === false;
        return !unloaded;
      })
      .map((ch) => ({
        id: ch.id,
        number: ch.number,
        title: ch.title,
        kind: 'added',
        fields: 'both',
        reason: ch.translatedText.trim() ? 'Chương mới (Raw + Dịch)' : 'Chương mới (Raw)',
        localChapter: ch,
      }));
    return {
      localNovelId: local.id,
      cloudNovelId: local.id,
      existsOnCloud: false,
      title: local.title,
      metaChanged: true,
      metaChangedFields: ['tạo mới đầu truyện'],
      coverNeedsUpload: Boolean(local.coverImage && local.coverImage.startsWith('data:')),
      added,
      modified: [],
      deleted: [],
      conflicts: [],
      unchangedCount: 0,
      skippedUnloadedCount: local.chapters.length - added.length,
    };
  }

  const { fields: metaChangedFields, coverNeedsUpload } = getChangedMetaFields(local, cloudNovel);
  const cloudById = new Map(cloudChapters.map((c) => [c.id, c]));
  const localIds = new Set<string>();

  const added: ChapterDiffItem[] = [];
  const modified: ChapterDiffItem[] = [];
  const conflicts: ChapterDiffItem[] = [];
  let unchangedCount = 0;
  let skippedUnloadedCount = 0;

  for (const ch of local.chapters) {
    localIds.add(ch.id);
    const cloud = cloudById.get(ch.id);

    if (!cloud) {
      added.push({
        id: ch.id,
        number: ch.number,
        title: ch.title,
        kind: 'added',
        fields: 'both',
        reason: ch.translatedText.trim() ? 'Chương mới (Raw + Dịch)' : 'Chương mới (Raw)',
        localChapter: ch,
      });
      continue;
    }

    const rawIsLoaded = ch.rawLoaded !== false;
    const transIsLoaded = ch.translatedLoaded !== false;
    const localTs = Number(ch.updatedAt) || 0;
    const cloudTs = Number(cloud.updatedAt) || 0;

    // If neither text body is loaded locally, we can only safely detect title/number differences
    if (!rawIsLoaded && !transIsLoaded) {
      const titleDiff = ch.title.trim() !== cloud.title.trim();
      if (titleDiff && localTs >= cloudTs - TS_TOLERANCE_MS) {
        modified.push({
          id: ch.id,
          number: ch.number,
          title: ch.title,
          kind: 'modified',
          fields: 'title',
          reason: 'Đổi tiêu đề',
          localChapter: ch,
          cloudMeta: cloud,
        });
      } else {
        skippedUnloadedCount++;
        unchangedCount++;
      }
      continue;
    }

    const titleDiff = ch.title.trim() !== cloud.title.trim();
    const numDiff = ch.number !== cloud.number;
    const rawLenDiff =
      rawIsLoaded && cloud.rawLen !== null && ch.rawText.length !== cloud.rawLen;
    const transLenDiff =
      transIsLoaded &&
      cloud.translatedLen !== null &&
      ch.translatedText.length !== cloud.translatedLen;
    const localNewer = localTs > cloudTs + TS_TOLERANCE_MS;
    const cloudNewer = cloudTs > localTs + TS_TOLERANCE_MS;

    const hasLengthInfo = cloud.rawLen !== null || cloud.translatedLen !== null;
    const anyDifference = titleDiff || numDiff || rawLenDiff || transLenDiff || localNewer;

    // Fast path: clearly identical on both sides
    if (!anyDifference && !cloudNewer) {
      unchangedCount++;
      continue;
    }

    // Cloud has a strictly newer timestamp than local
    if (cloudNewer && (hasLengthInfo ? titleDiff || numDiff || rawLenDiff || transLenDiff : true)) {
      conflicts.push({
        id: ch.id,
        number: ch.number,
        title: ch.title,
        kind: 'conflict',
        fields: 'both',
        reason: 'Bản trên DB mới hơn bản trên máy',
        localChapter: ch,
        cloudMeta: cloud,
      });
      continue;
    }

    if (!anyDifference) {
      unchangedCount++;
      continue;
    }

    // Determine minimal field scope so unchanged columns aren't sent
    let fields: ChapterDiffFields = 'both';
    const reasons: string[] = [];
    if (titleDiff) reasons.push('tiêu đề');
    if (numDiff) reasons.push('số thứ tự');
    if (rawLenDiff && transLenDiff) {
      fields = 'both';
      reasons.push('bản dịch & raw');
    } else if (transLenDiff) {
      fields = 'translated';
      reasons.push('bản dịch');
    } else if (rawLenDiff) {
      fields = 'raw';
      reasons.push('raw');
    } else if (titleDiff && !localNewer) {
      fields = 'title';
    } else if (localNewer) {
      // Same length or no length metadata (Supabase fallback): send translated if present, else both
      if (transIsLoaded && ch.translatedText.trim().length > 0 && !rawLenDiff) {
        fields = rawIsLoaded && ch.rawText.trim().length > 0 ? 'both' : 'translated';
      } else {
        fields = 'both';
      }
      reasons.push('nội dung cập nhật mới hơn');
    }

    // Guard against accidentally flagging an empty unloaded translation as modifying a non-empty cloud translation
    if (
      fields === 'translated' &&
      !ch.translatedText.trim() &&
      cloud.translatedLen !== null &&
      cloud.translatedLen > 0
    ) {
      unchangedCount++;
      continue;
    }

    modified.push({
      id: ch.id,
      number: ch.number,
      title: ch.title,
      kind: 'modified',
      fields,
      reason: reasons.length > 0 ? `Sửa ${reasons.join(', ')}` : 'Sửa nội dung',
      localChapter: ch,
      cloudMeta: cloud,
    });
  }

  // Only propose deleting cloud chapters that truly don't exist in local chapter list
  const deleted: ChapterDiffItem[] = [];
  for (const c of cloudChapters) {
    if (!localIds.has(c.id)) {
      deleted.push({
        id: c.id,
        number: c.number,
        title: c.title,
        kind: 'deleted',
        fields: 'both',
        reason: 'Đã xóa khỏi máy (vẫn còn trên DB)',
        cloudMeta: c,
      });
    }
  }

  return {
    localNovelId: local.id,
    cloudNovelId: cloudNovel.id,
    cloudOwnerUserId: cloudNovel.userId,
    matchedBy,
    existsOnCloud: true,
    title: local.title,
    metaChanged: metaChangedFields.length > 0,
    metaChangedFields,
    coverNeedsUpload,
    added,
    modified,
    deleted,
    conflicts,
    unchangedCount,
    skippedUnloadedCount,
  };
}

export function buildGlossaryDiffPlan(
  localGlossary: GlossaryEntry[],
  cloudGlossary: CloudGlossaryMetaManifest[]
): GlossaryDiffPlan {
  const approvedLocal = localGlossary.filter(isApprovedGlossary);
  const cloudById = new Map(cloudGlossary.map((g) => [g.id, g]));
  const cloudByComposite = new Map(
    cloudGlossary.map((g) => [`${g.novelId || ''}::${g.hanzi.trim()}`, g])
  );
  const matchedCloudIds = new Set<string>();

  const added: GlossaryEntry[] = [];
  const modified: GlossaryEntry[] = [];
  let unchangedCount = 0;

  for (const entry of approvedLocal) {
    const cleanHanzi = entry.hanzi.trim();
    const cleanViet = entry.vietnamese.trim();
    if (!cleanHanzi || !cleanViet) continue;
    const composite = `${entry.novelId || ''}::${cleanHanzi}`;
    const cloud = cloudById.get(entry.id) || cloudByComposite.get(composite);

    if (!cloud) {
      added.push(entry);
      continue;
    }

    matchedCloudIds.add(cloud.id);
    const sameHanzi = cleanHanzi === cloud.hanzi.trim();
    const sameViet = cleanViet === cloud.vietnamese.trim();
    const sameCat = (entry.category || 'Khác') === (cloud.category || 'Khác');
    const sameScope = (entry.novelId || null) === (cloud.novelId || null);

    if (sameHanzi && sameViet && sameCat && sameScope) {
      unchangedCount++;
    } else {
      modified.push(entry);
    }
  }

  const deleted = cloudGlossary.filter((g) => !matchedCloudIds.has(g.id));
  return { added, modified, deleted, unchangedCount };
}

export function buildWorkspaceDiffPlan(
  localNovels: Novel[],
  localGlossary: GlossaryEntry[],
  manifest: CloudWorkspaceDiffManifest
): WorkspaceDiffPlan {
  const matchedCloudNovelIds = new Set<string>();
  const novels: NovelDiffPlan[] = [];
  let totalAdded = 0;
  let totalModified = 0;
  let totalDeleted = 0;
  let totalConflicts = 0;
  let totalUnchanged = 0;

  for (const local of localNovels) {
    const { matched, matchedBy } = matchCloudNovel(manifest.novels, local);
    if (matched) matchedCloudNovelIds.add(matched.id);
    const key = matched ? `${matched.userId}::${matched.id}` : '';
    const cloudChapters = key ? manifest.chaptersByNovelKey[key] || [] : [];
    const plan = buildNovelDiffPlan(local, matched, cloudChapters, matchedBy);
    novels.push(plan);
    totalAdded += plan.added.length;
    totalModified += plan.modified.length;
    totalDeleted += plan.deleted.length;
    totalConflicts += plan.conflicts.length;
    totalUnchanged += plan.unchangedCount;
  }

  const cloudOnlyNovels = manifest.novels.filter((n) => !matchedCloudNovelIds.has(n.id));
  const glossary = buildGlossaryDiffPlan(localGlossary, manifest.glossary);

  return {
    novels,
    cloudOnlyNovels,
    glossary,
    totalAdded,
    totalModified,
    totalDeleted,
    totalConflicts,
    totalUnchanged,
  };
}

export function novelDiffHasChanges(plan: NovelDiffPlan): boolean {
  return (
    !plan.existsOnCloud ||
    plan.metaChanged ||
    plan.added.length > 0 ||
    plan.modified.length > 0 ||
    plan.deleted.length > 0 ||
    plan.conflicts.length > 0
  );
}

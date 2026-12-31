import type { Chapter, GlossaryCategory, GlossaryEntry, GlossaryGender, Novel } from '../types/xianxia';
import { normalizeGlossaryCategory, normalizeGlossaryGender } from './glossaryMeta';

export interface RawTermCandidate {
  hanzi: string;
  occurrences: number;
  chapterCount: number;
  suggestedCategory: GlossaryCategory;
  confidence: number;
  sampleContext: string;
  firstChapterNumber: number;
}

export interface AIClassifiedTermResult {
  hanzi: string;
  vietnamese: string;
  category: GlossaryCategory;
  gender?: GlossaryGender;
  note?: string;
}

export interface GlossaryDriftItem {
  entry: GlossaryEntry;
  rawChapterCount: number;
  missingChapterCount: number;
  missingChapterIds: string[];
  missingChapterNumbers: number[];
}

export interface GlobalSplitSuggestion {
  entry: GlossaryEntry;
  matchedNovels: Array<{ novelId: string; title: string; chapterHits: number }>;
}

const CJK_SEQ_RE = /[\u4E00-\u9FFF]{2,6}/g;

// Curated Chinese surnames commonly opening xianxia/wuxia/urban proper names
const COMMON_SURNAMES = new Set([
  '林', '叶', '萧', '陈', '王', '李', '张', '苏', '陆', '楚', '江', '秦', '白',
  '顾', '周', '沈', '宋', '徐', '杨', '赵', '吴', '韩', '唐', '凌', '洛', '柳',
  '云', '风', '花', '慕', '夏', '莫', '宁', '程', '姜', '孟', '杜', '郑', '许',
  '袁', '魏', '方', '石', '罗', '傅', '段', '谢', '温', '司', '马', '颜', '姬',
  '季', '彭', '卢', '薛', '蔡', '崔', '高', '马', '胡', '郭', '何', '孙', '朱',
  '冯', '曹', '曾', '董', '潘', '田', '黎', '钟', '易', '殷', '严', '谭', '姚',
]);

const COMPOUND_SURNAMES = [
  '欧阳', '司马', '上官', '诸葛', '东方', '南宫', '西门', '慕容', '独孤', '百里', '轩辕', '皇甫', '公孙',
];

const SECT_SUFFIX_RE = /(?:宗|门|派|阁|殿|谷|教|帮|盟|庄|世家|家族|神殿|圣地|书院|商会|魔教|剑宗)$/;
const PLACE_SUFFIX_RE = /(?:山|峰|城|镇|域|洲|界|海|湖|林|洞|府|岛|川|河|国|宫|院|塔|荒|渊|原|陵|崖|村|坊)$/;
const SKILL_SUFFIX_RE = /(?:诀|功|法|经|术|典|篇|拳|掌|剑法|刀法|阵法|印|图|步|指|腿|谱|录|神通|秘术)$/;
const ITEM_SUFFIX_RE = /(?:丹|药|符|剑|刀|枪|戟|鼎|镜|珠|玉|环|甲|袍|石|莲|草|果|花|弓|扇|钟|塔|炉|瓶)$/;
const REALM_SUFFIX_RE = /(?:境|期|重|层|阶|品|尊者|大帝|仙帝|圣人)$/;
const TITLE_SUFFIX_RE = /(?:长老|师兄|师姐|师弟|师妹|师尊|师父|宗主|门主|阁主|老祖|执事|圣子|圣女|大人|前辈|道友|殿主|城主|家主)$/;

// High-frequency Chinese functional/conversational bigrams & trigrams to suppress noise
const CHINESE_STOPWORDS = new Set([
  '不是', '没有', '一个', '什么', '这么', '那么', '知道', '时候', '现在', '已经',
  '可以', '出来', '起来', '下去', '上去', '过来', '过去', '他们', '我们', '你们',
  '自己', '这里', '那里', '这个', '那个', '怎么', '为什么', '因为', '所以', '但是',
  '不过', '虽然', '如果', '还是', '就是', '只是', '不会', '不能', '不要', '不想',
  '应该', '可能', '一定', '当然', '其实', '确实', '竟然', '果然', '突然', '立刻',
  '马上', '然后', '接着', '随后', '最后', '于是', '而且', '或者', '虽然', '哪怕',
  '哪怕', '即使', '只要', '只有', '非常', '十分', '有些', '一点', '一些', '声音',
  '眼睛', '目光', '脸色', '表情', '脸上', '心中', '心里', '身体', '周围', '面前',
  '身后', '手中', '手里', '看着', '看到', '看见', '听到', '听见', '说道', '开口',
  '问道', '笑道', '冷笑', '淡淡', '微微', '轻轻', '缓缓', '慢慢', '渐渐', '直接',
  '根本', '完全', '彻底', '不断', '一直', '依然', '依旧', '再次', '重新', '同时',
  '如此', '这般', '那般', '一样', '一般', '事情', '地方', '东西', '家伙', '问题',
  '意思', '办法', '实力', '力量', '气息', '威压', '感觉', '觉得', '认为', '以为',
  '发现', '出现', '离开', '进入', '来到', '回到', '开始', '结束', '继续', '准备',
  '打算', '决定', '希望', '相信', '担心', '明白', '了解', '认识', '说话', '回答',
  '点头', '摇头', '皱眉', '转身', '站起', '坐下', '走出', '走进', '抬头', '低头',
  '一声', '口气', '瞬间', '片刻', '半晌', '许久', '今天', '明天', '昨天', '这时',
  '此时', '当时', '一时', '众人', '所有人', '两个人', '一个人', '不少人', '其他人',
  '不可能', '不知道', '不在乎', '没关系', '为什么', '怎么样', '看上去', '看起来',
  '听起来', '说起来', '站起来', '走出来', '拿出来', '看过去', '走过去', '这一刻',
  '下一刻', '那一刻', '忍不住', '不由得', '下意识', '与此同时', '换句话说', '不得不',
  '大吃一惊', '倒吸一口', '冷哼一声', '深吸一口', '瞳孔一缩', '脸色一变', '微微一笑',
  '点了点头', '摇了摇头', '皱了皱眉', '嘴角微扬', '眼中闪过', '心中暗道', '沉声说道',
  '冷冷说道', '淡淡说道', '笑了一声', '叹了口气', '松了口气', '开口说道',
  '天地', '世界', '时间', '空间', '修炼', '修行', '突破', '提升', '凝聚', '运转',
  '攻击', '防御', '爆炸', '光芒', '火焰', '雷霆', '寒冰', '剑气', '拳头', '手掌',
  '男子', '女子', '少年', '少女', '老者', '中年', '青年', '孩子', '人类', '众人',
  '修为', '境界', '灵气', '灵力', '真元', '神识', '灵魂', '肉身', '体内', '经脉',
  '竟然是', '也就是说', '无论如何', '怎么可能', '什么意思', '竟然会', '这么快',
  '差不多', '怪不得', '难不成', '岂不是', '只不过', '现如今', '一瞬间', '眨眼间',
]);

// Characters that almost never start/end a real proper noun
const BAD_EDGE_CHARS = new Set([
  '的', '了', '着', '过', '呢', '吗', '吧', '啊', '呀', '哦', '哼', '唉', '喂',
  '是', '在', '有', '和', '与', '就', '都', '也', '还', '很', '太', '最', '更',
  '不', '没', '别', '把', '被', '让', '给', '向', '往', '从', '对', '把', '这',
  '那', '他', '她', '它', '我', '你', '们', '其', '此', '之', '而', '以', '于',
  '去', '来', '出', '入', '上', '下', '中', '说', '问', '道', '看', '听', '笑',
]);

function inferCategoryAndBoost(term: string): { category: GlossaryCategory; boost: number } {
  if (TITLE_SUFFIX_RE.test(term)) return { category: 'Danh Xưng', boost: 18 };
  if (SECT_SUFFIX_RE.test(term)) return { category: 'Tông Môn', boost: 28 };
  if (REALM_SUFFIX_RE.test(term) && term.length >= 2) return { category: 'Cảnh Giới', boost: 24 };
  if (SKILL_SUFFIX_RE.test(term) && term.length >= 2) return { category: 'Công Pháp', boost: 24 };
  if (ITEM_SUFFIX_RE.test(term) && term.length >= 2) return { category: 'Pháp Bảo', boost: 20 };
  if (PLACE_SUFFIX_RE.test(term) && term.length >= 2) return { category: 'Địa Danh', boost: 20 };

  for (const cs of COMPOUND_SURNAMES) {
    if (term.startsWith(cs) && term.length >= 3 && term.length <= 4) {
      return { category: 'Nhân Vật', boost: 34 };
    }
  }
  if ((term.length === 2 || term.length === 3) && COMMON_SURNAMES.has(term[0])) {
    return { category: 'Nhân Vật', boost: 22 };
  }
  return { category: 'Khác', boost: 0 };
}

function isLikelyGarbage(term: string): boolean {
  if (term.length < 2 || term.length > 5) return true;
  if (CHINESE_STOPWORDS.has(term)) return true;
  if (BAD_EDGE_CHARS.has(term[0]) || BAD_EDGE_CHARS.has(term[term.length - 1])) return true;
  // All identical repeated chars like 哈哈 / 啊啊
  if (/^(.)\1+$/.test(term)) return true;
  // Starts with pure numbers / quantifiers like 一二三四五六七八九十百千万
  if (/^[一二三四五六七八九十百千万半几每各某第]/.test(term)) return true;
  return false;
}

function extractContextSnippet(text: string, term: string): string {
  const idx = text.indexOf(term);
  if (idx < 0) return '';
  const start = Math.max(0, idx - 22);
  const end = Math.min(text.length, idx + term.length + 34);
  return text.slice(start, end).replace(/\s+/g, ' ').trim();
}

/**
 * Stage 1 (0-token local scanner): extract high-probability recurring proper nouns & terms
 * directly from Chinese Raw chapters before optionally sending a compact batch to AI.
 */
export function scanRawTermCandidates(
  chapters: Chapter[],
  options: {
    existingHanziSet: Set<string>;
    ignoredHanziSet?: Set<string>;
    minOccurrences?: number;
    maxCandidates?: number;
  }
): RawTermCandidate[] {
  const {
    existingHanziSet,
    ignoredHanziSet = new Set(),
    minOccurrences = 3,
    maxCandidates = 120,
  } = options;

  const statsMap = new Map<
    string,
    {
      count: number;
      chapterIds: Set<string>;
      sampleContext: string;
      firstChapterNumber: number;
      category: GlossaryCategory;
      boost: number;
    }
  >();

  const register = (term: string, ch: Chapter) => {
    if (existingHanziSet.has(term) || ignoredHanziSet.has(term)) return;
    if (isLikelyGarbage(term)) return;

    let acc = statsMap.get(term);
    if (!acc) {
      const inferred = inferCategoryAndBoost(term);
      acc = {
        count: 0,
        chapterIds: new Set<string>(),
        sampleContext: extractContextSnippet(ch.rawText, term),
        firstChapterNumber: ch.number,
        category: inferred.category,
        boost: inferred.boost,
      };
      statsMap.set(term, acc);
    }
    acc.count += 1;
    acc.chapterIds.add(ch.id);
    if (ch.number < acc.firstChapterNumber) {
      acc.firstChapterNumber = ch.number;
      acc.sampleContext = extractContextSnippet(ch.rawText, term);
    }
  };

  const sortedChapters = [...chapters].sort((a, b) => a.number - b.number);
  for (const ch of sortedChapters) {
    const raw = ch.rawText || '';
    if (!raw.trim()) continue;
    const runs = raw.match(CJK_SEQ_RE);
    if (!runs) continue;

    // Limit per-chapter processing weight cleanly for massive novels
    for (const run of runs) {
      const len = run.length;
      if (len >= 2 && len <= 4) {
        register(run, ch);
      }
      // Sliding windows of length 2, 3, 4 for compound phrases
      for (let size = 2; size <= 4; size++) {
        if (len < size) break;
        for (let i = 0; i <= len - size; i++) {
          const sub = run.slice(i, i + size);
          // Skip full-run duplicate already registered above
          if (size === len) continue;
          // Only record 2-char sub-grams if they have strong morphological signal (surname / suffix)
          if (size === 2) {
            const inf = inferCategoryAndBoost(sub);
            if (inf.boost < 20) continue;
          }
          register(sub, ch);
        }
      }
    }
  }

  const rawList: RawTermCandidate[] = [];
  for (const [hanzi, acc] of statsMap.entries()) {
    // Allow strong morphological proper nouns (boost >= 24) with just 2 occurrences
    const minReq = acc.boost >= 24 ? 2 : minOccurrences;
    if (acc.count < minReq) continue;
    const chapterCount = acc.chapterIds.size;
    // Require multi-chapter spread for unclassified terms to reduce noise
    if (acc.category === 'Khác' && chapterCount < 2 && acc.count < 5) continue;

    const score = Math.min(
      99,
      Math.round(
        acc.boost +
          Math.min(30, acc.count * 2.4) +
          Math.min(25, chapterCount * 5) +
          (hanzi.length >= 3 ? 6 : 0)
      )
    );
    rawList.push({
      hanzi,
      occurrences: acc.count,
      chapterCount,
      suggestedCategory: acc.category,
      confidence: Math.max(20, score),
      sampleContext: acc.sampleContext,
      firstChapterNumber: acc.firstChapterNumber,
    });
  }

  // Sort by confidence + occurrences, then prune redundant substrings fully covered by a stronger superstring
  rawList.sort((a, b) => b.confidence - a.confidence || b.occurrences - a.occurrences);

  const pruned: RawTermCandidate[] = [];
  for (const cand of rawList) {
    const shadowedByStronger = pruned.some(
      (strong) =>
        strong.hanzi.length > cand.hanzi.length &&
        strong.hanzi.includes(cand.hanzi) &&
        cand.occurrences <= Math.ceil(strong.occurrences * 1.15)
    );
    if (shadowedByStronger) continue;
    pruned.push(cand);
    if (pruned.length >= maxCandidates) break;
  }

  return pruned;
}

/**
 * Stage 2 (compact AI verification prompt): sends ONLY shortlisted candidates + 1-line context
 * instead of entire chapters (~75–85% token savings).
 */
export function buildCompactTermVerifyPrompt(
  candidates: RawTermCandidate[],
  novelTitle?: string
): { systemInstruction: string; prompt: string } {
  const listLines = candidates
    .map(
      (c, idx) =>
        `${idx + 1}. "${c.hanzi}" (gợi ý: ${c.suggestedCategory}, ${c.occurrences} lần/${c.chapterCount} chương) | Ngữ cảnh: ${c.sampleContext || '(trống)'}`
    )
    .join('\n');

  const systemInstruction = `Bạn là chuyên gia biên tập thuật ngữ & tên riêng tiểu thuyết Trung–Việt${
    novelTitle ? ` cho truyện "${novelTitle}"` : ''
  }.
Nhiệm vụ: Xem xét danh sách ứng viên rút trích từ bản gốc tiếng Trung.
- LOẠI BỎ những từ phổ thông / động từ / phó từ / cụm ghép sai (KHÔNG đưa vào mảng kết quả).
- Chỉ giữ lại tên riêng và thuật ngữ thật sự (nhân vật, tông môn, địa danh, cảnh giới, công pháp, pháp bảo, danh xưng, khái niệm đặc thù).
- Phân loại category đúng 1 trong 8 giá trị:
  "Nhân Vật" | "Tông Môn" | "Địa Danh" | "Cảnh Giới" | "Công Pháp" | "Pháp Bảo" | "Danh Xưng" | "Khác"
- Nếu là "Nhân Vật", cố gắng xác định gender: "nam" | "nu" | "".
- Chữ Việt chuẩn Hán-Việt, viết hoa đúng tên riêng.
- CHỈ trả về JSON array hợp lệ theo mẫu (không kèm giải thích hay markdown backticks):
[{"hanzi":"林尘","vietnamese":"Lâm Trần","category":"Nhân Vật","gender":"nam","note":"nhân vật chính"}]`;

  const prompt = `Danh sách ứng viên cần lọc & đặt tên chuẩn:\n${listLines}`;
  return { systemInstruction, prompt };
}

export function parseCompactTermVerifyResponse(rawText: string): AIClassifiedTermResult[] {
  const cleaned = (rawText || '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  const start = cleaned.indexOf('[');
  const end = cleaned.lastIndexOf(']');
  if (start < 0 || end <= start) return [];
  try {
    const parsed = JSON.parse(cleaned.slice(start, end + 1)) as unknown;
    if (!Array.isArray(parsed)) return [];
    const results: AIClassifiedTermResult[] = [];
    for (const row of parsed) {
      if (!row || typeof row !== 'object') continue;
      const rec = row as Record<string, unknown>;
      const hanzi = String(rec.hanzi || '').trim();
      const vietnamese = String(rec.vietnamese || '').trim();
      if (!hanzi || !vietnamese) continue;
      const category = normalizeGlossaryCategory(String(rec.category || ''));
      const gender = category === 'Nhân Vật' ? normalizeGlossaryGender(String(rec.gender || '')) : '';
      const note = typeof rec.note === 'string' ? rec.note.trim().slice(0, 120) : '';
      results.push({
        hanzi,
        vietnamese,
        category,
        ...(gender ? { gender } : {}),
        ...(note ? { note } : {}),
      });
    }
    return results;
  } catch {
    return [];
  }
}

/**
 * Consistency / Drift Detector: finds approved glossary entries whose Hanzi appears in a chapter's
 * Raw text while the translated text does NOT contain the canonical Vietnamese translation.
 */
export function detectGlossaryDriftInNovel(
  chapters: Chapter[],
  approvedEntries: GlossaryEntry[]
): GlossaryDriftItem[] {
  const translatedChapters = chapters.filter(
    (c) => c.rawText.trim().length > 0 && c.translatedText.trim().length > 0
  );
  if (translatedChapters.length === 0 || approvedEntries.length === 0) return [];

  const lowerTransList = translatedChapters.map((c) => ({
    id: c.id,
    number: c.number,
    raw: c.rawText,
    transLower: c.translatedText.toLowerCase(),
  }));

  const drifts: GlossaryDriftItem[] = [];
  for (const entry of approvedEntries) {
    if ((entry.status || 'approved') !== 'approved') continue;
    const h = entry.hanzi.trim();
    const vLower = entry.vietnamese.trim().toLowerCase();
    if (!h || !vLower || h.length < 2) continue;
    const aliasTerms = (entry.aliases || []).map((a) => a.trim()).filter(Boolean);

    let rawChapterCount = 0;
    const missingChapterIds: string[] = [];
    const missingChapterNumbers: number[] = [];

    for (const ch of lowerTransList) {
      const appearsInRaw =
        ch.raw.includes(h) || aliasTerms.some((alias) => ch.raw.includes(alias));
      if (!appearsInRaw) continue;
      rawChapterCount += 1;
      if (!ch.transLower.includes(vLower)) {
        missingChapterIds.push(ch.id);
        missingChapterNumbers.push(ch.number);
      }
    }

    if (rawChapterCount > 0 && missingChapterIds.length > 0) {
      drifts.push({
        entry,
        rawChapterCount,
        missingChapterCount: missingChapterIds.length,
        missingChapterIds,
        missingChapterNumbers,
      });
    }
  }

  drifts.sort((a, b) => b.missingChapterCount - a.missingChapterCount);
  return drifts;
}

/**
 * Smart migration helper: suggests which novels each shared global entry belongs to by scanning
 * Raw chapters across the library.
 */
export function suggestGlobalToNovelAssignments(
  globalEntries: GlossaryEntry[],
  novels: Novel[]
): GlobalSplitSuggestion[] {
  const results: GlobalSplitSuggestion[] = [];
  const novelRawCorpus = novels.map((n) => ({
    novelId: n.id,
    title: n.title,
    chapters: n.chapters.map((c) => c.rawText || ''),
  }));

  for (const entry of globalEntries) {
    const h = entry.hanzi.trim();
    if (!h) continue;
    const matchedNovels: GlobalSplitSuggestion['matchedNovels'] = [];
    for (const n of novelRawCorpus) {
      let hits = 0;
      for (const raw of n.chapters) {
        if (raw.includes(h)) hits += 1;
      }
      if (hits > 0) {
        matchedNovels.push({ novelId: n.novelId, title: n.title, chapterHits: hits });
      }
    }
    if (matchedNovels.length > 0) {
      matchedNovels.sort((a, b) => b.chapterHits - a.chapterHits);
      results.push({ entry, matchedNovels });
    }
  }
  return results;
}

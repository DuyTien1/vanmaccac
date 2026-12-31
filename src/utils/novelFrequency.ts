import type { Chapter, GlossaryEntry, Novel } from '../types/xianxia';

import { getNovelGlossaryPref } from './glossaryMeta';

export function getEffectiveGlossaryForNovel(
  glossary: GlossaryEntry[],
  novelId?: string,
  options?: { inheritGlobal?: boolean }
): GlossaryEntry[] {
  const approved = glossary.filter((g) => (g.status || 'approved') === 'approved');
  const shouldInheritGlobal =
    typeof options?.inheritGlobal === 'boolean'
      ? options.inheritGlobal
      : novelId
      ? getNovelGlossaryPref(novelId).inheritGlobal
      : true;

  const globalEntries = shouldInheritGlobal ? approved.filter((g) => !g.novelId) : [];
  if (!novelId) return globalEntries;

  const novelEntries = approved.filter((g) => g.novelId === novelId);
  if (novelEntries.length === 0) return globalEntries;

  const map = new Map<string, GlossaryEntry>();
  for (const g of globalEntries) {
    map.set(g.hanzi.trim(), g);
  }
  for (const g of novelEntries) {
    map.set(g.hanzi.trim(), g);
  }
  return Array.from(map.values());
}

export type TermFrequencyGroup = 'nhan_vat' | 'canh_gioi' | 'danh_tu';
export type FrequencySourceMode = 'smart' | 'translated' | 'raw';

export interface TermFrequencyItem {
  id: string;
  term: string;
  hanzi?: string;
  vietnamese?: string;
  group: TermFrequencyGroup;
  subLabel: string;
  count: number;
  chapterCount: number;
  totalChapters: number;
  inGlossary: boolean;
  glossaryCategory?: GlossaryEntry['category'];
  sourceSample: 'viet' | 'raw' | 'both';
}

export interface FrequencySummary {
  totalChapters: number;
  translatedChapters: number;
  rawChapters: number;
  totalUniqueTerms: number;
  nhanVatCount: number;
  canhGioiCount: number;
  danhTuCount: number;
  notInGlossaryCount: number;
}

export interface ChapterFrequencyPoint {
  id: string;
  shortLabel: string;
  fullLabel: string;
  nhanVatHits: number;
  canhGioiHits: number;
  danhTuHits: number;
  totalHits: number;
}

interface DictionarySeed {
  vietnamese: string;
  hanzi?: string;
  group: TermFrequencyGroup;
  subLabel: string;
}

const KNOWN_REALM_SEEDS: DictionarySeed[] = [
  { vietnamese: 'Luyện Khí', hanzi: '炼气', group: 'canh_gioi', subLabel: 'Cảnh giới' },
  { vietnamese: 'Ngưng Khí', hanzi: '凝气', group: 'canh_gioi', subLabel: 'Cảnh giới' },
  { vietnamese: 'Khí Hải', hanzi: '气海', group: 'canh_gioi', subLabel: 'Cảnh giới' },
  { vietnamese: 'Trúc Cơ', hanzi: '筑基', group: 'canh_gioi', subLabel: 'Cảnh giới' },
  { vietnamese: 'Kết Đan', hanzi: '结丹', group: 'canh_gioi', subLabel: 'Cảnh giới' },
  { vietnamese: 'Kim Đan', hanzi: '金丹', group: 'canh_gioi', subLabel: 'Cảnh giới' },
  { vietnamese: 'Nguyên Anh', hanzi: '元婴', group: 'canh_gioi', subLabel: 'Cảnh giới' },
  { vietnamese: 'Hóa Thần', hanzi: '化神', group: 'canh_gioi', subLabel: 'Cảnh giới' },
  { vietnamese: 'Luyện Hư', hanzi: '炼虚', group: 'canh_gioi', subLabel: 'Cảnh giới' },
  { vietnamese: 'Hợp Thể', hanzi: '合体', group: 'canh_gioi', subLabel: 'Cảnh giới' },
  { vietnamese: 'Đại Thừa', hanzi: '大乘', group: 'canh_gioi', subLabel: 'Cảnh giới' },
  { vietnamese: 'Độ Kiếp', hanzi: '渡劫', group: 'canh_gioi', subLabel: 'Cảnh giới' },
  { vietnamese: 'Tán Tiên', hanzi: '散仙', group: 'canh_gioi', subLabel: 'Cảnh giới' },
  { vietnamese: 'Địa Tiên', hanzi: '地仙', group: 'canh_gioi', subLabel: 'Cảnh giới' },
  { vietnamese: 'Thiên Tiên', hanzi: '天仙', group: 'canh_gioi', subLabel: 'Cảnh giới' },
  { vietnamese: 'Chân Tiên', hanzi: '真仙', group: 'canh_gioi', subLabel: 'Cảnh giới' },
  { vietnamese: 'Huyền Tiên', hanzi: '玄仙', group: 'canh_gioi', subLabel: 'Cảnh giới' },
  { vietnamese: 'Kim Tiên', hanzi: '金仙', group: 'canh_gioi', subLabel: 'Cảnh giới' },
  { vietnamese: 'Thái Ất', hanzi: '太乙', group: 'canh_gioi', subLabel: 'Cảnh giới' },
  { vietnamese: 'Đại La', hanzi: '大罗', group: 'canh_gioi', subLabel: 'Cảnh giới' },
  { vietnamese: 'Chuẩn Đế', hanzi: '准帝', group: 'canh_gioi', subLabel: 'Cảnh giới' },
  { vietnamese: 'Đại Đế', hanzi: '大帝', group: 'canh_gioi', subLabel: 'Cảnh giới' },
  { vietnamese: 'Tiên Đế', hanzi: '仙帝', group: 'canh_gioi', subLabel: 'Cảnh giới' },
  { vietnamese: 'Tiên Vương', hanzi: '仙王', group: 'canh_gioi', subLabel: 'Cảnh giới' },
  { vietnamese: 'Hậu Thiên', hanzi: '后天', group: 'canh_gioi', subLabel: 'Cảnh giới' },
  { vietnamese: 'Tiên Thiên', hanzi: '先天', group: 'canh_gioi', subLabel: 'Cảnh giới' },
  { vietnamese: 'Tông Sư', hanzi: '宗师', group: 'canh_gioi', subLabel: 'Cảnh giới' },
  { vietnamese: 'Đạo Cung', hanzi: '道宫', group: 'canh_gioi', subLabel: 'Cảnh giới' },
  { vietnamese: 'Tứ Cực', hanzi: '四极', group: 'canh_gioi', subLabel: 'Cảnh giới' },
  { vietnamese: 'Hóa Long', hanzi: '化龙', group: 'canh_gioi', subLabel: 'Cảnh giới' },
  { vietnamese: 'Tiên Đài', hanzi: '仙台', group: 'canh_gioi', subLabel: 'Cảnh giới' },
  { vietnamese: 'Thần Hỏa', hanzi: '神火', group: 'canh_gioi', subLabel: 'Cảnh giới' },
  { vietnamese: 'Chân Thần', hanzi: '真神', group: 'canh_gioi', subLabel: 'Cảnh giới' },
  { vietnamese: 'Thiên Thần', hanzi: '天神', group: 'canh_gioi', subLabel: 'Cảnh giới' },
  { vietnamese: 'Chí Tôn', hanzi: '至尊', group: 'canh_gioi', subLabel: 'Cảnh giới' },
  { vietnamese: 'Thánh Nhân', hanzi: '圣人', group: 'canh_gioi', subLabel: 'Cảnh giới' },
  { vietnamese: 'Thánh Vương', hanzi: '圣王', group: 'canh_gioi', subLabel: 'Cảnh giới' },
  { vietnamese: 'Chuẩn Thánh', hanzi: '准圣', group: 'canh_gioi', subLabel: 'Cảnh giới' },
];

const KNOWN_ROLE_SEEDS: DictionarySeed[] = [
  { vietnamese: 'trưởng lão', hanzi: '长老', group: 'nhan_vat', subLabel: 'Chức danh / Nhân vật' },
  { vietnamese: 'sư huynh', hanzi: '师兄', group: 'nhan_vat', subLabel: 'Xưng hô / Nhân vật' },
  { vietnamese: 'sư tỷ', hanzi: '师姐', group: 'nhan_vat', subLabel: 'Xưng hô / Nhân vật' },
  { vietnamese: 'sư đệ', hanzi: '师弟', group: 'nhan_vat', subLabel: 'Xưng hô / Nhân vật' },
  { vietnamese: 'sư muội', hanzi: '师妹', group: 'nhan_vat', subLabel: 'Xưng hô / Nhân vật' },
  { vietnamese: 'sư tôn', hanzi: '师尊', group: 'nhan_vat', subLabel: 'Xưng hô / Nhân vật' },
  { vietnamese: 'sư phụ', hanzi: '师父', group: 'nhan_vat', subLabel: 'Xưng hô / Nhân vật' },
  { vietnamese: 'tông chủ', hanzi: '宗主', group: 'nhan_vat', subLabel: 'Chức danh / Nhân vật' },
  { vietnamese: 'môn chủ', hanzi: '门主', group: 'nhan_vat', subLabel: 'Chức danh / Nhân vật' },
  { vietnamese: 'các chủ', hanzi: '阁主', group: 'nhan_vat', subLabel: 'Chức danh / Nhân vật' },
  { vietnamese: 'lão tổ', hanzi: '老祖', group: 'nhan_vat', subLabel: 'Chức danh / Nhân vật' },
  { vietnamese: 'chấp sự', hanzi: '执事', group: 'nhan_vat', subLabel: 'Chức danh / Nhân vật' },
  { vietnamese: 'đệ tử', hanzi: '弟子', group: 'nhan_vat', subLabel: 'Danh xưng / Nhân vật' },
  { vietnamese: 'thánh tử', hanzi: '圣子', group: 'nhan_vat', subLabel: 'Chức danh / Nhân vật' },
  { vietnamese: 'thánh nữ', hanzi: '圣女', group: 'nhan_vat', subLabel: 'Chức danh / Nhân vật' },
  { vietnamese: 'lão giả', hanzi: '老者', group: 'nhan_vat', subLabel: 'Nhân vật' },
  { vietnamese: 'đạo hữu', hanzi: '道友', group: 'nhan_vat', subLabel: 'Xưng hô' },
];

const KNOWN_NOUN_SEEDS: DictionarySeed[] = [
  { vietnamese: 'linh khí', hanzi: '灵气', group: 'danh_tu', subLabel: 'Danh từ tu tiên' },
  { vietnamese: 'linh lực', hanzi: '灵力', group: 'danh_tu', subLabel: 'Danh từ tu tiên' },
  { vietnamese: 'chân nguyên', hanzi: '真元', group: 'danh_tu', subLabel: 'Danh từ tu tiên' },
  { vietnamese: 'linh thạch', hanzi: '灵石', group: 'danh_tu', subLabel: 'Tài nguyên / Pháp bảo' },
  { vietnamese: 'đan điền', hanzi: '丹田', group: 'danh_tu', subLabel: 'Danh từ tu tiên' },
  { vietnamese: 'thức hải', hanzi: '识海', group: 'danh_tu', subLabel: 'Danh từ tu tiên' },
  { vietnamese: 'kinh mạch', hanzi: '经脉', group: 'danh_tu', subLabel: 'Danh từ tu tiên' },
  { vietnamese: 'đạo tâm', hanzi: '道心', group: 'danh_tu', subLabel: 'Danh từ tu tiên' },
  { vietnamese: 'kiếm ý', hanzi: '剑意', group: 'danh_tu', subLabel: 'Công pháp / Ý cảnh' },
  { vietnamese: 'kiếm khí', hanzi: '剑气', group: 'danh_tu', subLabel: 'Công pháp / Chiêu thức' },
  { vietnamese: 'đan hỏa', hanzi: '丹火', group: 'danh_tu', subLabel: 'Đan đạo' },
  { vietnamese: 'linh dịch', hanzi: '灵液', group: 'danh_tu', subLabel: 'Đan đạo / Linh vật' },
  { vietnamese: 'cổ kiếm', hanzi: '古剑', group: 'danh_tu', subLabel: 'Pháp bảo / Binh khí' },
  { vietnamese: 'pháp bảo', hanzi: '法宝', group: 'danh_tu', subLabel: 'Pháp bảo' },
  { vietnamese: 'công pháp', hanzi: '功法', group: 'danh_tu', subLabel: 'Công pháp' },
  { vietnamese: 'trận pháp', hanzi: '阵法', group: 'danh_tu', subLabel: 'Trận pháp' },
  { vietnamese: 'đan dược', hanzi: '丹药', group: 'danh_tu', subLabel: 'Đan dược' },
  { vietnamese: 'thiên kiếp', hanzi: '天劫', group: 'danh_tu', subLabel: 'Danh từ tu tiên' },
  { vietnamese: 'thần thức', hanzi: '神识', group: 'danh_tu', subLabel: 'Danh từ tu tiên' },
  { vietnamese: 'nội môn', hanzi: '内门', group: 'danh_tu', subLabel: 'Tông môn' },
  { vietnamese: 'ngoại môn', hanzi: '外门', group: 'danh_tu', subLabel: 'Tông môn' },
  { vietnamese: 'tông môn', hanzi: '宗门', group: 'danh_tu', subLabel: 'Tông môn' },
  { vietnamese: 'bí cảnh', hanzi: '秘境', group: 'danh_tu', subLabel: 'Địa danh' },
];

const VIET_SENTENCE_STARTER_STOPWORDS = new Set([
  'sau đó',
  'lúc này',
  'trong lòng',
  'một lát',
  'không ngờ',
  'chẳng qua',
  'thế nhưng',
  'hơn nữa',
  'nghe vậy',
  'thấy vậy',
  'thấy thế',
  'nói xong',
  'lời vừa',
  'chợt nghe',
  'chợt nhiên',
  'bỗng nhiên',
  'quả nhiên',
  'tức thì',
  'nhất thời',
  'chỉ thấy',
  'kỳ thực',
  'thực ra',
  'bất quá',
  'huống hồ',
  'nếu như',
  'cho nên',
  'tuy nhiên',
  'dù sao',
  'mặc dù',
  'thậm chí',
  'bởi vì',
  'đúng lúc',
  'từ lâu',
  'vốn dĩ',
  'rốt cuộc',
  'vạn nhất',
  'đại khái',
  'chẳng lẽ',
  'hay là',
  'tất cả',
  'hiện tại',
  'trước mắt',
  'lập tức',
  'chậm rãi',
  'lặng lẽ',
  'phía sau',
  'phía trước',
  'bên trong',
  'bên ngoài',
  'bên bờ',
  'trên đỉnh',
  'dưới chân',
  'hoàng hôn',
  'canh ba',
  'hắn ta',
  'nàng ta',
  'ngươi cũng',
  'hắn cũng',
  'nàng cũng',
  'người đời',
  'một tiếng',
  'một luồng',
  'một tia',
  'một đạo',
  'một ngụm',
  'một thanh',
  'một làn',
  'hai người',
  'ba người',
  'ba năm',
  'trăm năm',
  'nghìn năm',
  'vạn năm',
  'chương một',
  'chương hai',
  'chương ba',
  'càng lúc',
  'càng thêm',
  'chỉ có',
  'còn có',
  'có điều',
  'nhưng mà',
  'nếu không',
  'đã ba',
  'trước khi',
  'sau khi',
  'trong khi',
  'mỗi khi',
]);

const VIET_LEADING_COMMON_WORDS = new Set([
  'khi',
  'sau',
  'trước',
  'trong',
  'ngoài',
  'trên',
  'dưới',
  'giữa',
  'bên',
  'phía',
  'nếu',
  'vì',
  'bởi',
  'để',
  'cho',
  'nên',
  'nhưng',
  'tuy',
  'dù',
  'mặc',
  'còn',
  'chỉ',
  'vẫn',
  'đã',
  'đang',
  'sẽ',
  'cũng',
  'lại',
  'chẳng',
  'không',
  'chưa',
  'thật',
  'quá',
  'rất',
  'hơi',
  'khá',
  'một',
  'hai',
  'ba',
  'bốn',
  'năm',
  'sáu',
  'bảy',
  'tám',
  'chín',
  'mười',
  'vài',
  'nhiều',
  'mỗi',
  'mọi',
  'các',
  'những',
  'toàn',
  'cả',
  'người',
  'kẻ',
  'hắn',
  'nàng',
  'y',
  'ta',
  'ngươi',
  'chúng',
  'đó',
  'đây',
  'này',
  'kia',
  'lúc',
  'chợt',
  'bỗng',
  'vừa',
  'ngay',
  'liền',
  'thấy',
  'nghe',
  'nhìn',
  'nói',
  'hỏi',
  'cười',
  'bước',
  'chạy',
  'gió',
  'mưa',
  'sương',
  'ánh',
  'lời',
  'tiếng',
  'chương',
  'hồi',
  'quyển',
  'phần',
]);

const NOUN_OR_SECT_SUFFIXES = new Set([
  'tông',
  'môn',
  'phái',
  'các',
  'điện',
  'cung',
  'đảo',
  'sơn',
  'phong',
  'cốc',
  'đàm',
  'nhai',
  'lâu',
  'viện',
  'đình',
  'thành',
  'vực',
  'giới',
  'châu',
  'quốc',
  'quận',
  'hải',
  'giang',
  'hà',
  'kiếm',
  'đao',
  'thương',
  'đỉnh',
  'lô',
  'ấn',
  'đồ',
  'quyết',
  'công',
  'kinh',
  'pháp',
  'trận',
  'đan',
  'hỏa',
  'lôi',
  'liên',
  'ý',
  'lục',
  'thạch',
  'ngọc',
  'phù',
  'điển',
]);

const ROLE_SUFFIXES = new Set([
  'huynh',
  'muội',
  'tỷ',
  'đệ',
  'tôn',
  'phụ',
  'lão',
  'chủ',
  'tổ',
  'tử',
  'nữ',
  'nhân',
  'sư',
  'đế',
  'vương',
  'quân',
  'công',
  'bối',
  'hữu',
]);

const REALM_SUFFIXES = new Set([
  'kỳ',
  'cảnh',
  'tầng',
  'viên',
  'mãn',
]);

const HANZI_COMMON_STOP_TERMS = new Set([
  '不知道',
  '的时候',
  '什么',
  '没有',
  '已经',
  '可以',
  '一个',
  '这些',
  '那些',
  '自己',
  '他们',
  '她们',
  '我们',
  '你们',
  '虽然',
  '但是',
  '不过',
  '因为',
  '所以',
  '如果',
  '就是',
  '还是',
  '只是',
  '突然',
  '忽然',
  '缓缓',
  '微微',
  '淡淡',
  '轻轻',
  '静静',
  '冷冷',
  '眼中',
  '心中',
  '体内',
  '片刻',
  '此时',
  '此刻',
  '如今',
  '现在',
  '之后',
  '之前',
  '其中',
  '之外',
  '之中',
  '之上',
  '之下',
  '一声',
  '一眼',
  '一道',
  '一阵',
  '一股',
  '一名',
  '一位',
  '怎么',
  '为什么',
  '这样',
  '那样',
  '如此',
  '并非',
  '不仅',
  '甚至',
  '仿佛',
  '似乎',
  '究竟',
  '终于',
  '竟然',
  '居然',
  '果然',
  '原本',
  '本来',
  '说话',
  '开口',
  '转身',
  '回头',
  '目光',
  '声音',
  '话音',
  '脸色',
  '神色',
]);

function mapGlossaryCategoryToGroup(cat: GlossaryEntry['category']): TermFrequencyGroup {
  if (cat === 'Cảnh Giới') return 'canh_gioi';
  if (cat === 'Nhân Vật') return 'nhan_vat';
  return 'danh_tu';
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function countPlainOccurrences(haystack: string, needle: string, caseInsensitive: boolean): number {
  if (!haystack || !needle) return 0;
  const escaped = escapeRegExp(needle);
  const isLatin = /[a-zA-ZÀ-ỹ]/.test(needle);
  const pattern = isLatin
    ? `(?<![\\p{L}\\p{N}_])${escaped}(?![\\p{L}\\p{N}_])`
    : escaped;
  const re = new RegExp(pattern, caseInsensitive ? 'giu' : 'gu');
  const matches = haystack.match(re);
  return matches ? matches.length : 0;
}

function isSentenceBoundaryBefore(text: string, index: number): boolean {
  if (index <= 0) return true;
  let i = index - 1;
  while (i >= 0 && (text[i] === ' ' || text[i] === '\t')) {
    i--;
  }
  if (i < 0) return true;
  const ch = text[i];
  return (
    ch === '\n' ||
    ch === '\r' ||
    ch === '.' ||
    ch === '!' ||
    ch === '?' ||
    ch === ':' ||
    ch === '「' ||
    ch === '『' ||
    ch === '“' ||
    ch === '"' ||
    ch === '—' ||
    ch === '-'
  );
}

function classifyVietnameseProperNoun(phrase: string): {
  group: TermFrequencyGroup;
  subLabel: string;
} {
  const words = phrase.trim().toLowerCase().split(/\s+/);
  const last = words[words.length - 1] || '';

  if (REALM_SUFFIXES.has(last)) {
    return { group: 'canh_gioi', subLabel: 'Cảnh giới' };
  }
  if (NOUN_OR_SECT_SUFFIXES.has(last)) {
    if (['tông', 'môn', 'phái', 'các', 'điện', 'cung', 'viện', 'lâu'].includes(last)) {
      return { group: 'danh_tu', subLabel: 'Tông môn / Thế lực' };
    }
    if (['sơn', 'phong', 'cốc', 'đàm', 'nhai', 'đảo', 'thành', 'vực', 'giới', 'châu', 'hải', 'giang', 'hà'].includes(last)) {
      return { group: 'danh_tu', subLabel: 'Địa danh' };
    }
    return { group: 'danh_tu', subLabel: 'Công pháp / Pháp bảo' };
  }
  if (ROLE_SUFFIXES.has(last)) {
    return { group: 'nhan_vat', subLabel: 'Nhân vật / Danh xưng' };
  }
  return { group: 'nhan_vat', subLabel: 'Nhân vật / Tên riêng' };
}

function classifyHanziCandidate(term: string): {
  group: TermFrequencyGroup;
  subLabel: string;
} {
  const last = term[term.length - 1] || '';
  if (['期', '境', '阶', '层', '丹', '婴'].includes(last) && term.length >= 2) {
    return { group: 'canh_gioi', subLabel: 'Cảnh giới (Raw)' };
  }
  if (['宗', '门', '派', '阁', '殿', '宫', '山', '谷', '崖', '潭', '城', '域', '界', '州', '岛', '海'].includes(last)) {
    return { group: 'danh_tu', subLabel: 'Tông môn / Địa danh (Raw)' };
  }
  if (['剑', '刀', '鼎', '炉', '诀', '功', '经', '阵', '火', '石', '莲', '意', '气', '灵'].includes(last)) {
    return { group: 'danh_tu', subLabel: 'Công pháp / Danh từ (Raw)' };
  }
  if (
    term.endsWith('师兄') ||
    term.endsWith('师姐') ||
    term.endsWith('师弟') ||
    term.endsWith('师妹') ||
    term.endsWith('长老') ||
    term.endsWith('宗主') ||
    term.endsWith('老祖') ||
    term.endsWith('仙子') ||
    term.endsWith('真人') ||
    term.endsWith('道人') ||
    term.endsWith('前辈')
  ) {
    return { group: 'nhan_vat', subLabel: 'Nhân vật / Xưng danh (Raw)' };
  }
  return { group: 'danh_tu', subLabel: 'Thuật ngữ Raw nổi bật' };
}

function toDisplayCase(term: string): string {
  if (!term) return term;
  // Preserve multi-word capitalized strings; capitalize first letter of lowercase seed terms
  if (/[A-ZÀ-Ỹ]/.test(term[0])) return term;
  return term.charAt(0).toUpperCase() + term.slice(1);
}

interface InternalAccumulator {
  id: string;
  term: string;
  hanzi?: string;
  vietnamese?: string;
  group: TermFrequencyGroup;
  subLabel: string;
  count: number;
  chapterIds: Set<string>;
  inGlossary: boolean;
  glossaryCategory?: GlossaryEntry['category'];
  seenViet: boolean;
  seenRaw: boolean;
}

export function analyzeNovelTermFrequencies(
  novels: Novel[],
  glossary: GlossaryEntry[],
  options: {
    novelId: string;
    sourceMode: FrequencySourceMode;
  }
): {
  items: TermFrequencyItem[];
  summary: FrequencySummary;
  chapterTimeline: ChapterFrequencyPoint[];
} {
  const targetNovels =
    options.novelId === '__all__'
      ? novels
      : novels.filter((n) => n.id === options.novelId);

  const chapterMetaList: Array<{ chapter: Chapter; novelTitle: string; novelIdx: number }> = [];
  targetNovels.forEach((novel, novelIdx) => {
    const ordered = [...novel.chapters].sort((a, b) => a.number - b.number);
    for (const ch of ordered) {
      chapterMetaList.push({ chapter: ch, novelTitle: novel.title, novelIdx });
    }
  });

  const chapters: Chapter[] = chapterMetaList.map((m) => m.chapter);
  const totalChapters = chapters.length;
  let translatedChapters = 0;
  let rawChapters = 0;

  const chapterHitsMap = new Map<
    string,
    {
      chapter: Chapter;
      novelTitle: string;
      novelIdx: number;
      nhanVatHits: number;
      canhGioiHits: number;
      danhTuHits: number;
    }
  >();

  for (const meta of chapterMetaList) {
    if (meta.chapter.translatedText.trim()) translatedChapters++;
    if (meta.chapter.rawText.trim()) rawChapters++;
    chapterHitsMap.set(meta.chapter.id, {
      ...meta,
      nhanVatHits: 0,
      canhGioiHits: 0,
      danhTuHits: 0,
    });
  }

  const addChapterHit = (chapterId: string, group: TermFrequencyGroup, delta: number) => {
    if (delta <= 0) return;
    const stat = chapterHitsMap.get(chapterId);
    if (!stat) return;
    if (group === 'nhan_vat') stat.nhanVatHits += delta;
    else if (group === 'canh_gioi') stat.canhGioiHits += delta;
    else stat.danhTuHits += delta;
  };

  const accMap = new Map<string, InternalAccumulator>();

  const ensureEntry = (
    key: string,
    init: Omit<InternalAccumulator, 'count' | 'chapterIds' | 'seenViet' | 'seenRaw'>
  ): InternalAccumulator => {
    const existing = accMap.get(key);
    if (existing) return existing;
    const created: InternalAccumulator = {
      ...init,
      count: 0,
      chapterIds: new Set<string>(),
      seenViet: false,
      seenRaw: false,
    };
    accMap.set(key, created);
    return created;
  };

  // Track lowercase Vietnamese names and Hanzi already claimed by Glossary / Seed dictionaries
  const coveredVietLower = new Set<string>();
  const coveredHanzi = new Set<string>();

  // 1. Glossary entries (highest priority, scoped to novel if chosen)
  const effectiveGlossary =
    options.novelId && options.novelId !== '__all__'
      ? getEffectiveGlossaryForNovel(glossary, options.novelId)
      : glossary;

  for (const g of effectiveGlossary) {
    const h = g.hanzi.trim();
    const v = g.vietnamese.trim();
    if (!h && !v) continue;

    const vLower = v.toLowerCase();
    if (vLower) coveredVietLower.add(vLower);
    if (h) coveredHanzi.add(h);

    const key = `glossary:${h || vLower}`;
    const entry = ensureEntry(key, {
      id: key,
      term: v ? toDisplayCase(v) : h,
      hanzi: h || undefined,
      vietnamese: v || undefined,
      group: mapGlossaryCategoryToGroup(g.category),
      subLabel: g.category,
      inGlossary: true,
      glossaryCategory: g.category,
    });

    for (const ch of chapters) {
      const hasTrans = ch.translatedText.trim().length > 0;
      const hasRaw = ch.rawText.trim().length > 0;

      let chCount = 0;
      if (options.sourceMode === 'translated') {
        if (hasTrans) {
          const vCount = v ? countPlainOccurrences(ch.translatedText, v, true) : 0;
          const hLeftover = h ? countPlainOccurrences(ch.translatedText, h, false) : 0;
          chCount = vCount + hLeftover;
          if (chCount > 0) entry.seenViet = true;
        }
      } else if (options.sourceMode === 'raw') {
        if (hasRaw && h) {
          chCount = countPlainOccurrences(ch.rawText, h, false);
          if (chCount > 0) entry.seenRaw = true;
        }
      } else {
        // 'smart' mode: avoid double-counting raw + translated of the same chapter
        if (hasTrans) {
          const vCount = v ? countPlainOccurrences(ch.translatedText, v, true) : 0;
          const hLeftover = h ? countPlainOccurrences(ch.translatedText, h, false) : 0;
          chCount = vCount + hLeftover;
          if (chCount > 0) entry.seenViet = true;
          if (chCount === 0 && hasRaw && h) {
            chCount = countPlainOccurrences(ch.rawText, h, false);
            if (chCount > 0) entry.seenRaw = true;
          }
        } else if (hasRaw && h) {
          chCount = countPlainOccurrences(ch.rawText, h, false);
          if (chCount > 0) entry.seenRaw = true;
        }
      }

      if (chCount > 0) {
        entry.count += chCount;
        entry.chapterIds.add(ch.id);
        addChapterHit(ch.id, entry.group, chCount);
      }
    }
  }

  // 2. Built-in Xianxia Seed Dictionaries (Realms, Roles, Common Nouns) not already covered by Glossary
  const allSeeds = [...KNOWN_REALM_SEEDS, ...KNOWN_ROLE_SEEDS, ...KNOWN_NOUN_SEEDS];
  for (const seed of allSeeds) {
    const vLower = seed.vietnamese.toLowerCase();
    if (coveredVietLower.has(vLower) || (seed.hanzi && coveredHanzi.has(seed.hanzi))) {
      continue;
    }
    coveredVietLower.add(vLower);
    if (seed.hanzi) coveredHanzi.add(seed.hanzi);

    const key = `seed:${vLower}`;
    const entry = ensureEntry(key, {
      id: key,
      term: toDisplayCase(seed.vietnamese),
      hanzi: seed.hanzi,
      vietnamese: toDisplayCase(seed.vietnamese),
      group: seed.group,
      subLabel: seed.subLabel,
      inGlossary: false,
    });

    for (const ch of chapters) {
      const hasTrans = ch.translatedText.trim().length > 0;
      const hasRaw = ch.rawText.trim().length > 0;

      let chCount = 0;
      if (options.sourceMode === 'translated') {
        if (hasTrans) {
          const vc = countPlainOccurrences(ch.translatedText, seed.vietnamese, true);
          const hc = seed.hanzi ? countPlainOccurrences(ch.translatedText, seed.hanzi, false) : 0;
          chCount = vc + hc;
          if (chCount > 0) entry.seenViet = true;
        }
      } else if (options.sourceMode === 'raw') {
        if (hasRaw && seed.hanzi) {
          chCount = countPlainOccurrences(ch.rawText, seed.hanzi, false);
          if (chCount > 0) entry.seenRaw = true;
        }
      } else {
        if (hasTrans) {
          const vc = countPlainOccurrences(ch.translatedText, seed.vietnamese, true);
          const hc = seed.hanzi ? countPlainOccurrences(ch.translatedText, seed.hanzi, false) : 0;
          chCount = vc + hc;
          if (chCount > 0) entry.seenViet = true;
        } else if (hasRaw && seed.hanzi) {
          chCount = countPlainOccurrences(ch.rawText, seed.hanzi, false);
          if (chCount > 0) entry.seenRaw = true;
        }
      }

      if (chCount > 0) {
        entry.count += chCount;
        entry.chapterIds.add(ch.id);
        addChapterHit(ch.id, entry.group, chCount);
      }
    }
  }

  // 3. Dynamic Vietnamese Capitalized Proper Noun Extraction (Characters, Sects, Locations, Treasures)
  if (options.sourceMode !== 'raw') {
    const properNounCandidates = new Map<
      string,
      {
        display: string;
        totalCount: number;
        midSentenceHits: number;
        chapterIds: Set<string>;
        chapterCounts: Map<string, number>;
      }
    >();

    const PROPER_PHRASE_RE = /\b(\p{Lu}\p{Ll}+(?:\s+\p{Lu}\p{Ll}+){1,3})\b/gu;

    for (const ch of chapters) {
      const text = ch.translatedText;
      if (!text.trim()) continue;

      PROPER_PHRASE_RE.lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = PROPER_PHRASE_RE.exec(text)) !== null) {
        const phrase = match[1].trim();
        const lower = phrase.toLowerCase();

        if (coveredVietLower.has(lower)) continue;
        if (VIET_SENTENCE_STARTER_STOPWORDS.has(lower)) continue;

        const words = lower.split(/\s+/);
        // Strip leading title-case chapter prefix like "Chương 1" or "Tập"
        if (words[0] === 'chương' || words[0] === 'hồi' || words[0] === 'quyển') continue;

        const atBoundary = isSentenceBoundaryBefore(text, match.index);
        if (atBoundary && VIET_LEADING_COMMON_WORDS.has(words[0])) {
          continue;
        }

        let rec = properNounCandidates.get(lower);
        if (!rec) {
          rec = {
            display: phrase,
            totalCount: 0,
            midSentenceHits: 0,
            chapterIds: new Set<string>(),
            chapterCounts: new Map<string, number>(),
          };
          properNounCandidates.set(lower, rec);
        }
        rec.totalCount += 1;
        if (!atBoundary) rec.midSentenceHits += 1;
        rec.chapterIds.add(ch.id);
        rec.chapterCounts.set(ch.id, (rec.chapterCounts.get(ch.id) || 0) + 1);
      }
    }

    for (const [lower, rec] of properNounCandidates.entries()) {
      const words = lower.split(/\s+/);
      const last = words[words.length - 1] || '';
      const hasXianxiaSuffix =
        NOUN_OR_SECT_SUFFIXES.has(last) || ROLE_SUFFIXES.has(last) || REALM_SUFFIXES.has(last);

      // Keep if confirmed mid-sentence OR has strong Xianxia suffix OR 3-4 word proper name with clean lead word OR repeated >= 2 with clean lead
      const isCleanLead = !VIET_LEADING_COMMON_WORDS.has(words[0]);
      if (
        rec.midSentenceHits === 0 &&
        !hasXianxiaSuffix &&
        !(isCleanLead && (words.length >= 3 || rec.totalCount >= 2))
      ) {
        continue;
      }

      const classified = classifyVietnameseProperNoun(rec.display);
      const key = `viet:${lower}`;
      const entry = ensureEntry(key, {
        id: key,
        term: rec.display,
        vietnamese: rec.display,
        group: classified.group,
        subLabel: classified.subLabel,
        inGlossary: false,
      });
      entry.count += rec.totalCount;
      rec.chapterIds.forEach((cid) => entry.chapterIds.add(cid));
      rec.chapterCounts.forEach((cnt, cid) => addChapterHit(cid, classified.group, cnt));
      entry.seenViet = true;
    }
  }

  // 4. Dynamic Raw Chinese Term Discovery (for Raw-mode or untranslated chapters)
  const rawHanziCandidates = new Map<
    string,
    { count: number; chapterIds: Set<string>; chapterCounts: Map<string, number> }
  >();
  const HANZI_SEQ_RE = /[\u4e00-\u9fff]{2,}/g;

  for (const ch of chapters) {
    const useRaw =
      options.sourceMode === 'raw' ||
      (options.sourceMode === 'smart' && !ch.translatedText.trim());
    if (!useRaw || !ch.rawText.trim()) continue;

    HANZI_SEQ_RE.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = HANZI_SEQ_RE.exec(ch.rawText)) !== null) {
      const seq = match[0];
      // Extract 2-char and 3-char sliding n-grams within continuous Hanzi runs
      const maxN = Math.min(4, seq.length);
      for (let len = 2; len <= maxN; len++) {
        for (let start = 0; start <= seq.length - len; start++) {
          const gram = seq.slice(start, start + len);
          if (coveredHanzi.has(gram) || HANZI_COMMON_STOP_TERMS.has(gram)) continue;
          let rec = rawHanziCandidates.get(gram);
          if (!rec) {
            rec = { count: 0, chapterIds: new Set<string>(), chapterCounts: new Map<string, number>() };
            rawHanziCandidates.set(gram, rec);
          }
          rec.count += 1;
          rec.chapterIds.add(ch.id);
          rec.chapterCounts.set(ch.id, (rec.chapterCounts.get(ch.id) || 0) + 1);
        }
      }
    }
  }

  // Keep only genuinely recurring Raw terms (count >= 2) and filter out sub-grams dominated by a super-gram
  const sortedRawCandidates = Array.from(rawHanziCandidates.entries())
    .filter(([, rec]) => rec.count >= 2)
    .sort((a, b) => b[1].count - a[1].count || b[0].length - a[0].length)
    .slice(0, 80);

  const acceptedRawTerms: Array<
    [string, { count: number; chapterIds: Set<string>; chapterCounts: Map<string, number> }]
  > = [];
  for (const [gram, rec] of sortedRawCandidates) {
    const shadowedByLonger = acceptedRawTerms.some(
      ([keptGram, keptRec]) =>
        keptGram.length > gram.length &&
        keptGram.includes(gram) &&
        keptRec.count >= rec.count * 0.85
    );
    if (shadowedByLonger) continue;
    acceptedRawTerms.push([gram, rec]);
    if (acceptedRawTerms.length >= 25) break;
  }

  for (const [gram, rec] of acceptedRawTerms) {
    const classified = classifyHanziCandidate(gram);
    const key = `raw:${gram}`;
    const entry = ensureEntry(key, {
      id: key,
      term: gram,
      hanzi: gram,
      group: classified.group,
      subLabel: classified.subLabel,
      inGlossary: false,
    });
    entry.count += rec.count;
    rec.chapterIds.forEach((cid) => entry.chapterIds.add(cid));
    rec.chapterCounts.forEach((cnt, cid) => addChapterHit(cid, classified.group, cnt));
    entry.seenRaw = true;
  }

  // Build final list (only terms with count > 0)
  const items: TermFrequencyItem[] = [];
  for (const acc of accMap.values()) {
    if (acc.count <= 0) continue;
    items.push({
      id: acc.id,
      term: acc.term,
      hanzi: acc.hanzi,
      vietnamese: acc.vietnamese,
      group: acc.group,
      subLabel: acc.subLabel,
      count: acc.count,
      chapterCount: acc.chapterIds.size,
      totalChapters,
      inGlossary: acc.inGlossary,
      glossaryCategory: acc.glossaryCategory,
      sourceSample:
        acc.seenViet && acc.seenRaw ? 'both' : acc.seenRaw ? 'raw' : 'viet',
    });
  }

  items.sort((a, b) => b.count - a.count || b.chapterCount - a.chapterCount);

  const summary: FrequencySummary = {
    totalChapters,
    translatedChapters,
    rawChapters,
    totalUniqueTerms: items.length,
    nhanVatCount: items.filter((i) => i.group === 'nhan_vat').length,
    canhGioiCount: items.filter((i) => i.group === 'canh_gioi').length,
    danhTuCount: items.filter((i) => i.group === 'danh_tu').length,
    notInGlossaryCount: items.filter((i) => !i.inGlossary).length,
  };

  const multiNovel = targetNovels.length > 1;
  const rawTimelinePoints: ChapterFrequencyPoint[] = Array.from(chapterHitsMap.values()).map((stat) => ({
    id: stat.chapter.id,
    shortLabel: multiNovel ? `B${stat.novelIdx + 1}·C${stat.chapter.number}` : `C.${stat.chapter.number}`,
    fullLabel: multiNovel ? `${stat.novelTitle} — ${stat.chapter.title}` : stat.chapter.title,
    nhanVatHits: stat.nhanVatHits,
    canhGioiHits: stat.canhGioiHits,
    danhTuHits: stat.danhTuHits,
    totalHits: stat.nhanVatHits + stat.canhGioiHits + stat.danhTuHits,
  }));

  let chapterTimeline: ChapterFrequencyPoint[] = rawTimelinePoints;
  if (rawTimelinePoints.length > 24) {
    const bucketSize = Math.ceil(rawTimelinePoints.length / 20);
    const bucketed: ChapterFrequencyPoint[] = [];
    for (let i = 0; i < rawTimelinePoints.length; i += bucketSize) {
      const slice = rawTimelinePoints.slice(i, i + bucketSize);
      const first = slice[0];
      const last = slice[slice.length - 1];
      bucketed.push({
        id: `bucket-${i}`,
        shortLabel: slice.length === 1 ? first.shortLabel : `${first.shortLabel}–${last.shortLabel}`,
        fullLabel:
          slice.length === 1
            ? first.fullLabel
            : `Cụm ${slice.length} chương (${first.shortLabel} đến ${last.shortLabel})`,
        nhanVatHits: slice.reduce((s, p) => s + p.nhanVatHits, 0),
        canhGioiHits: slice.reduce((s, p) => s + p.canhGioiHits, 0),
        danhTuHits: slice.reduce((s, p) => s + p.danhTuHits, 0),
        totalHits: slice.reduce((s, p) => s + p.totalHits, 0),
      });
    }
    chapterTimeline = bucketed;
  }

  return { items, summary, chapterTimeline };
}

import type {
  Chapter,
  GlossaryEntry,
  HanziGroup,
  HanziIssueKind,
  HanziMatch,
  Novel,
  RangeAuditIssue,
  ScanStats,
  XingchiConfig,
} from '../types/xianxia';

// Unicode ranges for CJK Unified Ideographs, Extensions, Compatibility Ideographs
const HANZI_CHAR_CLASS = '\\u4E00-\\u9FFF\\u3400-\\u4DBF\\uF900-\\uFAFF\\u2E80-\\u2EFF\\u31C0-\\u31EF';
// CJK punctuation & fullwidth Chinese punctuation marks
const CJK_PUNCT_CLASS = '\\u3000-\\u303F\\uFF01-\\uFF0F\\uFF1A-\\uFF20\\uFF3B-\\uFF40\\uFF5B-\\uFF65';

// Matches Hanzi immediately followed by round parentheses (...) or （...） containing explanatory text for that Hanzi
const EXPLANATION_TEXT_CHAR = `a-zA-Z\\u00C0-\\u024F\\u1E00-\\u1EFF${HANZI_CHAR_CLASS}`;
const ROUND_PAREN_EXPLANATION = `(?:\\((?=[^()\\n]*[${EXPLANATION_TEXT_CHAR}])[^()\\n]{1,160}\\)|（(?=[^（）\\n]*[${EXPLANATION_TEXT_CHAR}])[^（）\\n]{1,160}）)`;
const HANZI_FOLLOWED_BY_ROUND_PAREN = `[${HANZI_CHAR_CLASS}]+[^\\S\\n]*${ROUND_PAREN_EXPLANATION}`;
const ROUND_PAREN_ATTACHED_TEST = new RegExp(
  `^[${HANZI_CHAR_CLASS}]+[^\\S\\n]*${ROUND_PAREN_EXPLANATION}$`
);

const HANZI_SCAN_REGEX = new RegExp(
  `(${HANZI_FOLLOWED_BY_ROUND_PAREN}|[${HANZI_CHAR_CLASS}]+)`,
  'g'
);

const HANZI_AND_PUNCT_SCAN_REGEX = new RegExp(
  `(${HANZI_FOLLOWED_BY_ROUND_PAREN}|[${HANZI_CHAR_CLASS}]+|[${CJK_PUNCT_CLASS}]+)`,
  'g'
);

const SINGLE_HANZI_TEST = new RegExp(`[${HANZI_CHAR_CLASS}]`);
const QUICK_HANZI_RUN_REGEX = new RegExp(`[${HANZI_CHAR_CLASS}]+`, 'g');

export function isPureHanzi(token: string): boolean {
  return SINGLE_HANZI_TEST.test(token);
}

/**
 * Ultra-fast count of leftover Hanzi runs for library summary badges.
 * Avoids expensive line-by-line website-signature NFKC scanning on hundreds of chapters.
 */
export function countQuickHanziOccurrences(text: string): number {
  if (!text) return 0;
  QUICK_HANZI_RUN_REGEX.lastIndex = 0;
  let count = 0;
  while (QUICK_HANZI_RUN_REGEX.exec(text) !== null) {
    count += 1;
  }
  return count;
}

export function isParentheticalHanzi(token: string): boolean {
  return ROUND_PAREN_ATTACHED_TEST.test(token);
}

export function extractHanziBeforeRoundParen(token: string): string {
  return token
    .replace(/[^\S\n]*(?:\([^()\n]+\)|（[^（）\n]+）)$/, '')
    .trim();
}

export function hasAnyHanziChar(text: string): boolean {
  return Boolean(text) && SINGLE_HANZI_TEST.test(text);
}

// Excludes · (U+00B7), • (U+2022), … (U+2026) so NFKC & dot-mapping remain 100% exact
const NON_PLAIN_SIG_CHAR_RE = /[^\x09\x0A\x0D\x20-\x7E\u00C0-\u00FF\u0100-\u024F\u1E00-\u1EFF\u2013\u2014\u2018\u2019\u201C\u201D]/;
const PLAIN_DOT_LOOKALIKE_RE = /[\u00B7\u2022]/;

/**
 * Normalize Unicode obfuscated letters/digits/dots (e.g. 🆃🆆🅺🅰🅽.🅲🅾🅼, ⓣⓦⓚⓐⓝ．ｃｏｍ,
 * ᴛᴡᴋᴀɴ｡ᴄᴏᴍ, 𝒃𝒊𝒒𝒖𝒈𝒆。𝒄𝒐𝒎, t​w​k​a​n) into plain lowercase ASCII for structural website signature matching.
 */
export function normalizeObfuscatedSignatureText(input: string): string {
  if (!NON_PLAIN_SIG_CHAR_RE.test(input) && !PLAIN_DOT_LOOKALIKE_RE.test(input)) {
    return input.toLowerCase();
  }
  const SMALL_CAPS_MAP: Record<string, string> = {
    'ᴀ': 'a',
    'ʙ': 'b',
    'ᴄ': 'c',
    'ᴅ': 'd',
    'ᴇ': 'e',
    'ꜰ': 'f',
    'ɢ': 'g',
    'ʜ': 'h',
    'ɪ': 'i',
    'ᴊ': 'j',
    'ᴋ': 'k',
    'ʟ': 'l',
    'ᴍ': 'm',
    'ɴ': 'n',
    'ᴏ': 'o',
    'ᴘ': 'p',
    'ǫ': 'q',
    'ʀ': 'r',
    'ꜱ': 's',
    'ᴛ': 't',
    'ᴜ': 'u',
    'ᴠ': 'v',
    'ᴡ': 'w',
    'x': 'x',
    'ʏ': 'y',
    'ᴢ': 'z',
  };

  const CYRILLIC_LOOKALIKE_MAP: Record<string, string> = {
    'а': 'a',
    'А': 'a',
    'е': 'e',
    'Е': 'e',
    'о': 'o',
    'О': 'o',
    'р': 'p',
    'Р': 'p',
    'с': 'c',
    'С': 'c',
    'х': 'x',
    'Х': 'x',
    'у': 'y',
    'У': 'y',
    'і': 'i',
    'І': 'i',
    'ј': 'j',
    'Ј': 'j',
    'ѕ': 's',
    'Ѕ': 's',
    'к': 'k',
    'К': 'k',
    'м': 'm',
    'М': 'm',
    'т': 't',
    'Т': 't',
    'в': 'b',
    'В': 'b',
    'н': 'h',
    'Н': 'h',
  };

  // Strip zero-width joiners/spaces/soft-hyphens commonly injected inside URLs to evade filters
  const stripped = input.replace(/[\u200B-\u200F\u202A-\u202E\u2060\uFEFF\u00AD]/g, '');

  let out = '';
  for (const ch of stripped) {
    const cp = ch.codePointAt(0);
    if (cp === undefined) continue;

    if (cp >= 0x1f130 && cp <= 0x1f149) {
      // Squared Latin Capital Letters 🄰-🅉
      out += String.fromCharCode(97 + (cp - 0x1f130));
    } else if (cp >= 0x1f150 && cp <= 0x1f169) {
      // Negative Circled Latin Capital Letters 🅐-🅩
      out += String.fromCharCode(97 + (cp - 0x1f150));
    } else if (cp >= 0x1f170 && cp <= 0x1f189) {
      // Negative Squared Latin Capital Letters 🅰-🆉 (e.g. 🆃🆆🅺🅰🅽)
      out += String.fromCharCode(97 + (cp - 0x1f170));
    } else if (cp >= 0x1f110 && cp <= 0x1f129) {
      // Parenthesized Latin Capital Letters 🄐-🄩
      out += String.fromCharCode(97 + (cp - 0x1f110));
    } else if (cp >= 0x1f1e6 && cp <= 0x1f1ff) {
      // Regional Indicator Symbols 🇦-🇿
      out += String.fromCharCode(97 + (cp - 0x1f1e6));
    } else if (cp >= 0x24b6 && cp <= 0x24cf) {
      // Circled Latin Capital Letters Ⓐ-Ⓩ
      out += String.fromCharCode(97 + (cp - 0x24b6));
    } else if (cp >= 0x24d0 && cp <= 0x24e9) {
      // Circled Latin Small Letters ⓐ-ⓩ
      out += String.fromCharCode(97 + (cp - 0x24d0));
    } else if (cp === 0x24ea) {
      // Circled Digit Zero ⓪
      out += '0';
    } else if (cp >= 0x2460 && cp <= 0x2468) {
      // Circled Digits ①-⑨
      out += String.fromCharCode(49 + (cp - 0x2460));
    } else if (cp >= 0x2776 && cp <= 0x277e) {
      // Dingbat Negative Circled Digits ❶-❾
      out += String.fromCharCode(49 + (cp - 0x2776));
    } else if (cp >= 0x2780 && cp <= 0x2788) {
      // Dingbat Circled Sans-Serif Digits ➀-➈
      out += String.fromCharCode(49 + (cp - 0x2780));
    } else if (cp >= 0x278a && cp <= 0x2792) {
      // Dingbat Negative Circled Sans-Serif Digits ➊-➒
      out += String.fromCharCode(49 + (cp - 0x278a));
    } else if (cp >= 0xff01 && cp <= 0xff5e) {
      // Fullwidth ASCII variants
      out += String.fromCharCode(cp - 0xfee0);
    } else if (
      cp === 0x3002 || // 。
      cp === 0x2027 || // ‧
      cp === 0x30fb || // ・
      cp === 0x2022 || // •
      cp === 0x00b7 || // ·
      cp === 0x25cf || // ●
      cp === 0x25e6 || // ◦
      cp === 0xff0e || // ．
      cp === 0xff61 || // ｡
      cp === 0xfe52 // ﹒
    ) {
      out += '.';
    } else if (ch in SMALL_CAPS_MAP) {
      out += SMALL_CAPS_MAP[ch];
    } else if (ch in CYRILLIC_LOOKALIKE_MAP) {
      out += CYRILLIC_LOOKALIKE_MAP[ch];
    } else {
      out += ch;
    }
  }

  return out.normalize('NFKC').toLowerCase();
}

const DOMAIN_TLDS =
  'com|net|org|cn|cc|tw|la|me|io|vip|xyz|info|co|tv|top|wap|app|vn|club|site|online|ink|moe|fun|icu|pro|bz|hk|ws|sx|cx|gs|gg|pw|us|uk|ru|jp|kr|so|to|ai|sh|im|run|cloud|bid|win|wang|shop|store|life|world|asia|link|live|read|book|mobi|name|biz|click|ac|nu|lt';

const SIGNATURE_URL_OR_DOMAIN_REGEX = new RegExp(
  `(?:https?:\\/\\/\\S+|www\\.[a-z0-9-]+\\.[a-z]{2,}|[a-z0-9][a-z0-9-]{1,42}\\.(?:${DOMAIN_TLDS})(?=$|[\\s/\\\\?#,:;'"\\])）】>»!！?？]))`,
  'i'
);

// Vietnamese promo patterns + AI-translated Chinese webnovel site watermarks
const VI_PROMO_REGEXES: RegExp[] = [
  /(?:vui\s+lòng|xin\s+hãy|hãy|đừng\s+quên|nhớ\s+kỹ|nhớ\s+lấy|quý\s+độc\s+giả|bạn\s+đọc)\s+(?:hãy\s+)?(?:ghi\s+nhớ|lưu\s+lại|nhớ\s+kỹ|truy\s+cập|ghé\s+thăm|vào\s+trang|đón\s+đọc|theo\s+dõi)/i,
  /(?:thiên\s+tài\s+)?(?:một|1|vài)\s+giây\s+(?:ghi\s+nhớ|nhớ\s+kỹ|lưu\s+lại)\s+(?:tên\s+miền|trang\s+web|website|địa\s+chỉ)/i,
  /(?:ghi\s+nhớ|lưu\s+lại|nhớ\s+kỹ|tìm\s+kiếm|cập\s+nhật)\s+(?:trang\s+web|website|tên\s+miền|địa\s+chỉ\s*(?:web|mới|vĩnh\s+viễn|dự\s+phòng)?|link\s*(?:web|truyện|dự\s+phòng))/i,
  /(?:tên\s+miền|địa\s+chỉ|link)\s+(?:chính\s+thức|mới\s+nhất|vĩnh\s+viễn|dự\s+phòng|trang\s+này)\s*[:：→]/i,
  /(?:để\s+(?:xem|đọc|theo\s+dõi)\s+(?:các\s+)?(?:chương|bản)\s+(?:cập\s+nhật|mới)\s+(?:nhanh\s+nhất|sớm\s+nhất)|cập\s+nhật\s+(?:chương\s+mới(?:\s+nhất)?\s+)?(?:nhanh\s+nhất|sớm\s+nhất|kịp\s+thời)\s+(?:toàn\s+mạng\s+)?(?:tại|trên|ở))/i,
  /(?:đọc|xem)\s+(?:truyện|bản\s+dịch|bản\s+convert|chương\s+mới(?:\s+nhất)?|tiếp|full|miễn\s+phí|toàn\s+văn)\s+(?:nhanh\s+nhất\s+|mới\s+nhất\s+)?tại/i,
  /(?:truyện|tác\s+phẩm|bản\s+dịch|chương\s+này)\s+được\s+(?:đăng|cập\s+nhật|convert|dịch|biên\s+tập|chỉnh\s+lý|lấy|tổng\s+hợp|sưu\s+tầm)\s+(?:độc\s+quyền\s+|chính\s+thức\s+)?(?:tại|bởi|từ|trên)/i,
  /(?:nguồn\s*(?:truyện|convert|dịch|bản\s+gốc|raw)?|website\s*(?:chính|gốc)?|trang\s*(?:chủ|web)|link\s*(?:truyện|gốc)|dịch\s+bởi|convert\s+(?:by|bởi)|biên\s+tập\s*(?:bởi)?)\s*[:：→]\s*\S+/i,
  /(?:người\s+dùng\s+(?:điện\s+thoại|di\s+động|mobile|app)\s+(?:vui\s+lòng|xin\s+hãy|hãy)\s+(?:truy\s+cập|xem|đọc|mở)|phiên\s+bản\s+(?:di\s+động|điện\s+thoại)\s+(?:tại|của))/i,
  /(?:nếu\s+(?:thấy\s+|phát\s+hiện\s+)?chương\s+(?:bị\s+)?(?:lỗi|thiếu|sai)|lỗi\s+chương).{0,40}(?:báo\s+(?:cáo|lỗi)|nhấn\s+vào\s+đây|nhấp\s+vào\s+đây|góp\s+ý|tại\s+đây)/i,
  /(?:không\s+(?:có\s+)?(?:cửa\s+sổ\s+bật\s+lên|pop-?up|quảng\s+cáo)|vô\s+đạn\s+song).{0,40}(?:đọc|chương|truyện|trang\s+web|website)/i,
  /(?:chương\s+này\s+(?:vẫn\s+)?chưa\s+(?:hết|kết\s+thúc)|hết\s+chương\s+này).{0,35}(?:nhấn|bấm|chọn|sang|xem)\s+(?:trang\s+tiếp|trang\s+sau|chương\s+(?:sau|tiếp)|đọc\s+tiếp)/i,
  /(?:cầu|xin)\s+(?:sưu\s+tầm|phiếu\s+đề\s+cử|nguyệt\s+phiếu|đặt\s+mua\s+chương|khen\s+thưởng)(?:.{0,28}(?:nguyệt\s+phiếu|đề\s+cử|sưu\s+tầm|đặt\s+mua|khen\s+thưởng|tác\s+giả))?/i,
  /(?:hãy\s+bấm\s+(?:theo\s+dõi|lưu\s+trang|đánh\s+dấu|vào\s+tủ\s+sách)|thêm\s+vào\s+(?:tủ\s+sách|dấu\s+trang)|chúc\s+(?:quý\s+)?(?:độc\s+giả|bạn)\s+đọc\s+truyện\s+vui\s+vẻ|bản\s+quyền\s+thuộc\s+về\s+\S+)/i,
  /(?:nhóm\s+(?:bạn\s+đọc|độc\s+giả|qq|zalo|telegram)|tài\s+khoản\s+wechat|quét\s+mã\s+(?:qr|theo\s+dõi))\s*[:：]?\s*\S*/i,
];

// Chinese raw novel site watermark & boilerplate regexes (Simplified + Traditional)
const ZH_PROMO_REGEXES: RegExp[] = [
  // Domain, URL & bookmark reminders
  /(?:请记住|請記住|记住本站|記住本站|牢记本站|牢記本站|记住域名|記住域名|牢记域名|牢記域名|记住网址|記住網址|天才一秒记住|天才一秒記住|一秒记住|一秒記住|三秒记住|三秒記住|1秒记住|1秒記住)/,
  /(?:本站域名|本站网址|本站網址|本站新域名|最新域名|最新网址|最新網址|永久域名|永久网址|永久網址|备用域名|備用域名|备用网址|備用網址|地址发布页|地址發布頁|网址被屏蔽|網址被屏蔽|防丢失|防丟失)/,
  /(?:请收藏|請收藏|收藏本站|加入书签|加入書籤|加入书架|加入書架|推荐收藏|分享给朋友|分享給朋友|浏览器打开|瀏覽器打開)/,
  // Mobile / app / popup-free / fastest-update promos
  /(?:手机版阅读|手機版閱讀|手机用户请浏览|手機用戶請瀏覽|手机阅读|手機閱讀|下载客户端|下載客戶端|手机APP|手機APP|APP阅读|APP閱讀)/,
  /(?:无弹窗|無彈窗|无广告|無廣告|纯净阅读|純淨閱讀|无错小说|無錯小說|无错版|無錯版|全文免费|全文免費)/,
  /(?:最快更新.{0,28}最新章节|最快更新.{0,28}最新章節|看最新章节|看最新章節|更新最快|全网最快|全網最快|第一时间更新|第一時間更新)/,
  // Error reporting, pagination traps & copyright/organizer tags
  /(?:章节错误|章節錯誤|点此举报|點此舉報|点此报错|點此報錯|报告错误|報告錯誤)/,
  /(?:本章未完.{0,12}点击下一页|本章未完.{0,12}點擊下一頁|点击下一页继续阅读|點擊下一頁繼續閱讀|按回车.{0,10}翻页)/,
  /(?:本书由.{0,30}整理|本書由.{0,30}整理|本书首发|本書首發|正版订阅|正版訂閱|支持正版|独家首发|獨家首發|授权发布|授權發布)/,
  // Chapter-end ticket/follow/community begs
  /(?:求收藏|求推荐票|求推薦票|求月票|求订阅|求訂閱|求打赏|求打賞|求鲜花|求鮮花|求评价|求評價|投推荐票|投推薦票|投月票)/,
  /(?:书友群|書友群|读者群|讀者群|QQ群\s*[:：]?\s*\d{5,}|微信公众号|微信公眾號|关注公众号|關注公眾號|扫码关注|掃碼關注)/,
];

// Popular Chinese & Vietnamese webnovel site brands (Original Chinese, safe Vietnamese translations, and domains)
const KNOWN_NOVEL_SITE_NAMES_REGEXES: RegExp[] = [
  // Chinese original names (Traditional + Simplified)
  /(?:臺灣小説網|台湾小说网|臺灣小說網|台灣小說網|筆趣閣|笔趣阁|飄天文學|飘天文学|起點中文網|起点中文网|起點女生網|起点女生网|縱橫中文網|纵横中文网|創世中文網|创世中文网|頂點小說|顶点小说|UU看書|UU看书|69書吧|69书吧|69中文网|69中文網|小说543|小說543|番茄小說|番茄小说|七貓小說|七猫小说|晉江文學城|晋江文学城|飛盧小說網|飞卢小说网|刺蝟貓|刺猬猫|輕小說文庫|轻小说文库|真白萌|半夏小說|半夏小说|微風小說|微风小说|黃金屋中文網|黄金屋中文网|卡提諾|小說狂人|雅文吧|全本小說網|全本小说网|書包網|书包网|八一中文網|八一中文网|零點看書|零点看书|三七中文|天域小說|爱下电子书|愛下電子書|奇書網|奇书网|知軒藏書|知轩藏书|齋書苑|斋书苑|棉花糖小說|棉花糖小说|思路客|落秋中文|少年文學|少年文学|和圖書|和图书|書海|书海|筆下文學|笔下文学|大熊貓文學|大熊猫文学|17K小說網|17K小说网|紅袖添香|红袖添香|黑岩網|黑岩网|磨鐵中文網|磨铁中文网|逐浪小說|逐浪小说|掌閱|掌阅|同人小說網|同人小说网)/,
  // Safe Vietnamese translated forms of Chinese site names (avoiding generic words like bare "khởi điểm" or "đỉnh điểm")
  /(?:đài\s+loan\s+tiểu\s+thuyết(?:\s+võng)?|mạng\s+tiểu\s+thuyết\s+đài\s+loan|bút\s+thú\s+các|phiêu\s+thiên\s+văn\s+học|khởi\s+điểm\s+trung\s+văn(?:\s+võng)?|tung\s+hoành\s+trung\s+văn(?:\s+võng)?|đỉnh\s+điểm\s+tiểu\s+thuyết|tấn\s+giang\s+văn\s+học(?:\s+thành)?|phi\s+lư\s+tiểu\s+thuyết|cà\s+chua\s+tiểu\s+thuyết|thất\s+miêu\s+tiểu\s+thuyết|thích\s+vị\s+miêu|69\s*thư\s+ba|uu\s*khán\s+thư|ái\s+hạ\s+điện\s+tử\s+thư|bát\s+nhất\s+trung\s+văn|linh\s+điểm\s+khán\s+thư|bán\s+hạ\s+tiểu\s+thuyết|vi\s+phong\s+tiểu\s+thuyết|hoàng\s+kim\s+ốc|hải\s+đường\s+văn\s+học|chân\s+bạch\s+manh|tri\s+hiên\s+tàng\s+thư)/i,
  // Popular Chinese & Taiwanese scraper domain tokens
  /\b(?:twkan|twfanti|ttkan|twzww|novel543|69shuba|69shu|69yuedu|69xinshu|69read|69zw|biquge|xsbiquge|xbiquge|xxbiquge|ddbiquge|ibiquge|beqege|biqiuge|biqooge|biqugse|biqu5200|biqukan|biqugeso|biquwx|52bqg|bqg\d*|piaotian|piaotia|ptwxz|uukanshu|uuks|uuxs|qidian|zongheng|faloo|jjwxc|ciweimao|sfacg|linovelib|wenku8|esjzone|masiro|czbooks|ck101|hjwzw|xbanxia|banxia|wfxs|ixdzs|shubaow|shukeba|shuquge|dingdian|ddxs|quanben5?|52shuku|yawenba|yawen|ranwena?|lwxs|lewendu|lewen|mianhuatang|siluke|luoqiu|hetushu|dxmwx|bxwx|zxcs|zhaishuyuan|qisuu?|paoshu8|paozww|23us|x23us|23wx|23txt|81zw|81new|00ks|b520|13xxs|123du|88dushu|dushu88|duquanben|booktxt|2kxs|630book|99lib|aikanshu|diyibanzhu|trxs|tongrenquan)\b/i,
  // Popular Vietnamese novel & convert sites
  /\b(?:truyenfull|tangthuvien|metruyenchu|metruyencv|wikidich|wikicv|sangtacviet|truyenyy|truyencv|dtruyen|webtruyen|sstruyen|truyenqq|truyenchu|truyendich|truyenthien|bachngocsach|tytnovel|monkeyd|vtruyen|docln|lustaveland|koanchay|truyenwikidich|truyenconvert)\b/i,
  /(?:tàng\s+thư\s+viện|bạch\s+ngọc\s+sách|mê\s+truyện\s+chữ|sáng\s+tác\s+việt|truyện\s+full)/i,
];

const SITE_SUFFIX_ARROW_REGEX =
  /(?:小説網|小說网|小说网|中文網|中文网|文學網|文学网|文學城|文学城|小說城|小说城|書吧|书吧|讀書吧|读书吧|書屋|书屋|讀書網|读书网|看書網|看书网|小說閣|小说阁|輕小說|轻小说|藏書|藏书|tiểu\s+thuyết\s+võng|văn\s+học\s+thành|thư\s+ba|khán\s+thư|trang\s*web|website|tên\s*miền|địa\s*chỉ|trang\s*truyện|web\s*truyện).{0,24}(?:→|->|➡|⇒|:|：)|(?:→|->|➡|⇒).{0,36}(?:小説網|小說网|小说网|中文網|中文网|文學網|文学网|書吧|书吧|tiểu\s+thuyết|thư\s+ba|\.[a-z]{2,5})/i;

const SIGNATURE_DOT_HINT_RE = /\.[a-z0-9]|:\/\/|[\[(【]\s*\.\s*[\])】]|\s\.\s*[a-z0-9]|\.\s+[a-z0-9](?=$|[\s.a-z0-9])|dot|ch[ấa]m|点|http|www/i;
const HAS_ARROW_OR_COLON_RE = /→|->|➡|⇒|:|：/;

export function isWebsiteSignatureCandidate(rawSegment: string, isBracketed: boolean): boolean {
  const trimmed = rawSegment.trim();
  if (trimmed.length < 6 || trimmed.length > 420) return false;

  const norm = normalizeObfuscatedSignatureText(trimmed);
  const mayHaveUrl = SIGNATURE_DOT_HINT_RE.test(norm);
  let dotCollapsed = norm;
  let hasUrlOrDomain = false;
  if (mayHaveUrl) {
    dotCollapsed = norm
      // Convert obfuscated dot tokens like [.], (.), 【dot】, (chấm), [点] -> "."
      .replace(/[\[({【]\s*(?:\.|dot|chấm|cham|点)\s*[\])}】]/gi, '.')
      // Collapse "w w w 点 b i q u g e 点 c o m" or "twkan 点 com"
      .replace(new RegExp(`([a-z0-9])\\s*点\\s*(?=[a-z0-9]|${DOMAIN_TLDS}\\b)`, 'gi'), '$1.')
      .replace(/\s*\.\s*/g, '.')
      // Collapse 2-letter TLD split across spaces right after a dot (e.g. ".c c", ".l a", ".t w")
      .replace(/\.([a-z0-9])\s+([a-z0-9])(?=$|[\s/\\?#,:;'"\])）】>»!！?？])/g, '.$1$2')
      // Collapse single-letter spaced domains like "t w k a n.c o m" -> "twkan.com"
      .replace(/\b(?:[a-z0-9]\s+){2,}[a-z0-9]\b/g, (m) => m.replace(/\s+/g, ''));
    hasUrlOrDomain =
      SIGNATURE_URL_OR_DOMAIN_REGEX.test(norm) || SIGNATURE_URL_OR_DOMAIN_REGEX.test(dotCollapsed);
  }
  const hasViPromo = VI_PROMO_REGEXES.some((re) => re.test(norm));
  if (hasViPromo) return true;

  const hasHanzi = SINGLE_HANZI_TEST.test(trimmed);
  if (hasHanzi && ZH_PROMO_REGEXES.some((re) => re.test(trimmed))) return true;

  const siteRegexes = hasHanzi
    ? KNOWN_NOVEL_SITE_NAMES_REGEXES
    : KNOWN_NOVEL_SITE_NAMES_REGEXES.slice(1);
  const hasKnownSite = siteRegexes.some(
    (re) =>
      re.test(norm) ||
      (hasHanzi && re.test(trimmed)) ||
      (mayHaveUrl && dotCollapsed !== norm && re.test(dotCollapsed))
  );
  const hasSiteArrow =
    HAS_ARROW_OR_COLON_RE.test(norm) &&
    (SITE_SUFFIX_ARROW_REGEX.test(norm) || (hasHanzi && SITE_SUFFIX_ARROW_REGEX.test(trimmed)));

  if (hasUrlOrDomain) {
    if (isBracketed) return true;
    const hasHttpOrWww = /(?:https?:\/\/|www\.)/i.test(dotCollapsed);
    const hasSiteContext =
      hasKnownSite ||
      hasSiteArrow ||
      /(?:trang\s*web|website|web|tên\s*miền|địa\s*chỉ|link|nguồn|cập\s*nhật|ghi\s*nhớ|truy\s*cập|đọc|xem|chương|miễn\s*phí|quảng\s*cáo|域名|网址|網址|记住|記住|更新|小说|小說|书|書|免费|免費|阅读|閱讀)/i.test(
        norm
      );
    // Standalone pure URL line or URL accompanied by site/reading context
    const strippedUrl = dotCollapsed.replace(SIGNATURE_URL_OR_DOMAIN_REGEX, '').replace(/[^a-z0-9\p{L}]/gu, '');
    return hasHttpOrWww || hasSiteContext || strippedUrl.length <= 8;
  }

  if (isBracketed && (hasKnownSite || hasSiteArrow)) {
    return true;
  }

  if (!isBracketed && hasKnownSite && (hasSiteArrow || trimmed.length <= 55)) {
    return true;
  }

  return false;
}

const BRACKETED_SIGNATURE_CANDIDATE_REGEX =
  /\[[^\]\n]{5,360}\]|【[^】\n]{5,360}】|\([^()\n]{7,360}\)|（[^（）\n]{7,360}）|《[^》\n]{7,360}》/g;

const SIGNATURE_SCAN_CACHE = new Map<string, Array<{ start: number; end: number; text: string }>>();
const MAX_SIGNATURE_CACHE_ENTRIES = 300;
const MAX_SIGNATURE_CACHE_TEXT_LEN = 250000;
const HAS_OPEN_BRACKET_RE = /[\[(【（《]/;

export function findWebsiteSignatures(
  text: string
): Array<{ start: number; end: number; text: string }> {
  if (!text) return [];
  if (text.length <= MAX_SIGNATURE_CACHE_TEXT_LEN) {
    const cached = SIGNATURE_SCAN_CACHE.get(text);
    if (cached) return cached;
  }

  const results: Array<{ start: number; end: number; text: string }> = [];

  let lineStart = 0;
  while (lineStart <= text.length) {
    const nlIdx = text.indexOf('\n', lineStart);
    const lineEnd = nlIdx === -1 ? text.length : nlIdx;
    const rawLine = text.slice(lineStart, lineEnd);

    const leadingSpaces = rawLine.length - rawLine.trimStart().length;
    const trailingSpaces = rawLine.length - rawLine.trimEnd().length;
    const trimmedStart = lineStart + leadingSpaces;
    const trimmedEnd = lineEnd - trailingSpaces;
    const trimmedLine = text.slice(trimmedStart, trimmedEnd);

    if (trimmedLine.length >= 6) {
      const bracketMatches: Array<{ start: number; end: number; text: string }> = [];
      if (HAS_OPEN_BRACKET_RE.test(rawLine)) {
        BRACKETED_SIGNATURE_CANDIDATE_REGEX.lastIndex = 0;
        let bm: RegExpExecArray | null;
        while ((bm = BRACKETED_SIGNATURE_CANDIDATE_REGEX.exec(rawLine)) !== null) {
          const seg = bm[0];
          if (isWebsiteSignatureCandidate(seg, true)) {
            bracketMatches.push({
              start: lineStart + bm.index,
              end: lineStart + bm.index + seg.length,
              text: seg,
            });
          }
        }
      }

      if (bracketMatches.length > 0) {
        // Compute text outside matched bracketed signatures to decide whether the entire line
        // is just a signature or mixed with real story prose.
        let outsideText = '';
        let cursor = trimmedStart;
        for (const b of bracketMatches) {
          if (b.start > cursor) outsideText += text.slice(cursor, b.start);
          cursor = Math.max(cursor, b.end);
        }
        if (cursor < trimmedEnd) outsideText += text.slice(cursor, trimmedEnd);
        const outsideClean = outsideText.replace(/[\s.,;:!?'"\-–—~*•·★☆◆◇]+/g, '');

        if (
          outsideClean.length === 0 ||
          (trimmedLine.length <= 400 && isWebsiteSignatureCandidate(outsideText, false))
        ) {
          results.push({
            start: trimmedStart,
            end: trimmedEnd,
            text: trimmedLine,
          });
        } else {
          results.push(...bracketMatches);
        }
      } else if (trimmedLine.length <= 400 && isWebsiteSignatureCandidate(trimmedLine, false)) {
        results.push({
          start: trimmedStart,
          end: trimmedEnd,
          text: trimmedLine,
        });
      }
    }

    if (nlIdx === -1) break;
    lineStart = nlIdx + 1;
  }

  if (text.length <= MAX_SIGNATURE_CACHE_TEXT_LEN) {
    if (SIGNATURE_SCAN_CACHE.size >= MAX_SIGNATURE_CACHE_ENTRIES) {
      const oldestKey = SIGNATURE_SCAN_CACHE.keys().next().value;
      if (oldestKey !== undefined) SIGNATURE_SCAN_CACHE.delete(oldestKey);
    }
    SIGNATURE_SCAN_CACHE.set(text, results);
  }

  return results;
}

/**
 * Remove selected website signature intervals cleanly:
 * - Standalone signature lines are removed completely without leaving extra blank lines.
 * - Inline bracketed signatures inside a paragraph are excised while collapsing double spaces.
 */
export function removeSignaturesAtOffsets(
  text: string,
  ranges: Array<{ start: number; end: number }>
): string {
  if (!text || ranges.length === 0) return text;

  const sortedDesc = [...ranges]
    .filter((r) => r.start >= 0 && r.end > r.start && r.end <= text.length)
    .sort((a, b) => b.start - a.start);

  // Deduplicate overlapping intervals (keeping highest start / non-overlapping order)
  const cleanDesc: Array<{ start: number; end: number }> = [];
  let minAllowedEnd = text.length + 1;
  for (const r of sortedDesc) {
    if (r.end <= minAllowedEnd) {
      cleanDesc.push(r);
      minAllowedEnd = r.start;
    }
  }

  let out = text;
  for (const r of cleanDesc) {
    const prevNl = out.lastIndexOf('\n', Math.max(0, r.start - 1));
    const lineStart = prevNl === -1 ? 0 : prevNl + 1;
    const nextNl = out.indexOf('\n', r.end);
    const lineEnd = nextNl === -1 ? out.length : nextNl;

    const leftPart = out.slice(lineStart, r.start);
    const rightPart = out.slice(r.end, lineEnd);

    if (/^[\s.,;:!?'"\-–—]*$/.test(leftPart) && /^[\s.,;:!?'"\-–—]*$/.test(rightPart)) {
      // Remove whole line cleanly including its newline
      if (nextNl !== -1) {
        out = out.slice(0, lineStart) + out.slice(nextNl + 1);
      } else if (prevNl !== -1) {
        out = out.slice(0, prevNl);
      } else {
        out = '';
      }
    } else {
      const joined = (leftPart.replace(/[^\S\n]+$/, '') + ' ' + rightPart.replace(/^[^\S\n]+/, ''))
        .replace(/ {2,}/g, ' ')
        .replace(/ ([.,;:!?])/g, '$1')
        .trimEnd();
      out = out.slice(0, lineStart) + joined + out.slice(lineEnd);
    }
  }

  return out.replace(/\n{3,}/g, '\n\n').trim();
}

export function scanLeftoverHanzi(
  text: string,
  includePunctuation: boolean,
  glossary: GlossaryEntry[] = []
): { matches: HanziMatch[]; groups: HanziGroup[]; stats: ScanStats } {
  if (!text) {
    return {
      matches: [],
      groups: [],
      stats: {
        totalChars: 0,
        totalOccurrences: 0,
        totalGroups: 0,
        hanziOccurrences: 0,
        parentheticalOccurrences: 0,
        punctOccurrences: 0,
        signatureOccurrences: 0,
        cleanPercentage: 100,
      },
    };
  }

  const glossaryMap = new Map<string, string>();
  for (const item of glossary) {
    if (item.hanzi.trim() && item.vietnamese.trim()) {
      glossaryMap.set(item.hanzi.trim(), item.vietnamese.trim());
    }
  }

  const lineStarts: number[] = [0];
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\n') {
      lineStarts.push(i + 1);
    }
  }

  const findLineNumber = (offset: number): number => {
    let low = 0;
    let high = lineStarts.length - 1;
    while (low <= high) {
      const mid = (low + high) >> 1;
      if (lineStarts[mid] <= offset) {
        low = mid + 1;
      } else {
        high = mid - 1;
      }
    }
    return high + 1;
  };

  // 1. Scan structural website signatures first so embedded Hanzi/CJK punctuation inside
  //    watermarks won't spawn duplicate overlapping matches.
  const signatureRanges = findWebsiteSignatures(text);
  const isInsideSignatureRange = (start: number, end: number): boolean => {
    for (const sr of signatureRanges) {
      if (start < sr.end && end > sr.start) return true;
    }
    return false;
  };

  const rawTokens: Array<{
    token: string;
    start: number;
    end: number;
    kind: HanziIssueKind;
  }> = [];

  for (const sr of signatureRanges) {
    rawTokens.push({
      token: sr.text,
      start: sr.start,
      end: sr.end,
      kind: 'signature',
    });
  }

  const regex = includePunctuation ? HANZI_AND_PUNCT_SCAN_REGEX : HANZI_SCAN_REGEX;
  regex.lastIndex = 0;

  let m: RegExpExecArray | null;
  while ((m = regex.exec(text)) !== null) {
    const token = m[0];
    const start = m.index;
    const end = start + token.length;
    if (isInsideSignatureRange(start, end)) continue;

    let kind: HanziIssueKind = 'punctuation';
    if (isParentheticalHanzi(token)) {
      kind = 'parenthetical_note';
    } else if (isPureHanzi(token)) {
      kind = 'hanzi';
    }
    rawTokens.push({ token, start, end, kind });
  }

  rawTokens.sort((a, b) => a.start - b.start);

  const matches: HanziMatch[] = [];
  const groupMap = new Map<string, HanziGroup>();
  let leftoverCharCount = 0;
  let hanziOccurrences = 0;
  let parentheticalOccurrences = 0;
  let punctOccurrences = 0;
  let signatureOccurrences = 0;

  for (let idx = 0; idx < rawTokens.length; idx++) {
    const item = rawTokens[idx];
    const { token, start, end, kind } = item;
    const line = findLineNumber(start);
    const ctxStart = Math.max(0, start - 30);
    const ctxEnd = Math.min(text.length, end + 30);
    const contextBefore = text.slice(ctxStart, start).replace(/\n/g, ' ');
    const contextAfter = text.slice(end, ctxEnd).replace(/\n/g, ' ');
    const glossaryMatch = kind === 'hanzi' ? glossaryMap.get(token) : undefined;

    const id = `hz-${idx}-${start}`;
    matches.push({
      id,
      text: token,
      start,
      end,
      line,
      paragraphIndex: line - 1,
      contextBefore,
      contextAfter,
      kind,
      glossaryMatch,
    });

    leftoverCharCount += token.length;
    if (kind === 'hanzi') hanziOccurrences++;
    else if (kind === 'parenthetical_note') parentheticalOccurrences++;
    else if (kind === 'signature') signatureOccurrences++;
    else punctOccurrences++;

    const groupKey = `${kind}:${token}`;
    const existing = groupMap.get(groupKey);
    if (existing) {
      existing.count += 1;
      existing.matchIds.push(id);
    } else {
      groupMap.set(groupKey, {
        key: groupKey,
        text: token,
        kind,
        count: 1,
        matchIds: [id],
        firstLine: line,
        sampleBefore: contextBefore,
        sampleAfter: contextAfter,
        glossaryMatch,
      });
    }
  }

  const totalChars = text.length;
  const cleanPercentage =
    totalChars === 0
      ? 100
      : Math.max(
          0,
          Math.min(100, Number((((totalChars - leftoverCharCount) / totalChars) * 100).toFixed(2)))
        );

  const groups = Array.from(groupMap.values()).sort((a, b) => {
    if (a.kind !== b.kind) {
      const order: Record<HanziIssueKind, number> = {
        hanzi: 0,
        parenthetical_note: 1,
        signature: 2,
        punctuation: 3,
      };
      return order[a.kind] - order[b.kind];
    }
    return b.count - a.count;
  });

  return {
    matches,
    groups,
    stats: {
      totalChars,
      totalOccurrences: matches.length,
      totalGroups: groups.length,
      hanziOccurrences,
      parentheticalOccurrences,
      punctOccurrences,
      signatureOccurrences,
      cleanPercentage,
    },
  };
}

/**
 * Scan a continuous range of chapters and return every leftover Chinese issue
 * annotated with its chapter info, paragraph index (1-based display), and prev/next paragraph context.
 */
export function scanChapterRange(
  novel: Novel,
  fromChapterIndex: number,
  toChapterIndex: number,
  target: 'translated' | 'raw',
  includePunctuation: boolean,
  glossary: GlossaryEntry[] = []
): {
  issues: RangeAuditIssue[];
  stats: {
    chaptersScanned: number;
    chaptersWithIssues: number;
    affectedParagraphs: number;
    totalIssues: number;
    hanziCount: number;
    parentheticalCount: number;
    punctCount: number;
    signatureCount: number;
  };
} {
  const startIdx = Math.max(0, Math.min(fromChapterIndex, toChapterIndex));
  const endIdx = Math.min(novel.chapters.length - 1, Math.max(fromChapterIndex, toChapterIndex));

  const issues: RangeAuditIssue[] = [];
  const chaptersWithIssuesSet = new Set<string>();
  const affectedParagraphsSet = new Set<string>();
  let hanziCount = 0;
  let parentheticalCount = 0;
  let punctCount = 0;
  let signatureCount = 0;

  for (let cIdx = startIdx; cIdx <= endIdx; cIdx++) {
    const ch: Chapter | undefined = novel.chapters[cIdx];
    if (!ch) continue;
    const text = target === 'translated' ? ch.translatedText : ch.rawText;
    if (!text.trim()) continue;

    const lines = text.split('\n');
    const nonEmptyParaByLine = new Map<number, number>();
    let nonEmptyCounter = 0;
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].trim().length > 0) {
        nonEmptyCounter += 1;
        nonEmptyParaByLine.set(i, nonEmptyCounter);
      }
    }

    const findNearestNonEmpty = (fromLine: number, dir: -1 | 1): string => {
      let i = fromLine + dir;
      while (i >= 0 && i < lines.length) {
        if (lines[i].trim().length > 0) return lines[i].trim();
        i += dir;
      }
      return '';
    };

    const { matches } = scanLeftoverHanzi(text, includePunctuation, glossary);
    for (const m of matches) {
      const pIdx = m.paragraphIndex;
      const paragraphNumber = nonEmptyParaByLine.get(pIdx) ?? pIdx + 1;
      const paragraphText = lines[pIdx] ?? '';
      const prevParagraph = findNearestNonEmpty(pIdx, -1);
      const nextParagraph = findNearestNonEmpty(pIdx, 1);

      issues.push({
        ...m,
        id: `${ch.id}::${m.id}`,
        novelId: novel.id,
        chapterId: ch.id,
        chapterNumber: ch.number,
        chapterTitle: ch.title,
        paragraphNumber,
        paragraphText,
        prevParagraph,
        nextParagraph,
      });

      chaptersWithIssuesSet.add(ch.id);
      affectedParagraphsSet.add(`${ch.id}::${pIdx}`);
      if (m.kind === 'hanzi') hanziCount++;
      else if (m.kind === 'parenthetical_note') parentheticalCount++;
      else if (m.kind === 'signature') signatureCount++;
      else punctCount++;
    }
  }

  return {
    issues,
    stats: {
      chaptersScanned: Math.max(0, endIdx - startIdx + 1),
      chaptersWithIssues: chaptersWithIssuesSet.size,
      affectedParagraphs: affectedParagraphsSet.size,
      totalIssues: issues.length,
      hanziCount,
      parentheticalCount,
      punctCount,
      signatureCount,
    },
  };
}

/**
 * Strip round parenthetical explanation notes attached after Hanzi characters
 * (e.g. "韩松剑 ( Kiếm Hàn Sương )" -> "韩松剑"), preserving the preceding Hanzi for translation
 * while leaving square brackets or normal Vietnamese parentheses untouched.
 */
export function stripParentheticalHanziNotes(text: string): string {
  const re = new RegExp(
    `([${HANZI_CHAR_CLASS}]+)[^\\S\\n]*${ROUND_PAREN_EXPLANATION}`,
    'g'
  );
  return text
    .replace(re, '$1')
    .replace(/ {2,}/g, ' ')
    .replace(/ ([.,;:!?])/g, '$1');
}

export function replaceMatchAt(text: string, start: number, end: number, replacement: string): string {
  return text.slice(0, start) + replacement + text.slice(end);
}

export function replaceAllExact(text: string, target: string, replacement: string): string {
  if (!target) return text;
  return text.split(target).join(replacement);
}

export function replaceParagraphAtLine(
  chapterText: string,
  lineIndex: number,
  newParagraphText: string
): string {
  const lines = chapterText.split('\n');
  if (lineIndex < 0 || lineIndex >= lines.length) return chapterText;
  lines[lineIndex] = newParagraphText;
  return lines.join('\n');
}

const CJK_PUNCT_MAP: Record<string, string> = {
  '。': '.',
  '，': ',',
  '、': ',',
  '；': ';',
  '：': ':',
  '？': '?',
  '！': '!',
  '「': '“',
  '」': '”',
  '『': '“',
  '』': '”',
  '《': '«',
  '》': '»',
  '〈': '<',
  '〉': '>',
  '（': '(',
  '）': ')',
  '【': '[',
  '】': ']',
  '—': '-',
  '…': '...',
  '　': ' ',
};

export function normalizeCjkPunctuation(text: string): string {
  let out = text;
  for (const [cjk, vi] of Object.entries(CJK_PUNCT_MAP)) {
    out = out.split(cjk).join(vi);
  }
  return out;
}

export function applyGlossaryToText(
  text: string,
  glossary: GlossaryEntry[]
): { updatedText: string; replacedCount: number } {
  const sorted = [...glossary]
    .filter((g) => g.hanzi.trim().length > 0 && g.vietnamese.trim().length > 0)
    .sort((a, b) => b.hanzi.length - a.hanzi.length);

  let updated = text;
  let replacedCount = 0;

  for (const entry of sorted) {
    const parts = updated.split(entry.hanzi);
    if (parts.length > 1) {
      replacedCount += parts.length - 1;
      updated = parts.join(entry.vietnamese);
    }
  }

  return { updatedText: updated, replacedCount };
}

export function maskKeyString(key: string): string {
  const t = key.trim();
  if (t.length <= 10) return '***';
  return `${t.slice(0, 6)}...${t.slice(-4)}`;
}

export function parseBulkApiKeys(rawInput: string): string[] {
  const tokens = rawInput
    .split(/[\r\n,;|\s]+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 12);
  return Array.from(new Set(tokens));
}

export function parseCodexToml(toml: string): Partial<XingchiConfig> {
  const result: Partial<XingchiConfig> = {};

  const matchString = (key: string): string | undefined => {
    const re = new RegExp(`^\\s*${key}\\s*=\\s*["']([^"']+)["']`, 'm');
    const m = toml.match(re);
    return m ? m[1].trim() : undefined;
  };

  const model = matchString('model');
  const baseUrl = matchString('base_url');
  const catalogUrl = matchString('model_catalog_url');
  const wireApi = matchString('wire_api');
  const bearer = matchString('experimental_bearer_token');

  if (model) result.model = model;
  if (baseUrl) result.baseUrl = baseUrl;
  if (catalogUrl) result.modelCatalogUrl = catalogUrl;
  if (wireApi === 'responses' || wireApi === 'chat') result.wireApi = wireApi;
  if (bearer) result.bearerToken = bearer;

  const headersMatch = toml.match(/http_headers\s*=\s*\{([^}]+)\}/);
  if (headersMatch) {
    const headers: Record<string, string> = {};
    const pairRegex = /["']([^"']+)["']\s*=\s*["']([^"']+)["']/g;
    let pm: RegExpExecArray | null;
    while ((pm = pairRegex.exec(headersMatch[1])) !== null) {
      headers[pm[1].trim()] = pm[2].trim();
    }
    if (Object.keys(headers).length > 0) {
      result.httpHeaders = headers;
    }
  }

  return result;
}

import { splitTextIntoChapters } from './chapterImporter';

export function splitMultiChapterRawText(
  rawBulk: string,
  startingNumber = 1
): Array<{ number: number; title: string; rawText: string }> {
  const res = splitTextIntoChapters(rawBulk, {
    presetId: 'auto',
    startingNumber,
    preserveDetectedNumbers: false,
    keepPreamble: true,
    skipEmptyChapters: true,
    trimLines: true,
    stripWatermarks: false,
  });

  return res.chapters.map((ch, idx) => ({
    number: ch.isPreamble ? startingNumber + idx : startingNumber + idx,
    title: ch.title,
    rawText: ch.content,
  }));
}


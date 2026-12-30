import type { CustomFontMeta, ReaderSettings, ReaderThemeId } from '../types/xianxia';

export interface ReaderThemePalette {
  id: ReaderThemeId;
  label: string;
  subtitle: string;
  isDark: boolean;
  pageBg: string;
  surfaceBg: string;
  text: string;
  heading: string;
  muted: string;
  border: string;
  accent: string;
  accentText: string;
  highlightBg: string;
  highlightText: string;
}

export const READER_THEMES: Record<Exclude<ReaderThemeId, 'auto'>, ReaderThemePalette> = {
  xuan: {
    id: 'xuan',
    label: 'Tuyên Chỉ',
    subtitle: 'Giấy trắng ấm cổ điển',
    isDark: false,
    pageBg: '#FBF9F5',
    surfaceBg: '#F4EFE6',
    text: '#26221F',
    heading: '#1C1917',
    muted: '#6B655E',
    border: '#E5DFD3',
    accent: '#2C5E4F',
    accentText: '#FBF9F5',
    highlightBg: 'rgba(154, 52, 18, 0.11)',
    highlightText: '#9A3412',
  },
  sepia: {
    id: 'sepia',
    label: 'Cổ Quyển',
    subtitle: 'Vàng ngà thư tịch',
    isDark: false,
    pageBg: '#F4ECD8',
    surfaceBg: '#EBE1C8',
    text: '#3B2E20',
    heading: '#261C12',
    muted: '#73624D',
    border: '#DDD0B5',
    accent: '#8C4320',
    accentText: '#FBF9F5',
    highlightBg: 'rgba(140, 67, 32, 0.14)',
    highlightText: '#8C2D12',
  },
  bamboo: {
    id: 'bamboo',
    label: 'Thanh Trúc',
    subtitle: 'Xanh dịu bảo vệ mắt',
    isDark: false,
    pageBg: '#E8F0E8',
    surfaceBg: '#DCE7DC',
    text: '#1E2C22',
    heading: '#121E16',
    muted: '#526658',
    border: '#C8D8C9',
    accent: '#2C5E4F',
    accentText: '#FBF9F5',
    highlightBg: 'rgba(154, 52, 18, 0.11)',
    highlightText: '#9A3412',
  },
  stone: {
    id: 'stone',
    label: 'Thạch Khôi',
    subtitle: 'Xám mờ trung tính',
    isDark: false,
    pageBg: '#ECEBE6',
    surfaceBg: '#E1E0D9',
    text: '#252522',
    heading: '#141412',
    muted: '#64635D',
    border: '#D4D2C9',
    accent: '#2C5E4F',
    accentText: '#FBF9F5',
    highlightBg: 'rgba(154, 52, 18, 0.12)',
    highlightText: '#9A3412',
  },
  inkstone: {
    id: 'inkstone',
    label: 'Mặc Thạch',
    subtitle: 'Tối trầm đọc đêm',
    isDark: true,
    pageBg: '#121514',
    surfaceBg: '#191E1C',
    text: '#DDD8CE',
    heading: '#F2EDE4',
    muted: '#9A948A',
    border: '#252B28',
    accent: '#4D8B76',
    accentText: '#0D0F0E',
    highlightBg: 'rgba(224, 122, 95, 0.18)',
    highlightText: '#F09A82',
  },
  midnight: {
    id: 'midnight',
    label: 'Huyền Dạ',
    subtitle: 'Đen sâu OLED',
    isDark: true,
    pageBg: '#060707',
    surfaceBg: '#101211',
    text: '#C9C4BA',
    heading: '#EAE6DF',
    muted: '#88837A',
    border: '#1E2220',
    accent: '#5B9A84',
    accentText: '#060707',
    highlightBg: 'rgba(224, 122, 95, 0.2)',
    highlightText: '#F09A82',
  },
};

export function resolveReaderTheme(themeId: ReaderThemeId, appIsDark: boolean): ReaderThemePalette {
  if (themeId === 'auto') {
    return appIsDark ? READER_THEMES.inkstone : READER_THEMES.xuan;
  }
  return READER_THEMES[themeId] || READER_THEMES.xuan;
}

export interface BuiltinFontOption {
  id: string;
  label: string;
  note: string;
  cssFamily: string;
}

export const MIN_READER_FONT_SIZE = 10;
export const MAX_READER_FONT_SIZE = 48;

export function clampReaderFontSize(size: number): number {
  if (!Number.isFinite(size)) return 19;
  return Math.min(MAX_READER_FONT_SIZE, Math.max(MIN_READER_FONT_SIZE, Math.round(size)));
}

export const MIN_AUTO_SCROLL_SPEED = 10;
export const MAX_AUTO_SCROLL_SPEED = 240;

export function clampAutoScrollSpeed(speed: number): number {
  if (!Number.isFinite(speed)) return 45;
  return Math.min(MAX_AUTO_SCROLL_SPEED, Math.max(MIN_AUTO_SCROLL_SPEED, Math.round(speed)));
}

export const BUILTIN_READER_FONTS: BuiltinFontOption[] = [
  {
    id: 'cormorant',
    label: 'Cormorant Garamond',
    note: 'Cổ điển thanh tao',
    cssFamily: '"Cormorant Garamond", Georgia, serif',
  },
  {
    id: 'lora',
    label: 'Lora',
    note: 'Chữ sách sắc nét',
    cssFamily: '"Lora", Georgia, serif',
  },
  {
    id: 'merriweather',
    label: 'Merriweather',
    note: 'Dày dặn dễ đọc dài',
    cssFamily: '"Merriweather", Georgia, serif',
  },
  {
    id: 'eb-garamond',
    label: 'EB Garamond',
    note: 'Kinh điển thư tịch',
    cssFamily: '"EB Garamond", Georgia, serif',
  },
  {
    id: 'source-serif',
    label: 'Source Serif 4',
    note: 'Hài hòa, chuẩn in ấn',
    cssFamily: '"Source Serif 4", Georgia, serif',
  },
  {
    id: 'jakarta',
    label: 'Plus Jakarta Sans',
    note: 'Không chân hiện đại',
    cssFamily: '"Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, sans-serif',
  },
  {
    id: 'system-serif',
    label: 'Thư Tịch Hệ Thống',
    note: 'Georgia / Times',
    cssFamily: 'Georgia, "Times New Roman", serif',
  },
];

export function resolveFontFamilyCss(fontId: string, customFonts: CustomFontMeta[]): string {
  const builtin = BUILTIN_READER_FONTS.find((f) => f.id === fontId);
  if (builtin) return builtin.cssFamily;
  const custom = customFonts.find((f) => f.id === fontId);
  if (custom) return `"${custom.family}", "Lora", serif`;
  return BUILTIN_READER_FONTS[0].cssFamily;
}

export const DEFAULT_READER_SETTINGS: ReaderSettings = {
  theme: 'auto',
  fontFamily: 'cormorant',
  fontSize: 19,
  lineHeight: 1.85,
  paragraphSpacing: 22,
  letterSpacing: 0,
  maxWidth: 740,
  fontWeight: 400,
  textAlign: 'left',
  textIndent: false,
  dropCap: true,
  bilingualLayout: 'side-by-side',
  pageMode: 'scroll',
  highlightHanzi: true,
  showProgressBar: true,
  zenMode: false,
  autoScrollSpeed: 45,
  autoScrollAutoNextChapter: false,
  keepScreenAwake: false,
};

export interface ReaderPreset {
  id: string;
  label: string;
  patch: Partial<ReaderSettings>;
}

export const READER_PRESETS: ReaderPreset[] = [
  {
    id: 'classic-xuan',
    label: 'Tuyên Chỉ Cổ Thư',
    patch: {
      theme: 'xuan',
      fontFamily: 'cormorant',
      fontSize: 20,
      lineHeight: 1.85,
      paragraphSpacing: 22,
      maxWidth: 740,
      textAlign: 'left',
      textIndent: false,
      dropCap: true,
    },
  },
  {
    id: 'book-sepia',
    label: 'Giấy Ngà Dài Hơi',
    patch: {
      theme: 'sepia',
      fontFamily: 'lora',
      fontSize: 18,
      lineHeight: 1.8,
      paragraphSpacing: 16,
      maxWidth: 700,
      textAlign: 'justify',
      textIndent: true,
      dropCap: true,
    },
  },
  {
    id: 'bamboo-care',
    label: 'Thanh Trúc Dịu Mắt',
    patch: {
      theme: 'bamboo',
      fontFamily: 'merriweather',
      fontSize: 18,
      lineHeight: 1.9,
      paragraphSpacing: 20,
      maxWidth: 760,
      textAlign: 'left',
      textIndent: false,
      dropCap: false,
    },
  },
  {
    id: 'night-ink',
    label: 'Đêm Mặc Thạch',
    patch: {
      theme: 'inkstone',
      fontFamily: 'lora',
      fontSize: 19,
      lineHeight: 1.85,
      paragraphSpacing: 20,
      maxWidth: 740,
      textAlign: 'left',
      textIndent: false,
      dropCap: true,
    },
  },
];

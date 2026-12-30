import React, { useRef, useState } from 'react';
import {
  AlignJustify,
  AlignLeft,
  BookOpen,
  BookOpenText,
  Check,
  Columns2,
  HardDriveDownload,
  Loader2,
  Maximize2,
  Minus,
  Plus,
  RotateCcw,
  Rows2,
  ScrollText,
  SlidersHorizontal,
  Trash2,
  Type,
  Upload,
  X,
} from 'lucide-react';
import type { CustomFontMeta, ReaderSettings, ReaderThemeId } from '../types/xianxia';
import {
  BUILTIN_READER_FONTS,
  clampReaderFontSize,
  DEFAULT_READER_SETTINGS,
  MAX_READER_FONT_SIZE,
  MIN_READER_FONT_SIZE,
  READER_PRESETS,
  READER_THEMES,
} from '../utils/readerThemes';
import { removeCustomFont, saveCustomFontFile } from '../utils/customFonts';

interface ReaderSettingsDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  settings: ReaderSettings;
  onChange: (next: ReaderSettings) => void;
  customFonts: CustomFontMeta[];
  onCustomFontsChange: (fonts: CustomFontMeta[]) => void;
  onDownloadOfflinePack?: (count: number) => void;
  offlinePackProgress?: { done: number; total: number; running: boolean; message?: string } | null;
  remainingChaptersAhead?: number;
}

export const ReaderSettingsDrawer: React.FC<ReaderSettingsDrawerProps> = ({
  isOpen,
  onClose,
  settings,
  onChange,
  customFonts,
  onCustomFontsChange,
  onDownloadOfflinePack,
  offlinePackProgress,
  remainingChaptersAhead = 0,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [fontError, setFontError] = useState<string | null>(null);
  const [uploadingFont, setUploadingFont] = useState(false);

  if (!isOpen) return null;

  const update = <K extends keyof ReaderSettings>(key: K, value: ReaderSettings[K]) => {
    onChange({ ...settings, [key]: value });
  };

  const handleUploadFont = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setFontError(null);
    setUploadingFont(true);
    try {
      const meta = await saveCustomFontFile(file);
      onCustomFontsChange([meta, ...customFonts]);
      update('fontFamily', meta.id);
    } catch (err) {
      setFontError(err instanceof Error ? err.message : 'Không thể nạp file font.');
    } finally {
      setUploadingFont(false);
    }
  };

  const handleDeleteCustomFont = async (fontId: string) => {
    await removeCustomFont(fontId);
    const nextFonts = customFonts.filter((f) => f.id !== fontId);
    onCustomFontsChange(nextFonts);
    if (settings.fontFamily === fontId) {
      update('fontFamily', 'cormorant');
    }
  };

  const themeOrder: Array<Exclude<ReaderThemeId, 'auto'>> = [
    'xuan',
    'sepia',
    'bamboo',
    'stone',
    'inkstone',
    'midnight',
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-[#1C1917]/40 dark:bg-black/60 backdrop-blur-[2px]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Cài đặt hiển thị trình đọc"
    >
      <div
        className="w-full max-w-[440px] h-full overflow-y-auto bg-[#FBF9F5] dark:bg-[#111413] text-[#1C1917] dark:text-[#EAE6DF] border-l border-[#E5DFD3] dark:border-[#242826] shadow-2xl flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Drawer Header */}
        <div className="sticky top-0 z-10 flex items-center justify-between px-6 py-4 border-b border-[#E5DFD3] dark:border-[#242826] bg-[#FBF9F5]/95 dark:bg-[#111413]/95 backdrop-blur-sm">
          <div className="flex items-center gap-2.5">
            <SlidersHorizontal className="w-4 h-4 text-[#2C5E4F] dark:text-[#4D8B76]" />
            <h2 className="font-display text-2xl font-semibold">Cài Đặt Đọc Truyện</h2>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onChange({ ...DEFAULT_READER_SETTINGS, zenMode: settings.zenMode })}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] text-[#57524C] dark:text-[#A8A29B] hover:text-[#1C1917] dark:hover:text-[#EAE6DF] transition-colors cursor-pointer"
              title="Khôi phục thông số mặc định"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Mặc định</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Đóng cài đặt"
              className="p-1.5 rounded-lg text-[#6B655E] dark:text-[#9D978E] hover:bg-[#EFEAE0] dark:hover:bg-[#1C211F] transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="p-6 space-y-8 flex-1">
          {/* Quick Presets */}
          <section className="space-y-3">
            <div className="text-xs font-medium text-[#6B655E] dark:text-[#9D978E]">
              Hồ sơ đọc nhanh
            </div>
            <div className="grid grid-cols-2 gap-2">
              {READER_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => onChange({ ...settings, ...preset.patch })}
                  className="px-3 py-2 text-left text-xs font-medium rounded-lg border border-[#E5DFD3] dark:border-[#242826] bg-[#F4EFE6]/60 dark:bg-[#171B19] hover:border-[#2C5E4F] dark:hover:border-[#4D8B76] transition-colors cursor-pointer"
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </section>

          {/* Reading Surface Themes */}
          <section className="space-y-3 pt-5 border-t border-[#E5DFD3] dark:border-[#242826]">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-[#6B655E] dark:text-[#9D978E]">
                Màu giấy &amp; ánh sáng đọc
              </span>
              <button
                type="button"
                onClick={() => update('theme', 'auto')}
                className={`text-xs cursor-pointer transition-colors ${
                  settings.theme === 'auto'
                    ? 'text-[#2C5E4F] dark:text-[#6EE7B7] font-medium'
                    : 'text-[#6B655E] dark:text-[#9D978E] hover:text-[#1C1917] dark:hover:text-[#EAE6DF]'
                }`}
              >
                {settings.theme === 'auto' ? 'Đang đồng bộ giao diện web' : 'Đồng bộ web'}
              </button>
            </div>

            <div className="grid grid-cols-3 gap-2.5">
              {themeOrder.map((id) => {
                const t = READER_THEMES[id];
                const active = settings.theme === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => update('theme', id)}
                    style={{ backgroundColor: t.pageBg, color: t.heading }}
                    className={`relative px-3 py-2.5 rounded-xl border text-left transition-all cursor-pointer ${
                      active
                        ? 'ring-2 ring-[#2C5E4F] dark:ring-[#5B9A84] border-transparent'
                        : 'border-[#D6CFC2] dark:border-[#2B302E] hover:scale-[1.01]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-xs font-semibold truncate">{t.label}</span>
                      {active && <Check className="w-3.5 h-3.5 shrink-0" style={{ color: t.accent }} />}
                    </div>
                    <div className="text-[11px] opacity-75 truncate mt-0.5">{t.subtitle}</div>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Font Family & Custom Font Upload */}
          <section className="space-y-3 pt-5 border-t border-[#E5DFD3] dark:border-[#242826]">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#6B655E] dark:text-[#9D978E]">
                <Type className="w-3.5 h-3.5" />
                <span>Kiểu chữ đọc truyện</span>
              </span>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={uploadingFont}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] hover:bg-[#F3EFE6] dark:hover:bg-[#191E1C] transition-colors cursor-pointer"
              >
                <Upload className="w-3 h-3" />
                <span>{uploadingFont ? 'Đang nạp...' : 'Tải font (.ttf/.woff2)'}</span>
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept=".ttf,.otf,.woff,.woff2"
                onChange={handleUploadFont}
                className="hidden"
              />
            </div>

            {fontError && (
              <p className="text-xs text-[#9A3412] dark:text-[#FCA5A5]">{fontError}</p>
            )}

            <div className="space-y-2">
              {BUILTIN_READER_FONTS.map((font) => {
                const active = settings.fontFamily === font.id;
                return (
                  <button
                    key={font.id}
                    type="button"
                    onClick={() => update('fontFamily', font.id)}
                    className={`w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl border text-left transition-colors cursor-pointer ${
                      active
                        ? 'border-[#2C5E4F] dark:border-[#4D8B76] bg-[#2C5E4F]/5 dark:bg-[#4D8B76]/10'
                        : 'border-[#E5DFD3] dark:border-[#242826] hover:bg-[#F4EFE6]/50 dark:hover:bg-[#171B19]'
                    }`}
                  >
                    <div>
                      <div style={{ fontFamily: font.cssFamily }} className="text-base font-medium">
                        {font.label}
                      </div>
                      <div className="text-[11px] text-[#6B655E] dark:text-[#9D978E]">{font.note}</div>
                    </div>
                    {active && <Check className="w-4 h-4 text-[#2C5E4F] dark:text-[#4D8B76]" />}
                  </button>
                );
              })}

              {customFonts.map((cf) => {
                const active = settings.fontFamily === cf.id;
                return (
                  <div
                    key={cf.id}
                    className={`flex items-center justify-between px-3.5 py-2.5 rounded-xl border transition-colors ${
                      active
                        ? 'border-[#2C5E4F] dark:border-[#4D8B76] bg-[#2C5E4F]/5 dark:bg-[#4D8B76]/10'
                        : 'border-[#E5DFD3] dark:border-[#242826]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => update('fontFamily', cf.id)}
                      className="flex-1 text-left cursor-pointer min-w-0"
                    >
                      <div
                        style={{ fontFamily: `"${cf.family}", serif` }}
                        className="text-base font-medium truncate"
                      >
                        {cf.name}
                      </div>
                      <div className="text-[11px] text-[#6B655E] dark:text-[#9D978E]">
                        Font cá nhân · {cf.format.toUpperCase()}
                      </div>
                    </button>
                    <div className="flex items-center gap-2 shrink-0">
                      {active && <Check className="w-4 h-4 text-[#2C5E4F] dark:text-[#4D8B76]" />}
                      <button
                        type="button"
                        onClick={() => handleDeleteCustomFont(cf.id)}
                        title="Xóa font cá nhân"
                        className="p-1.5 rounded-lg text-[#6B655E] hover:text-[#9A3412] dark:hover:text-[#FCA5A5] cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Typography Sliders */}
          <section className="space-y-5 pt-5 border-t border-[#E5DFD3] dark:border-[#242826]">
            <div className="text-xs font-medium text-[#6B655E] dark:text-[#9D978E]">
              Kích thước &amp; khoảng cách chữ
            </div>

            {/* Font Size */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span>Cỡ chữ ({MIN_READER_FONT_SIZE}–{MAX_READER_FONT_SIZE}px)</span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => update('fontSize', clampReaderFontSize(settings.fontSize - 1))}
                    className="p-1 rounded border border-[#D6CFC2] dark:border-[#2B302E] cursor-pointer"
                    aria-label="Giảm cỡ chữ"
                  >
                    <Minus className="w-3 h-3" />
                  </button>
                  <div className="inline-flex items-center rounded border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E] px-1.5 py-0.5">
                    <input
                      type="number"
                      min={MIN_READER_FONT_SIZE}
                      max={MAX_READER_FONT_SIZE}
                      value={settings.fontSize}
                      onChange={(e) => {
                        const raw = Number(e.target.value);
                        if (Number.isFinite(raw) && raw >= MIN_READER_FONT_SIZE && raw <= MAX_READER_FONT_SIZE) {
                          update('fontSize', Math.round(raw));
                        }
                      }}
                      onBlur={(e) => update('fontSize', clampReaderFontSize(Number(e.target.value)))}
                      aria-label="Nhập cỡ chữ tùy ý"
                      className="w-9 text-center font-mono-code text-xs tabular-nums bg-transparent focus:outline-none"
                    />
                    <span className="text-[11px] text-[#6B655E] dark:text-[#9D978E]">px</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => update('fontSize', clampReaderFontSize(settings.fontSize + 1))}
                    className="p-1 rounded border border-[#D6CFC2] dark:border-[#2B302E] cursor-pointer"
                    aria-label="Tăng cỡ chữ"
                  >
                    <Plus className="w-3 h-3" />
                  </button>
                </div>
              </div>
              <input
                type="range"
                min={MIN_READER_FONT_SIZE}
                max={MAX_READER_FONT_SIZE}
                step={1}
                value={settings.fontSize}
                onChange={(e) => update('fontSize', Number(e.target.value))}
                className="w-full accent-[#2C5E4F] dark:accent-[#4D8B76] cursor-pointer"
              />
            </div>

            {/* Line Height */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span>Giãn dòng</span>
                <span className="font-mono-code tabular-nums">{settings.lineHeight.toFixed(2)}</span>
              </div>
              <input
                type="range"
                min={1.4}
                max={2.4}
                step={0.05}
                value={settings.lineHeight}
                onChange={(e) => update('lineHeight', Number(e.target.value))}
                className="w-full accent-[#2C5E4F] dark:accent-[#4D8B76] cursor-pointer"
              />
            </div>

            {/* Paragraph Spacing */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span>Khoảng cách đoạn</span>
                <span className="font-mono-code tabular-nums">{settings.paragraphSpacing}px</span>
              </div>
              <input
                type="range"
                min={8}
                max={36}
                step={2}
                value={settings.paragraphSpacing}
                onChange={(e) => update('paragraphSpacing', Number(e.target.value))}
                className="w-full accent-[#2C5E4F] dark:accent-[#4D8B76] cursor-pointer"
              />
            </div>

            {/* Letter Spacing */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span>Giãn chữ</span>
                <span className="font-mono-code tabular-nums">
                  {settings.letterSpacing.toFixed(3)}em
                </span>
              </div>
              <input
                type="range"
                min={-0.02}
                max={0.08}
                step={0.005}
                value={settings.letterSpacing}
                onChange={(e) => update('letterSpacing', Number(e.target.value))}
                className="w-full accent-[#2C5E4F] dark:accent-[#4D8B76] cursor-pointer"
              />
            </div>

            {/* Page Max Width */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span>Khổ rộng khung đọc</span>
                <span className="font-mono-code tabular-nums">
                  {settings.maxWidth === 0 ? 'Tràn khung' : `${settings.maxWidth}px`}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="range"
                  min={560}
                  max={1080}
                  step={20}
                  disabled={settings.maxWidth === 0}
                  value={settings.maxWidth === 0 ? 1080 : settings.maxWidth}
                  onChange={(e) => update('maxWidth', Number(e.target.value))}
                  className="flex-1 accent-[#2C5E4F] dark:accent-[#4D8B76] cursor-pointer disabled:opacity-40"
                />
                <button
                  type="button"
                  onClick={() => update('maxWidth', settings.maxWidth === 0 ? 740 : 0)}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs rounded-lg border transition-colors cursor-pointer ${
                    settings.maxWidth === 0
                      ? 'border-[#2C5E4F] bg-[#2C5E4F] text-[#FBF9F5] dark:border-[#4D8B76] dark:bg-[#4D8B76] dark:text-[#0D0F0E]'
                      : 'border-[#D6CFC2] dark:border-[#2B302E] text-[#57524C] dark:text-[#A8A29B]'
                  }`}
                >
                  <Maximize2 className="w-3 h-3" />
                  <span>Rộng tối đa</span>
                </button>
              </div>
            </div>
          </section>

          {/* Layout & Formatting Options */}
          <section className="space-y-4 pt-5 border-t border-[#E5DFD3] dark:border-[#242826]">
            <div className="text-xs font-medium text-[#6B655E] dark:text-[#9D978E]">
              Dàn trang &amp; hiển thị hỗ trợ
            </div>

            {/* Page Mode: Scroll / 1 Page / 2 Pages (Book Spread Flip) */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs text-[#6B655E] dark:text-[#9D978E]">
                  Kiểu đọc &amp; lật trang
                </span>
                <span className="text-[11px] text-[#2C5E4F] dark:text-[#6EE7B7] font-medium">
                  {settings.pageMode === 'double'
                    ? 'Sách mở 2 trang'
                    : settings.pageMode === 'single'
                    ? 'Lật 1 trang'
                    : 'Cuộn dọc'}
                </span>
              </div>
              <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-[#EFEAE0] dark:bg-[#191E1C]">
                {(
                  [
                    {
                      id: 'scroll',
                      label: 'Cuộn dọc',
                      Icon: ScrollText,
                    },
                    {
                      id: 'single',
                      label: '1 trang',
                      Icon: BookOpen,
                    },
                    {
                      id: 'double',
                      label: '2 trang',
                      Icon: BookOpenText,
                    },
                  ] as const
                ).map(({ id, label, Icon }) => {
                  const active = (settings.pageMode ?? 'scroll') === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => update('pageMode', id)}
                      className={`inline-flex flex-col items-center justify-center gap-1 py-2 px-1 text-xs rounded-lg transition-all cursor-pointer ${
                        active
                          ? 'bg-[#FBF9F5] dark:bg-[#262B29] text-[#2C5E4F] dark:text-[#6EE7B7] font-semibold shadow-xs'
                          : 'text-[#6B655E] dark:text-[#9D978E] hover:text-[#1C1917] dark:hover:text-[#EAE6DF]'
                      }`}
                    >
                      <Icon className="w-4 h-4" />
                      <span className="whitespace-nowrap">{label}</span>
                    </button>
                  );
                })}
              </div>
              {settings.pageMode && settings.pageMode !== 'scroll' && (
                <p className="text-[11px] leading-relaxed text-[#6B655E] dark:text-[#9D978E]">
                  Nhấn mép trái/phải, phím mũi tên ← / →, lăn chuột hoặc vuốt ngang để lật nguyên
                  trang sang phải.
                  {settings.pageMode === 'double'
                    ? ' Trên điện thoại nhỏ sẽ tự chuyển 1 trang để dễ đọc.'
                    : ''}
                </p>
              )}
            </div>

            {/* Text Align & Font Weight */}
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <span className="text-xs text-[#6B655E] dark:text-[#9D978E]">Căn lề</span>
                <div className="grid grid-cols-2 p-1 rounded-lg bg-[#EFEAE0] dark:bg-[#191E1C]">
                  <button
                    type="button"
                    onClick={() => update('textAlign', 'left')}
                    className={`inline-flex items-center justify-center gap-1 py-1.5 text-xs rounded-md transition-colors cursor-pointer ${
                      settings.textAlign === 'left'
                        ? 'bg-[#FBF9F5] dark:bg-[#262B29] text-[#1C1917] dark:text-[#EAE6DF] shadow-xs'
                        : 'text-[#6B655E] dark:text-[#9D978E]'
                    }`}
                  >
                    <AlignLeft className="w-3.5 h-3.5" />
                    <span>Trái</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => update('textAlign', 'justify')}
                    className={`inline-flex items-center justify-center gap-1 py-1.5 text-xs rounded-md transition-colors cursor-pointer ${
                      settings.textAlign === 'justify'
                        ? 'bg-[#FBF9F5] dark:bg-[#262B29] text-[#1C1917] dark:text-[#EAE6DF] shadow-xs'
                        : 'text-[#6B655E] dark:text-[#9D978E]'
                    }`}
                  >
                    <AlignJustify className="w-3.5 h-3.5" />
                    <span>Đều</span>
                  </button>
                </div>
              </div>

              <div className="space-y-1.5">
                <span className="text-xs text-[#6B655E] dark:text-[#9D978E]">Độ đậm nét chữ</span>
                <div className="grid grid-cols-2 p-1 rounded-lg bg-[#EFEAE0] dark:bg-[#191E1C]">
                  <button
                    type="button"
                    onClick={() => update('fontWeight', 400)}
                    className={`py-1.5 text-xs rounded-md transition-colors cursor-pointer ${
                      settings.fontWeight === 400
                        ? 'bg-[#FBF9F5] dark:bg-[#262B29] text-[#1C1917] dark:text-[#EAE6DF] shadow-xs'
                        : 'text-[#6B655E] dark:text-[#9D978E]'
                    }`}
                  >
                    Thường
                  </button>
                  <button
                    type="button"
                    onClick={() => update('fontWeight', 500)}
                    className={`py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                      settings.fontWeight === 500
                        ? 'bg-[#FBF9F5] dark:bg-[#262B29] text-[#1C1917] dark:text-[#EAE6DF] shadow-xs'
                        : 'text-[#6B655E] dark:text-[#9D978E]'
                    }`}
                  >
                    Đậm vừa
                  </button>
                </div>
              </div>
            </div>

            {/* Bilingual Layout */}
            <div className="space-y-1.5">
              <span className="text-xs text-[#6B655E] dark:text-[#9D978E]">
                Bố cục chế độ Song ngữ
              </span>
              <div className="grid grid-cols-2 p-1 rounded-lg bg-[#EFEAE0] dark:bg-[#191E1C]">
                <button
                  type="button"
                  onClick={() => update('bilingualLayout', 'side-by-side')}
                  className={`inline-flex items-center justify-center gap-1.5 py-1.5 text-xs rounded-md transition-colors cursor-pointer ${
                    settings.bilingualLayout === 'side-by-side'
                      ? 'bg-[#FBF9F5] dark:bg-[#262B29] text-[#1C1917] dark:text-[#EAE6DF] shadow-xs'
                      : 'text-[#6B655E] dark:text-[#9D978E]'
                  }`}
                >
                  <Columns2 className="w-3.5 h-3.5" />
                  <span>2 cột đối chiếu</span>
                </button>
                <button
                  type="button"
                  onClick={() => update('bilingualLayout', 'interleaved')}
                  className={`inline-flex items-center justify-center gap-1.5 py-1.5 text-xs rounded-md transition-colors cursor-pointer ${
                    settings.bilingualLayout === 'interleaved'
                      ? 'bg-[#FBF9F5] dark:bg-[#262B29] text-[#1C1917] dark:text-[#EAE6DF] shadow-xs'
                      : 'text-[#6B655E] dark:text-[#9D978E]'
                  }`}
                >
                  <Rows2 className="w-3.5 h-3.5" />
                  <span>Xen kẽ từng đoạn</span>
                </button>
              </div>
            </div>

            {/* Toggles */}
            <div className="space-y-2.5 pt-1">
              {(
                [
                  {
                    key: 'textIndent',
                    label: 'Thụt đầu dòng mỗi đoạn văn',
                    desc: 'Thụt lề đầu đoạn kiểu tiểu thuyết in',
                  },
                  {
                    key: 'dropCap',
                    label: 'Chữ cái mở đầu chương lớn (Drop Cap)',
                    desc: 'Phóng lớn chữ đầu tiên của đoạn mở chương',
                  },
                  {
                    key: 'highlightHanzi',
                    label: 'Tô sáng chữ Hán còn sót trong bản dịch',
                    desc: 'Nhấn màu và cho phép bấm để sửa trực tiếp khi đọc',
                  },
                  {
                    key: 'showProgressBar',
                    label: 'Hiển thị thanh tiến trình cuộn chương',
                    desc: 'Thanh mảnh ở mép trên theo dõi % đã đọc',
                  },
                  {
                    key: 'keepScreenAwake',
                    label: 'Giữ sáng màn hình khi đọc',
                    desc: 'Ngăn điện thoại tự tắt màn hình khi đọc lâu hoặc nghe giọng đọc',
                  },
                ] as const
              ).map((item) => {
                const checked = Boolean(settings[item.key]);
                return (
                  <label
                    key={item.key}
                    className="flex items-start justify-between gap-4 py-1.5 cursor-pointer"
                  >
                    <div>
                      <div className="text-sm font-medium">{item.label}</div>
                      <div className="text-xs text-[#6B655E] dark:text-[#9D978E]">{item.desc}</div>
                    </div>
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) => update(item.key, e.target.checked)}
                      className="mt-1 h-4 w-4 accent-[#2C5E4F] dark:accent-[#4D8B76] rounded cursor-pointer"
                    />
                  </label>
                );
              })}
            </div>
          </section>

          {onDownloadOfflinePack && (
            <section className="space-y-3 pt-5 border-t border-[#E5DFD3] dark:border-[#242826]">
              <div>
                <div className="text-xs font-medium text-[#6B655E] dark:text-[#9D978E]">
                  Đọc ngoại tuyến (Ghim bộ nhớ máy)
                </div>
                <p className="text-xs text-[#6B655E] dark:text-[#9D978E] mt-1">
                  Tải sẵn các chương kế tiếp vào thiết bị để đọc mượt ngay cả khi mất mạng. Các chương tải theo gói sẽ được ưu tiên giữ lại.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={Boolean(offlinePackProgress?.running) || remainingChaptersAhead <= 0}
                  onClick={() => onDownloadOfflinePack(50)}
                  className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-full border border-[#D6CFC2] dark:border-[#2B302E] text-xs font-semibold hover:bg-[#F3EFE6] dark:hover:bg-[#171B19] disabled:opacity-50 cursor-pointer"
                >
                  {offlinePackProgress?.running ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <HardDriveDownload className="w-3.5 h-3.5" />
                  )}
                  <span>Tải 50 chương tiếp</span>
                </button>
                <button
                  type="button"
                  disabled={Boolean(offlinePackProgress?.running) || remainingChaptersAhead <= 0}
                  onClick={() => onDownloadOfflinePack(100)}
                  className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-full border border-[#D6CFC2] dark:border-[#2B302E] text-xs font-semibold hover:bg-[#F3EFE6] dark:hover:bg-[#171B19] disabled:opacity-50 cursor-pointer"
                >
                  <HardDriveDownload className="w-3.5 h-3.5" />
                  <span>Tải 100 chương tiếp</span>
                </button>
              </div>
              {offlinePackProgress && (
                <div className="space-y-1.5">
                  {offlinePackProgress.total > 0 && (
                    <div className="h-1.5 w-full rounded-full bg-[#E5DFD3] dark:bg-[#242826] overflow-hidden">
                      <div
                        className="h-full rounded-full bg-[#2C5E4F] dark:bg-[#4D8B76] transition-all duration-200"
                        style={{
                          width: `${Math.min(
                            100,
                            Math.round((offlinePackProgress.done / offlinePackProgress.total) * 100)
                          )}%`,
                        }}
                      />
                    </div>
                  )}
                  <div className="text-[11px] text-[#6B655E] dark:text-[#9D978E] tabular-nums">
                    {offlinePackProgress.running
                      ? `Đang lưu ${offlinePackProgress.done}/${offlinePackProgress.total} chương…`
                      : offlinePackProgress.message || `Đã lưu ${offlinePackProgress.done} chương để đọc offline.`}
                  </div>
                </div>
              )}
            </section>
          )}

          {/* Keyboard Shortcuts Reference */}
          <section className="space-y-2.5 pt-5 border-t border-[#E5DFD3] dark:border-[#242826]">
            <div className="text-xs font-medium text-[#6B655E] dark:text-[#9D978E]">
              Phím tắt khi đọc
            </div>
            <div className="grid grid-cols-2 gap-2 text-xs text-[#57524C] dark:text-[#A8A29B]">
              <div className="flex items-center justify-between py-1">
                <span>Lật trang / Chương</span>
                <span className="font-mono-code text-[11px]">← / →</span>
              </div>
              <div className="flex items-center justify-between py-1">
                <span>Toàn màn hình</span>
                <span className="font-mono-code text-[11px]">F</span>
              </div>
              <div className="flex items-center justify-between py-1">
                <span>Mở mục lục chương</span>
                <span className="font-mono-code text-[11px]">J</span>
              </div>
              <div className="flex items-center justify-between py-1">
                <span>Mở bảng cài đặt</span>
                <span className="font-mono-code text-[11px]">S</span>
              </div>
              <div className="flex items-center justify-between py-1">
                <span>Sổ tay dấu trang &amp; ghi chú</span>
                <span className="font-mono-code text-[11px]">B</span>
              </div>
              <div className="flex items-center justify-between py-1">
                <span>Đổi chế độ Dịch / Song ngữ</span>
                <span className="font-mono-code text-[11px]">M</span>
              </div>
              <div className="flex items-center justify-between py-1">
                <span>Cuộn trang tự động</span>
                <span className="font-mono-code text-[11px]">A</span>
              </div>
              <div className="flex items-center justify-between py-1">
                <span>Thoát toàn màn hình</span>
                <span className="font-mono-code text-[11px]">Esc</span>
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
};

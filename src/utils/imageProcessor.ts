export type ImageOrientation = 'portrait' | 'landscape' | 'square';

export interface ProcessedNovelImage {
  dataUrl: string;
  width: number;
  height: number;
  mimeType: string;
  sizeBytes: number;
}

const MAX_IMAGE_EDGE = 1600;
const TARGET_QUALITY = 0.86;

export function classifyImageOrientation(
  width?: number,
  height?: number
): ImageOrientation {
  if (!width || !height || width <= 0 || height <= 0) return 'portrait';
  const ratio = width / height;
  if (ratio >= 1.15) return 'landscape';
  if (ratio <= 0.87) return 'portrait';
  return 'square';
}

export function getClampedAspectRatio(
  width?: number,
  height?: number,
  fallbackRatio = 0.75
): number {
  if (!width || !height || width <= 0 || height <= 0) return fallbackRatio;
  const raw = width / height;
  // Prevent ultra-thin tall strips or ultra-flat banners from breaking column flow
  return Math.min(2.25, Math.max(0.46, raw));
}

export function formatOrientationLabel(width?: number, height?: number): string {
  const orientation = classifyImageOrientation(width, height);
  const dimText = width && height ? ` ${width}×${height}` : '';
  if (orientation === 'landscape') return `Ngang${dimText}`;
  if (orientation === 'square') return `Vuông${dimText}`;
  return `Dọc${dimText}`;
}

export function dataUrlToBlob(dataUrl: string): Blob {
  const parts = dataUrl.split(',');
  if (parts.length < 2) {
    throw new Error('Định dạng ảnh không hợp lệ.');
  }
  const mimeMatch = parts[0].match(/data:([^;]+);base64/i);
  const mimeType = mimeMatch ? mimeMatch[1] : 'image/webp';
  const binary = atob(parts[1]);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType });
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Không đọc được tệp ảnh.'));
    reader.readAsDataURL(file);
  });
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Không giải mã được tệp ảnh này.'));
    img.src = src;
  });
}

export async function measureImageDimensions(
  src: string
): Promise<{ width: number; height: number } | null> {
  if (!src.trim()) return null;
  try {
    const img = await loadImageElement(src);
    if (img.naturalWidth > 0 && img.naturalHeight > 0) {
      return { width: img.naturalWidth, height: img.naturalHeight };
    }
    return null;
  } catch {
    return null;
  }
}

export async function processImageFileForNovel(file: File): Promise<ProcessedNovelImage> {
  if (!file.type.startsWith('image/')) {
    throw new Error(`Tệp "${file.name}" không phải định dạng ảnh hợp lệ.`);
  }

  const rawDataUrl = await readFileAsDataUrl(file);
  const img = await loadImageElement(rawDataUrl);
  const origW = img.naturalWidth || 800;
  const origH = img.naturalHeight || 1000;

  const scale = Math.min(1, MAX_IMAGE_EDGE / Math.max(origW, origH));
  const targetW = Math.max(1, Math.round(origW * scale));
  const targetH = Math.max(1, Math.round(origH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return {
      dataUrl: rawDataUrl,
      width: origW,
      height: origH,
      mimeType: file.type || 'image/jpeg',
      sizeBytes: file.size,
    };
  }

  ctx.drawImage(img, 0, 0, targetW, targetH);

  let outUrl = canvas.toDataURL('image/webp', TARGET_QUALITY);
  let outMime = 'image/webp';
  if (!outUrl.startsWith('data:image/webp')) {
    outUrl = canvas.toDataURL('image/jpeg', TARGET_QUALITY);
    outMime = 'image/jpeg';
  }

  const approxBytes = Math.round((outUrl.length * 3) / 4);
  return {
    dataUrl: outUrl,
    width: targetW,
    height: targetH,
    mimeType: outMime,
    sizeBytes: approxBytes,
  };
}

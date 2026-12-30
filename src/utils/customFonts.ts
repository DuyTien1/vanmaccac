import type { CustomFontMeta } from '../types/xianxia';

const DB_NAME = 'vanmaccac_fonts_db';
const STORE_NAME = 'custom_fonts';
const DB_VERSION = 1;

interface StoredFontRecord extends CustomFontMeta {
  data: ArrayBuffer;
}

const loadedFontFaces = new Map<string, FontFace>();

function openFontDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('Trình duyệt không hỗ trợ IndexedDB để lưu font cá nhân.'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Không thể mở kho font.'));
  });
}

async function registerFontFace(record: StoredFontRecord): Promise<void> {
  if (typeof document === 'undefined' || !('fonts' in document)) return;
  if (loadedFontFaces.has(record.id)) return;
  try {
    const face = new FontFace(record.family, record.data);
    await face.load();
    document.fonts.add(face);
    loadedFontFaces.set(record.id, face);
  } catch {
    // Ignore malformed font binary during startup hydration
  }
}

export async function loadAllCustomFonts(): Promise<CustomFontMeta[]> {
  try {
    const db = await openFontDB();
    const records: StoredFontRecord[] = await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () => resolve((req.result as StoredFontRecord[]) || []);
      req.onerror = () => reject(req.error);
    });
    await Promise.all(records.map((rec) => registerFontFace(rec)));
    return records.map(({ data: _data, ...meta }) => meta).sort((a, b) => b.addedAt - a.addedAt);
  } catch {
    return [];
  }
}

export async function saveCustomFontFile(file: File): Promise<CustomFontMeta> {
  const extMatch = file.name.match(/\.(ttf|otf|woff2?|TTF|OTF|WOFF2?)$/);
  if (!extMatch) {
    throw new Error('Vui lòng chọn file font định dạng .ttf, .otf, .woff hoặc .woff2.');
  }
  const buffer = await file.arrayBuffer();
  const baseName = file.name.replace(/\.[^.]+$/, '').trim() || 'Custom Font';
  const id = `cf_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const family = `VMC_Custom_${id}`;

  // Validate font binary by loading FontFace before storing
  const face = new FontFace(family, buffer);
  try {
    await face.load();
    document.fonts.add(face);
    loadedFontFaces.set(id, face);
  } catch {
    throw new Error('Không thể đọc file font này. File có thể bị hỏng hoặc không hợp lệ.');
  }

  const record: StoredFontRecord = {
    id,
    name: baseName,
    family,
    format: extMatch[1].toLowerCase(),
    addedAt: Date.now(),
    data: buffer,
  };

  const db = await openFontDB();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Lưu font thất bại.'));
  });

  const { data: _d, ...meta } = record;
  return meta;
}

export async function removeCustomFont(id: string): Promise<void> {
  const existing = loadedFontFaces.get(id);
  if (existing && typeof document !== 'undefined' && 'fonts' in document) {
    try {
      document.fonts.delete(existing);
    } catch {
      // ignore
    }
    loadedFontFaces.delete(id);
  }
  try {
    const db = await openFontDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // ignore
  }
}

const OPTIONAL_FONT_URLS: Record<string, string> = {
  lora: 'https://fonts.googleapis.com/css2?family=Lora:ital,wght@0,400;0,500;0,600;0,700;1,400&display=swap',
  merriweather: 'https://fonts.googleapis.com/css2?family=Merriweather:ital,wght@0,400;0,700;1,400&display=swap',
  'eb-garamond': 'https://fonts.googleapis.com/css2?family=EB+Garamond:ital,wght@0,400;0,500;0,600;0,700;1,400&display=swap',
  'source-serif': 'https://fonts.googleapis.com/css2?family=Source+Serif+4:ital,opsz,wght@0,8..60,400;0,8..60,500;0,8..60,600;1,8..60,400&display=swap',
  jakarta: 'https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700&display=swap',
};

const injectedBuiltinFonts = new Set<string>();

export function ensureBuiltinFontLoaded(fontId: string): void {
  if (typeof document === 'undefined' || !fontId) return;
  if (injectedBuiltinFonts.has(fontId)) return;
  const href = OPTIONAL_FONT_URLS[fontId];
  if (!href) return;
  injectedBuiltinFonts.add(fontId);
  const existing = document.querySelector(`link[data-vmc-font="${fontId}"]`);
  if (existing) return;
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = href;
  link.setAttribute('data-vmc-font', fontId);
  document.head.appendChild(link);
}


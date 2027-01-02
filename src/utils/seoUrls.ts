import type { Novel } from '../types/xianxia';

export interface ParsedAppRoute {
  kind: 'library' | 'novel' | 'chapter' | 'view';
  view?: 'library' | 'reader' | 'stats' | 'batch' | 'auditor' | 'glossary' | 'settings';
  slug?: string;
  chapterNumber?: number;
  legacyNovelId?: string | null;
  legacyChapterId?: string | null;
}

export function slugifyVietnamese(input: string): string {
  const cleaned = String(input || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/[^a-z0-9\s-]/g, ' ')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  return cleaned || 'truyen';
}

export function getNovelSlug(novel: Pick<Novel, 'id' | 'title' | 'novelSlug'>): string {
  const existing = (novel.novelSlug || '').trim();
  if (existing && /^[a-z0-9-]+$/i.test(existing)) {
    return existing.toLowerCase();
  }
  const base = slugifyVietnamese(novel.title || novel.id);
  return base.slice(0, 80);
}

export function buildNovelPath(novel: Pick<Novel, 'id' | 'title' | 'novelSlug'>): string {
  return `/truyen/${encodeURIComponent(getNovelSlug(novel))}`;
}

export function buildChapterPath(
  novel: Pick<Novel, 'id' | 'title' | 'novelSlug'>,
  chapterNumber: number
): string {
  const safeNum = Number.isFinite(chapterNumber) && chapterNumber > 0 ? chapterNumber : 1;
  return `/truyen/${encodeURIComponent(getNovelSlug(novel))}/chuong-${safeNum}`;
}

export function matchNovelBySlug(novels: Novel[], slugOrId: string): Novel | undefined {
  if (!slugOrId) return undefined;
  const decoded = (() => {
    try {
      return decodeURIComponent(slugOrId).trim().toLowerCase();
    } catch {
      return slugOrId.trim().toLowerCase();
    }
  })();
  if (!decoded) return undefined;
  return (
    novels.find((n) => n.id.toLowerCase() === decoded) ||
    novels.find((n) => (n.novelSlug || '').toLowerCase() === decoded) ||
    novels.find((n) => getNovelSlug(n) === decoded)
  );
}

export function parseAppRoute(pathname: string, search = ''): ParsedAppRoute {
  const path = String(pathname || '/').replace(/\/+$/, '') || '/';

  // Clean chapter URL: /truyen/:slug/chuong-:n
  const chapterMatch = path.match(/^\/truyen\/([^/]+)\/chuong-([0-9]+(?:\.[0-9]+)?)$/i);
  if (chapterMatch) {
    return {
      kind: 'chapter',
      view: 'reader',
      slug: decodeURIComponent(chapterMatch[1]),
      chapterNumber: Number(chapterMatch[2]),
    };
  }

  // Clean novel detail URL: /truyen/:slug
  const novelMatch = path.match(/^\/truyen\/([^/]+)$/i);
  if (novelMatch) {
    return {
      kind: 'novel',
      view: 'library',
      slug: decodeURIComponent(novelMatch[1]),
    };
  }

  // Legacy query string support (?view=...&novel=...&chapter=...)
  try {
    const params = new URLSearchParams(search || '');
    const v = params.get('view');
    const nId = params.get('novel');
    const cId = params.get('chapter');
    if (v || nId || cId) {
      const validViews = new Set([
        'library',
        'reader',
        'stats',
        'batch',
        'auditor',
        'glossary',
        'settings',
      ]);
      const view =
        v && validViews.has(v)
          ? (v as ParsedAppRoute['view'])
          : cId
          ? 'reader'
          : 'library';
      return {
        kind: view === 'reader' ? 'chapter' : nId ? 'novel' : 'view',
        view,
        legacyNovelId: nId,
        legacyChapterId: cId,
      };
    }
  } catch {
    // ignore malformed search string
  }

  return { kind: 'library', view: 'library' };
}

function setMetaTag(attr: 'name' | 'property', key: string, content: string): void {
  if (typeof document === 'undefined') return;
  let el = document.querySelector(`meta[${attr}="${key}"]`) as HTMLMetaElement | null;
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attr, key);
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
}

function setCanonicalLink(href: string): void {
  if (typeof document === 'undefined') return;
  let link = document.querySelector('link[rel="canonical"]') as HTMLLinkElement | null;
  if (!link) {
    link = document.createElement('link');
    link.setAttribute('rel', 'canonical');
    document.head.appendChild(link);
  }
  link.setAttribute('href', href);
}

export interface SeoMetaPayload {
  title: string;
  description: string;
  canonicalPath?: string;
  image?: string;
  type?: 'website' | 'book' | 'article';
}

export const DEFAULT_SEO_TITLE = 'Vân Mặc Các — Đọc, Dịch Tiên Hiệp & Rà Soát Hán Tự';
export const DEFAULT_SEO_DESCRIPTION =
  'Không gian đọc truyện tiên hiệp tối giản, dịch thuật AI đa nguồn, đọc offline và rà soát Hán tự còn sót.';

export function applyPageSeoMeta(payload: SeoMetaPayload): void {
  if (typeof document === 'undefined') return;
  const title = payload.title.trim() || DEFAULT_SEO_TITLE;
  const description = (payload.description || DEFAULT_SEO_DESCRIPTION)
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 180);

  document.title = title;
  setMetaTag('name', 'description', description);
  setMetaTag('property', 'og:title', title);
  setMetaTag('property', 'og:description', description);
  setMetaTag('property', 'og:type', payload.type || 'website');
  setMetaTag('name', 'twitter:title', title);
  setMetaTag('name', 'twitter:description', description);

  if (payload.image && /^https?:\/\//i.test(payload.image)) {
    setMetaTag('property', 'og:image', payload.image);
    setMetaTag('name', 'twitter:image', payload.image);
  }

  try {
    const origin = window.location.origin;
    const path = payload.canonicalPath || window.location.pathname || '/';
    const absUrl = `${origin}${path.startsWith('/') ? path : `/${path}`}`;
    setCanonicalLink(absUrl);
    setMetaTag('property', 'og:url', absUrl);
  } catch {
    // ignore invalid location
  }
}

export function buildAbsoluteAppUrl(path: string): string {
  try {
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    return `${origin}${path.startsWith('/') ? path : `/${path}`}`;
  } catch {
    return path;
  }
}

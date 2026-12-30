import type { Chapter, Novel } from '../types/xianxia';
import { normalizeCjkPunctuation, stripParentheticalHanziNotes } from './hanziScanner';

export type ExportFormat = 'epub' | 'markdown' | 'txt';

export interface ExportOptions {
  format: ExportFormat;
  chapters: Chapter[];
  includeRawFallback: boolean;
  cleanLeftoverBeforeExport: boolean;
  includeBilingualRaw: boolean;
  translatorName?: string;
  preface?: string;
  coverDataUrl?: string;
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function sanitizeFilename(name: string): string {
  return (
    name
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/g, 'd')
      .replace(/Đ/g, 'D')
      .replace(/[^a-zA-Z0-9\s-_]/g, '')
      .trim()
      .replace(/\s+/g, '-')
      .toLowerCase() || 'truyen-tien-hiep'
  );
}

function prepareChapterContent(chapter: Chapter, opts: ExportOptions): {
  body: string;
  isRawFallback: boolean;
} {
  let body = chapter.translatedText.trim();
  let isRawFallback = false;

  if (!body && opts.includeRawFallback) {
    body = chapter.rawText.trim();
    isRawFallback = true;
  }

  if (body && !isRawFallback && opts.cleanLeftoverBeforeExport) {
    body = stripParentheticalHanziNotes(body);
    body = normalizeCjkPunctuation(body);
  }

  return { body, isRawFallback };
}

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function parseDataUrlImage(dataUrl?: string): {
  bytes: Uint8Array;
  mimeType: string;
  ext: string;
} | null {
  if (!dataUrl) return null;
  const match = dataUrl.match(/^data:(image\/(png|jpeg|jpg|webp));base64,([A-Za-z0-9+/=]+)$/i);
  if (!match) return null;
  const mimeRaw = match[1].toLowerCase();
  const mimeType = mimeRaw === 'image/jpg' ? 'image/jpeg' : mimeRaw;
  const ext = mimeType === 'image/png' ? 'png' : mimeType === 'image/webp' ? 'webp' : 'jpg';
  const binary = atob(match[3]);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return { bytes, mimeType, ext };
}

export function exportAsTxt(novel: Novel, opts: ExportOptions): number {
  const blocks: string[] = [];
  blocks.push(`${novel.title.toUpperCase()}${novel.chineseTitle ? ` (${novel.chineseTitle})` : ''}`);
  blocks.push(`Tác giả: ${novel.author}`);
  if (opts.translatorName?.trim()) blocks.push(`Biên dịch / Chuyển ngữ: ${opts.translatorName.trim()}`);
  if (novel.realmTag) blocks.push(`Thể loại: ${novel.realmTag}`);
  if (novel.synopsis) blocks.push(`\nGiới thiệu:\n${novel.synopsis}`);
  if (opts.preface?.trim()) blocks.push(`\nLời tựa / Lời nói đầu:\n${opts.preface.trim()}`);
  blocks.push('\n' + '='.repeat(48) + '\n');

  let exportedCount = 0;
  for (const ch of opts.chapters) {
    const { body } = prepareChapterContent(ch, opts);
    if (!body) continue;

    exportedCount++;
    blocks.push(`${ch.title}`);
    blocks.push('-'.repeat(Math.min(48, Math.max(12, ch.title.length))));
    blocks.push(body);
    if (opts.includeBilingualRaw && ch.rawText.trim()) {
      blocks.push(`\n[Bản gốc tiếng Trung]\n${ch.rawText.trim()}`);
    }
    blocks.push('\n');
  }

  const content = blocks.join('\n');
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  triggerBlobDownload(blob, `${sanitizeFilename(novel.title)}.txt`);
  return exportedCount;
}

export function exportAsMarkdown(novel: Novel, opts: ExportOptions): number {
  const lines: string[] = [];
  lines.push(`# ${novel.title}${novel.chineseTitle ? ` (${novel.chineseTitle})` : ''}`);
  lines.push('');
  lines.push(`- **Tác giả:** ${novel.author}`);
  if (opts.translatorName?.trim()) {
    lines.push(`- **Chuyển ngữ:** ${opts.translatorName.trim()}`);
  }
  if (novel.realmTag) lines.push(`- **Thể loại:** ${novel.realmTag}`);
  lines.push('');
  if (novel.synopsis) {
    lines.push(`> ${novel.synopsis}`);
    lines.push('');
  }
  if (opts.preface?.trim()) {
    lines.push('## Lời Tựa');
    lines.push('');
    lines.push(opts.preface.trim());
    lines.push('');
  }
  lines.push('---');
  lines.push('');

  const readyChapters: Array<{ chapter: Chapter; body: string }> = [];
  for (const ch of opts.chapters) {
    const { body } = prepareChapterContent(ch, opts);
    if (!body) continue;
    readyChapters.push({ chapter: ch, body });
  }

  if (readyChapters.length > 1) {
    lines.push('## Mục Lục');
    lines.push('');
    readyChapters.forEach((item, idx) => {
      lines.push(`${idx + 1}. [${item.chapter.title}](#chuong-${idx + 1})`);
    });
    lines.push('');
    lines.push('---');
    lines.push('');
  }

  readyChapters.forEach(({ chapter, body }, idx) => {
    lines.push(`<a id="chuong-${idx + 1}"></a>`);
    lines.push(`## ${chapter.title}`);
    lines.push('');
    const paragraphs = body
      .split(/\n+/)
      .map((p) => p.trim())
      .filter(Boolean);
    for (const p of paragraphs) {
      lines.push(p);
      lines.push('');
    }
    if (opts.includeBilingualRaw && chapter.rawText.trim()) {
      lines.push('<details>');
      lines.push('<summary>Bản gốc tiếng Trung</summary>');
      lines.push('');
      lines.push(chapter.rawText.trim());
      lines.push('');
      lines.push('</details>');
      lines.push('');
    }
  });

  const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' });
  triggerBlobDownload(blob, `${sanitizeFilename(novel.title)}.md`);
  return readyChapters.length;
}

export async function exportAsEpub(novel: Novel, opts: ExportOptions): Promise<number> {
  const readyChapters: Array<{ chapter: Chapter; body: string }> = [];
  for (const ch of opts.chapters) {
    const { body } = prepareChapterContent(ch, opts);
    if (!body) continue;
    readyChapters.push({ chapter: ch, body });
  }

  const { default: JSZip } = await import('jszip');
  const zip = new JSZip();
  // OCF spec: mimetype MUST be first and MUST be stored uncompressed
  zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });

  zip.file(
    'META-INF/container.xml',
    `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`
  );

  const css = `body {
  font-family: Georgia, "Times New Roman", serif;
  line-height: 1.75;
  margin: 1.2em;
  color: #1c1917;
}
h1, h2 {
  font-weight: 600;
  line-height: 1.3;
  margin-bottom: 0.8em;
}
h1 { font-size: 1.7em; text-align: center; margin-top: 2em; }
h2 { font-size: 1.35em; border-bottom: 1px solid #d6cfc2; padding-bottom: 0.35em; }
p {
  margin: 0 0 0.9em 0;
  text-align: justify;
  text-indent: 1.4em;
}
.meta {
  text-align: center;
  color: #6b655e;
  font-size: 0.92em;
  margin-bottom: 1.1em;
  text-indent: 0;
}
.synopsis {
  font-style: italic;
  color: #44403c;
  margin: 1.5em auto;
  max-width: 34em;
  text-indent: 0;
}
.cover-wrap {
  text-align: center;
  margin: 0;
  padding: 0;
}
.cover-wrap img {
  max-width: 100%;
  max-height: 92vh;
  object-fit: contain;
}
.raw-block {
  margin-top: 2em;
  padding-top: 1em;
  border-top: 1px dashed #d6cfc2;
  color: #57524c;
  font-size: 0.9em;
}
`;

  const oebps = zip.folder('OEBPS');
  if (!oebps) {
    throw new Error('Không thể khởi tạo cấu trúc EPUB.');
  }
  oebps.file('style.css', css);

  const manifestItems: string[] = [
    `<item id="css" href="style.css" media-type="text/css"/>`,
    `<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>`,
    `<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>`,
  ];
  const spineItems: string[] = [];
  const navLinks: string[] = [];
  const ncxPoints: string[] = [];
  let playOrder = 1;

  // Optional custom cover image
  const parsedCover = parseDataUrlImage(opts.coverDataUrl || novel.coverImage);
  if (parsedCover) {
    const coverFilename = `cover.${parsedCover.ext}`;
    oebps.file(coverFilename, parsedCover.bytes);
    manifestItems.push(
      `<item id="cover-image" href="${coverFilename}" media-type="${parsedCover.mimeType}" properties="cover-image"/>`
    );

    const coverXhtml = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="vi" lang="vi">
<head>
  <meta charset="UTF-8"/>
  <title>Ảnh Bìa — ${escapeXml(novel.title)}</title>
  <link rel="stylesheet" type="text/css" href="style.css"/>
</head>
<body class="cover-wrap">
  <img src="${coverFilename}" alt="Bìa sách ${escapeXml(novel.title)}"/>
</body>
</html>`;
    oebps.file('cover.xhtml', coverXhtml);
    manifestItems.push(
      `<item id="coverpage" href="cover.xhtml" media-type="application/xhtml+xml"/>`
    );
    spineItems.push(`<itemref idref="coverpage"/>`);
    navLinks.push(`<li><a href="cover.xhtml">Ảnh Bìa</a></li>`);
    ncxPoints.push(
      `<navPoint id="navPoint-cover" playOrder="${playOrder++}">
      <navLabel><text>Ảnh Bìa</text></navLabel>
      <content src="cover.xhtml"/>
    </navPoint>`
    );
  }

  // Title page
  const translatorTrimmed = opts.translatorName?.trim() || '';
  const titleXhtml = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="vi" lang="vi">
<head>
  <meta charset="UTF-8"/>
  <title>${escapeXml(novel.title)}</title>
  <link rel="stylesheet" type="text/css" href="style.css"/>
</head>
<body>
  <h1>${escapeXml(novel.title)}</h1>
  ${novel.chineseTitle ? `<p class="meta">${escapeXml(novel.chineseTitle)}</p>` : ''}
  <p class="meta">Tác giả: ${escapeXml(novel.author)}${novel.realmTag ? ` · ${escapeXml(novel.realmTag)}` : ''}</p>
  ${translatorTrimmed ? `<p class="meta">Chuyển ngữ: ${escapeXml(translatorTrimmed)}</p>` : ''}
  ${novel.synopsis ? `<p class="synopsis">${escapeXml(novel.synopsis)}</p>` : ''}
</body>
</html>`;
  oebps.file('titlepage.xhtml', titleXhtml);
  manifestItems.push(
    `<item id="titlepage" href="titlepage.xhtml" media-type="application/xhtml+xml"/>`
  );
  spineItems.push(`<itemref idref="titlepage"/>`);
  navLinks.push(`<li><a href="titlepage.xhtml">Trang Bìa</a></li>`);
  ncxPoints.push(
    `<navPoint id="navPoint-0" playOrder="${playOrder++}">
      <navLabel><text>Trang Bìa</text></navLabel>
      <content src="titlepage.xhtml"/>
    </navPoint>`
  );

  // Optional Preface page
  const prefaceTrimmed = opts.preface?.trim() || '';
  if (prefaceTrimmed) {
    const prefaceHtml = prefaceTrimmed
      .split(/\n+/)
      .map((p) => p.trim())
      .filter(Boolean)
      .map((p) => `  <p>${escapeXml(p)}</p>`)
      .join('\n');

    const prefaceXhtml = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="vi" lang="vi">
<head>
  <meta charset="UTF-8"/>
  <title>Lời Giới Thiệu</title>
  <link rel="stylesheet" type="text/css" href="style.css"/>
</head>
<body>
  <h2>Lời Giới Thiệu</h2>
${prefaceHtml}
</body>
</html>`;
    oebps.file('preface.xhtml', prefaceXhtml);
    manifestItems.push(
      `<item id="preface" href="preface.xhtml" media-type="application/xhtml+xml"/>`
    );
    spineItems.push(`<itemref idref="preface"/>`);
    navLinks.push(`<li><a href="preface.xhtml">Lời Giới Thiệu</a></li>`);
    ncxPoints.push(
      `<navPoint id="navPoint-preface" playOrder="${playOrder++}">
      <navLabel><text>Lời Giới Thiệu</text></navLabel>
      <content src="preface.xhtml"/>
    </navPoint>`
    );
  }

  readyChapters.forEach(({ chapter, body }, idx) => {
    const num = String(idx + 1).padStart(4, '0');
    const filename = `chapter_${num}.xhtml`;
    const itemId = `chap_${num}`;

    const paraHtml = body
      .split(/\n+/)
      .map((p) => p.trim())
      .filter(Boolean)
      .map((p) => `  <p>${escapeXml(p)}</p>`)
      .join('\n');

    const rawHtml =
      opts.includeBilingualRaw && chapter.rawText.trim()
        ? `\n  <div class="raw-block">\n${chapter.rawText
            .trim()
            .split(/\n+/)
            .map((p) => p.trim())
            .filter(Boolean)
            .map((p) => `    <p>${escapeXml(p)}</p>`)
            .join('\n')}\n  </div>`
        : '';

    const xhtml = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="vi" lang="vi">
<head>
  <meta charset="UTF-8"/>
  <title>${escapeXml(chapter.title)}</title>
  <link rel="stylesheet" type="text/css" href="style.css"/>
</head>
<body>
  <h2>${escapeXml(chapter.title)}</h2>
${paraHtml}${rawHtml}
</body>
</html>`;

    oebps.file(filename, xhtml);
    manifestItems.push(`<item id="${itemId}" href="${filename}" media-type="application/xhtml+xml"/>`);
    spineItems.push(`<itemref idref="${itemId}"/>`);
    navLinks.push(`<li><a href="${filename}">${escapeXml(chapter.title)}</a></li>`);
    ncxPoints.push(
      `<navPoint id="navPoint-${idx + 1}" playOrder="${playOrder++}">
      <navLabel><text>${escapeXml(chapter.title)}</text></navLabel>
      <content src="${filename}"/>
    </navPoint>`
    );
  });

  const navXhtml = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="vi" lang="vi">
<head>
  <meta charset="UTF-8"/>
  <title>Mục Lục</title>
  <link rel="stylesheet" type="text/css" href="style.css"/>
</head>
<body>
  <nav epub:type="toc" id="toc">
    <h2>Mục Lục</h2>
    <ol>
      ${navLinks.join('\n      ')}
    </ol>
  </nav>
</body>
</html>`;
  oebps.file('nav.xhtml', navXhtml);

  const bookUuid = `urn:uuid:vanmaccac-${sanitizeFilename(novel.id || novel.title)}`;
  const modifiedIso = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');

  const ncxXml = `<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
  <head>
    <meta name="dtb:uid" content="${escapeXml(bookUuid)}"/>
    <meta name="dtb:depth" content="1"/>
    <meta name="dtb:totalPageCount" content="0"/>
    <meta name="dtb:maxPageNumber" content="0"/>
  </head>
  <docTitle><text>${escapeXml(novel.title)}</text></docTitle>
  <navMap>
    ${ncxPoints.join('\n    ')}
  </navMap>
</ncx>`;
  oebps.file('toc.ncx', ncxXml);

  const contentOpf = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="BookId" xml:lang="vi">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/">
    <dc:identifier id="BookId">${escapeXml(bookUuid)}</dc:identifier>
    <dc:title>${escapeXml(novel.title)}</dc:title>
    <dc:creator>${escapeXml(novel.author)}</dc:creator>
    ${
      translatorTrimmed
        ? `<dc:contributor id="trl">${escapeXml(translatorTrimmed)}</dc:contributor>
    <meta refines="#trl" property="role" scheme="marc:relators">trl</meta>`
        : ''
    }
    <dc:language>vi</dc:language>
    ${novel.synopsis ? `<dc:description>${escapeXml(novel.synopsis)}</dc:description>` : ''}
    ${parsedCover ? `<meta name="cover" content="cover-image"/>` : ''}
    <meta property="dcterms:modified">${modifiedIso}</meta>
  </metadata>
  <manifest>
    ${manifestItems.join('\n    ')}
  </manifest>
  <spine toc="ncx">
    ${spineItems.join('\n    ')}
  </spine>
</package>`;
  oebps.file('content.opf', contentOpf);

  const blob = await zip.generateAsync({
    type: 'blob',
    mimeType: 'application/epub+zip',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });

  triggerBlobDownload(blob, `${sanitizeFilename(novel.title)}.epub`);
  return readyChapters.length;
}

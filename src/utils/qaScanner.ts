import type { Chapter, GlossaryEntry } from '../types/xianxia';

export type QAIssueType =
  | 'truncated'
  | 'bloated'
  | 'prompt_leak'
  | 'glossary_drift'
  | 'duplicate_para'
  | 'empty_translation'
  | 'leftover_hanzi'
  | 'stray_brackets';

export interface QAIssue {
  id: string;
  type: QAIssueType;
  severity: 'high' | 'medium';
  chapterId: string;
  chapterNumber: number;
  chapterTitle: string;
  summary: string;
  snippet?: string;
}

export interface QAReportSummary {
  scannedChapters: number;
  issues: QAIssue[];
  countsByType: Record<QAIssueType, number>;
}

const PROMPT_LEAK_PATTERNS: Array<{ re: RegExp; label: string }> = [
  { re: /dưới đây là bản dịch/i, label: 'Câu dẫn AI ("Dưới đây là bản dịch")' },
  { re: /bản dịch (?:hoàn chỉnh|chi tiết|sau khi hiệu đính)/i, label: 'Lời dẫn meta của AI' },
  { re: /chắc chắn rồi[!,.]/i, label: 'Câu mở đầu hội thoại AI' },
  { re: /here is the translation|certainly! here/i, label: 'Câu dẫn AI tiếng Anh' },
  { re: /\[(?:ngữ cảnh liên mạch|nội dung cần dịch|đoạn trước|đoạn sau|đoạn cần sửa)\]/i, label: 'Rò rỉ thẻ prompt nội bộ' },
  { re: /```(?:markdown|text|json)?/i, label: 'Dấu khối code markdown ```' },
  { re: /\*\*(?:lưu ý|ghi chú|chú thích) của (?:ai|dịch giả|biên tập)/i, label: 'Ghi chú thừa của AI' },
];

function splitCleanParagraphs(text: string): string[] {
  return text
    .split(/\n+/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0);
}

/**
 * Pure on-demand QA scanner for a slice of chapters.
 * Never call automatically inside hot render loops; run only when user clicks Scan QA.
 */
export function scanChaptersQA(
  chapters: Chapter[],
  effectiveGlossary: GlossaryEntry[],
  options?: { maxIssues?: number }
): QAReportSummary {
  const maxIssues = options?.maxIssues ?? 250;
  const issues: QAIssue[] = [];
  const countsByType: Record<QAIssueType, number> = {
    truncated: 0,
    bloated: 0,
    prompt_leak: 0,
    glossary_drift: 0,
    duplicate_para: 0,
    empty_translation: 0,
    leftover_hanzi: 0,
    stray_brackets: 0,
  };

  // Pre-filter glossary to meaningful entries with Hanzi >= 2 chars (avoid noisy 1-char hits)
  const checkGlossary = effectiveGlossary
    .filter((g) => g.hanzi.trim().length >= 2 && g.vietnamese.trim().length >= 2)
    .slice(0, 120)
    .map((g) => ({
      hanzi: g.hanzi.trim(),
      vietnamese: g.vietnamese.trim(),
      lowerVi: g.vietnamese.trim().toLowerCase(),
    }));

  const pushIssue = (issue: QAIssue) => {
    countsByType[issue.type] += 1;
    if (issues.length < maxIssues) {
      issues.push(issue);
    }
  };

  for (const ch of chapters) {
    const raw = ch.rawText.trim();
    const trans = ch.translatedText.trim();

    if (raw.length >= 120 && !trans) {
      pushIssue({
        id: `qa-empty-${ch.id}`,
        type: 'empty_translation',
        severity: 'high',
        chapterId: ch.id,
        chapterNumber: ch.number,
        chapterTitle: ch.title,
        summary: 'Chưa có bản dịch dù đã có văn bản gốc.',
      });
      continue;
    }

    if (!trans) continue;

    // 1. Ratio / truncation check when raw exists (Vietnamese is typically ~2.1x–3.6x Chinese char count)
    if (raw.length >= 200) {
      const ratio = trans.length / raw.length;
      const rawParas = splitCleanParagraphs(raw).length;
      const transParas = splitCleanParagraphs(trans).length;
      if (ratio < 1.15 || (rawParas >= 8 && transParas < rawParas * 0.52)) {
        pushIssue({
          id: `qa-trunc-${ch.id}`,
          type: 'truncated',
          severity: 'high',
          chapterId: ch.id,
          chapterNumber: ch.number,
          chapterTitle: ch.title,
          summary: `Nghi thiếu đoạn/cụt bản dịch (tỷ lệ dài ${ratio.toFixed(2)}×, ${transParas}/${rawParas} đoạn).`,
          snippet: trans.slice(Math.max(0, trans.length - 120)),
        });
      } else if (ratio > 5.0) {
        pushIssue({
          id: `qa-bloat-${ch.id}`,
          type: 'bloated',
          severity: 'medium',
          chapterId: ch.id,
          chapterNumber: ch.number,
          chapterTitle: ch.title,
          summary: `Bản dịch dài bất thường (tỷ lệ ${ratio.toFixed(2)}× so với bản gốc) — có thể bị AI lặp đoạn.`,
        });
      }
    }

    // 2. Prompt / meta artifact leaks
    for (const pat of PROMPT_LEAK_PATTERNS) {
      const m = trans.match(pat.re);
      if (m && m.index !== undefined) {
        const start = Math.max(0, m.index - 24);
        const end = Math.min(trans.length, m.index + m[0].length + 48);
        pushIssue({
          id: `qa-leak-${ch.id}-${pat.label.slice(0, 8)}`,
          type: 'prompt_leak',
          severity: 'high',
          chapterId: ch.id,
          chapterNumber: ch.number,
          chapterTitle: ch.title,
          summary: `Nghi rò rỉ: ${pat.label}.`,
          snippet: trans.slice(start, end).replace(/\s+/g, ' '),
        });
        break; // One leak notice per chapter is enough
      }
    }

    // 3. Duplicate paragraph check (identical >= 48 chars)
    const paras = splitCleanParagraphs(trans);
    const seenPara = new Set<string>();
    for (const p of paras) {
      if (p.length < 48) continue;
      if (seenPara.has(p)) {
        pushIssue({
          id: `qa-dup-${ch.id}`,
          type: 'duplicate_para',
          severity: 'medium',
          chapterId: ch.id,
          chapterNumber: ch.number,
          chapterTitle: ch.title,
          summary: 'Phát hiện đoạn văn bị lặp nguyên văn trong chương.',
          snippet: p.slice(0, 110),
        });
        break;
      }
      seenPara.add(p);
    }

    // 4. Glossary consistency drift (when raw has term but translation misses Vietnamese form)
    if (raw.length > 0 && checkGlossary.length > 0) {
      const lowerTrans = trans.toLowerCase();
      const missingTerms: string[] = [];
      for (const g of checkGlossary) {
        if (raw.includes(g.hanzi) && !lowerTrans.includes(g.lowerVi)) {
          missingTerms.push(`${g.hanzi} → ${g.vietnamese}`);
          if (missingTerms.length >= 4) break;
        }
      }
      if (missingTerms.length > 0) {
        pushIssue({
          id: `qa-gloss-${ch.id}`,
          type: 'glossary_drift',
          severity: 'medium',
          chapterId: ch.id,
          chapterNumber: ch.number,
          chapterTitle: ch.title,
          summary: `Có thể dịch lệch từ điển (${missingTerms.length} mục không khớp): ${missingTerms.join(' · ')}.`,
        });
      }
    }

    // 5. Leftover Hanzi characters in Vietnamese translation
    const hanziMatches = trans.match(/[\u4E00-\u9FFF\u3400-\u4DBF]/g);
    if (hanziMatches && hanziMatches.length > 0) {
      const sample = Array.from(new Set(hanziMatches)).slice(0, 8).join('');
      pushIssue({
        id: `qa-hanzi-${ch.id}`,
        type: 'leftover_hanzi',
        severity: hanziMatches.length >= 5 ? 'high' : 'medium',
        chapterId: ch.id,
        chapterNumber: ch.number,
        chapterTitle: ch.title,
        summary: `Còn sót ${hanziMatches.length} Hán tự trong bản dịch (${sample}).`,
      });
    }

    // 6. Stray CJK brackets left untranslated (「」『』【】)
    const bracketMatches = trans.match(/[「」『』【】]/g);
    if (bracketMatches && bracketMatches.length > 0) {
      pushIssue({
        id: `qa-brack-${ch.id}`,
        type: 'stray_brackets',
        severity: 'medium',
        chapterId: ch.id,
        chapterNumber: ch.number,
        chapterTitle: ch.title,
        summary: `Phát hiện ${bracketMatches.length} dấu ngoặc tiếng Trung sót (「」/『』/【】).`,
      });
    }
  }

  return {
    scannedChapters: chapters.length,
    issues,
    countsByType,
  };
}

export const QA_TYPE_LABELS: Record<QAIssueType, string> = {
  truncated: 'Nghi cụt/thiếu đoạn',
  bloated: 'Dài bất thường',
  prompt_leak: 'Rò rỉ lời dẫn AI',
  glossary_drift: 'Lệch từ điển',
  duplicate_para: 'Đoạn lặp',
  empty_translation: 'Chưa dịch',
  leftover_hanzi: 'Sót Hán tự',
  stray_brackets: 'Ngoặc 「」/【】 sót',
};

export function evaluateChapterQA(
  chapter: Chapter,
  effectiveGlossary: GlossaryEntry[]
): {
  qaFlags: string[];
  qaSeverity: 'none' | 'medium' | 'high';
  qaScannedAt: number;
  issues: QAIssue[];
} {
  const report = scanChaptersQA([chapter], effectiveGlossary, { maxIssues: 20 });
  const qaFlags = Array.from(new Set(report.issues.map((i) => i.type)));
  const hasHigh = report.issues.some((i) => i.severity === 'high');
  const qaSeverity: 'none' | 'medium' | 'high' =
    report.issues.length === 0 ? 'none' : hasHigh ? 'high' : 'medium';
  return {
    qaFlags,
    qaSeverity,
    qaScannedAt: Date.now(),
    issues: report.issues,
  };
}

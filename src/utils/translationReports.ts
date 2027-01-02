export type TranslationReportCategory =
  | 'leftover_hanzi'
  | 'mistranslation'
  | 'pronoun'
  | 'typo'
  | 'missing_text';

export interface TranslationReport {
  id: string;
  novelId: string;
  novelTitle: string;
  chapterId: string;
  chapterNumber: number;
  chapterTitle: string;
  paragraphIndex: number;
  excerpt: string;
  note: string;
  category: TranslationReportCategory;
  status: 'open' | 'resolved';
  createdAt: number;
  resolvedAt?: number;
}

const STORAGE_REPORTS_KEY = 'vanmaccac_translation_reports_v1';
const MAX_REPORTS = 200;

export const REPORT_CATEGORY_LABEL: Record<TranslationReportCategory, string> = {
  leftover_hanzi: 'Sót chữ Hán',
  mistranslation: 'Dịch sai nghĩa',
  pronoun: 'Lệch xưng hô',
  typo: 'Lỗi chính tả / dấu câu',
  missing_text: 'Thiếu / lặp đoạn',
};

export function loadTranslationReports(): TranslationReport[] {
  try {
    const raw = localStorage.getItem(STORAGE_REPORTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((r): r is TranslationReport => Boolean(r && typeof r === 'object' && 'id' in r))
      .sort((a, b) => b.createdAt - a.createdAt);
  } catch {
    return [];
  }
}

function saveTranslationReports(list: TranslationReport[]): void {
  try {
    localStorage.setItem(STORAGE_REPORTS_KEY, JSON.stringify(list.slice(0, MAX_REPORTS)));
  } catch {
    // ignore storage errors
  }
}

export function addTranslationReport(
  input: Omit<TranslationReport, 'id' | 'status' | 'createdAt'>
): TranslationReport {
  const report: TranslationReport = {
    ...input,
    id: `rpt-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    excerpt: input.excerpt.trim().slice(0, 260),
    note: input.note.trim().slice(0, 500),
    status: 'open',
    createdAt: Date.now(),
  };
  const next = [report, ...loadTranslationReports()];
  saveTranslationReports(next);
  return report;
}

export function resolveTranslationReport(id: string): TranslationReport[] {
  const next = loadTranslationReports().map((r) =>
    r.id === id ? { ...r, status: 'resolved' as const, resolvedAt: Date.now() } : r
  );
  saveTranslationReports(next);
  return next;
}

export function deleteTranslationReport(id: string): TranslationReport[] {
  const next = loadTranslationReports().filter((r) => r.id !== id);
  saveTranslationReports(next);
  return next;
}

export function countOpenTranslationReports(): number {
  return loadTranslationReports().filter((r) => r.status === 'open').length;
}

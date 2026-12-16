import { z } from 'zod';

/** Top-level groupings. CBSE stands alone; JEE is split into Main and Advanced. */
export const EXAMS = ['CBSE', 'JEE Main', 'JEE Advanced'] as const;
export type Exam = (typeof EXAMS)[number];

export const EXAM_GROUPS: { label: string; exams: Exam[] }[] = [
  { label: 'CBSE', exams: ['CBSE'] },
  { label: 'JEE', exams: ['JEE Main', 'JEE Advanced'] },
];

/** Accepts loose spellings people type into JSON files: "jee adv", "JEE-Advanced", "mains", "cbse" … */
export function normalizeExam(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  const v = value.toLowerCase().replace(/[^a-z]/g, '');
  if (v === 'cbse') return 'CBSE';
  if (/^(jee)?(main|mains)$/.test(v)) return 'JEE Main';
  if (/^(jee)?(adv|advance|advanced|advd)$/.test(v)) return 'JEE Advanced';
  return value;
}

const text = (max: number) => z.string().trim().max(max);

const chapterSchema = z.union([
  text(300).min(1),
  z.object({ title: text(300).min(1) }).transform((c) => c.title),
]);

export const bookInputSchema = z.object({
  exam: z.preprocess(normalizeExam, z.enum(EXAMS, { error: `exam must be one of: ${EXAMS.join(', ')}` })),
  subject: text(100).min(1, 'subject is required'),
  grade: z.preprocess((v) => (v == null ? '' : String(v)), text(40)).default(''),
  volume: z.preprocess((v) => (v == null ? '' : String(v)), text(40)).default(''),
  title: text(200).optional(),
  publisher: text(200).optional().default(''),
  chapters: z.array(chapterSchema).max(500).default([]),
});

export type BookInput = z.input<typeof bookInputSchema>;
export type BookData = z.output<typeof bookInputSchema>;

/** An import file may be `{ "books": [...] }`, a bare array of books, or a single book object. */
export const importSchema = z.union([
  z.object({ books: z.array(z.unknown()) }).transform((o) => o.books),
  z.array(z.unknown()),
  z.object({ subject: z.unknown() }).loose().transform((o) => [o]),
]);

export interface Chapter {
  id: number;
  position: number;
  title: string;
}

export interface Book {
  id: number;
  exam: Exam;
  subject: string;
  grade: string;
  volume: string;
  title: string;
  publisher: string;
  chapters: Chapter[];
  updatedAt: string;
}

export interface SearchHit {
  book: Book;
  matches: Chapter[];
  /** True when the book itself (title/subject) matched but no specific chapter did. */
  bookOnly: boolean;
}

export interface SearchResponse {
  query: string;
  fuzzy: boolean;
  total: number;
  results: SearchHit[];
}

export interface ImportResult {
  created: number;
  updated: number;
  errors: { index: number; message: string }[];
}

export function defaultTitle(b: Pick<BookData, 'subject' | 'exam' | 'grade' | 'volume'>): string {
  return [b.subject, '·', b.exam, b.grade, b.volume && `Vol ${b.volume}`].filter(Boolean).join(' ');
}

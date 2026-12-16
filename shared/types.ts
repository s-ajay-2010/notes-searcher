import { z } from 'zod';
import { EXAMS } from './model.js';

export * from './model.js';

/** Accepts loose spellings people type into JSON files: "jee adv", "JEE-Advanced", "mains", "pyq", "cbse" … */
export function normalizeExam(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  const v = value.toLowerCase().replace(/[^a-z]/g, '');
  if (v === 'cbse') return 'CBSE';
  if (/^(jee)?(main|mains)$/.test(v)) return 'JEE Main';
  if (/^(jee)?(adv|advance|advanced|advd)$/.test(v)) return 'JEE Advanced';
  if (/^(jee)?(pyq|pyqs|previousyear|previousyears|previousyearquestions?)$/.test(v)) return 'JEE PYQs';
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

export type BookData = z.output<typeof bookInputSchema>;

/** An import file may be `{ "books": [...] }`, a bare array of books, or a single book object. */
export const importSchema = z.union([
  z.object({ books: z.array(z.unknown()) }).transform((o) => o.books),
  z.array(z.unknown()),
  z.object({ subject: z.unknown() }).loose().transform((o) => [o]),
]);


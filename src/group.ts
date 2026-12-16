import { EXAM_GROUPS, type Book, type Exam } from '../shared/model';

export interface SubjectGroup {
  subject: string;
  books: Book[];
}
export interface ExamSection {
  exam: Exam;
  subjects: SubjectGroup[];
}
export interface TopGroup {
  label: string;
  sections: ExamSection[];
}

/** CBSE / JEE (Main, Advanced) → subject → books. Books arrive pre-sorted by the server. */
export function groupBooks(books: Book[]): TopGroup[] {
  return EXAM_GROUPS.map((g) => ({
    label: g.label,
    sections: g.exams.map((exam) => {
      const bySubject = new Map<string, Book[]>();
      for (const b of books) if (b.exam === exam) bySubject.set(b.subject, [...(bySubject.get(b.subject) ?? []), b]);
      return {
        exam,
        subjects: [...bySubject].sort(([a], [b]) => a.localeCompare(b)).map(([subject, books]) => ({ subject, books })),
      };
    }),
  }));
}

export const examShort = (e: Exam) => (e === 'JEE Advanced' ? 'Advanced' : e === 'JEE Main' ? 'Main' : e);

export function bookMeta(b: Book): string {
  return [b.exam, b.grade && `Class ${b.grade}`, b.volume && `Vol ${b.volume}`, b.publisher].filter(Boolean).join(' · ');
}

/** Short heading for a book card inside its subject section, e.g. "Volume II". */
export function bookShortTitle(b: Book): string {
  const generated = [b.subject, '·', b.exam, b.grade, b.volume && `Vol ${b.volume}`].filter(Boolean).join(' ');
  if (b.title === generated && b.volume) return `Volume ${b.volume}`;
  return b.title;
}

/** Plain types and constants shared by the browser and the server (no runtime dependencies). */

/** Top-level groupings. CBSE stands alone; JEE is split into Main, Advanced and PYQs (previous-year questions). */
export const EXAMS = ['CBSE', 'JEE Main', 'JEE Advanced', 'JEE PYQs'] as const;
export type Exam = (typeof EXAMS)[number];

export const EXAM_GROUPS: { label: string; exams: Exam[] }[] = [
  { label: 'CBSE', exams: ['CBSE'] },
  { label: 'JEE', exams: ['JEE Main', 'JEE Advanced', 'JEE PYQs'] },
];

/**
 * What an account may do; each level includes the ones before it.
 * pending: nothing yet · viewer: see and search · editor: also add, edit, delete, import · admin: also manage users
 */
export const ROLES = ['pending', 'viewer', 'editor', 'admin'] as const;
export type Role = (typeof ROLES)[number];

/** A user as the admin panel sees them. */
export interface AdminUser {
  id: number;
  username: string;
  name: string;
  email: string;
  role: Role;
  banned: boolean;
  provider: 'password' | 'hackclub';
  hackclubId: string | null;
  createdAt: string;
  lastLoginAt: string | null;
}

/** What a client sends to create/import a book. Chapters may be strings or `{ title }` objects. */
export interface BookInput {
  exam: string;
  subject: string;
  grade?: string | number | null;
  volume?: string | number | null;
  title?: string;
  publisher?: string;
  chapters?: (string | { title: string })[];
}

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

export function defaultTitle(b: { subject: string; exam: string; grade: string; volume: string }): string {
  return [b.subject, '·', b.exam, b.grade, b.volume && `Vol ${b.volume}`].filter(Boolean).join(' ');
}

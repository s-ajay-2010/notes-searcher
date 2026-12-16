import type { Book, Exam } from '../../shared/model';
import { examShort, groupBooks } from '../group';

export interface Filter {
  exam?: Exam;
  subject?: string;
}

export function Sidebar({ books, filter, onChange }: { books: Book[]; filter: Filter; onChange: (f: Filter) => void }) {
  const groups = groupBooks(books);
  const isActive = (f: Filter) => f.exam === filter.exam && f.subject === filter.subject;
  const item = (f: Filter, label: string, count: number, cls = '') => (
    <button
      key={`${f.exam ?? ''}|${f.subject ?? ''}`}
      className={`nav-item ${cls} ${isActive(f) ? 'active' : ''}`}
      onClick={() => onChange(f)}
      aria-current={isActive(f) || undefined}
    >
      <span>{label}</span>
      <span className="count">{count}</span>
    </button>
  );

  return (
    <nav className="sidebar" aria-label="Browse by exam and subject">
      {item({}, 'All books', books.length, 'top')}
      {groups.map((g) => (
        <div className="nav-group" key={g.label}>
          <div className="nav-group-label">{g.label}</div>
          {g.sections.map((s) => {
            const n = s.subjects.reduce((a, x) => a + x.books.length, 0);
            return (
              <div key={s.exam} className="nav-section">
                {/* CBSE has no sub-exams, so its row is the group itself */}
                {item({ exam: s.exam }, g.sections.length > 1 ? examShort(s.exam) : 'All subjects', n, 'exam')}
                {s.subjects.map((sub) => item({ exam: s.exam, subject: sub.subject }, sub.subject, sub.books.length, 'subject'))}
              </div>
            );
          })}
        </div>
      ))}
    </nav>
  );
}

import { useState } from 'react';
import type { Book } from '../../shared/model';
import { bookMeta, bookShortTitle, groupBooks } from '../group';
import type { Filter } from './Sidebar';

interface Props {
  books: Book[];
  filter: Filter;
  canEdit: boolean;
  onEdit: (b: Book) => void;
  onDelete: (b: Book) => void;
  onAdd: () => void;
  onImport: () => void;
}

export function Library({ books, filter, canEdit, onEdit, onDelete, onAdd, onImport }: Props) {
  if (books.length === 0) {
    return (
      <div className="empty">
        <h2>{filter.exam ? `No ${filter.subject ?? ''} books under ${filter.exam} yet` : 'No books yet'}</h2>
        {canEdit && (
          <>
            <p className="muted">Add a book with its chapters, or import a JSON file.</p>
            <div className="row">
              <button className="btn primary" onClick={onAdd}>+ Add book</button>
              <button className="btn" onClick={onImport}>Import JSON</button>
            </div>
          </>
        )}
      </div>
    );
  }
  const chapterCount = books.reduce((n, b) => n + b.chapters.length, 0);
  return (
    <div>
      <p className="summary muted">
        {books.length} book{books.length === 1 ? '' : 's'} · {chapterCount} chapters
      </p>
      {groupBooks(books).map((g) =>
        g.sections
          .filter((s) => s.subjects.length > 0)
          .map((s) => (
            <section key={s.exam} className="exam-section">
              <h2 className="exam-title">
                {g.sections.length > 1 && <span className="exam-group">{g.label}</span>}
                {s.exam}
              </h2>
              {s.subjects.map((sub) => (
                <div key={sub.subject} className="subject-group">
                  <h3 className="subject-title">
                    {sub.subject} <span className="muted small">{sub.books.length} book{sub.books.length === 1 ? '' : 's'}</span>
                  </h3>
                  <div className="book-grid">
                    {sub.books.map((b) => (
                      <BookCard key={b.id} book={b} canEdit={canEdit} onEdit={() => onEdit(b)} onDelete={() => onDelete(b)} />
                    ))}
                  </div>
                </div>
              ))}
            </section>
          )),
      )}
    </div>
  );
}

const PREVIEW = 6;

function BookCard({ book, canEdit, onEdit, onDelete }: { book: Book; canEdit: boolean; onEdit: () => void; onDelete: () => void }) {
  const [open, setOpen] = useState(false);
  const chapters = open ? book.chapters : book.chapters.slice(0, PREVIEW);
  return (
    <article className="card book">
      <header className="book-head">
        <div>
          <h4>{bookShortTitle(book)}</h4>
          <div className="muted small">{bookMeta(book)}</div>
        </div>
        {canEdit && (
          <div className="card-actions">
            <button className="icon-btn" onClick={onEdit} aria-label={`Edit ${book.title}`} title="Edit">✎</button>
            <button className="icon-btn danger" onClick={onDelete} aria-label={`Delete ${book.title}`} title="Delete">🗑</button>
          </div>
        )}
      </header>
      {book.chapters.length === 0 ? (
        <p className="muted small">No chapters listed.</p>
      ) : (
        <ol className="chapters">
          {chapters.map((c) => (
            <li key={c.id}>{c.title}</li>
          ))}
        </ol>
      )}
      {book.chapters.length > PREVIEW && (
        <button className="link small" onClick={() => setOpen(!open)}>
          {open ? 'Show fewer' : `Show all ${book.chapters.length} chapters`}
        </button>
      )}
    </article>
  );
}

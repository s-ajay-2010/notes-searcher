import { useState, type FormEvent } from 'react';
import { EXAMS, type Book, type Exam } from '../../shared/model';
import { api } from '../api';
import { Modal } from './Modal';
import type { Filter } from './Sidebar';

interface Props {
  book?: Book;
  defaults: Filter;
  subjects: string[];
  onClose: () => void;
  onSaved: (b: Book, created: boolean) => void;
}

export function BookForm({ book, defaults, subjects, onClose, onSaved }: Props) {
  const [exam, setExam] = useState<Exam>(book?.exam ?? defaults.exam ?? 'JEE Advanced');
  const [subject, setSubject] = useState(book?.subject ?? defaults.subject ?? '');
  const [grade, setGrade] = useState(book?.grade ?? 'XI');
  const [volume, setVolume] = useState(book?.volume ?? '');
  const [publisher, setPublisher] = useState(book?.publisher ?? '');
  const [title, setTitle] = useState(book?.title ?? '');
  const [chapters, setChapters] = useState(book?.chapters.map((c) => c.title).join('\n') ?? '');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const chapterList = chapters.split('\n').map((s) => s.replace(/^\s*(\d+[.)]|[-•*])\s*/, '').trim()).filter(Boolean);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    // Leave the title empty to get an automatic one like "Physics · JEE Advanced XI Vol II".
    const payload = { exam, subject, grade, volume, publisher, title: title.trim() || undefined, chapters: chapterList };
    try {
      const r = book ? await api.updateBook(book.id, payload) : await api.createBook(payload);
      onSaved(r.book, !book);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <Modal title={book ? 'Edit book' : 'Add a book'} onClose={onClose} wide>
      <form className="form" onSubmit={submit}>
        <div className="grid-2">
          <label>
            Exam
            <select value={exam} onChange={(e) => setExam(e.target.value as Exam)}>
              {EXAMS.map((x) => <option key={x}>{x}</option>)}
            </select>
          </label>
          <label>
            Subject
            <input value={subject} onChange={(e) => setSubject(e.target.value)} list="subjects" required placeholder="Physics" />
            <datalist id="subjects">{subjects.map((s) => <option key={s} value={s} />)}</datalist>
          </label>
          <label>
            Class / grade
            <input value={grade} onChange={(e) => setGrade(e.target.value)} placeholder="XI" />
          </label>
          <label>
            Volume
            <input value={volume} onChange={(e) => setVolume(e.target.value)} placeholder="II" />
          </label>
          <label>
            Publisher
            <input value={publisher} onChange={(e) => setPublisher(e.target.value)} placeholder="Narayana Educational Institutions" />
          </label>
          <label>
            Title <span className="muted small">(optional)</span>
            <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Generated from the fields if empty" />
          </label>
        </div>
        <label>
          Chapters <span className="muted small">one per line, in order · {chapterList.length} so far</span>
          <textarea rows={9} value={chapters} onChange={(e) => setChapters(e.target.value)} placeholder={'Friction\nCircular Motion\nWork Power Energy'} />
        </label>
        {error && <div className="banner error">{error}</div>}
        <footer className="row end">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={busy}>{busy ? 'Saving…' : book ? 'Save changes' : 'Add book'}</button>
        </footer>
      </form>
    </Modal>
  );
}

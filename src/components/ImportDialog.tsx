import { useRef, useState, type DragEvent } from 'react';
import type { Book, ImportResult } from '../../shared/model';
import { api } from '../api';
import { Modal } from './Modal';

const EXAMPLE = {
  books: [
    {
      exam: 'JEE Advanced',
      subject: 'Physics',
      grade: 'XI',
      volume: 'II',
      publisher: 'Narayana Educational Institutions',
      chapters: ['Friction', 'Circular Motion', 'Work Power Energy', 'Collisions', 'System of Particles'],
    },
    { exam: 'CBSE', subject: 'Mathematics', grade: 'XII', title: 'NCERT Mathematics Part I', chapters: ['Relations and Functions', 'Matrices'] },
  ],
};

const BATCH = 400; // books per request, keeps each request well under the server's body limit

type FileStatus =
  | { name: string; state: 'working' }
  | { name: string; state: 'done'; result: ImportResult }
  | { name: string; state: 'failed'; error: string };

export function ImportDialog({ books, onClose, onImported }: { books: Book[]; onClose: () => void; onImported: () => void }) {
  const [files, setFiles] = useState<FileStatus[]>([]);
  const [pasted, setPasted] = useState('');
  const [drag, setDrag] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const update = (i: number, s: FileStatus) => setFiles((f) => f.map((x, j) => (j === i ? s : x)));

  async function importText(name: string, text: string, index: number) {
    try {
      let data: unknown;
      try {
        data = JSON.parse(text);
      } catch (e) {
        throw new Error(`Not valid JSON: ${(e as Error).message}`);
      }
      const list = Array.isArray(data) ? data : data && typeof data === 'object' && 'books' in data ? (data as { books: unknown }).books : [data];
      if (!Array.isArray(list)) throw new Error('"books" must be an array');
      const total: ImportResult = { created: 0, updated: 0, errors: [] };
      for (let start = 0; start < list.length; start += BATCH) {
        const r = await api.import({ books: list.slice(start, start + BATCH) });
        total.created += r.created;
        total.updated += r.updated;
        total.errors.push(...r.errors.map((e) => ({ ...e, index: e.index + start })));
      }
      update(index, { name, state: 'done', result: total });
    } catch (e) {
      update(index, { name, state: 'failed', error: (e as Error).message });
    }
  }

  async function handleFiles(list: FileList | File[]) {
    const arr = [...list];
    if (!arr.length) return;
    const offset = files.length;
    setFiles((f) => [...f, ...arr.map((file) => ({ name: file.name, state: 'working' as const }))]);
    // One at a time so a big batch doesn't hammer the database.
    for (const [i, file] of arr.entries()) await importText(file.name, await file.text(), offset + i);
    onImported();
  }

  async function importPasted() {
    const index = files.length;
    setFiles((f) => [...f, { name: 'Pasted JSON', state: 'working' }]);
    await importText('Pasted JSON', pasted, index);
    setPasted('');
    onImported();
  }

  function download(name: string, data: unknown) {
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: name });
    a.click();
    URL.revokeObjectURL(url);
  }

  function exportAll() {
    download('notes-searcher-books.json', {
      books: books.map(({ exam, subject, grade, volume, title, publisher, chapters }) => ({
        exam, subject, grade, volume, title, publisher, chapters: chapters.map((c) => c.title),
      })),
    });
  }

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDrag(false);
    handleFiles(e.dataTransfer.files);
  };

  return (
    <Modal title="Import books from JSON" onClose={onClose} wide>
      <div
        className={`dropzone ${drag ? 'over' : ''}`}
        onDragOver={(e) => (e.preventDefault(), setDrag(true))}
        onDragLeave={() => setDrag(false)}
        onDrop={onDrop}
        onClick={() => input.current?.click()}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && input.current?.click()}
      >
        <strong>Drop .json files here</strong> or click to choose — as many as you like.
        <input
          ref={input}
          type="file"
          accept=".json,application/json"
          multiple
          hidden
          onChange={(e) => (handleFiles(e.target.files ?? []), (e.target.value = ''))}
        />
      </div>

      {files.length > 0 && (
        <ul className="import-list">
          {files.map((f, i) => (
            <li key={i} className={f.state}>
              <span className="file-name">{f.name}</span>
              {f.state === 'working' && <span className="muted">Importing…</span>}
              {f.state === 'failed' && <span className="err">{f.error}</span>}
              {f.state === 'done' && (
                <span>
                  {f.result.created} added, {f.result.updated} updated
                  {f.result.errors.length > 0 && (
                    <details className="err">
                      <summary>{f.result.errors.length} skipped</summary>
                      <ul>
                        {f.result.errors.slice(0, 50).map((e) => (
                          <li key={e.index}>Book #{e.index + 1}: {e.message}</li>
                        ))}
                      </ul>
                    </details>
                  )}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}

      <details className="paste">
        <summary>…or paste JSON</summary>
        <textarea rows={6} value={pasted} onChange={(e) => setPasted(e.target.value)} placeholder='{"books": [ … ]}' />
        <button className="btn" disabled={!pasted.trim()} onClick={importPasted}>Import pasted JSON</button>
      </details>

      <div className="format">
        <h3>Format</h3>
        <p className="muted small">
          <code>{'{ "books": [...] }'}</code>, a plain array of books, or one book object. Each book needs{' '}
          <code>exam</code> (CBSE, JEE Main, JEE Advanced or JEE PYQs — "jee adv", "mains", "pyq" are understood) and <code>subject</code>;{' '}
          <code>grade</code>, <code>volume</code>, <code>publisher</code>, <code>title</code> and <code>chapters</code> (a list of
          names) are optional. Importing a book that already exists updates its chapters instead of duplicating it.
        </p>
        <pre>{JSON.stringify(EXAMPLE, null, 2)}</pre>
        <div className="row">
          <button className="btn" onClick={() => download('example-books.json', EXAMPLE)}>Download example</button>
          <button className="btn" onClick={exportAll}>Export all {books.length} books</button>
        </div>
      </div>
    </Modal>
  );
}

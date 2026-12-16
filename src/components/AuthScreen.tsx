import { useState, type FormEvent } from 'react';
import { api } from '../api';

export function AuthScreen({ signupOpen, onDone }: { signupOpen: boolean; onDone: () => void }) {
  const [mode, setMode] = useState<'login' | 'register'>(signupOpen ? 'register' : 'login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await (mode === 'login' ? api.login : api.register)(username, password);
      onDone();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth">
      <form className="card auth-card" onSubmit={submit}>
        <div className="brand big">
          <span className="logo" aria-hidden />
          Notes Searcher
        </div>
        <p className="muted">
          {mode === 'register'
            ? 'Create your account. Only the first account can sign up here; after that, sign-up closes.'
            : 'Sign in to search your books and chapters.'}
        </p>
        <label>
          Username
          <input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" required autoFocus />
        </label>
        <label>
          Password
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
            minLength={mode === 'register' ? 8 : undefined}
            required
          />
        </label>
        {error && <div className="banner error">{error}</div>}
        <button className="btn primary block" disabled={busy}>
          {busy ? 'Please wait…' : mode === 'login' ? 'Sign in' : 'Create account'}
        </button>
        {signupOpen && (
          <button type="button" className="link" onClick={() => setMode(mode === 'login' ? 'register' : 'login')}>
            {mode === 'login' ? 'Create an account instead' : 'I already have an account'}
          </button>
        )}
      </form>
    </div>
  );
}

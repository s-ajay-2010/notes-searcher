import { useState, type FormEvent } from 'react';
import { api } from '../api';

const AUTH_ERRORS: Record<string, string> = {
  banned: 'This account has been banned.',
  busy: 'Too many sign-in attempts. Please wait a few minutes.',
  denied: 'Hack Club sign-in was cancelled.',
  expired: 'That sign-in attempt expired. Please try again.',
  failed: "Hack Club sign-in didn't work. Please try again.",
  unavailable: "Hack Club sign-in isn't set up on this server yet.",
};

/** The reason the server sent us back here after a failed Hack Club sign-in, if any. */
function redirectError(): string {
  const code = new URLSearchParams(location.search).get('auth_error');
  return code === null ? '' : (Object.hasOwn(AUTH_ERRORS, code) ? AUTH_ERRORS[code]! : AUTH_ERRORS.failed!);
}

export function AuthScreen({ signupOpen, hackclub, onDone }: { signupOpen: boolean; hackclub: boolean; onDone: () => void }) {
  const [mode, setMode] = useState<'login' | 'register'>(signupOpen ? 'register' : 'login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState(redirectError);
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
            ? "Create the owner's account. It becomes the admin, and password sign-up then closes."
            : 'Sign in to search your books and chapters.'}
        </p>
        {hackclub && (
          <>
            <a className="btn hackclub block" href="/api/auth/hackclub">Sign in with Hack Club</a>
            <div className="or muted small">or use a password</div>
          </>
        )}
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

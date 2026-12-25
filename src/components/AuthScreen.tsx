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

export function AuthScreen({ hackclub }: { hackclub: boolean }) {
  const error = redirectError() || (hackclub ? '' : AUTH_ERRORS.unavailable);
  return (
    <div className="auth">
      <div className="card auth-card">
        <div className="brand big">
          <span className="logo" aria-hidden />
          Notes Searcher
        </div>
        <p className="muted">Sign in to search your books and chapters.</p>
        {error && <div className="banner error">{error}</div>}
        {hackclub && <a className="btn hackclub block" href="/api/auth/hackclub">Sign in with Hack Club</a>}
      </div>
    </div>
  );
}

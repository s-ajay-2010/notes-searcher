import { useCallback, useEffect, useState } from 'react';
import { ROLES, type AdminUser, type Role } from '../../shared/model';
import { api } from '../api';

const ROLE_INFO: Record<Role, { label: string; can: string }> = {
  pending: { label: 'No access', can: 'can sign in but sees nothing' },
  viewer: { label: 'Viewer', can: 'can see and search books' },
  editor: { label: 'Editor', can: 'can also add, edit, delete and import books' },
  admin: { label: 'Admin', can: 'can also manage users here' },
};

/** The database stores UTC as "YYYY-MM-DD HH:MM:SS". */
const day = (s: string | null) => (s ? new Date(s.replace(' ', 'T') + 'Z').toLocaleDateString() : 'never');

export function AdminPanel({ myId, onNotice }: { myId: number; onNotice: (message: string) => void }) {
  const [users, setUsers] = useState<AdminUser[] | null>(null);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState<number | null>(null);

  const load = useCallback(() => {
    api.users().then((r) => (setUsers(r.users), setError('')), (e) => setError(e.message));
  }, []);
  useEffect(load, [load]);

  async function change(u: AdminUser, patch: { role?: Role; banned?: boolean }) {
    // Display names are chosen by their owner, so the question also shows something that can't be imitated.
    const who = `${u.name} (${u.email || u.hackclubId || u.username})`;
    if (patch.role === 'admin' && !confirm(`Make ${who} an admin? They will be able to manage every user, including you.`)) return;
    if (patch.banned && !confirm(`Ban ${who}? They lose all access immediately and can't sign in again until unbanned.`)) return;
    setBusyId(u.id);
    try {
      const { user } = await api.changeUser(u.id, patch);
      setUsers((list) => list!.map((x) => (x.id === user.id ? user : x)));
      onNotice(patch.banned === undefined ? `${user.name} is now: ${ROLE_INFO[user.role].label}` : `${user.name} is ${user.banned ? 'banned' : 'unbanned'}`);
    } catch (e) {
      onNotice((e as Error).message);
      load();
    } finally {
      setBusyId(null);
    }
  }

  if (error) return <div className="banner error">{error}</div>;
  if (!users) return <p className="muted">Loading users…</p>;
  const waiting = users.filter((u) => u.role === 'pending' && !u.banned).length;

  return (
    <section>
      <h2 className="exam-title">Users</h2>
      <p className="summary muted">
        {users.length} account{users.length === 1 ? '' : 's'}
        {waiting > 0 && <span className="pill">{waiting} waiting for approval</span>}
      </p>
      <ul className="user-list">
        {users.map((u) => {
          const locked = u.id === myId || busyId !== null;
          return (
            <li key={u.id} className={`card user-row ${u.banned ? 'banned' : ''}`}>
              <div className="user-info">
                <strong>{u.name}</strong>
                {u.id === myId && <span className="tag">You</span>}
                {u.banned && <span className="tag danger">Banned</span>}
                <div className="muted small">
                  {u.provider === 'hackclub' ? `Hack Club · ${u.email || 'no email shared'} · ${u.hackclubId}` : 'Password account'}
                </div>
                <div className="muted small">Joined {day(u.createdAt)} · last sign-in {day(u.lastLoginAt)}</div>
              </div>
              <div className="user-controls">
                <select
                  aria-label={`Access for ${u.name}`}
                  value={u.role}
                  disabled={locked || u.banned}
                  onChange={(e) => change(u, { role: e.target.value as Role })}
                >
                  {ROLES.map((r) => <option key={r} value={r}>{ROLE_INFO[r].label}</option>)}
                </select>
                {u.id !== myId && (
                  <button className={`btn ${u.banned ? '' : 'danger'}`} disabled={locked} onClick={() => change(u, { banned: !u.banned })}>
                    {u.banned ? 'Unban' : 'Ban'}
                  </button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      <dl className="role-key muted small">
        {ROLES.map((r) => <div key={r}><dt>{ROLE_INFO[r].label}</dt><dd>{ROLE_INFO[r].can}</dd></div>)}
      </dl>
    </section>
  );
}

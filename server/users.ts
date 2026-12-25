import type { Client, Row } from '@libsql/client';
import { ROLES, type AdminUser, type Role } from '../shared/model.js';
import type { HackClubIdentity } from './hackclub.js';

export const hasRole = (role: Role, min: Role) => ROLES.indexOf(role) >= ROLES.indexOf(min);

/** Anything unexpected in the column counts as no access. */
export const toRole = (v: unknown): Role => ROLES.find((r) => r === v) ?? 'pending';

const COLUMNS = `id, username, display_name, email, role, banned_at, hackclub_id, created_at, last_login_at`;

function rowToUser(r: Row): AdminUser {
  return {
    id: Number(r.id),
    username: String(r.username),
    name: String(r.display_name || r.username),
    email: String(r.email ?? ''),
    role: toRole(r.role),
    banned: r.banned_at !== null,
    hackclubId: String(r.hackclub_id ?? ''),
    createdAt: String(r.created_at),
    lastLoginAt: r.last_login_at === null ? null : String(r.last_login_at),
  };
}

export async function listUsers(db: Client): Promise<AdminUser[]> {
  // People waiting for approval first, banned last. Accounts from when the site had passwords can't be used any more.
  const rs = await db.execute(
    `SELECT ${COLUMNS} FROM users WHERE hackclub_id IS NOT NULL ORDER BY banned_at IS NOT NULL, role <> 'pending', created_at DESC, id DESC`,
  );
  return rs.rows.map(rowToUser);
}

export async function findUser(db: Client, id: number): Promise<AdminUser | null> {
  const rs = await db.execute({ sql: `SELECT ${COLUMNS} FROM users WHERE id = ?`, args: [id] });
  return rs.rows[0] ? rowToUser(rs.rows[0]) : null;
}

/**
 * Finds or creates the account for a Hack Club identity, matched only on its permanent id (never on email,
 * which could hand someone else's account over). New accounts start as `pending`: no access until approved.
 * The id is hex-encoded in the username because usernames ignore letter case and ids may not.
 */
export async function upsertHackClubUser(db: Client, who: HackClubIdentity): Promise<AdminUser> {
  const rs = await db.execute({
    sql: `INSERT INTO users (username, password_hash, display_name, email, role, hackclub_id, last_login_at)
          VALUES (?, '', ?, ?, 'pending', ?, CURRENT_TIMESTAMP)
          ON CONFLICT(hackclub_id) DO UPDATE SET
            display_name = excluded.display_name, email = excluded.email, last_login_at = CURRENT_TIMESTAMP
          RETURNING ${COLUMNS}`,
    args: [`hc:${Buffer.from(who.sub).toString('hex')}`, who.name, who.email, who.sub],
  });
  const user = rowToUser(rs.rows[0]!);
  return (await claimAdmin(db, user)) ? { ...user, role: 'admin' } : user;
}

/**
 * How the site gets its first admin: whoever signs in with the address in ADMIN_EMAIL, which only the site's
 * owner can set. It works only while there is no active admin, so it can't undo a later decision by one.
 */
async function claimAdmin(db: Client, user: AdminUser): Promise<boolean> {
  const owner = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  if (!owner || user.email.toLowerCase() !== owner || user.banned || user.role === 'admin') return false;
  const rs = await db.execute({
    sql: `UPDATE users SET role = 'admin' WHERE id = ? AND NOT EXISTS (
            SELECT 1 FROM users WHERE role = 'admin' AND banned_at IS NULL AND hackclub_id IS NOT NULL)`,
    args: [user.id],
  });
  return rs.rowsAffected === 1;
}

/**
 * Changes someone's role or ban. Both rules live in the statement itself, so they hold even when two admins
 * act at the same moment: the actor must still be an active admin, and nobody can change their own account.
 * Together they guarantee at least one active admin always remains.
 */
export async function changeUser(db: Client, actorId: number, id: number, change: { role?: Role; banned?: boolean }): Promise<boolean> {
  const rs = await db.execute({
    sql: `UPDATE users SET
            role = coalesce(?, role),
            banned_at = CASE ? WHEN 1 THEN coalesce(banned_at, CURRENT_TIMESTAMP) WHEN 0 THEN NULL ELSE banned_at END
          WHERE id = ? AND id <> ? AND hackclub_id IS NOT NULL
            AND EXISTS (SELECT 1 FROM users a WHERE a.id = ? AND a.role = 'admin' AND a.banned_at IS NULL AND a.hackclub_id IS NOT NULL)`,
    args: [change.role ?? null, change.banned === undefined ? null : Number(change.banned), id, actorId, actorId],
  });
  // A banned user is refused by the ban itself; this keeps old sessions from coming back when it is lifted.
  await db.execute({ sql: `DELETE FROM sessions WHERE user_id = ? AND EXISTS (SELECT 1 FROM users WHERE id = ? AND banned_at IS NOT NULL)`, args: [id, id] });
  return rs.rowsAffected === 1;
}

import { randomBytes, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';

/**
 * "Sign in with Hack Club" (OpenID Connect, authorization-code flow). Docs: https://auth.hackclub.com/docs
 *
 * `state` ties the callback to the browser that started it. `nonce` ties the returned ID token to that same
 * attempt, so a code stolen from or planted by someone else is refused. (Hack Club Auth has no PKCE support.)
 */
const DEFAULT_ISSUER = 'https://auth.hackclub.com';
const SCOPES = 'openid profile email';

export function hackclubConfig() {
  const clientId = process.env.HACKCLUB_CLIENT_ID;
  const clientSecret = process.env.HACKCLUB_CLIENT_SECRET;
  if (!clientId || !clientSecret) return null;
  // Only overridden by local tests, which run a stand-in server.
  return { clientId, clientSecret, issuer: process.env.HACKCLUB_ISSUER ?? DEFAULT_ISSUER };
}
type Config = NonNullable<ReturnType<typeof hackclubConfig>>;

export interface HackClubIdentity {
  /** Hack Club's permanent public id, e.g. `ident!abc123`. The only thing accounts are matched on. */
  sub: string;
  name: string;
  email: string;
}

export const newFlow = () => ({ state: randomBytes(24).toString('base64url'), nonce: randomBytes(24).toString('base64url') });

export function authorizeUrl(cfg: Config, redirectUri: string, flow: { state: string; nonce: string }): string {
  const url = new URL('/oauth/authorize', cfg.issuer);
  url.search = new URLSearchParams({
    client_id: cfg.clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: SCOPES,
    state: flow.state,
    nonce: flow.nonce,
  }).toString();
  return url.href;
}

export function sameSecret(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

const claimsSchema = z.object({
  iss: z.string(),
  aud: z.union([z.string(), z.array(z.string())]),
  exp: z.number(),
  nonce: z.string(),
  sub: z.string().min(1).max(200),
  name: z.string().nullish(),
  email: z.string().nullish(),
  email_verified: z.boolean().nullish(),
});

/**
 * Trades the code for an ID token and returns who signed in. The token comes straight from Hack Club over
 * TLS in reply to our authenticated request, which OpenID Connect (Core 3.1.3.7) accepts in place of a
 * signature check; its issuer, audience, expiry and nonce are still verified.
 */
export async function exchangeCode(cfg: Config, redirectUri: string, code: string, nonce: string): Promise<HackClubIdentity> {
  const res = await fetch(new URL('/oauth/token', cfg.issuer), {
    method: 'POST',
    redirect: 'error', // never forward the client secret elsewhere
    signal: AbortSignal.timeout(10_000),
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
      redirect_uri: redirectUri,
      code,
    }),
  });
  if (!res.ok) throw new Error(`Hack Club token endpoint answered ${res.status}`);
  const { id_token } = z.object({ id_token: z.string() }).parse(await res.json());
  const claims = claimsSchema.parse(JSON.parse(Buffer.from(id_token.split('.')[1] ?? '', 'base64url').toString()));

  const audience = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (claims.iss !== cfg.issuer) throw new Error('ID token has the wrong issuer');
  if (audience.length !== 1 || audience[0] !== cfg.clientId) throw new Error('ID token is for another app');
  if (claims.exp < Date.now() / 1000 - 30) throw new Error('ID token has expired');
  if (!sameSecret(claims.nonce, nonce)) throw new Error('ID token nonce does not match');

  const email = (claims.email_verified ? claims.email : null)?.trim().slice(0, 320) ?? '';
  return { sub: claims.sub, email, name: claims.name?.trim().slice(0, 100) || email || claims.sub };
}

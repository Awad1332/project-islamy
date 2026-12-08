import { cookies } from 'next/headers';
import { SignJWT, jwtVerify } from 'jose';
import bcrypt from 'bcryptjs';
import { prisma } from './db';
import { env } from './env';
import { HttpError } from './http';

export const SESSION_COOKIE = 'sr_session';
const TTL_DAYS = 7;
export interface SessionUser { id: string; email: string; name: string; role: 'OWNER' | 'STAFF' }

const key = () => new TextEncoder().encode(env().SESSION_SECRET);

export async function createSession(u: SessionUser) {
  const token = await new SignJWT({ email: u.email, name: u.name, role: u.role })
    .setProtectedHeader({ alg: 'HS256' }).setSubject(u.id).setIssuedAt().setExpirationTime(`${TTL_DAYS}d`).sign(key());
  (await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true, sameSite: 'lax', path: '/', maxAge: TTL_DAYS * 86400,
    secure: env().COOKIE_SECURE ? env().COOKIE_SECURE === 'true' : env().NODE_ENV === 'production',
  });
}
export async function clearSession() {
  (await cookies()).delete(SESSION_COOKIE);
}

export async function verifyToken(token: string | undefined): Promise<SessionUser | null> {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, key());
    return { id: String(payload.sub), email: String(payload.email), name: String(payload.name), role: payload.role === 'OWNER' ? 'OWNER' : 'STAFF' };
  } catch {
    return null;
  }
}

/** Current user from the session cookie; re-checks the account is still active. */
export async function requireUser(role?: 'OWNER'): Promise<SessionUser> {
  const s = await verifyToken((await cookies()).get(SESSION_COOKIE)?.value);
  if (!s) throw new HttpError(401, 'UNAUTHENTICATED', 'Please log in');
  const u = await prisma.user.findUnique({ where: { id: s.id } });
  if (!u || !u.isActive) throw new HttpError(401, 'UNAUTHENTICATED', 'Account disabled');
  const user: SessionUser = { id: u.id, email: u.email, name: u.name, role: u.role };
  if (role === 'OWNER' && user.role !== 'OWNER') throw new HttpError(403, 'OWNER_ONLY', 'Only the store owner can do this');
  return user;
}

export const hashPassword = (p: string) => bcrypt.hash(p, 12);
export const checkPassword = (p: string, h: string) => bcrypt.compare(p, h);

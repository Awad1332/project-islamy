import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { env } from './env';

/** AES-256-GCM: iv.tag.ciphertext (base64url). */
export function encrypt(plain: string): string {
  const key = Buffer.from(env().ENCRYPTION_KEY, 'hex');
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), enc].map((b) => b.toString('base64url')).join('.');
}
export function decrypt(blob: string | null | undefined): string | null {
  if (!blob) return null;
  const [iv, tag, data] = blob.split('.').map((p) => Buffer.from(p, 'base64url'));
  const d = createDecipheriv('aes-256-gcm', Buffer.from(env().ENCRYPTION_KEY, 'hex'), iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(data), d.final()]).toString('utf8');
}
export function mask(v: string | null | undefined) {
  if (!v) return null;
  return v.length <= 8 ? '••••' : `${v.slice(0, 4)}••••${v.slice(-4)}`;
}

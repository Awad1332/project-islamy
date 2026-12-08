import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  DATABASE_URL: z.string().min(1),
  /** Public URL of this app (used in the tracking snippet and webhook URL). */
  APP_URL: z.string().url().default('http://localhost:3000'),
  SESSION_SECRET: z.string().min(32, 'SESSION_SECRET must be at least 32 characters'),
  ENCRYPTION_KEY: z.string().regex(/^[0-9a-f]{64}$/i, 'ENCRYPTION_KEY must be 64 hex characters (openssl rand -hex 32)'),
  COOKIE_SECURE: z.enum(['true', 'false']).optional(),
  /** Optional: required to create the first (owner) account, so nobody else can claim a fresh install. */
  SETUP_TOKEN: z.string().min(8).optional(),
});
export type Env = z.infer<typeof schema>;

let cached: Env | null = null;
export function env(): Env {
  if (!cached) {
    const r = schema.safeParse(process.env);
    if (!r.success) throw new Error(`Invalid configuration:\n${r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('\n')}`);
    cached = r.data;
  }
  return cached;
}
export const appUrl = () => env().APP_URL.replace(/\/$/, '');

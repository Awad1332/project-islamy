import { randomBytes } from 'node:crypto';
import type { Settings } from '@prisma/client';
import { prisma } from './db';
import { decrypt, encrypt } from './crypto';
import { SALLA_API } from './salla';

export const newPublicKey = () => `pk_${randomBytes(12).toString('hex')}`;

export async function getSettings(): Promise<Settings> {
  const s = await prisma.settings.findUnique({ where: { id: 1 } });
  if (s) return s;
  return prisma.settings.upsert({ where: { id: 1 }, update: {}, create: { id: 1, publicKey: newPublicKey() } });
}

const TIMEOUT = 15_000;

/** Calls Salla's store info endpoint with the token; records the connection result. */
export async function verifySalla(): Promise<{ ok: boolean; detail?: string }> {
  const token = await sallaAccessToken();
  if (!token) return { ok: false, detail: 'NO_TOKEN' };
  try {
    const res = await fetch(`${SALLA_API}/store/info`, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' }, signal: AbortSignal.timeout(TIMEOUT) });
    if (!res.ok) {
      await prisma.settings.update({ where: { id: 1 }, data: { sallaVerifiedAt: null, sallaError: `HTTP ${res.status}` } });
      return { ok: false, detail: `HTTP ${res.status}` };
    }
    const d = ((await res.json()) as { data?: Record<string, unknown> }).data ?? {};
    await prisma.settings.update({
      where: { id: 1 },
      data: {
        sallaVerifiedAt: new Date(), sallaError: null,
        sallaStoreName: d.name ? String(d.name).slice(0, 150) : null,
        sallaStoreUrl: d.domain ? String(d.domain).slice(0, 200) : d.url ? String(d.url).slice(0, 200) : null,
        sallaMerchantId: d.id != null ? String(d.id) : null,
      },
    });
    return { ok: true };
  } catch (e) {
    const msg = (e as Error).message.slice(0, 200);
    await prisma.settings.update({ where: { id: 1 }, data: { sallaVerifiedAt: null, sallaError: msg } });
    return { ok: false, detail: msg };
  }
}

/**
 * Current Salla access token. If it expires within a day and the app's client id/secret are saved,
 * it is refreshed first (Salla OAuth: POST accounts.salla.sa/oauth2/token, grant_type=refresh_token).
 */
export async function sallaAccessToken(): Promise<string | null> {
  const s = await getSettings();
  const token = decrypt(s.sallaTokenEnc);
  if (!token) return null;
  const soon = s.sallaTokenExpiresAt && s.sallaTokenExpiresAt.getTime() - Date.now() < 86_400_000;
  const refresh = decrypt(s.sallaRefreshEnc);
  const secret = decrypt(s.sallaClientSecretEnc);
  if (!soon || !refresh || !s.sallaClientId || !secret) return token;
  try {
    const res = await fetch('https://accounts.salla.sa/oauth2/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refresh, client_id: s.sallaClientId, client_secret: secret }),
      signal: AbortSignal.timeout(TIMEOUT),
    });
    if (!res.ok) throw new Error(`refresh HTTP ${res.status}`);
    const j = (await res.json()) as { access_token?: string; refresh_token?: string; expires_in?: number };
    if (!j.access_token) throw new Error('refresh returned no token');
    await saveSallaToken({ accessToken: j.access_token, refreshToken: j.refresh_token ?? refresh, expiresAt: j.expires_in ? new Date(Date.now() + j.expires_in * 1000) : null });
    return j.access_token;
  } catch (e) {
    await prisma.settings.update({ where: { id: 1 }, data: { sallaError: (e as Error).message.slice(0, 200) } });
    return token;
  }
}

export async function saveSallaToken(t: { accessToken: string; refreshToken?: string | null; expiresAt?: Date | null }) {
  await getSettings();
  await prisma.settings.update({
    where: { id: 1 },
    data: {
      sallaTokenEnc: encrypt(t.accessToken),
      ...(t.refreshToken ? { sallaRefreshEnc: encrypt(t.refreshToken) } : {}),
      sallaTokenExpiresAt: t.expiresAt ?? null,
      sallaVerifiedAt: null,
    },
  });
}

export async function webhookSecret(): Promise<string | null> {
  return decrypt((await getSettings()).sallaWebhookSecretEnc);
}

// ───────── WhatsApp Business (Cloud API) ─────────

export async function verifyWhatsApp(): Promise<{ ok: boolean; detail?: string }> {
  const s = await getSettings();
  const token = decrypt(s.waTokenEnc);
  if (!token || !s.waPhoneNumberId) return { ok: false, detail: 'NOT_CONFIGURED' };
  try {
    const res = await fetch(`https://graph.facebook.com/v21.0/${encodeURIComponent(s.waPhoneNumberId)}?fields=id,display_phone_number`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(TIMEOUT) });
    const ok = res.ok;
    await prisma.settings.update({ where: { id: 1 }, data: ok ? { waVerifiedAt: new Date(), waError: null } : { waVerifiedAt: null, waError: `HTTP ${res.status}` } });
    return ok ? { ok } : { ok, detail: `HTTP ${res.status}` };
  } catch (e) {
    await prisma.settings.update({ where: { id: 1 }, data: { waVerifiedAt: null, waError: (e as Error).message.slice(0, 200) } });
    return { ok: false, detail: (e as Error).message };
  }
}

/** Sends a WhatsApp text through the verified Cloud API number. */
export async function sendWhatsApp(to: string, text: string): Promise<{ status: 'SENT' | 'FAILED' | 'NOT_SENT'; error?: string }> {
  const s = await getSettings();
  const token = decrypt(s.waTokenEnc);
  if (!token || !s.waPhoneNumberId || !s.waVerifiedAt) return { status: 'NOT_SENT', error: 'WHATSAPP_NOT_CONNECTED' };
  try {
    const res = await fetch(`https://graph.facebook.com/v21.0/${encodeURIComponent(s.waPhoneNumberId)}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ messaging_product: 'whatsapp', to: to.replace(/^\+/, ''), type: 'text', text: { body: text } }),
      signal: AbortSignal.timeout(TIMEOUT),
    });
    const j = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
    return res.ok ? { status: 'SENT' } : { status: 'FAILED', error: j.error?.message?.slice(0, 300) ?? `HTTP ${res.status}` };
  } catch (e) {
    return { status: 'FAILED', error: (e as Error).message.slice(0, 300) };
  }
}

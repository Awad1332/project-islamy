import { z } from 'zod';
import { prisma } from '@/lib/db';
import { requireUser } from '@/lib/auth';
import { encrypt, decrypt, mask } from '@/lib/crypto';
import { appUrl } from '@/lib/env';
import { body, json, route } from '@/lib/http';
import { getSettings, verifySalla, verifyWhatsApp } from '@/lib/settings';
import { EVENT_RETENTION_DAYS } from '@/lib/service';

export const dynamic = 'force-dynamic';

async function view() {
  const s = await getSettings();
  const [events24h, lastWebhook] = await Promise.all([
    prisma.visitorEvent.count({ where: { at: { gte: new Date(Date.now() - 86_400_000) } } }),
    prisma.webhookLog.findFirst({ orderBy: { createdAt: 'desc' } }),
  ]);
  const base = appUrl();
  return {
    storeName: s.storeName, messageAudience: s.messageAudience,
    tracking: {
      publicKey: s.publicKey, enabled: s.trackingEnabled, allowedOrigins: s.allowedOrigins,
      snippet: `<script async src="${base}/t/${s.publicKey}.js"></script>`,
      installed: Boolean(s.lastEventAt), lastEventAt: s.lastEventAt, lastOrigin: s.lastOrigin, events24h, retentionDays: EVENT_RETENTION_DAYS,
    },
    salla: {
      connected: Boolean(s.sallaVerifiedAt), verifiedAt: s.sallaVerifiedAt, error: s.sallaError,
      storeName: s.sallaStoreName, storeUrl: s.sallaStoreUrl, merchantId: s.sallaMerchantId,
      token: mask(decrypt(s.sallaTokenEnc)), tokenExpiresAt: s.sallaTokenExpiresAt, hasRefreshToken: Boolean(s.sallaRefreshEnc),
      clientId: s.sallaClientId, clientSecret: mask(decrypt(s.sallaClientSecretEnc)), webhookSecret: mask(decrypt(s.sallaWebhookSecretEnc)),
      webhookUrl: `${base}/api/webhooks/salla`, lastSyncAt: s.lastSyncAt, lastSyncError: s.lastSyncError,
      lastWebhook: lastWebhook ? { event: lastWebhook.event, ok: lastWebhook.ok, detail: lastWebhook.detail, at: lastWebhook.createdAt } : null,
    },
    whatsapp: { connected: Boolean(s.waVerifiedAt), phoneNumberId: s.waPhoneNumberId, token: mask(decrypt(s.waTokenEnc)), error: s.waError },
  };
}

export const GET = route(async () => {
  await requireUser();
  return json(await view());
});

const opt = z.string().trim().max(4000).optional();
const schema = z.object({
  storeName: z.string().trim().min(1).max(100).optional(),
  messageAudience: z.enum(['f', 'm']).optional(),
  trackingEnabled: z.boolean().optional(),
  allowedOrigins: z.array(z.string().url().max(200)).max(10).optional(),
  sallaAccessToken: opt, sallaRefreshToken: opt, sallaClientId: z.string().trim().max(200).optional(), sallaClientSecret: opt, sallaWebhookSecret: opt,
  waToken: opt, waPhoneNumberId: z.string().trim().max(50).optional(),
});

/** Owner only. Empty secret fields keep the stored value; any token change re-verifies live. */
export const PUT = route(async (req: Request) => {
  await requireUser('OWNER');
  const b = await body(req, schema);
  await getSettings();
  await prisma.settings.update({
    where: { id: 1 },
    data: {
      ...(b.storeName ? { storeName: b.storeName } : {}),
      ...(b.messageAudience ? { messageAudience: b.messageAudience } : {}),
      ...(b.trackingEnabled !== undefined ? { trackingEnabled: b.trackingEnabled } : {}),
      ...(b.allowedOrigins ? { allowedOrigins: b.allowedOrigins.map((o) => new URL(o).origin) } : {}),
      ...(b.sallaAccessToken ? { sallaTokenEnc: encrypt(b.sallaAccessToken), sallaVerifiedAt: null, sallaTokenExpiresAt: null } : {}),
      ...(b.sallaRefreshToken ? { sallaRefreshEnc: encrypt(b.sallaRefreshToken) } : {}),
      ...(b.sallaClientId !== undefined ? { sallaClientId: b.sallaClientId || null } : {}),
      ...(b.sallaClientSecret ? { sallaClientSecretEnc: encrypt(b.sallaClientSecret) } : {}),
      ...(b.sallaWebhookSecret ? { sallaWebhookSecretEnc: encrypt(b.sallaWebhookSecret) } : {}),
      ...(b.waToken ? { waTokenEnc: encrypt(b.waToken), waVerifiedAt: null } : {}),
      ...(b.waPhoneNumberId !== undefined ? { waPhoneNumberId: b.waPhoneNumberId || null, waVerifiedAt: null } : {}),
    },
  });
  if (b.sallaAccessToken) await verifySalla();
  if (b.waToken || b.waPhoneNumberId) await verifyWhatsApp();
  return json(await view());
});

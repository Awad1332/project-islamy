import { createHmac } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '@/lib/db';
import { encrypt } from '@/lib/crypto';
import { getSettings } from '@/lib/settings';
import { cart, contact, overview, visitor, visitors } from '@/lib/service';
import { POST as collectRoute } from '@/app/api/collect/[key]/route';
import { POST as webhookRoute } from '@/app/api/webhooks/salla/route';

const SECRET = 'whsec-test-123';
let key = '';
let ownerId = '';

async function reset() {
  await prisma.$executeRawUnsafe('TRUNCATE "RecoveryContact","VisitorEvent","AbandonedCart","Visitor","WebhookLog","User","Settings" CASCADE');
  const s = await getSettings();
  await prisma.settings.update({ where: { id: 1 }, data: { sallaWebhookSecretEnc: encrypt(SECRET), storeName: 'متجر الاختبار' } });
  key = s.publicKey;
  ownerId = (await prisma.user.create({ data: { email: 'o@x.sa', name: 'Owner', passwordHash: 'x', role: 'OWNER' } })).id;
}

function beacon(batch: object, origin = 'https://shop.example.com') {
  return collectRoute(new Request(`http://localhost/api/collect/${key}`, { method: 'POST', headers: { 'content-type': 'text/plain', origin }, body: JSON.stringify(batch) }), { params: Promise.resolve({ key }) } as never);
}
function hook(payload: object, sig?: string) {
  const raw = JSON.stringify(payload);
  return webhookRoute(new Request('http://localhost/api/webhooks/salla', {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-salla-signature': sig ?? createHmac('sha256', SECRET).update(raw).digest('hex') }, body: raw,
  }));
}
const cartEvent = {
  event: 'abandoned.cart', merchant: 1,
  data: {
    id: 5551, total: { amount: 890, currency: 'SAR' }, checkout_url: 'https://shop.example.com/cart/abc',
    updated_at: { date: '2026-12-08 09:30:00.000000', timezone: 'Asia/Riyadh' },
    customer: { id: 9001, name: 'سارة القحطاني', mobile: '551112222', mobile_code: '+966', email: 'sara@example.com', city: 'الرياض' },
    items: [{ product_id: 1, name: 'ساعة كلاسيك', quantity: 1, price: { amount: 490 } }, { product_id: 2, name: 'حزام جلد', quantity: 2, price: { amount: 200 } }],
  },
};

beforeEach(reset);
afterAll(() => prisma.$disconnect());

describe('tracking', () => {
  it('records a journey, stage and identity', async () => {
    const r = await beacon({
      v: 'visitor-0001', s: 'sess-1', dev: 'mobile', u: { id: 9001, name: 'سارة', mobile: '+966551112222' },
      e: [
        { t: 'PAGE_VIEW', p: '/p/watch-classic', ti: 'ساعة كلاسيك', pid: '1', pn: 'ساعة كلاسيك', pr: 490 },
        { t: 'CLICK', p: '/p/watch-classic', x: 500, y: 300, vw: 390, dh: 2000, el: 'إضافة للسلة' },
        { t: 'ADD_TO_CART', p: '/p/watch-classic', pid: '1', pn: 'ساعة كلاسيك', pr: 490 },
        { t: 'PAGE_VIEW', p: '/checkout/shipping' },
      ],
    });
    expect(r.status).toBe(204);
    expect(r.headers.get('access-control-allow-origin')).toBeTruthy();
    const list = await visitors({ page: 1, pageSize: 20, days: 7 } as never);
    expect(list.total).toBe(1);
    expect(list.items[0]).toMatchObject({ stage: 'SHIPPING', phone: '+966551112222' });
    const d = await visitor(list.items[0].id);
    expect(d.messages[0].body).toContain('متجر الاختبار');
    expect(d.audience).toBe('m');
  });

  it('rejects a wrong key and foreign origins once origins are set', async () => {
    const bad = await collectRoute(new Request('http://localhost/api/collect/nope', { method: 'POST', body: '{}' }), { params: Promise.resolve({ key: 'nope' }) } as never);
    expect(bad.status).toBeGreaterThanOrEqual(400);
    await prisma.settings.update({ where: { id: 1 }, data: { allowedOrigins: ['https://shop.example.com'] } });
    const batch = { v: 'visitor-0002', s: 'sess-2', e: [{ t: 'PAGE_VIEW', p: '/' }] };
    expect((await beacon(batch, 'https://evil.example')).status).toBe(403);
    expect((await beacon(batch)).status).toBe(204);
  });

  it('merges the same Salla customer seen on two devices', async () => {
    await beacon({ v: 'phone-device-1', s: 'sess-a', dev: 'mobile', u: { id: 777 }, e: [{ t: 'PAGE_VIEW', p: '/p/a' }] });
    await beacon({ v: 'laptop-device-1', s: 'sess-b', dev: 'desktop', u: { id: 777 }, e: [{ t: 'PAGE_VIEW', p: '/p/b' }] });
    expect(await prisma.visitor.count({ where: { sallaCustomerId: '777' } })).toBe(1);
  });
});

describe('salla webhooks', () => {
  it('rejects a bad signature and logs it', async () => {
    expect((await hook(cartEvent, 'deadbeef')).status).toBe(401);
    expect(await prisma.abandonedCart.count()).toBe(0);
    expect((await prisma.webhookLog.findFirst())?.detail).toBe('SIGNATURE_INVALID');
  });

  it('stores an abandoned cart, links it to the tracked visitor, and recovers it on order', async () => {
    await beacon({ v: 'visitor-sara', s: 'sess-1', u: { id: 9001 }, e: [{ t: 'PAGE_VIEW', p: '/checkout/payment' }] });
    expect((await hook(cartEvent)).status).toBe(200);
    const c = await prisma.abandonedCart.findFirstOrThrow();
    expect(c).toMatchObject({ sallaCartId: '5551', total: 89000, phone: '+966551112222', status: 'OPEN' });
    const d = await cart(c.id);
    expect(d.visitorId).toBeTruthy();
    expect(d.summary.stage).toBe('PAYMENT');
    expect(d.messages[0].body).toContain('https://shop.example.com/cart/abc');

    expect((await hook({ event: 'order.created', data: { id: 1, customer: { id: 9001 } } })).status).toBe(200);
    expect((await prisma.abandonedCart.findUniqueOrThrow({ where: { id: c.id } })).status).toBe('RECOVERED');
    const o = await overview(7);
    expect(o.carts.recovered).toBe(1);
  });

  it('saves the token from app.store.authorize (Easy Mode)', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ data: { name: 'متجري', domain: 'https://shop.example.com', id: 42 } }), { status: 200 }));
    expect((await hook({ event: 'app.store.authorize', data: { access_token: 'tok-abc', refresh_token: 'ref-xyz', expires: Math.floor(Date.now() / 1000) + 14 * 86400 } })).status).toBe(200);
    const s = await prisma.settings.findUniqueOrThrow({ where: { id: 1 } });
    expect(s.sallaTokenEnc).toBeTruthy();
    expect(s.sallaTokenEnc).not.toContain('tok-abc');
    expect(s.sallaVerifiedAt).toBeTruthy();
    expect(s.sallaStoreName).toBe('متجري');
    fetchMock.mockRestore();
  });
});

describe('outreach (PDPL)', () => {
  it('requires consent for automated WhatsApp, always allows logging a manual contact', async () => {
    await hook(cartEvent);
    const c = await prisma.abandonedCart.findFirstOrThrow();
    await expect(contact(ownerId, { cartId: c.id, channel: 'WHATSAPP', message: 'hi' } as never)).rejects.toMatchObject({ code: 'CONSENT_REQUIRED' });
    await expect(contact(ownerId, { cartId: c.id, channel: 'EMAIL', message: 'hi' } as never)).rejects.toMatchObject({ code: 'CHANNEL_NOT_SUPPORTED' });
    await contact(ownerId, { cartId: c.id, channel: 'MANUAL', message: 'hi' } as never);
    expect((await prisma.abandonedCart.findUniqueOrThrow({ where: { id: c.id } })).status).toBe('CONTACTED');
    await prisma.abandonedCart.update({ where: { id: c.id }, data: { marketingConsent: true } });
    await expect(contact(ownerId, { cartId: c.id, channel: 'WHATSAPP', message: 'hi' } as never)).rejects.toMatchObject({ code: 'WHATSAPP_NOT_CONNECTED' });
  });
});

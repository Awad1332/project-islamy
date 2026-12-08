import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { createHmac } from 'crypto';
import { api, createApp, ensurePlans, prisma, registerStore } from './helpers';

let app: INestApplication;
beforeAll(async () => {
  await ensurePlans();
  app = await createApp();
});
afterAll(async () => {
  await app.close();
  await prisma.$disconnect();
});

const beacon = (key: string, body: object) =>
  request(app.getHttpServer()).post(`/api/t/${key}/collect`).set('Content-Type', 'text/plain').set('Origin', 'https://my-store.salla.sa').send(JSON.stringify(body));

async function connectSalla(token: string, tenantId: string, webhookSecret = 'whsec_test_123') {
  await api(app, token).put('/integrations', { provider: 'SALLA', credentials: { accessToken: 'salla-token', webhookSecret } }).expect(200);
  // No live Salla in tests: mark verified directly (production verification calls GET /store/info).
  await prisma.integration.update({ where: { tenantId_provider: { tenantId, provider: 'SALLA' } }, data: { status: 'VERIFIED' } });
  return webhookSecret;
}
const signedWebhook = (tenantId: string, secret: string, payload: object) => {
  const raw = JSON.stringify(payload);
  return request(app.getHttpServer()).post(`/api/webhooks/salla/${tenantId}`).set('Content-Type', 'application/json')
    .set('x-salla-signature', createHmac('sha256', secret).update(raw).digest('hex')).send(raw);
};

describe('customer recovery', () => {
  it('serves the storefront tracker and records a shopper journey with funnel stage, contact and heatmap', async () => {
    const s = await registerStore(app, 'rec');
    const setup = await api(app, s.token).get('/recovery/setup').expect(200);
    const key = setup.body.publicKey as string;
    expect(setup.body.snippet).toContain(`/api/t/${key}.js`);
    expect(setup.body.installed).toBe(false);

    const js = await request(app.getHttpServer()).get(`/api/t/${key}.js`).expect(200);
    expect(js.headers['content-type']).toContain('javascript');
    expect(js.headers['cross-origin-resource-policy']).toBe('cross-origin');
    expect(js.text).toContain(JSON.stringify(key));
    await request(app.getHttpServer()).get('/api/t/pk_unknown.js').expect(404);

    const product = '/ar/black-crepe-abaya/p111222';
    await beacon(key, {
      v: 'visitor-0001', s: 'sess-a', dev: 'mobile', utm: { source: 'snapchat' }, u: { id: 777, name: 'نورة العتيبي', mobile: '0551234567', email: 'Noura@Example.com' },
      e: [
        { t: 'PAGE_VIEW', p: '/ar' },
        { t: 'PAGE_VIEW', p: product, pn: 'عباية كريب سوداء', pid: '111222', pr: 450 },
        { t: 'CLICK', p: product, x: 500, y: 300, vw: 390, dh: 3000, el: 'دليل المقاسات' },
        { t: 'CLICK', p: product, x: 505, y: 305, vw: 390, dh: 3000, el: 'أضف للسلة' },
        { t: 'ADD_TO_CART', p: product, pn: 'عباية كريب سوداء', pr: 450 },
        { t: 'LEAVE', p: product, d: 65_000, sp: 80 },
        { t: 'PAGE_VIEW', p: '/cart' },
        { t: 'PAGE_VIEW', p: '/checkout/payment' },
      ],
    }).expect(204);
    // CORS is open for the tracker only.
    const pre = await request(app.getHttpServer()).options(`/api/t/${key}/collect`).set('Origin', 'https://any-store.example').set('Access-Control-Request-Method', 'POST');
    expect(pre.headers['access-control-allow-origin']).toBe('*');

    const list = await api(app, s.token).get('/recovery/visitors').expect(200);
    expect(list.body.total).toBe(1);
    const v = list.body.items[0];
    expect(v).toMatchObject({ stage: 'PAYMENT', phone: '+966551234567', email: 'noura@example.com', name: 'نورة العتيبي', utmSource: 'snapchat', temperature: 'HOT' });
    expect(v.topRecommendation.code).toBe('PAYMENT_FRICTION');

    const d = await api(app, s.token).get(`/recovery/visitors/${v.id}`).expect(200);
    expect(d.body.recommendations.map((r: any) => r.code)).toEqual(expect.arrayContaining(['PAYMENT_FRICTION', 'SIZE_DOUBT']));
    expect(d.body.messages).toHaveLength(3);
    expect(d.body.messages[0].whatsappUrl).toMatch(/^https:\/\/wa\.me\/966551234567\?text=/);
    expect(d.body.messages[1].body).toContain('عباية كريب سوداء');
    expect(d.body.pages.find((p: any) => p.path === product)).toMatchObject({ views: 1, seconds: 65, maxScroll: 80, clicks: 2 });
    expect(d.body.clicks).toHaveLength(2);
    expect(d.body.sessions).toHaveLength(1);

    const hm = await api(app, s.token).get('/recovery/heatmap').query({ path: product }).expect(200);
    expect(hm.body.clicks).toBe(2);
    expect(hm.body.points).toEqual([{ x: 505, y: 305, v: 2 }]);
    expect(hm.body.scrollReach.find((r: any) => r.depth === 75).share).toBe(100);
    expect(hm.body.topElements.find((e: any) => e.element === 'دليل المقاسات').intent).toBe('SIZE_GUIDE');
    expect(hm.body.pageUrl).toBe(`https://my-store.salla.sa${product}`);

    const pages = await api(app, s.token).get('/recovery/pages').expect(200);
    expect(pages.body.find((p: any) => p.path === product)).toMatchObject({ views: 1, visitors: 1, clicks: 2, avgScroll: 80 });

    const ov = await api(app, s.token).get('/recovery/overview').expect(200);
    expect(ov.body).toMatchObject({ visitors: 1, nonBuyers: 1, nonBuyersIdentified: 1, trackingInstalled: true });
    expect(ov.body.funnel.find((f: any) => f.stage === 'ADDED_TO_CART').count).toBe(1);
    expect(ov.body.topUnboughtProducts[0]).toEqual({ name: 'عباية كريب سوداء', views: 1 });

    // A second session increments the session count without downgrading the stage.
    await beacon(key, { v: 'visitor-0001', s: 'sess-b', e: [{ t: 'PAGE_VIEW', p: '/ar' }] }).expect(204);
    const again = await api(app, s.token).get(`/recovery/visitors/${v.id}`).expect(200);
    expect(again.body.visitor).toMatchObject({ sessionsCount: 2, stage: 'PAYMENT' });

    // Isolation: another store sees nothing and cannot open the visitor.
    const other = await registerStore(app, 'rec-other');
    expect((await api(app, other.token).get('/recovery/visitors').expect(200)).body.total).toBe(0);
    await api(app, other.token).get(`/recovery/visitors/${v.id}`).expect(404);
  });

  it('rejects malformed beacons, unknown keys and disallowed origins', async () => {
    const s = await registerStore(app, 'rec-bad');
    const key = (await api(app, s.token).get('/recovery/setup').expect(200)).body.publicKey;
    await beacon(key, { v: 'x', s: 'y', e: [] }).expect(422);
    await request(app.getHttpServer()).post(`/api/t/${key}/collect`).set('Content-Type', 'text/plain').send('{not json').expect(400);
    await beacon('pk_nope', { v: 'visitor-0002', s: 'sess', e: [{ t: 'PAGE_VIEW', p: '/' }] }).expect(404);
    await api(app, s.token).put('/recovery/setup', { allowedOrigins: ['https://real-store.com'] }).expect(200);
    await beacon(key, { v: 'visitor-0002', s: 'sess', e: [{ t: 'PAGE_VIEW', p: '/' }] }).expect(403);
  });

  it('merges the same Salla customer across devices into one profile', async () => {
    const s = await registerStore(app, 'rec-merge');
    const key = (await api(app, s.token).get('/recovery/setup').expect(200)).body.publicKey;
    // Anonymous on phone, then logs in on the phone, then visits from a laptop already logged in.
    await beacon(key, { v: 'phone-key-1', s: 'sess-1', dev: 'mobile', e: [{ t: 'PAGE_VIEW', p: '/ar/x/p1' }] }).expect(204);
    await beacon(key, { v: 'laptop-key-1', s: 'sess-2', dev: 'desktop', u: { id: 42, name: 'ريم' }, e: [{ t: 'PAGE_VIEW', p: '/cart' }] }).expect(204);
    await beacon(key, { v: 'phone-key-1', s: 'sess-3', dev: 'mobile', u: { id: 42 }, e: [{ t: 'PAGE_VIEW', p: '/ar' }] }).expect(204);
    const list = await api(app, s.token).get('/recovery/visitors').expect(200);
    expect(list.body.total).toBe(1);
    expect(list.body.items[0]).toMatchObject({ name: 'ريم', stage: 'VIEWED_CART', sessions: 3, pageViews: 3 });
    // Later beacons from either browser land on the same profile.
    await beacon(key, { v: 'phone-key-1', s: 'sess-4', e: [{ t: 'PAGE_VIEW', p: '/checkout' }] }).expect(204);
    const d = await api(app, s.token).get(`/recovery/visitors/${list.body.items[0].id}`).expect(200);
    expect(d.body.visitor.stage).toBe('STARTED_CHECKOUT');
    expect(d.body.sessions).toHaveLength(4);
  });

  it('ingests signed Salla webhooks: abandoned cart linked to the visitor, then recovered by an order', async () => {
    const s = await registerStore(app, 'rec-salla');
    const key = (await api(app, s.token).get('/recovery/setup').expect(200)).body.publicKey;
    await beacon(key, { v: 'visitor-0003', s: 'sess', u: { id: '9001' }, e: [{ t: 'PAGE_VIEW', p: '/checkout/shipping' }] }).expect(204);

    // Not connected → sync refused honestly; webhook refused without a secret.
    await api(app, s.token).post('/recovery/sync').expect(503);
    await request(app.getHttpServer()).post(`/api/webhooks/salla/${s.tenantId}`).send({ event: 'abandoned.cart', data: {} }).expect(401);

    const secret = await connectSalla(s.token, s.tenantId);
    const cart = {
      event: 'abandoned.cart', merchant: 1, created_at: '2026-12-08 10:00:00',
      data: {
        id: 5551, total: { amount: 890, currency: 'SAR' }, checkout_url: 'https://my-store.salla.sa/cart/abc',
        created_at: { date: '2026-12-08 09:00:00.000000', timezone: 'Asia/Riyadh' }, updated_at: { date: '2026-12-08 09:30:00.000000', timezone: 'Asia/Riyadh' },
        customer: { id: 9001, name: 'سارة القحطاني', mobile: '551112222', mobile_code: '+966', email: 'sara@example.com', city: 'الرياض' },
        items: [{ product_id: 1, name: 'عباية نيدا', quantity: 1, price: { amount: 490 } }, { product_id: 2, name: 'طرحة', quantity: 2, price: { amount: 200 } }],
      },
    };
    await request(app.getHttpServer()).post(`/api/webhooks/salla/${s.tenantId}`).set('x-salla-signature', 'deadbeef').send(cart).expect(401);
    await signedWebhook(s.tenantId, secret, cart).expect(200);

    const carts = await api(app, s.token).get('/recovery/carts').expect(200);
    expect(carts.body.total).toBe(1);
    const c = carts.body.items[0];
    // Salla knows it was abandoned; the tracker knows the shopper reached shipping.
    expect(c).toMatchObject({ sallaCartId: '5551', total: 89000, stage: 'SHIPPING', phone: '+966551112222', customerName: 'سارة القحطاني', status: 'OPEN' });
    expect(new Date(c.cartUpdatedAt).toISOString()).toBe('2026-12-08T06:30:00.000Z');

    const cd = await api(app, s.token).get(`/recovery/carts/${c.id}`).expect(200);
    expect(cd.body.recommendations[0].code).toBe('SHIPPING_CONCERN');
    expect(cd.body.messages[0].body).toContain('https://my-store.salla.sa/cart/abc');
    expect(cd.body.visitorId).toBeTruthy();
    const visitor = await api(app, s.token).get(`/recovery/visitors/${cd.body.visitorId}`).expect(200);
    expect(visitor.body.visitor.name).toBe('سارة القحطاني');

    // Custom offer message.
    const msgs = await api(app, s.token).post('/recovery/messages', { cartId: c.id, offer: 'شحن مجاني', couponCode: 'SARA', audience: 'f' }).expect(201);
    expect(msgs.body[2].body).toContain('شحن مجاني بالكود SARA');

    // Outreach: automated WhatsApp requires marketing consent; manual send is logged.
    const wa = await api(app, s.token).post('/recovery/contact', { cartId: c.id, channel: 'WHATSAPP', message: 'hi' });
    expect(wa.status).toBe(422);
    expect(wa.body.error.code).toBe('CONSENT_REQUIRED');
    await api(app, s.token).post('/recovery/contact', { cartId: c.id, channel: 'MANUAL', message: msgs.body[1].body }).expect(201);
    expect((await api(app, s.token).get(`/recovery/carts/${c.id}`).expect(200)).body.cart.status).toBe('CONTACTED');

    // Order placed → cart recovered and visitor converted.
    await signedWebhook(s.tenantId, secret, { event: 'order.created', data: { id: 1, customer: { id: 9001 } } }).expect(200);
    const after = await api(app, s.token).get(`/recovery/carts/${c.id}`).expect(200);
    expect(after.body.cart.status).toBe('RECOVERED');
    expect((await api(app, s.token).get('/recovery/visitors').expect(200)).body.total).toBe(0);
    const ov = await api(app, s.token).get('/recovery/overview').expect(200);
    expect(ov.body.carts).toMatchObject({ recovered: 1, recoveredValue: 89000, open: 0 });
  });
});

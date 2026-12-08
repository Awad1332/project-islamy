import { describe, expect, it } from 'vitest';
import {
  buildMessages, checkoutStep, classifyPage, clickIntent, leadScore, maxStage, recommend, stageFromEvents, temperature,
  trackBatchSchema, whatsappLink, type LeadSummary,
} from '@/lib/recovery';

describe('classifyPage (Salla URLs)', () => {
  it.each([
    ['/', 'HOME'], ['/ar', 'HOME'], ['/en/', 'HOME'],
    ['/ar/black-crepe-abaya/p123456789', 'PRODUCT'], ['/عباية-سوداء/p98765', 'PRODUCT'],
    ['/ar/abayas/c55555', 'CATEGORY'], ['/cart', 'CART'], ['/checkout', 'CHECKOUT'], ['/checkout/payment', 'CHECKOUT'],
    ['/thank-you?order=1', 'THANK_YOU'], ['/search?q=x', 'SEARCH'], ['/profile', 'ACCOUNT'], ['/blog/how-to', 'BLOG'], ['/p/privacy', 'PAGE'],
  ])('%s → %s', (path, type) => expect(classifyPage(path)).toBe(type));
  it('detects checkout sub-steps', () => {
    expect(checkoutStep('/checkout/shipping')).toBe('SHIPPING');
    expect(checkoutStep('/checkout/payment')).toBe('PAYMENT');
    expect(checkoutStep('/checkout')).toBe('STARTED_CHECKOUT');
    expect(checkoutStep('/cart')).toBeNull();
  });
});

describe('funnel stage', () => {
  it('takes the furthest stage reached', () => {
    expect(stageFromEvents([{ type: 'PAGE_VIEW', pageType: 'HOME' }])).toBe('BROWSED');
    expect(stageFromEvents([{ type: 'PAGE_VIEW', pageType: 'PRODUCT' }, { type: 'PAGE_VIEW', pageType: 'HOME' }])).toBe('VIEWED_PRODUCT');
    expect(stageFromEvents([{ type: 'ADD_TO_CART' }, { type: 'PAGE_VIEW', pageType: 'CART' }])).toBe('VIEWED_CART');
    expect(stageFromEvents([{ type: 'PAGE_VIEW', pageType: 'CHECKOUT', path: '/checkout/payment' }, { type: 'PAGE_VIEW', pageType: 'PRODUCT' }])).toBe('PAYMENT');
    expect(stageFromEvents([{ type: 'CHECKOUT', step: 'SHIPPING' }])).toBe('SHIPPING');
    expect(stageFromEvents([{ type: 'PAGE_VIEW', pageType: 'THANK_YOU' }])).toBe('PURCHASED');
  });
  it('maxStage ignores nulls', () => expect(maxStage(null, 'ADDED_TO_CART', undefined, 'VIEWED_PRODUCT')).toBe('ADDED_TO_CART'));
});

const now = new Date('2026-12-08T12:00:00Z');
const base: LeadSummary = { stage: 'BROWSED', sessions: 1, pageViews: 1, products: [], sizeGuideClicks: 0, contactClicks: 0, lastSeenAt: now, hasPhone: false, hasEmail: false };

describe('lead score & recommendations', () => {
  it('scores deeper, recent, high-value shoppers higher', () => {
    const cold = leadScore({ ...base, lastSeenAt: new Date('2026-11-01T00:00:00Z') }, now);
    const hot = leadScore({ ...base, stage: 'PAYMENT', sessions: 3, cartValue: 150_000, products: [{ name: 'A', views: 3 }] }, now);
    expect(cold).toBeLessThan(20);
    expect(hot).toBeGreaterThanOrEqual(90);
    expect(temperature(hot)).toBe('HOT');
    expect(temperature(cold)).toBe('COLD');
    expect(leadScore({ ...base, stage: 'PURCHASED' }, now)).toBe(0);
  });
  it('recommends by stage and behaviour, most urgent first', () => {
    const codes = recommend({ ...base, stage: 'PAYMENT', sizeGuideClicks: 1, sessions: 4, cartValue: 120_000, hasPhone: true }).map((r) => r.code);
    expect(codes[0]).toBe('PAYMENT_FRICTION');
    expect(codes).toEqual(expect.arrayContaining(['SIZE_DOUBT', 'HIGH_VALUE_CALL', 'RETURNING_OFFER']));
    expect(codes).not.toContain('CAPTURE_CONTACT');
    const anon = recommend(base).map((r) => r.code);
    expect(anon).toEqual(['RETARGET_ONLY', 'CAPTURE_CONTACT']);
    expect(recommend({ ...base, stage: 'VIEWED_PRODUCT', pageViews: 5, sessions: 2, products: [{ name: 'X', views: 3 }] }).map((r) => r.code)).toContain('PRODUCT_HESITATION');
    expect(recommend({ ...base, stage: 'PURCHASED' })).toEqual([]);
  });
});

describe('messages', () => {
  it('builds three Arabic variants with name, products, link and signature', () => {
    const msgs = buildMessages({ stage: 'PAYMENT', audience: 'f', customerName: 'نورة العتيبي', storeName: 'دار العباية', products: ['عباية كريب', 'طرحة شيفون'], link: 'https://store.example/cart', offer: 'خصم 10%', couponCode: 'NOURA10' });
    expect(msgs.map((m) => m.kind)).toEqual(['REMINDER', 'HELP', 'OFFER']);
    for (const m of msgs) {
      expect(m.body).toContain('أهلاً نورة');
      expect(m.body).toContain('فريق دار العباية');
      expect(m.body).toContain('https://store.example/cart');
    }
    expect(msgs[0].body).toContain('«عباية كريب وطرحة شيفون»');
    expect(msgs[1].body).toContain('التقسيط');
    expect(msgs[2].body).toContain('NOURA10');
  });
  it('supports masculine wording and English', () => {
    const m = buildMessages({ stage: 'ADDED_TO_CART', storeName: 'S' })[0];
    expect(m.body).toContain('سلتك');
    expect(m.body).not.toContain('كِ');
    expect(m.body).toContain('[رابط السلة]');
    const en = buildMessages({ stage: 'SHIPPING', storeName: 'Shop', locale: 'en', customerName: 'Sara' });
    expect(en[1].body).toMatch(/^Hi Sara/);
  });
  it('makes Saudi wa.me links', () => {
    expect(whatsappLink('0551234567', 'hi')).toBe('https://wa.me/966551234567?text=hi');
    expect(whatsappLink('+966 55 123 4567', 'x')).toBe('https://wa.me/966551234567?text=x');
    expect(whatsappLink('12', 'x')).toBeNull();
  });
  it('recognises size-guide and contact clicks', () => {
    expect(clickIntent('دليل المقاسات')).toBe('SIZE_GUIDE');
    expect(clickIntent('', 'https://wa.me/9665')).toBe('CONTACT');
    expect(clickIntent('أضف للسلة')).toBeNull();
  });
});

describe('tracker payload schema', () => {
  it('accepts a valid batch and coerces numeric user ids', () => {
    const r = trackBatchSchema.parse({ v: 'visitor-abc123', s: 'sess-1', u: { id: 12345 }, e: [{ t: 'PAGE_VIEW', p: '/cart' }] });
    expect(r.u?.id).toBe('12345');
  });
  it('rejects oversized batches and bad keys', () => {
    expect(trackBatchSchema.safeParse({ v: 'bad key!', s: 'sess', e: [{ t: 'PAGE_VIEW' }] }).success).toBe(false);
    expect(trackBatchSchema.safeParse({ v: 'visitor-abc', s: 'sess', e: Array(51).fill({ t: 'PAGE_VIEW' }) }).success).toBe(false);
  });
});

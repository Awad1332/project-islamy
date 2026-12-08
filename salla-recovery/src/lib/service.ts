import { Prisma, type AbandonedCart, type Visitor } from '@prisma/client';
import type { z } from 'zod';
import { prisma } from './db';
import { HttpError, notFound } from './http';
import { getSettings, sallaAccessToken, sendWhatsApp, webhookSecret, saveSallaToken, verifySalla } from './settings';
import { fetchAbandonedCarts, mapCart, nameOf, phoneOf, verifySallaSignature, type MappedCart } from './salla';
import {
  FUNNEL_STAGES, buildMessages, checkoutStep, classifyPage, clickIntent, leadScore, maxStage, recommend, stageFromEvents, stageRank, temperature,
  trackBatchSchema, whatsappLink, type FunnelStage, type LeadSummary, type RecoveryStatus, type TrackBatch,
  heatmapQuerySchema, recoveryCartQuerySchema, recoveryContactSchema, recoveryMessageSchema, recoveryVisitorQuerySchema,
} from './recovery';

const DAY = 86_400_000;
/** Raw storefront events are kept this long (data minimisation, PDPL). */
export const EVENT_RETENTION_DAYS = 90;
const since = (days: number) => new Date(Date.now() - days * DAY);

/** Saudi mobiles → +9665XXXXXXXX; other numbers kept as + and digits. */
export function normalizePhone(p?: string | null): string | null {
  if (!p) return null;
  let d = p.replace(/[^\d]/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  if (/^05\d{8}$/.test(d)) d = `966${d.slice(1)}`;
  else if (/^5\d{8}$/.test(d)) d = `966${d}`;
  return d.length >= 8 ? `+${d}` : null;
}

function paged<T>(items: T[], total: number, page: number, pageSize: number) {
  return { items, total, page, pageSize, pageCount: Math.max(1, Math.ceil(total / pageSize)) };
}

// ───────────────────────────── Tracking ingest ─────────────────────────────

export async function collect(key: string, raw: unknown, origin: string | undefined) {
  let input: unknown = raw;
  if (typeof raw === 'string') {
    try { input = JSON.parse(raw); } catch { throw new HttpError(400, 'INVALID_JSON'); }
  }
  const parsed = trackBatchSchema.safeParse(input);
  if (!parsed.success) throw new HttpError(422, 'VALIDATION_FAILED', 'Invalid tracking batch');
  const b: TrackBatch = parsed.data;

  const site = await getSettings();
  if (site.publicKey !== key || !site.trackingEnabled) throw notFound('tracking key');
  const src = origin ?? b.o;
  if (site.allowedOrigins.length && (!src || !site.allowedOrigins.includes(src))) throw new HttpError(403, 'ORIGIN_NOT_ALLOWED');
  const now = new Date();

  const events = b.e.map((e) => {
    const path = (e.p || '/').split(/[?#]/)[0].slice(0, 500) || '/';
    const pageType = classifyPage(path);
    const step: FunnelStage | null = e.t === 'CHECKOUT' ? e.st ?? checkoutStep(path) ?? 'STARTED_CHECKOUT' : pageType === 'CHECKOUT' && e.t === 'PAGE_VIEW' ? checkoutStep(path) : null;
    const at = e.ts ? new Date(Math.min(now.getTime(), Math.max(now.getTime() - DAY, e.ts))) : now;
    return {
      sessionKey: b.s, type: e.t, path, pageType, title: e.ti ?? null,
      x: e.x ?? null, y: e.y ?? null, viewportW: e.vw ?? null, docH: e.dh ?? null, scrollPct: e.sp ?? null, durationMs: e.d ?? null,
      element: e.el ?? null, href: e.hr ?? null, productId: e.pid ?? null, productName: e.pn ?? null,
      price: e.pr != null ? Math.round(e.pr * 100) : null, step, device: b.dev ?? null, at,
    };
  });
  const batchStage = stageFromEvents(events.map((e) => ({ type: e.type, pageType: e.pageType, path: e.path, step: e.step })));
  const pageViews = events.filter((e) => e.type === 'PAGE_VIEW').length;
  const activeSeconds = Math.round(events.filter((e) => e.type === 'LEAVE').reduce((a, e) => a + (e.durationMs ?? 0), 0) / 1000);
  const added = events.filter((e) => e.type === 'ADD_TO_CART').reduce((a, e) => a + (e.price ?? 0), 0);
  const landing = events.find((e) => e.type === 'PAGE_VIEW')?.path ?? null;
  const ident: { sallaCustomerId?: string; name?: string; email?: string; phone?: string | null } = b.u?.id ? {
    sallaCustomerId: b.u.id,
    ...(b.u.name ? { name: b.u.name } : {}),
    ...(b.u.email ? { email: b.u.email.toLowerCase() } : {}),
    ...(b.u.mobile ? { phone: normalizePhone(b.u.mobile) } : {}),
  } : {};

  const upsert = () => prisma.$transaction(async (tx) => {
    let existing = await tx.visitor.findFirst({ where: { OR: [{ visitorKey: b.v }, { aliasKeys: { has: b.v } }] } });
    // The same Salla customer on another device/browser → one profile.
    if (ident.sallaCustomerId) {
      const primary = await tx.visitor.findFirst({ where: { sallaCustomerId: ident.sallaCustomerId, ...(existing ? { id: { not: existing.id } } : {}) }, orderBy: { firstSeenAt: 'asc' } });
      if (primary && existing) existing = await mergeVisitors(tx, primary, existing);
      else if (primary) existing = await tx.visitor.update({ where: { id: primary.id }, data: { aliasKeys: { push: b.v } } });
    }
    if (!existing) {
      return tx.visitor.create({
        data: {
          visitorKey: b.v, ...ident, device: b.dev ?? null, referrer: b.ref ?? null, utmSource: b.utm?.source ?? null, utmCampaign: b.utm?.campaign ?? null,
          landingPath: landing, lastSessionKey: b.s, pageViews, activeSeconds, stage: batchStage,
          cartValue: added || null, purchasedAt: batchStage === 'PURCHASED' ? now : null, status: batchStage === 'PURCHASED' ? 'RECOVERED' : 'OPEN',
        },
      });
    }
    const newSession = existing.lastSessionKey !== b.s;
    const stage = existing.stage === 'PURCHASED' && !newSession ? 'PURCHASED' : maxStage(newSession && existing.stage === 'PURCHASED' ? 'BROWSED' : existing.stage, batchStage);
    return tx.visitor.update({
      where: { id: existing.id },
      data: {
        ...ident, lastSeenAt: now, lastSessionKey: b.s, device: b.dev ?? existing.device,
        ...(newSession ? { sessionsCount: { increment: 1 } } : {}),
        pageViews: { increment: pageViews }, activeSeconds: { increment: activeSeconds },
        stage, ...(added ? { cartValue: (existing.cartValue ?? 0) + added } : {}),
        ...(batchStage === 'PURCHASED' ? { purchasedAt: now, status: 'RECOVERED' as const } : {}),
        ...(!existing.referrer && b.ref ? { referrer: b.ref } : {}),
        ...(!existing.utmSource && b.utm?.source ? { utmSource: b.utm.source, utmCampaign: b.utm.campaign ?? null } : {}),
      },
    });
  });
  // Two beacons of a brand-new visitor can race on the unique key: retry once.
  const visitor = await upsert().catch((e) => {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') return upsert();
    throw e;
  });
  await prisma.visitorEvent.createMany({ data: events.map((e) => ({ ...e, visitorId: visitor.id })) });
  await prisma.settings.update({ where: { id: 1 }, data: { lastEventAt: now, ...(src ? { lastOrigin: src.slice(0, 200) } : {}) } });
  if (visitor.sallaCustomerId) await linkCartsToVisitor(visitor);
}

async function mergeVisitors(tx: Prisma.TransactionClient, primary: Visitor, dup: Visitor): Promise<Visitor> {
  await tx.visitorEvent.updateMany({ where: { visitorId: dup.id }, data: { visitorId: primary.id } });
  await tx.abandonedCart.updateMany({ where: { visitorId: dup.id }, data: { visitorId: primary.id } });
  await tx.recoveryContact.updateMany({ where: { visitorId: dup.id }, data: { visitorId: primary.id } });
  await tx.visitor.delete({ where: { id: dup.id } });
  const later = primary.lastSeenAt > dup.lastSeenAt ? primary : dup;
  return tx.visitor.update({
    where: { id: primary.id },
    data: {
      aliasKeys: [...new Set([...primary.aliasKeys, dup.visitorKey, ...dup.aliasKeys])],
      sessionsCount: primary.sessionsCount + dup.sessionsCount,
      pageViews: primary.pageViews + dup.pageViews,
      activeSeconds: primary.activeSeconds + dup.activeSeconds,
      firstSeenAt: primary.firstSeenAt < dup.firstSeenAt ? primary.firstSeenAt : dup.firstSeenAt,
      lastSeenAt: later.lastSeenAt, lastSessionKey: later.lastSessionKey,
      stage: maxStage(primary.stage as FunnelStage, dup.stage as FunnelStage),
      cartValue: Math.max(primary.cartValue ?? 0, dup.cartValue ?? 0) || null,
      purchasedAt: primary.purchasedAt ?? dup.purchasedAt,
      marketingConsent: primary.marketingConsent || dup.marketingConsent,
      name: primary.name ?? dup.name, phone: primary.phone ?? dup.phone, email: primary.email ?? dup.email,
      utmSource: primary.utmSource ?? dup.utmSource, referrer: primary.referrer ?? dup.referrer,
    },
  });
}

/** Carts of the same Salla customer inherit the furthest stage seen on the storefront. */
async function linkCartsToVisitor(v: Visitor) {
  const carts = await prisma.abandonedCart.findMany({ where: { sallaCustomerId: v.sallaCustomerId!, status: { in: ['OPEN', 'CONTACTED'] } } });
  for (const c of carts) {
    if (v.stage === 'PURCHASED' && v.purchasedAt && c.cartUpdatedAt && v.purchasedAt > c.cartUpdatedAt) {
      await prisma.abandonedCart.update({ where: { id: c.id }, data: { status: 'RECOVERED', recoveredAt: v.purchasedAt, visitorId: v.id } });
      continue;
    }
    const stage = maxStage(c.stage as FunnelStage, v.stage === 'PURCHASED' ? null : (v.stage as FunnelStage));
    if (stage !== c.stage || c.visitorId !== v.id) await prisma.abandonedCart.update({ where: { id: c.id }, data: { stage, visitorId: v.id } });
  }
}

// ───────────────────────────── Salla sync & webhooks ─────────────────────────────

async function upsertCart(m: MappedCart) {
  const visitor = m.sallaCustomerId ? await prisma.visitor.findFirst({ where: { sallaCustomerId: m.sallaCustomerId }, orderBy: { lastSeenAt: 'desc' } }) : null;
  const stage = maxStage('ADDED_TO_CART', visitor && visitor.stage !== 'PURCHASED' ? (visitor.stage as FunnelStage) : null);
  const data = {
    sallaCustomerId: m.sallaCustomerId, customerName: m.customerName, phone: normalizePhone(m.phone), email: m.email?.toLowerCase() ?? null, city: m.city,
    items: m.items as unknown as Prisma.InputJsonValue, total: m.total, currency: m.currency, checkoutUrl: m.checkoutUrl,
    cartCreatedAt: m.cartCreatedAt, cartUpdatedAt: m.cartUpdatedAt, syncedAt: new Date(), visitorId: visitor?.id ?? null,
  };
  const existing = await prisma.abandonedCart.findUnique({ where: { sallaCartId: m.sallaCartId } });
  const row = existing
    ? await prisma.abandonedCart.update({ where: { id: existing.id }, data: { ...data, stage: maxStage(existing.stage as FunnelStage, stage) } })
    : await prisma.abandonedCart.create({ data: { sallaCartId: m.sallaCartId, stage, ...data } });
  if (visitor) {
    await prisma.visitor.update({
      where: { id: visitor.id },
      data: {
        ...(!visitor.name && m.customerName ? { name: m.customerName } : {}),
        ...(!visitor.phone && m.phone ? { phone: normalizePhone(m.phone) } : {}),
        ...(!visitor.email && m.email ? { email: m.email.toLowerCase() } : {}),
        ...(m.total ? { cartValue: m.total } : {}),
        stage: visitor.stage === 'PURCHASED' ? visitor.stage : maxStage(visitor.stage as FunnelStage, 'ADDED_TO_CART'),
      },
    });
  }
  return row;
}

export async function syncCarts() {
  const token = await sallaAccessToken();
  if (!token) throw new HttpError(503, 'SALLA_NOT_CONNECTED', 'Salla is not connected');
  try {
    const carts = await fetchAbandonedCarts(token);
    for (const c of carts) await upsertCart(c);
    const ids = carts.map((c) => c.sallaCartId);
    // Carts no longer in Salla's abandoned list were bought or expired.
    const gone = await prisma.abandonedCart.updateMany({
      where: { status: { in: ['OPEN', 'CONTACTED'] }, sallaCartId: { notIn: ids.length ? ids : ['__none__'] }, syncedAt: { lt: new Date(Date.now() - 60_000) } },
      data: { status: 'DISMISSED' },
    });
    await prisma.settings.update({ where: { id: 1 }, data: { lastSyncAt: new Date(), lastSyncError: null } });
    return { synced: carts.length, closed: gone.count };
  } catch (e) {
    const msg = (e as Error).message.slice(0, 300);
    await prisma.settings.update({ where: { id: 1 }, data: { lastSyncError: msg } });
    throw new HttpError(502, 'SALLA_SYNC_FAILED', msg);
  }
}

export async function purgeOldEvents() {
  return prisma.visitorEvent.deleteMany({ where: { at: { lt: since(EVENT_RETENTION_DAYS) } } });
}

/**
 * Signed Salla webhooks. `app.store.authorize` (Salla "easy mode" app install) delivers the access
 * token automatically; the others keep carts, purchases and customer details current.
 */
export async function sallaWebhook(raw: string, signature: string | null) {
  const secret = await webhookSecret();
  if (!secret || !verifySallaSignature(Buffer.from(raw), signature ?? undefined, secret)) {
    await prisma.webhookLog.create({ data: { event: 'unknown', ok: false, detail: secret ? 'SIGNATURE_INVALID' : 'SECRET_NOT_SET' } });
    throw new HttpError(401, 'SIGNATURE_INVALID');
  }
  let body: any;
  try { body = JSON.parse(raw); } catch { throw new HttpError(400, 'INVALID_JSON'); }
  const event = String(body?.event ?? '');
  const data = body?.data ?? {};
  await getSettings();

  if (event === 'app.store.authorize' && data?.access_token) {
    const exp = Number(data.expires);
    await saveSallaToken({ accessToken: String(data.access_token), refreshToken: data.refresh_token ? String(data.refresh_token) : null, expiresAt: exp ? new Date(exp > 1e12 ? exp : exp * 1000) : null });
    await verifySalla();
    syncCarts().catch(() => undefined);
  } else if (event === 'abandoned.cart') {
    const m = mapCart(data);
    if (m) await upsertCart(m);
  } else if (event === 'abandoned.cart.purchased') {
    if (data?.id != null) await prisma.abandonedCart.updateMany({ where: { sallaCartId: String(data.id) }, data: { status: 'RECOVERED', recoveredAt: new Date() } });
  } else if (event === 'order.created') {
    const cid = data?.customer?.id != null ? String(data.customer.id) : null;
    if (cid) {
      const at = new Date();
      await prisma.visitor.updateMany({ where: { sallaCustomerId: cid }, data: { stage: 'PURCHASED', purchasedAt: at, status: 'RECOVERED' } });
      await prisma.abandonedCart.updateMany({ where: { sallaCustomerId: cid, status: { in: ['OPEN', 'CONTACTED'] } }, data: { status: 'RECOVERED', recoveredAt: at } });
    }
  } else if (event.startsWith('customer.') && data?.id != null) {
    const name = nameOf(data);
    const phone = normalizePhone(phoneOf(data));
    await prisma.visitor.updateMany({
      where: { sallaCustomerId: String(data.id) },
      data: { ...(name ? { name } : {}), ...(phone ? { phone } : {}), ...(data.email ? { email: String(data.email).toLowerCase() } : {}) },
    });
  }
  await prisma.webhookLog.create({ data: { event: event.slice(0, 80) || 'unknown', ok: true } });
  return { ok: true, event };
}

// ───────────────────────────── Insights ─────────────────────────────

export async function overview(days: number) {
  const from = since(days);
  const active = { lastSeenAt: { gte: from } };
  const [visitors, nonBuyersIdentified, byStage, openCarts, recovered, site, topProducts, cartsByStage] = await Promise.all([
    prisma.visitor.count({ where: active }),
    prisma.visitor.count({ where: { ...active, purchasedAt: null, OR: [{ phone: { not: null } }, { email: { not: null } }] } }),
    prisma.visitor.groupBy({ by: ['stage'], where: active, _count: { _all: true } }),
    prisma.abandonedCart.aggregate({ where: { status: { in: ['OPEN', 'CONTACTED'] } }, _count: { _all: true }, _sum: { total: true } }),
    prisma.abandonedCart.aggregate({ where: { status: 'RECOVERED', recoveredAt: { gte: from } }, _count: { _all: true }, _sum: { total: true } }),
    getSettings(),
    prisma.visitorEvent.groupBy({
      by: ['productName'], where: { at: { gte: from }, type: 'PAGE_VIEW', pageType: 'PRODUCT', productName: { not: null }, visitor: { purchasedAt: null } },
      _count: { _all: true }, orderBy: { _count: { productName: 'desc' } }, take: 6,
    }),
    prisma.abandonedCart.groupBy({ by: ['stage'], where: { status: { in: ['OPEN', 'CONTACTED'] } }, _count: { _all: true }, _sum: { total: true } }),
  ]);
  const counts = new Map(byStage.map((s) => [s.stage as FunnelStage, s._count._all]));
  const funnel = FUNNEL_STAGES.map((s) => ({ stage: s, count: [...counts.entries()].filter(([k]) => stageRank(k) >= stageRank(s)).reduce((a, [, c]) => a + c, 0) }));
  const purchased = counts.get('PURCHASED') ?? 0;
  return {
    days, visitors, nonBuyers: Math.max(0, visitors - purchased), nonBuyersIdentified,
    conversionRate: visitors ? Math.round((purchased / visitors) * 1000) / 10 : 0,
    funnel,
    carts: {
      open: openCarts._count._all, openValue: openCarts._sum.total ?? 0,
      recovered: recovered._count._all, recoveredValue: recovered._sum.total ?? 0,
      byStage: cartsByStage.map((c) => ({ stage: c.stage, count: c._count._all, value: c._sum.total ?? 0 })),
    },
    topUnboughtProducts: topProducts.map((p) => ({ name: p.productName, views: p._count._all })),
    trackingInstalled: Boolean(site.lastEventAt),
    sallaConnected: Boolean(site.sallaVerifiedAt),
    lastSyncAt: site.lastSyncAt,
  };
}

type Behaviour = { products: Map<string, { views: number; url: string | null }>; sizeGuide: number; contact: number };
async function behaviour(visitorIds: string[]) {
  const map = new Map<string, Behaviour>();
  if (!visitorIds.length) return map;
  const rows = await prisma.visitorEvent.findMany({
    where: { visitorId: { in: visitorIds }, OR: [{ type: 'PAGE_VIEW', pageType: 'PRODUCT' }, { type: 'CLICK' }] },
    select: { visitorId: true, type: true, productName: true, path: true, element: true, href: true }, orderBy: { at: 'desc' }, take: 5000,
  });
  for (const r of rows) {
    const m = map.get(r.visitorId) ?? { products: new Map(), sizeGuide: 0, contact: 0 };
    if (r.type === 'PAGE_VIEW') {
      const name = r.productName || r.path;
      const p = m.products.get(name) ?? { views: 0, url: r.path };
      p.views++;
      m.products.set(name, p);
    } else {
      const i = clickIntent(r.element, r.href);
      if (i === 'SIZE_GUIDE') m.sizeGuide++;
      if (i === 'CONTACT') m.contact++;
    }
    map.set(r.visitorId, m);
  }
  return map;
}

function summary(v: Visitor, b?: Behaviour, cartValue?: number | null): LeadSummary {
  return {
    stage: v.stage as FunnelStage, sessions: v.sessionsCount, pageViews: v.pageViews,
    products: [...(b?.products ?? new Map()).entries()].map(([name, p]) => ({ name, views: p.views, url: p.url })).sort((a, c) => c.views - a.views),
    sizeGuideClicks: b?.sizeGuide ?? 0, contactClicks: b?.contact ?? 0, cartValue: cartValue ?? v.cartValue,
    lastSeenAt: v.lastSeenAt, hasPhone: Boolean(v.phone), hasEmail: Boolean(v.email), activeSeconds: v.activeSeconds,
  };
}

export async function visitors(q: z.infer<typeof recoveryVisitorQuerySchema>) {
  const where: Prisma.VisitorWhereInput = {
    lastSeenAt: { gte: since(q.days) }, purchasedAt: null,
    ...(q.stage ? { stage: q.stage } : { stage: { not: 'PURCHASED' } }),
    ...(q.status ? { status: q.status } : {}),
    ...(q.identified === 'true' ? { OR: [{ phone: { not: null } }, { email: { not: null } }] } : {}),
    ...(q.identified === 'false' ? { phone: null, email: null } : {}),
    ...(q.q ? { AND: [{ OR: [{ name: { contains: q.q, mode: 'insensitive' } }, { phone: { contains: q.q } }, { email: { contains: q.q, mode: 'insensitive' } }] }] } : {}),
  };
  const [rows, total] = await Promise.all([
    prisma.visitor.findMany({ where, orderBy: [{ stage: 'desc' }, { lastSeenAt: 'desc' }], skip: (q.page - 1) * q.pageSize, take: q.pageSize }),
    prisma.visitor.count({ where }),
  ]);
  const beh = await behaviour(rows.map((r) => r.id));
  return paged(rows.map((v) => {
    const s = summary(v, beh.get(v.id));
    const score = leadScore(s);
    return {
      id: v.id, name: v.name, phone: v.phone, email: v.email, device: v.device, utmSource: v.utmSource, referrer: v.referrer,
      stage: v.stage, status: v.status, sessions: v.sessionsCount, pageViews: v.pageViews, activeSeconds: v.activeSeconds, cartValue: v.cartValue,
      firstSeenAt: v.firstSeenAt, lastSeenAt: v.lastSeenAt, contactedAt: v.contactedAt,
      topProducts: s.products.slice(0, 3), score, temperature: temperature(score), topRecommendation: recommend(s)[0] ?? null,
    };
  }), total, q.page, q.pageSize);
}

async function visitorOr404(id: string) {
  const v = await prisma.visitor.findUnique({ where: { id } });
  if (!v) throw notFound('visitor');
  return v;
}
async function cartOr404(id: string) {
  const c = await prisma.abandonedCart.findUnique({ where: { id } });
  if (!c) throw notFound('cart');
  return c;
}
const withLinks = (msgs: ReturnType<typeof buildMessages>, phone: string | null) => msgs.map((m) => ({ ...m, whatsappUrl: phone ? whatsappLink(phone, m.body) : null }));
const storeLink = (s: { lastOrigin: string | null; sallaStoreUrl: string | null }) => s.lastOrigin ?? (s.sallaStoreUrl ? (s.sallaStoreUrl.startsWith('http') ? s.sallaStoreUrl : `https://${s.sallaStoreUrl}`) : null);

export async function visitor(id: string) {
  const v = await visitorOr404(id);
  const [events, carts, contacts, site] = await Promise.all([
    prisma.visitorEvent.findMany({ where: { visitorId: v.id }, orderBy: { at: 'desc' }, take: 1000 }),
    prisma.abandonedCart.findMany({ where: { OR: [{ visitorId: v.id }, ...(v.sallaCustomerId ? [{ sallaCustomerId: v.sallaCustomerId }] : [])] }, orderBy: { cartUpdatedAt: 'desc' } }),
    prisma.recoveryContact.findMany({ where: { visitorId: v.id }, orderBy: { createdAt: 'desc' }, take: 50 }),
    getSettings(),
  ]);
  events.reverse();
  const beh = (await behaviour([v.id])).get(v.id);
  const openCart = carts.find((c) => c.status === 'OPEN' || c.status === 'CONTACTED');
  const s = summary(v, beh, openCart?.total ?? null);
  const stage = maxStage(s.stage, openCart?.stage as FunnelStage);
  const score = leadScore({ ...s, stage });

  const pages = new Map<string, { path: string; title: string | null; pageType: string; views: number; seconds: number; maxScroll: number; clicks: number; lastAt: Date }>();
  const sessions = new Map<string, { sessionKey: string; startedAt: Date; endedAt: Date; events: typeof events }>();
  for (const e of events) {
    const p = pages.get(e.path) ?? { path: e.path, title: null, pageType: e.pageType, views: 0, seconds: 0, maxScroll: 0, clicks: 0, lastAt: e.at };
    if (e.type === 'PAGE_VIEW') { p.views++; p.title = e.productName ?? e.title ?? p.title; }
    if (e.type === 'LEAVE') { p.seconds += Math.round((e.durationMs ?? 0) / 1000); p.maxScroll = Math.max(p.maxScroll, e.scrollPct ?? 0); }
    if (e.type === 'CLICK') p.clicks++;
    p.lastAt = e.at;
    pages.set(e.path, p);
    const ss = sessions.get(e.sessionKey) ?? { sessionKey: e.sessionKey, startedAt: e.at, endedAt: e.at, events: [] };
    ss.endedAt = e.at;
    ss.events.push(e);
    sessions.set(e.sessionKey, ss);
  }
  const origin = storeLink(site);
  const link = openCart?.checkoutUrl ?? (s.products[0]?.url && origin ? `${origin}${s.products[0].url}` : origin);
  const productNames = openCart ? (openCart.items as { name: string }[]).map((i) => i.name).filter(Boolean) : s.products.map((p) => p.name).slice(0, 2);
  return {
    visitor: v, score, temperature: temperature(score), summary: { ...s, stage },
    recommendations: recommend({ ...s, stage }),
    audience: site.messageAudience === 'f' ? 'f' : 'm',
    messages: withLinks(buildMessages({ stage, customerName: v.name, storeName: site.sallaStoreName ?? site.storeName, products: productNames, link, audience: site.messageAudience === 'f' ? 'f' : 'm' }), v.phone),
    carts, contacts, storeOrigin: origin,
    pages: [...pages.values()].sort((a, b) => b.lastAt.getTime() - a.lastAt.getTime()),
    sessions: [...sessions.values()].reverse().slice(0, 20).map((ss) => ({
      sessionKey: ss.sessionKey, startedAt: ss.startedAt, endedAt: ss.endedAt,
      events: ss.events.filter((e) => e.type !== 'SCROLL').map((e) => ({ type: e.type, path: e.path, pageType: e.pageType, title: e.title, productName: e.productName, element: e.element, step: e.step, durationMs: e.durationMs, scrollPct: e.scrollPct, at: e.at })),
    })),
    clicks: events.filter((e) => e.type === 'CLICK' && e.x != null && e.y != null).map((e) => ({
      path: e.path, x: e.x!, y: e.y!, device: e.device, element: e.element, aspect: e.docH && e.viewportW ? Math.round((e.docH / e.viewportW) * 100) / 100 : null,
    })),
  };
}

export async function carts(q: z.infer<typeof recoveryCartQuerySchema>) {
  const where: Prisma.AbandonedCartWhereInput = {
    ...(q.status ? { status: q.status } : { status: { in: ['OPEN', 'CONTACTED'] } }),
    ...(q.stage ? { stage: q.stage } : {}),
    ...(q.q ? { OR: [{ customerName: { contains: q.q, mode: 'insensitive' } }, { phone: { contains: q.q } }, { email: { contains: q.q, mode: 'insensitive' } }] } : {}),
  };
  const [rows, total] = await Promise.all([
    prisma.abandonedCart.findMany({ where, orderBy: [{ stage: 'desc' }, { cartUpdatedAt: 'desc' }], skip: (q.page - 1) * q.pageSize, take: q.pageSize }),
    prisma.abandonedCart.count({ where }),
  ]);
  return paged(rows, total, q.page, q.pageSize);
}

export async function cart(id: string) {
  const c = await cartOr404(id);
  const v = c.visitorId ? await prisma.visitor.findUnique({ where: { id: c.visitorId } }) : null;
  const beh = v ? (await behaviour([v.id])).get(v.id) : undefined;
  const s: LeadSummary = v
    ? { ...summary(v, beh, c.total), stage: maxStage(c.stage as FunnelStage, v.stage === 'PURCHASED' ? null : (v.stage as FunnelStage)) }
    : { stage: c.stage as FunnelStage, sessions: 1, pageViews: 0, products: [], sizeGuideClicks: 0, contactClicks: 0, cartValue: c.total, lastSeenAt: c.cartUpdatedAt ?? c.createdAt, hasPhone: Boolean(c.phone), hasEmail: Boolean(c.email) };
  const site = await getSettings();
  const contacts = await prisma.recoveryContact.findMany({ where: { cartId: c.id }, orderBy: { createdAt: 'desc' }, take: 50 });
  const score = leadScore(s);
  return {
    cart: c, visitorId: v?.id ?? null, summary: s, score, temperature: temperature(score), recommendations: recommend(s), contacts,
    audience: site.messageAudience === 'f' ? 'f' : 'm',
    messages: withLinks(buildMessages({ stage: s.stage, customerName: c.customerName, storeName: site.sallaStoreName ?? site.storeName, products: (c.items as { name: string }[]).map((i) => i.name), link: c.checkoutUrl, audience: site.messageAudience === 'f' ? 'f' : 'm' }), c.phone),
  };
}

export async function messages(b: z.infer<typeof recoveryMessageSchema>) {
  const site = await getSettings();
  const storeName = site.sallaStoreName ?? site.storeName;
  let base: { stage: FunnelStage; name: string | null; products: string[]; link: string | null; phone: string | null };
  if (b.cartId) {
    const d = await cart(b.cartId);
    base = { stage: d.summary.stage, name: d.cart.customerName, products: (d.cart.items as { name: string }[]).map((i) => i.name), link: d.cart.checkoutUrl, phone: d.cart.phone };
  } else {
    const d = await visitor(b.visitorId!);
    const open = d.carts.find((c) => c.status === 'OPEN' || c.status === 'CONTACTED');
    const link = open?.checkoutUrl ?? (d.summary.products[0]?.url && d.storeOrigin ? `${d.storeOrigin}${d.summary.products[0].url}` : d.storeOrigin);
    base = { stage: d.summary.stage, name: d.visitor.name, products: open ? (open.items as { name: string }[]).map((i) => i.name) : d.summary.products.map((p) => p.name), link, phone: d.visitor.phone };
  }
  return withLinks(buildMessages({ stage: base.stage, customerName: base.name, storeName, products: base.products, link: base.link, offer: b.offer, couponCode: b.couponCode, locale: b.locale, audience: b.audience }), base.phone);
}

/**
 * Records outreach. WHATSAPP sends through the verified WhatsApp Business number and only to shoppers
 * marked as consenting (PDPL). MANUAL logs a message sent from the store's own WhatsApp (wa.me link).
 */
export async function contact(userId: string, b: z.infer<typeof recoveryContactSchema>) {
  if (b.channel === 'EMAIL') throw new HttpError(422, 'CHANNEL_NOT_SUPPORTED', 'Email sending is not set up in this app');
  const target: AbandonedCart | Visitor = b.cartId ? await cartOr404(b.cartId) : await visitorOr404(b.visitorId!);
  let status = 'LOGGED';
  let error: string | null = null;
  let recipient: string | null = null;
  if (b.channel === 'WHATSAPP') {
    recipient = target.phone;
    if (!recipient) throw new HttpError(422, 'RECIPIENT_MISSING', 'No mobile number');
    if (!target.marketingConsent) throw new HttpError(422, 'CONSENT_REQUIRED', 'Customer has not agreed to receive messages');
    const r = await sendWhatsApp(recipient, b.message);
    if (r.status === 'NOT_SENT') throw new HttpError(503, 'WHATSAPP_NOT_CONNECTED', 'WhatsApp Business is not connected');
    status = r.status;
    error = r.error ?? null;
  }
  const row = await prisma.recoveryContact.create({
    data: { visitorId: b.visitorId ?? null, cartId: b.cartId ?? null, channel: b.channel, recipient, body: b.message, status, error, createdById: userId },
  });
  if (status !== 'FAILED') await setStatus(b.cartId ? 'cart' : 'visitor', (b.cartId ?? b.visitorId)!, 'CONTACTED', true);
  return row;
}

export async function setStatus(kind: 'cart' | 'visitor', id: string, status: RecoveryStatus, onlyIfNotRecovered = false) {
  const data = { status, ...(status === 'CONTACTED' ? { contactedAt: new Date() } : {}) };
  if (kind === 'cart') {
    await cartOr404(id);
    await prisma.abandonedCart.updateMany({ where: { id, ...(onlyIfNotRecovered ? { status: { not: 'RECOVERED' } } : {}) }, data: { ...data, ...(status === 'RECOVERED' ? { recoveredAt: new Date() } : {}) } });
  } else {
    await visitorOr404(id);
    await prisma.visitor.updateMany({ where: { id, ...(onlyIfNotRecovered ? { status: { not: 'RECOVERED' } } : {}) }, data });
  }
  return { ok: true };
}

export async function setConsent(kind: 'cart' | 'visitor', id: string, consent: boolean) {
  if (kind === 'cart') { await cartOr404(id); await prisma.abandonedCart.update({ where: { id }, data: { marketingConsent: consent } }); }
  else { await visitorOr404(id); await prisma.visitor.update({ where: { id }, data: { marketingConsent: consent } }); }
  return { ok: true };
}

// ───────────────────────────── Heatmaps ─────────────────────────────

export async function pages(days: number) {
  return prisma.$queryRaw<{ path: string; pageType: string; title: string | null; views: number; visitors: number; clicks: number; avgScroll: number | null; avgSeconds: number | null }[]>(Prisma.sql`
    SELECT path,
      max("pageType") AS "pageType",
      max(coalesce("productName", title)) AS title,
      count(*) FILTER (WHERE type = 'PAGE_VIEW')::int AS views,
      count(DISTINCT "visitorId") FILTER (WHERE type = 'PAGE_VIEW')::int AS visitors,
      count(*) FILTER (WHERE type = 'CLICK')::int AS clicks,
      round(avg("scrollPct") FILTER (WHERE type = 'LEAVE'))::int AS "avgScroll",
      round(avg("durationMs") FILTER (WHERE type = 'LEAVE') / 1000)::int AS "avgSeconds"
    FROM "VisitorEvent"
    WHERE at >= ${since(days)}
    GROUP BY path
    HAVING count(*) FILTER (WHERE type = 'PAGE_VIEW') > 0
    ORDER BY views DESC
    LIMIT 50`);
}

export async function heatmap(q: z.infer<typeof heatmapQuerySchema>) {
  const device: Prisma.VisitorEventWhereInput = q.device === 'mobile' ? { device: 'mobile' } : q.device === 'desktop' ? { device: { in: ['desktop', 'tablet'] } } : {};
  const base = { path: q.path, at: { gte: since(q.days) }, ...device };
  const [clicks, leaves, views, site] = await Promise.all([
    prisma.visitorEvent.findMany({ where: { ...base, type: 'CLICK', x: { not: null }, y: { not: null } }, select: { x: true, y: true, element: true, docH: true, viewportW: true }, take: 20_000, orderBy: { at: 'desc' } }),
    prisma.visitorEvent.findMany({ where: { ...base, type: 'LEAVE' }, select: { scrollPct: true, durationMs: true }, take: 20_000 }),
    prisma.visitorEvent.count({ where: { ...base, type: 'PAGE_VIEW' } }),
    getSettings(),
  ]);
  const grid = new Map<string, number>();
  const elements = new Map<string, number>();
  const ratios: number[] = [];
  for (const c of clicks) {
    const key = `${Math.min(99, Math.floor(c.x! / 10))}:${Math.min(99, Math.floor(c.y! / 10))}`;
    grid.set(key, (grid.get(key) ?? 0) + 1);
    if (c.element) elements.set(c.element, (elements.get(c.element) ?? 0) + 1);
    if (c.docH && c.viewportW) ratios.push(c.docH / c.viewportW);
  }
  ratios.sort((a, b) => a - b);
  const origin = storeLink(site);
  return {
    path: q.path, views, clicks: clicks.length,
    points: [...grid.entries()].map(([k, v]) => { const [x, y] = k.split(':').map(Number); return { x: x * 10 + 5, y: y * 10 + 5, v }; }),
    aspect: ratios.length ? ratios[Math.floor(ratios.length / 2)] : q.device === 'mobile' ? 4 : 2.5,
    scrollReach: [25, 50, 75, 100].map((t) => ({ depth: t, share: leaves.length ? Math.round((leaves.filter((l) => (l.scrollPct ?? 0) >= t - 2).length / leaves.length) * 100) : 0 })),
    avgSeconds: leaves.length ? Math.round(leaves.reduce((a, l) => a + (l.durationMs ?? 0), 0) / leaves.length / 1000) : 0,
    topElements: [...elements.entries()].sort((a, b) => b[1] - a[1]).slice(0, 15).map(([element, count]) => ({ element, count, intent: clickIntent(element) })),
    pageUrl: origin ? `${origin}${q.path}` : null,
  };
}

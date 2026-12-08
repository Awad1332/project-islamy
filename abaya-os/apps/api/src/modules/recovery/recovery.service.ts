import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { Prisma, type AbandonedCart, type Visitor } from '@prisma/client';
import { randomBytes } from 'crypto';
import { z } from 'zod';
import {
  buildMessages, checkoutStep, classifyPage, clickIntent, leadScore, maxStage, recommend, stageFromEvents, stageRank, temperature, whatsappLink,
  trackBatchSchema, type FunnelStage, type LeadSummary, type TrackBatch,
  heatmapQuerySchema, recoveryCartQuerySchema, recoveryContactSchema, recoveryMessageSchema, recoveryVisitorQuerySchema, trackingSettingsSchema,
  type RecoveryStatus,
} from '@abaya/shared';
import { PrismaService } from '../../common/prisma.service';
import { AuditService } from '../../common/audit.service';
import { AppError, integrationNotConnected, notFound } from '../../common/errors';
import { paged } from '../../common/zod';
import type { AuthUser } from '../../common/auth';
import { env } from '../../config/env';
import { IntegrationsService } from '../integrations/integrations.service';
import { SenderService } from '../messaging/sender.service';
import { fetchAbandonedCarts, mapCart, nameOf, phoneOf, verifySallaSignature, type MappedCart } from './salla';

const DAY = 86_400_000;
/** Raw storefront events are kept this long (data minimisation, PDPL). */
const EVENT_RETENTION_DAYS = 90;

/** Saudi mobiles → +9665XXXXXXXX (same form the CRM stores); other numbers kept as digits with +. */
export function normalizePhone(p?: string | null): string | null {
  if (!p) return null;
  let d = p.replace(/[^\d]/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  if (/^05\d{8}$/.test(d)) d = `966${d.slice(1)}`;
  else if (/^5\d{8}$/.test(d)) d = `966${d}`;
  return d.length >= 8 ? `+${d}` : null;
}

function since(days: number) {
  return new Date(Date.now() - days * DAY);
}

@Injectable()
export class RecoveryService {
  private readonly logger = new Logger(RecoveryService.name);
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly integrations: IntegrationsService,
    private readonly sender: SenderService,
  ) {}

  // ───────────────────────────── Setup ─────────────────────────────

  private async site(tenantId: string) {
    const existing = await this.prisma.trackingSite.findUnique({ where: { tenantId } });
    if (existing) return existing;
    return this.prisma.trackingSite.upsert({
      where: { tenantId }, update: {},
      create: { tenantId, publicKey: `pk_${randomBytes(12).toString('hex')}`, allowedOrigins: [] },
    });
  }

  async setup(u: AuthUser) {
    const s = await this.site(u.tenantId);
    const base = env().APP_URL.replace(/\/$/, '');
    const salla = await this.prisma.integration.findUnique({ where: { tenantId_provider: { tenantId: u.tenantId, provider: 'SALLA' } } });
    const creds = await this.integrations.verifiedCredentials(u.tenantId, 'SALLA');
    const events24h = await this.prisma.visitorEvent.count({ where: { tenantId: u.tenantId, at: { gte: since(1) } } });
    return {
      publicKey: s.publicKey,
      enabled: s.enabled,
      allowedOrigins: s.allowedOrigins,
      scriptUrl: `${base}/api/t/${s.publicKey}.js`,
      snippet: `<script async src="${base}/api/t/${s.publicKey}.js"></script>`,
      webhookUrl: `${base}/api/webhooks/salla/${u.tenantId}`,
      installed: Boolean(s.lastEventAt),
      lastEventAt: s.lastEventAt,
      lastOrigin: s.lastOrigin,
      events24h,
      salla: {
        status: salla?.status ?? 'NOT_CONFIGURED',
        connected: Boolean(creds),
        webhookSecretSet: Boolean(creds?.webhookSecret),
        lastSyncAt: s.lastSyncAt,
        lastSyncError: s.lastSyncError,
      },
      retentionDays: EVENT_RETENTION_DAYS,
    };
  }

  async updateSettings(u: AuthUser, b: z.infer<typeof trackingSettingsSchema>) {
    await this.site(u.tenantId);
    const origins = b.allowedOrigins?.map((o) => new URL(o).origin);
    await this.prisma.trackingSite.update({ where: { tenantId: u.tenantId }, data: { ...(b.enabled !== undefined ? { enabled: b.enabled } : {}), ...(origins ? { allowedOrigins: origins } : {}) } });
    await this.audit.log(u, 'recovery.tracking_updated', 'TrackingSite', null, b);
    return this.setup(u);
  }

  async rotateKey(u: AuthUser) {
    await this.site(u.tenantId);
    await this.prisma.trackingSite.update({ where: { tenantId: u.tenantId }, data: { publicKey: `pk_${randomBytes(12).toString('hex')}` } });
    await this.audit.log(u, 'recovery.tracking_key_rotated', 'TrackingSite', null);
    return this.setup(u);
  }

  // ───────────────────────────── Tracking ingest (public) ─────────────────────────────

  async siteForScript(key: string) {
    const s = await this.prisma.trackingSite.findUnique({ where: { publicKey: key } });
    if (!s || !s.enabled) throw notFound('tracking site');
    return s;
  }

  async collect(key: string, raw: unknown, origin: string | undefined) {
    let body: unknown = raw;
    if (typeof raw === 'string') {
      try { body = JSON.parse(raw); } catch { throw new AppError(400, 'INVALID_JSON'); }
    }
    const parsed = trackBatchSchema.safeParse(body);
    if (!parsed.success) throw new AppError(422, 'VALIDATION_FAILED', 'Invalid tracking batch');
    const b: TrackBatch = parsed.data;

    const site = await this.prisma.trackingSite.findUnique({ where: { publicKey: key } });
    if (!site || !site.enabled) throw notFound('tracking site');
    const src = origin ?? b.o;
    if (site.allowedOrigins.length && (!src || !site.allowedOrigins.includes(src))) throw new AppError(403, 'ORIGIN_NOT_ALLOWED');
    const tenant = await this.prisma.tenant.findUnique({ where: { id: site.tenantId }, select: { status: true } });
    if (tenant?.status !== 'ACTIVE') throw new AppError(403, 'TENANT_SUSPENDED');
    const tenantId = site.tenantId;
    const now = new Date();

    const events = b.e.map((e) => {
      const path = (e.p || '/').split(/[?#]/)[0].slice(0, 500) || '/';
      const pageType = classifyPage(path);
      const step: FunnelStage | null = e.t === 'CHECKOUT' ? e.st ?? checkoutStep(path) ?? 'STARTED_CHECKOUT' : pageType === 'CHECKOUT' && e.t === 'PAGE_VIEW' ? checkoutStep(path) : null;
      // Clamp client clocks: never in the future, never older than a day.
      const at = e.ts ? new Date(Math.min(now.getTime(), Math.max(now.getTime() - DAY, e.ts))) : now;
      return {
        tenantId, sessionKey: b.s, type: e.t, path, pageType, title: e.ti ?? null,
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

    const upsertVisitor = () => this.prisma.$transaction(async (tx) => {
      let existing = await tx.visitor.findFirst({ where: { tenantId, OR: [{ visitorKey: b.v }, { aliasKeys: { has: b.v } }] } });
      // The same Salla customer on another device/browser → one profile.
      if (ident.sallaCustomerId) {
        const primary = await tx.visitor.findFirst({
          where: { tenantId, sallaCustomerId: ident.sallaCustomerId, ...(existing ? { id: { not: existing.id } } : {}) }, orderBy: { firstSeenAt: 'asc' },
        });
        if (primary && existing) existing = await this.mergeVisitors(tx, primary, existing);
        else if (primary) existing = await tx.visitor.update({ where: { id: primary.id }, data: { aliasKeys: { push: b.v } } });
      }
      if (!existing) {
        return tx.visitor.create({
          data: {
            tenantId, visitorKey: b.v, ...ident, device: b.dev ?? null, referrer: b.ref ?? null, utmSource: b.utm?.source ?? null, utmCampaign: b.utm?.campaign ?? null,
            landingPath: landing, lastSessionKey: b.s, pageViews, activeSeconds, stage: batchStage,
            cartValue: added || null, purchasedAt: batchStage === 'PURCHASED' ? now : null, status: batchStage === 'PURCHASED' ? 'RECOVERED' : 'OPEN',
          },
        });
      }
      const newSession = existing.lastSessionKey !== b.s;
      const stage = existing.stage === 'PURCHASED' && !newSession ? 'PURCHASED' : maxStage(newSession && existing.stage === 'PURCHASED' ? 'BROWSED' : existing.stage, batchStage);
      const purchased = batchStage === 'PURCHASED';
      return tx.visitor.update({
        where: { id: existing.id },
        data: {
          ...ident, lastSeenAt: now, lastSessionKey: b.s, device: b.dev ?? existing.device,
          ...(newSession ? { sessionsCount: { increment: 1 } } : {}),
          pageViews: { increment: pageViews }, activeSeconds: { increment: activeSeconds },
          stage, ...(added ? { cartValue: (existing.cartValue ?? 0) + added } : {}),
          ...(purchased ? { purchasedAt: now, status: 'RECOVERED' as const } : {}),
          ...(!existing.referrer && b.ref ? { referrer: b.ref } : {}),
          ...(!existing.utmSource && b.utm?.source ? { utmSource: b.utm.source, utmCampaign: b.utm.campaign ?? null } : {}),
        },
      });
    });
    // Two beacons of a brand-new visitor can race on the unique key: retry once on conflict.
    const visitor = await upsertVisitor().catch((e) => {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') return upsertVisitor();
      throw e;
    });
    await this.prisma.visitorEvent.createMany({ data: events.map((e) => ({ ...e, visitorId: visitor.id })) });
    await this.prisma.trackingSite.update({ where: { id: site.id }, data: { lastEventAt: now, ...(src ? { lastOrigin: src.slice(0, 200) } : {}) } });
    if (visitor.sallaCustomerId) await this.linkCartsToVisitor(tenantId, visitor);
    return { ok: true };
  }

  /** Folds `dup` into `primary` (events, counters, keys) and deletes `dup`. */
  private async mergeVisitors(tx: Prisma.TransactionClient, primary: Visitor, dup: Visitor): Promise<Visitor> {
    await tx.visitorEvent.updateMany({ where: { visitorId: dup.id }, data: { visitorId: primary.id } });
    await tx.abandonedCart.updateMany({ where: { visitorId: dup.id }, data: { visitorId: primary.id } });
    await tx.recoveryContact.updateMany({ where: { visitorId: dup.id }, data: { visitorId: primary.id } });
    await tx.visitor.delete({ where: { id: dup.id } });
    const purchasedAt = [primary.purchasedAt, dup.purchasedAt].filter(Boolean).sort((a, b) => b!.getTime() - a!.getTime())[0] ?? null;
    return tx.visitor.update({
      where: { id: primary.id },
      data: {
        aliasKeys: [...new Set([...primary.aliasKeys, dup.visitorKey, ...dup.aliasKeys])],
        sessionsCount: primary.sessionsCount + dup.sessionsCount,
        pageViews: primary.pageViews + dup.pageViews,
        activeSeconds: primary.activeSeconds + dup.activeSeconds,
        firstSeenAt: primary.firstSeenAt < dup.firstSeenAt ? primary.firstSeenAt : dup.firstSeenAt,
        lastSeenAt: primary.lastSeenAt > dup.lastSeenAt ? primary.lastSeenAt : dup.lastSeenAt,
        lastSessionKey: primary.lastSeenAt > dup.lastSeenAt ? primary.lastSessionKey : dup.lastSessionKey,
        stage: maxStage(primary.stage as FunnelStage, dup.stage as FunnelStage),
        cartValue: Math.max(primary.cartValue ?? 0, dup.cartValue ?? 0) || null,
        purchasedAt,
        name: primary.name ?? dup.name, phone: primary.phone ?? dup.phone, email: primary.email ?? dup.email,
        utmSource: primary.utmSource ?? dup.utmSource, referrer: primary.referrer ?? dup.referrer,
      },
    });
  }

  /** Carts of the same Salla customer inherit the furthest stage the shopper reached on the storefront. */
  private async linkCartsToVisitor(tenantId: string, v: Visitor) {
    const carts = await this.prisma.abandonedCart.findMany({ where: { tenantId, sallaCustomerId: v.sallaCustomerId!, status: { in: ['OPEN', 'CONTACTED'] } } });
    for (const c of carts) {
      if (v.stage === 'PURCHASED' && v.purchasedAt && c.cartUpdatedAt && v.purchasedAt > c.cartUpdatedAt) {
        await this.prisma.abandonedCart.update({ where: { id: c.id }, data: { status: 'RECOVERED', recoveredAt: v.purchasedAt, visitorId: v.id } });
        continue;
      }
      const stage = maxStage(c.stage, v.stage === 'PURCHASED' ? null : v.stage);
      if (stage !== c.stage || c.visitorId !== v.id) await this.prisma.abandonedCart.update({ where: { id: c.id }, data: { stage, visitorId: v.id } });
    }
  }

  // ───────────────────────────── Salla sync & webhooks ─────────────────────────────

  private async upsertCart(tenantId: string, m: MappedCart) {
    const visitor = m.sallaCustomerId
      ? await this.prisma.visitor.findFirst({ where: { tenantId, sallaCustomerId: m.sallaCustomerId }, orderBy: { lastSeenAt: 'desc' } })
      : null;
    const stage = maxStage('ADDED_TO_CART', visitor && visitor.stage !== 'PURCHASED' ? visitor.stage : null);
    const data = {
      sallaCustomerId: m.sallaCustomerId, customerName: m.customerName, phone: normalizePhone(m.phone), email: m.email?.toLowerCase() ?? null, city: m.city,
      items: m.items as unknown as Prisma.InputJsonValue, total: m.total, currency: m.currency, checkoutUrl: m.checkoutUrl,
      cartCreatedAt: m.cartCreatedAt, cartUpdatedAt: m.cartUpdatedAt, syncedAt: new Date(), visitorId: visitor?.id ?? null,
    };
    const existing = await this.prisma.abandonedCart.findUnique({ where: { tenantId_sallaCartId: { tenantId, sallaCartId: m.sallaCartId } } });
    const row = existing
      ? await this.prisma.abandonedCart.update({ where: { id: existing.id }, data: { ...data, stage: maxStage(existing.stage, stage) } })
      : await this.prisma.abandonedCart.create({ data: { tenantId, sallaCartId: m.sallaCartId, stage, ...data } });
    // Give the anonymous-looking visitor the contact details Salla knows.
    if (visitor) {
      await this.prisma.visitor.update({
        where: { id: visitor.id },
        data: {
          ...(!visitor.name && m.customerName ? { name: m.customerName } : {}),
          ...(!visitor.phone && m.phone ? { phone: normalizePhone(m.phone) } : {}),
          ...(!visitor.email && m.email ? { email: m.email.toLowerCase() } : {}),
          ...(m.total ? { cartValue: m.total } : {}),
          stage: visitor.stage === 'PURCHASED' ? visitor.stage : maxStage(visitor.stage, 'ADDED_TO_CART'),
        },
      });
    }
    return row;
  }

  async sync(u: AuthUser) {
    const creds = await this.integrations.verifiedCredentials(u.tenantId, 'SALLA');
    if (!creds?.accessToken) throw integrationNotConnected('SALLA');
    const r = await this.syncTenant(u.tenantId, creds.accessToken);
    await this.audit.log(u, 'recovery.salla_synced', 'AbandonedCart', null, r);
    if (r.error) throw new AppError(502, 'SALLA_SYNC_FAILED', r.error);
    return r;
  }

  private async syncTenant(tenantId: string, accessToken: string) {
    await this.site(tenantId);
    try {
      const carts = await fetchAbandonedCarts(accessToken);
      for (const c of carts) await this.upsertCart(tenantId, c);
      // Carts that disappeared from Salla's abandoned list were purchased or expired.
      const ids = carts.map((c) => c.sallaCartId);
      const gone = await this.prisma.abandonedCart.updateMany({
        where: { tenantId, status: { in: ['OPEN', 'CONTACTED'] }, sallaCartId: { notIn: ids.length ? ids : ['__none__'] }, syncedAt: { lt: new Date(Date.now() - 60_000) } },
        data: { status: 'DISMISSED' },
      });
      await this.prisma.trackingSite.update({ where: { tenantId }, data: { lastSyncAt: new Date(), lastSyncError: null } });
      return { synced: carts.length, closed: gone.count, error: null as string | null };
    } catch (e) {
      const msg = (e as Error).message.slice(0, 300);
      await this.prisma.trackingSite.update({ where: { tenantId }, data: { lastSyncError: msg } });
      return { synced: 0, closed: 0, error: msg };
    }
  }

  @Cron('*/30 * * * *')
  async scheduledSync() {
    if (env().NODE_ENV === 'test') return;
    const rows = await this.prisma.integration.findMany({ where: { provider: 'SALLA', status: 'VERIFIED' }, select: { tenantId: true } });
    for (const r of rows) {
      const creds = await this.integrations.verifiedCredentials(r.tenantId, 'SALLA');
      if (creds?.accessToken) await this.syncTenant(r.tenantId, creds.accessToken).catch((e) => this.logger.warn(`Salla sync ${r.tenantId}: ${(e as Error).message}`));
    }
  }

  @Cron('17 3 * * *')
  async purgeOldEvents() {
    if (env().NODE_ENV === 'test') return;
    const r = await this.prisma.visitorEvent.deleteMany({ where: { at: { lt: since(EVENT_RETENTION_DAYS) } } });
    if (r.count) this.logger.log(`Purged ${r.count} storefront events older than ${EVENT_RETENTION_DAYS} days`);
  }

  /** Signed Salla webhooks: abandoned.cart, abandoned.cart.purchased, order.created, customer.* */
  async sallaWebhook(tenantId: string, raw: Buffer | undefined, signature: string | undefined, body: any) {
    const creds = await this.integrations.verifiedCredentials(tenantId, 'SALLA');
    if (!creds?.webhookSecret || !verifySallaSignature(raw, signature, creds.webhookSecret)) throw new AppError(401, 'SIGNATURE_INVALID');
    const event = String(body?.event ?? '');
    const data = body?.data ?? {};
    await this.site(tenantId);

    if (event === 'abandoned.cart') {
      const m = mapCart(data);
      if (m) await this.upsertCart(tenantId, m);
    } else if (event === 'abandoned.cart.purchased') {
      if (data?.id != null) await this.prisma.abandonedCart.updateMany({ where: { tenantId, sallaCartId: String(data.id) }, data: { status: 'RECOVERED', recoveredAt: new Date() } });
    } else if (event === 'order.created') {
      const cid = data?.customer?.id != null ? String(data.customer.id) : null;
      if (cid) {
        const at = new Date();
        await this.prisma.visitor.updateMany({ where: { tenantId, sallaCustomerId: cid }, data: { stage: 'PURCHASED', purchasedAt: at, status: 'RECOVERED' } });
        await this.prisma.abandonedCart.updateMany({ where: { tenantId, sallaCustomerId: cid, status: { in: ['OPEN', 'CONTACTED'] } }, data: { status: 'RECOVERED', recoveredAt: at } });
      }
    } else if (event.startsWith('customer.')) {
      if (data?.id != null) {
        const name = nameOf(data);
        const phone = normalizePhone(phoneOf(data));
        await this.prisma.visitor.updateMany({
          where: { tenantId, sallaCustomerId: String(data.id) },
          data: { ...(name ? { name } : {}), ...(phone ? { phone } : {}), ...(data.email ? { email: String(data.email).toLowerCase() } : {}) },
        });
      }
    }
    return { ok: true, event };
  }

  // ───────────────────────────── Insights ─────────────────────────────

  async overview(u: AuthUser, days: number) {
    const t = u.tenantId;
    const from = since(days);
    const active = { tenantId: t, lastSeenAt: { gte: from } };
    const [visitors, buyers, nonBuyersIdentified, byStage, openCarts, recovered, site, topProducts] = await Promise.all([
      this.prisma.visitor.count({ where: active }),
      this.prisma.visitor.count({ where: { tenantId: t, purchasedAt: { gte: from } } }),
      this.prisma.visitor.count({ where: { ...active, purchasedAt: null, OR: [{ phone: { not: null } }, { email: { not: null } }] } }),
      this.prisma.visitor.groupBy({ by: ['stage'], where: active, _count: { _all: true } }),
      this.prisma.abandonedCart.aggregate({ where: { tenantId: t, status: { in: ['OPEN', 'CONTACTED'] } }, _count: { _all: true }, _sum: { total: true } }),
      this.prisma.abandonedCart.aggregate({ where: { tenantId: t, status: 'RECOVERED', recoveredAt: { gte: from } }, _count: { _all: true }, _sum: { total: true } }),
      this.prisma.trackingSite.findUnique({ where: { tenantId: t } }),
      this.prisma.visitorEvent.groupBy({
        by: ['productName'], where: { tenantId: t, at: { gte: from }, type: 'PAGE_VIEW', pageType: 'PRODUCT', productName: { not: null }, visitor: { purchasedAt: null } },
        _count: { _all: true }, orderBy: { _count: { productName: 'desc' } }, take: 6,
      }),
    ]);
    const counts = new Map(byStage.map((s) => [s.stage, s._count._all]));
    // Funnel: visitors who reached AT LEAST each stage.
    const stages = ['BROWSED', 'VIEWED_PRODUCT', 'ADDED_TO_CART', 'VIEWED_CART', 'STARTED_CHECKOUT', 'SHIPPING', 'PAYMENT', 'PURCHASED'] as FunnelStage[];
    const funnel = stages.map((s) => ({ stage: s, count: [...counts.entries()].filter(([k]) => stageRank(k as FunnelStage) >= stageRank(s)).reduce((a, [, c]) => a + c, 0) }));
    const cartsByStage = await this.prisma.abandonedCart.groupBy({ by: ['stage'], where: { tenantId: t, status: { in: ['OPEN', 'CONTACTED'] } }, _count: { _all: true }, _sum: { total: true } });
    return {
      days,
      visitors, buyers, nonBuyers: Math.max(0, visitors - (counts.get('PURCHASED') ?? 0)), nonBuyersIdentified,
      conversionRate: visitors ? Math.round(((counts.get('PURCHASED') ?? 0) / visitors) * 1000) / 10 : 0,
      funnel,
      carts: {
        open: openCarts._count._all, openValue: openCarts._sum.total ?? 0,
        recovered: recovered._count._all, recoveredValue: recovered._sum.total ?? 0,
        byStage: cartsByStage.map((c) => ({ stage: c.stage, count: c._count._all, value: c._sum.total ?? 0 })),
      },
      topUnboughtProducts: topProducts.map((p) => ({ name: p.productName, views: p._count._all })),
      trackingInstalled: Boolean(site?.lastEventAt),
      lastSyncAt: site?.lastSyncAt ?? null,
    };
  }

  /** Per-visitor behaviour aggregates used for scoring and recommendations. */
  private async behaviour(tenantId: string, visitorIds: string[]) {
    const map = new Map<string, { products: Map<string, { views: number; url: string | null }>; sizeGuide: number; contact: number }>();
    if (!visitorIds.length) return map;
    const rows = await this.prisma.visitorEvent.findMany({
      where: { tenantId, visitorId: { in: visitorIds }, OR: [{ type: 'PAGE_VIEW', pageType: 'PRODUCT' }, { type: 'CLICK' }] },
      select: { visitorId: true, type: true, productName: true, path: true, element: true, href: true },
      orderBy: { at: 'desc' }, take: 5000,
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

  private summary(v: Visitor, b?: { products: Map<string, { views: number; url: string | null }>; sizeGuide: number; contact: number }, cartValue?: number | null): LeadSummary {
    return {
      stage: v.stage as FunnelStage,
      sessions: v.sessionsCount,
      pageViews: v.pageViews,
      products: [...(b?.products ?? new Map()).entries()].map(([name, p]) => ({ name, views: p.views, url: p.url })).sort((a, c) => c.views - a.views),
      sizeGuideClicks: b?.sizeGuide ?? 0,
      contactClicks: b?.contact ?? 0,
      cartValue: cartValue ?? v.cartValue,
      lastSeenAt: v.lastSeenAt,
      hasPhone: Boolean(v.phone),
      hasEmail: Boolean(v.email),
      activeSeconds: v.activeSeconds,
    };
  }

  async visitors(u: AuthUser, q: z.infer<typeof recoveryVisitorQuerySchema>) {
    const where: Prisma.VisitorWhereInput = {
      tenantId: u.tenantId, lastSeenAt: { gte: since(q.days) }, purchasedAt: null,
      ...(q.stage ? { stage: q.stage } : { stage: { not: 'PURCHASED' } }),
      ...(q.status ? { status: q.status } : {}),
      ...(q.identified === 'true' ? { OR: [{ phone: { not: null } }, { email: { not: null } }] } : {}),
      ...(q.identified === 'false' ? { phone: null, email: null } : {}),
      ...(q.q ? { AND: [{ OR: [{ name: { contains: q.q, mode: 'insensitive' } }, { phone: { contains: q.q } }, { email: { contains: q.q, mode: 'insensitive' } }] }] } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.visitor.findMany({ where, orderBy: [{ stage: 'desc' }, { lastSeenAt: 'desc' }], skip: (q.page - 1) * q.pageSize, take: q.pageSize }),
      this.prisma.visitor.count({ where }),
    ]);
    const beh = await this.behaviour(u.tenantId, rows.map((r) => r.id));
    const items = rows.map((v) => {
      const s = this.summary(v, beh.get(v.id));
      const score = leadScore(s);
      return {
        id: v.id, name: v.name, phone: v.phone, email: v.email, device: v.device, utmSource: v.utmSource, referrer: v.referrer,
        stage: v.stage, status: v.status, sessions: v.sessionsCount, pageViews: v.pageViews, activeSeconds: v.activeSeconds, cartValue: v.cartValue,
        firstSeenAt: v.firstSeenAt, lastSeenAt: v.lastSeenAt, contactedAt: v.contactedAt,
        topProducts: s.products.slice(0, 3), score, temperature: temperature(score), topRecommendation: recommend(s)[0] ?? null,
      };
    });
    return paged(items, total, q.page, q.pageSize);
  }

  private async visitorOr404(tenantId: string, id: string) {
    const v = await this.prisma.visitor.findFirst({ where: { id, tenantId } });
    if (!v) throw notFound('visitor');
    return v;
  }

  async visitor(u: AuthUser, id: string) {
    const v = await this.visitorOr404(u.tenantId, id);
    const [events, carts, contacts, site] = await Promise.all([
      this.prisma.visitorEvent.findMany({ where: { visitorId: v.id, tenantId: u.tenantId }, orderBy: { at: 'desc' }, take: 1000 }),
      v.sallaCustomerId ? this.prisma.abandonedCart.findMany({ where: { tenantId: u.tenantId, OR: [{ sallaCustomerId: v.sallaCustomerId }, { visitorId: v.id }] }, orderBy: { cartUpdatedAt: 'desc' } })
        : this.prisma.abandonedCart.findMany({ where: { tenantId: u.tenantId, visitorId: v.id } }),
      this.prisma.recoveryContact.findMany({ where: { tenantId: u.tenantId, visitorId: v.id }, orderBy: { createdAt: 'desc' }, take: 50 }),
      this.prisma.trackingSite.findUnique({ where: { tenantId: u.tenantId } }),
    ]);
    events.reverse();
    const beh = (await this.behaviour(u.tenantId, [v.id])).get(v.id);
    const openCart = carts.find((c) => c.status === 'OPEN' || c.status === 'CONTACTED');
    const s = this.summary(v, beh, openCart?.total ?? null);
    const score = leadScore(s);

    // Pages visited: views, time and deepest scroll.
    const pages = new Map<string, { path: string; title: string | null; pageType: string; views: number; seconds: number; maxScroll: number; clicks: number; lastAt: Date }>();
    for (const e of events) {
      const p = pages.get(e.path) ?? { path: e.path, title: null, pageType: e.pageType, views: 0, seconds: 0, maxScroll: 0, clicks: 0, lastAt: e.at };
      if (e.type === 'PAGE_VIEW') { p.views++; p.title = e.productName ?? e.title ?? p.title; }
      if (e.type === 'LEAVE') { p.seconds += Math.round((e.durationMs ?? 0) / 1000); p.maxScroll = Math.max(p.maxScroll, e.scrollPct ?? 0); }
      if (e.type === 'CLICK') p.clicks++;
      p.lastAt = e.at;
      pages.set(e.path, p);
    }
    // Sessions timeline.
    const sessions = new Map<string, { sessionKey: string; startedAt: Date; endedAt: Date; events: typeof events }>();
    for (const e of events) {
      const ss = sessions.get(e.sessionKey) ?? { sessionKey: e.sessionKey, startedAt: e.at, endedAt: e.at, events: [] };
      ss.endedAt = e.at;
      ss.events.push(e);
      sessions.set(e.sessionKey, ss);
    }
    const clicks = events.filter((e) => e.type === 'CLICK' && e.x != null && e.y != null).map((e) => ({ path: e.path, x: e.x!, y: e.y!, device: e.device, element: e.element, aspect: e.docH && e.viewportW ? Math.round((e.docH / e.viewportW) * 100) / 100 : null }));

    const tenant = await this.prisma.tenant.findUniqueOrThrow({ where: { id: u.tenantId }, select: { nameAr: true } });
    const productLink = s.products[0]?.url && site?.lastOrigin ? `${site.lastOrigin}${s.products[0].url}` : null;
    const link = openCart?.checkoutUrl ?? productLink ?? site?.lastOrigin ?? null;
    const productNames = openCart ? (openCart.items as { name: string }[]).map((i) => i.name).filter(Boolean) : s.products.map((p) => p.name).slice(0, 2);
    const messages = this.withLinks(buildMessages({ stage: maxStage(s.stage, openCart?.stage as FunnelStage), customerName: v.name, storeName: tenant.nameAr, products: productNames, link }), v.phone);

    return {
      visitor: v, score, temperature: temperature(score), summary: s,
      recommendations: recommend({ ...s, stage: maxStage(s.stage, openCart?.stage as FunnelStage) }),
      messages, carts, contacts, storeOrigin: site?.lastOrigin ?? null,
      pages: [...pages.values()].sort((a, b) => b.lastAt.getTime() - a.lastAt.getTime()),
      sessions: [...sessions.values()].reverse().slice(0, 20).map((ss) => ({
        sessionKey: ss.sessionKey, startedAt: ss.startedAt, endedAt: ss.endedAt,
        events: ss.events.filter((e) => e.type !== 'SCROLL').map((e) => ({ type: e.type, path: e.path, pageType: e.pageType, title: e.title, productName: e.productName, element: e.element, step: e.step, durationMs: e.durationMs, scrollPct: e.scrollPct, at: e.at })),
      })),
      clicks,
    };
  }

  private withLinks(msgs: ReturnType<typeof buildMessages>, phone: string | null) {
    return msgs.map((m) => ({ ...m, whatsappUrl: phone ? whatsappLink(phone, m.body) : null }));
  }

  async carts(u: AuthUser, q: z.infer<typeof recoveryCartQuerySchema>) {
    const where: Prisma.AbandonedCartWhereInput = {
      tenantId: u.tenantId,
      ...(q.status ? { status: q.status } : { status: { in: ['OPEN', 'CONTACTED'] } }),
      ...(q.stage ? { stage: q.stage } : {}),
      ...(q.q ? { OR: [{ customerName: { contains: q.q, mode: 'insensitive' } }, { phone: { contains: q.q } }, { email: { contains: q.q, mode: 'insensitive' } }] } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.abandonedCart.findMany({ where, orderBy: [{ stage: 'desc' }, { cartUpdatedAt: 'desc' }], skip: (q.page - 1) * q.pageSize, take: q.pageSize }),
      this.prisma.abandonedCart.count({ where }),
    ]);
    return paged(rows.map((c) => ({ ...c, ageMinutes: c.cartUpdatedAt ? Math.round((Date.now() - c.cartUpdatedAt.getTime()) / 60_000) : null })), total, q.page, q.pageSize);
  }

  private async cartOr404(tenantId: string, id: string) {
    const c = await this.prisma.abandonedCart.findFirst({ where: { id, tenantId } });
    if (!c) throw notFound('cart');
    return c;
  }

  async cart(u: AuthUser, id: string) {
    const c = await this.cartOr404(u.tenantId, id);
    const visitor = c.visitorId ? await this.prisma.visitor.findFirst({ where: { id: c.visitorId, tenantId: u.tenantId } }) : null;
    const beh = visitor ? (await this.behaviour(u.tenantId, [visitor.id])).get(visitor.id) : undefined;
    const s: LeadSummary = visitor ? { ...this.summary(visitor, beh, c.total), stage: maxStage(c.stage as FunnelStage, visitor.stage === 'PURCHASED' ? null : (visitor.stage as FunnelStage)) }
      : { stage: c.stage as FunnelStage, sessions: 1, pageViews: 0, products: [], sizeGuideClicks: 0, contactClicks: 0, cartValue: c.total, lastSeenAt: c.cartUpdatedAt ?? c.createdAt, hasPhone: Boolean(c.phone), hasEmail: Boolean(c.email) };
    const tenant = await this.prisma.tenant.findUniqueOrThrow({ where: { id: u.tenantId }, select: { nameAr: true } });
    const items = c.items as { name: string }[];
    const contacts = await this.prisma.recoveryContact.findMany({ where: { tenantId: u.tenantId, cartId: c.id }, orderBy: { createdAt: 'desc' }, take: 50 });
    const score = leadScore(s);
    return {
      cart: c, visitorId: visitor?.id ?? null, summary: s, score, temperature: temperature(score), recommendations: recommend(s), contacts,
      messages: this.withLinks(buildMessages({ stage: s.stage, customerName: c.customerName, storeName: tenant.nameAr, products: items.map((i) => i.name), link: c.checkoutUrl }), c.phone),
    };
  }

  async messages(u: AuthUser, b: z.infer<typeof recoveryMessageSchema>) {
    const tenant = await this.prisma.tenant.findUniqueOrThrow({ where: { id: u.tenantId }, select: { nameAr: true, nameEn: true } });
    const storeName = b.locale === 'en' && tenant.nameEn ? tenant.nameEn : tenant.nameAr;
    let base: { stage: FunnelStage; name: string | null; products: string[]; link: string | null; phone: string | null };
    if (b.cartId) {
      const d = await this.cart(u, b.cartId);
      base = { stage: d.summary.stage, name: d.cart.customerName, products: (d.cart.items as { name: string }[]).map((i) => i.name), link: d.cart.checkoutUrl, phone: d.cart.phone };
    } else {
      const d = await this.visitor(u, b.visitorId!);
      const open = d.carts.find((c) => c.status === 'OPEN' || c.status === 'CONTACTED');
      const link = open?.checkoutUrl ?? (d.summary.products[0]?.url && d.storeOrigin ? `${d.storeOrigin}${d.summary.products[0].url}` : d.storeOrigin);
      base = { stage: maxStage(d.summary.stage, open?.stage as FunnelStage), name: d.visitor.name, products: open ? (open.items as { name: string }[]).map((i) => i.name) : d.summary.products.map((p) => p.name), link, phone: d.visitor.phone };
    }
    return this.withLinks(buildMessages({ stage: base.stage, customerName: base.name, storeName, products: base.products, link: base.link, offer: b.offer, couponCode: b.couponCode, locale: b.locale, audience: b.audience }), base.phone);
  }

  /**
   * Records outreach. WHATSAPP/EMAIL are delivered through the store's verified channels and only to
   * shoppers who opted in to marketing in the CRM (PDPL). MANUAL logs a message the merchant sent
   * themselves (e.g. via the wa.me link from their own WhatsApp).
   */
  async contact(u: AuthUser, b: z.infer<typeof recoveryContactSchema>) {
    const target = b.cartId ? await this.cartOr404(u.tenantId, b.cartId) : await this.visitorOr404(u.tenantId, b.visitorId!);
    const phone = (target as AbandonedCart | Visitor).phone;
    const email = (target as AbandonedCart | Visitor).email;
    let status = 'LOGGED';
    let error: string | null = null;
    let recipient: string | null = null;
    if (b.channel !== 'MANUAL') {
      recipient = b.channel === 'WHATSAPP' ? phone : email;
      if (!recipient) throw new AppError(422, 'RECIPIENT_MISSING', 'No contact details for this channel');
      const consent = await this.prisma.customer.count({
        where: { tenantId: u.tenantId, acceptsMarketing: true, ...(b.channel === 'WHATSAPP' ? { phone: recipient } : { email: recipient }) },
      });
      if (!consent) throw new AppError(422, 'CONSENT_REQUIRED', 'This shopper has not opted in to marketing messages. Use your own WhatsApp (manual) instead.');
      const r = await this.sender.send(u.tenantId, b.channel, recipient, b.message, b.subject);
      status = r.status;
      error = r.error ?? null;
      if (r.status === 'NOT_SENT') throw new AppError(503, r.error === 'CHANNEL_NOT_CONNECTED' ? 'INTEGRATION_NOT_CONNECTED' : r.error ?? 'NOT_SENT', 'Channel not available');
    }
    const row = await this.prisma.recoveryContact.create({
      data: { tenantId: u.tenantId, visitorId: b.visitorId ?? null, cartId: b.cartId ?? null, channel: b.channel, recipient, subject: b.subject ?? null, body: b.message, status, error, createdById: u.userId },
    });
    if (status !== 'FAILED') await this.mark(u.tenantId, b, 'CONTACTED');
    await this.audit.log(u, 'recovery.contacted', b.cartId ? 'AbandonedCart' : 'Visitor', b.cartId ?? b.visitorId, { channel: b.channel, status });
    return row;
  }

  private async mark(tenantId: string, b: { visitorId?: string; cartId?: string }, status: RecoveryStatus) {
    const data = { status, ...(status === 'CONTACTED' ? { contactedAt: new Date() } : {}), ...(status === 'RECOVERED' && b.cartId ? { recoveredAt: new Date() } : {}) };
    if (b.cartId) await this.prisma.abandonedCart.updateMany({ where: { id: b.cartId, tenantId, status: { not: 'RECOVERED' } }, data });
    else await this.prisma.visitor.updateMany({ where: { id: b.visitorId, tenantId, status: { not: 'RECOVERED' } }, data });
  }

  async setVisitorStatus(u: AuthUser, id: string, status: RecoveryStatus) {
    await this.visitorOr404(u.tenantId, id);
    await this.prisma.visitor.update({ where: { id }, data: { status, ...(status === 'CONTACTED' ? { contactedAt: new Date() } : {}) } });
    return { ok: true };
  }
  async setCartStatus(u: AuthUser, id: string, status: RecoveryStatus) {
    await this.cartOr404(u.tenantId, id);
    await this.prisma.abandonedCart.update({ where: { id }, data: { status, ...(status === 'CONTACTED' ? { contactedAt: new Date() } : {}), ...(status === 'RECOVERED' ? { recoveredAt: new Date() } : {}) } });
    return { ok: true };
  }

  // ───────────────────────────── Heatmaps ─────────────────────────────

  async pages(u: AuthUser, days: number) {
    const from = since(days);
    const rows = await this.prisma.$queryRaw<{ path: string; pageType: string; title: string | null; views: number; visitors: number; clicks: number; avgScroll: number | null; avgSeconds: number | null }[]>(Prisma.sql`
      SELECT path,
        max("pageType") AS "pageType",
        max(coalesce("productName", title)) AS title,
        count(*) FILTER (WHERE type = 'PAGE_VIEW')::int AS views,
        count(DISTINCT "visitorId") FILTER (WHERE type = 'PAGE_VIEW')::int AS visitors,
        count(*) FILTER (WHERE type = 'CLICK')::int AS clicks,
        round(avg("scrollPct") FILTER (WHERE type = 'LEAVE'))::int AS "avgScroll",
        round(avg("durationMs") FILTER (WHERE type = 'LEAVE') / 1000)::int AS "avgSeconds"
      FROM "VisitorEvent"
      WHERE "tenantId" = ${u.tenantId} AND at >= ${from}
      GROUP BY path
      HAVING count(*) FILTER (WHERE type = 'PAGE_VIEW') > 0
      ORDER BY views DESC
      LIMIT 50`);
    return rows;
  }

  async heatmap(u: AuthUser, q: z.infer<typeof heatmapQuerySchema>) {
    const from = since(q.days);
    const device: Prisma.VisitorEventWhereInput = q.device === 'mobile' ? { device: 'mobile' } : q.device === 'desktop' ? { device: { in: ['desktop', 'tablet'] } } : {};
    const base = { tenantId: u.tenantId, path: q.path, at: { gte: from }, ...device };
    const [clicks, leaves, views, site] = await Promise.all([
      this.prisma.visitorEvent.findMany({ where: { ...base, type: 'CLICK', x: { not: null }, y: { not: null } }, select: { x: true, y: true, element: true, docH: true, viewportW: true }, take: 20_000, orderBy: { at: 'desc' } }),
      this.prisma.visitorEvent.findMany({ where: { ...base, type: 'LEAVE' }, select: { scrollPct: true, durationMs: true }, take: 20_000 }),
      this.prisma.visitorEvent.count({ where: { ...base, type: 'PAGE_VIEW' } }),
      this.prisma.trackingSite.findUnique({ where: { tenantId: u.tenantId } }),
    ]);
    // 100×100 grid of click density (cells of 1% width × 1% page height).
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
    const reach = [25, 50, 75, 100].map((t) => ({ depth: t, share: leaves.length ? Math.round((leaves.filter((l) => (l.scrollPct ?? 0) >= t - 2).length / leaves.length) * 100) : 0 }));
    return {
      path: q.path, views, clicks: clicks.length,
      points: [...grid.entries()].map(([k, v]) => { const [x, y] = k.split(':').map(Number); return { x: x * 10 + 5, y: y * 10 + 5, v }; }),
      aspect: ratios.length ? ratios[Math.floor(ratios.length / 2)] : q.device === 'mobile' ? 4 : 2.5,
      scrollReach: reach,
      avgSeconds: leaves.length ? Math.round(leaves.reduce((a, l) => a + (l.durationMs ?? 0), 0) / leaves.length / 1000) : 0,
      topElements: [...elements.entries()].sort((a, b) => b[1] - a[1]).slice(0, 15).map(([element, count]) => ({ element, count, intent: clickIntent(element) })),
      pageUrl: site?.lastOrigin ? `${site.lastOrigin}${q.path}` : null,
    };
  }
}

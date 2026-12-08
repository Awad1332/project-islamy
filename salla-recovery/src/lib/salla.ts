import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Salla Admin API v2 helpers for customer recovery.
 *
 * Field names follow Salla's published v2 API (abandoned carts, customers, webhooks). Parsing is
 * deliberately defensive: every field is optional and several known shapes are accepted (money as
 * `{ amount, currency }` or a number, dates as `{ date, timezone }` or ISO strings), so a payload
 * that differs slightly still maps instead of failing the whole sync.
 */

export const SALLA_API = 'https://api.salla.dev/admin/v2';

export interface MappedCart {
  sallaCartId: string;
  sallaCustomerId: string | null;
  customerName: string | null;
  phone: string | null;
  email: string | null;
  city: string | null;
  items: { productId: string | null; name: string; quantity: number; price: number; url: string | null; image: string | null }[];
  total: number;
  currency: string;
  checkoutUrl: string | null;
  cartCreatedAt: Date | null;
  cartUpdatedAt: Date | null;
}

type Any = Record<string, any>;

/** SAR amount (number, numeric string or {amount}) → integer halalas. */
export function toHalalas(v: unknown): number {
  const raw = v && typeof v === 'object' ? (v as Any).amount : v;
  const n = typeof raw === 'string' ? Number(raw.replace(/[^\d.]/g, '')) : Number(raw);
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
}

/** Salla dates: "2026-12-08 10:00:00.000000" (Asia/Riyadh) inside {date}, or ISO strings. */
export function toDate(v: unknown): Date | null {
  const raw = v && typeof v === 'object' ? (v as Any).date : v;
  if (typeof raw !== 'string' && typeof raw !== 'number') return null;
  let s = String(raw).trim();
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(s) && !/[zZ]|[+-]\d{2}:?\d{2}$/.test(s)) s = `${s.replace(' ', 'T').slice(0, 19)}+03:00`;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function phoneOf(c: Any | undefined | null): string | null {
  if (!c) return null;
  const mobile = c.mobile ?? c.phone;
  if (!mobile) return null;
  const code = String(c.mobile_code ?? c.mobile_code_country ?? '').replace(/[^\d+]/g, '');
  const m = String(mobile).replace(/[^\d+]/g, '');
  if (m.startsWith('+') || m.startsWith('00')) return m;
  if (code && !m.startsWith(code.replace('+', ''))) return `${code.startsWith('+') ? code : `+${code}`}${m.replace(/^0/, '')}`;
  return m;
}

export function nameOf(c: Any | undefined | null): string | null {
  if (!c) return null;
  const full = c.name ?? [c.first_name, c.last_name].filter(Boolean).join(' ');
  return full ? String(full).trim().slice(0, 150) || null : null;
}

export function mapCart(c: Any): MappedCart | null {
  if (c?.id == null) return null;
  const customer = (c.customer ?? {}) as Any;
  const items = (Array.isArray(c.items) ? c.items : Array.isArray(c.products) ? c.products : []) as Any[];
  const total = c.total ?? c.amounts?.total ?? c.total_amount ?? c.subtotal;
  const currency = (total && typeof total === 'object' && total.currency) || c.currency || 'SAR';
  return {
    sallaCartId: String(c.id),
    sallaCustomerId: customer.id != null ? String(customer.id) : null,
    customerName: nameOf(customer),
    phone: phoneOf(customer),
    email: customer.email ? String(customer.email).slice(0, 200) : null,
    city: customer.city ? String(customer.city).slice(0, 100) : null,
    items: items.slice(0, 50).map((i) => {
      const p = (i.product ?? {}) as Any;
      return {
        productId: (i.product_id ?? p.id) != null ? String(i.product_id ?? p.id) : null,
        name: String(i.name ?? p.name ?? '').slice(0, 200),
        quantity: Number(i.quantity ?? 1) || 1,
        price: toHalalas(i.amounts?.price_without_tax ?? i.price ?? i.amount ?? p.price),
        url: (p.url ?? i.url ?? null) as string | null,
        image: (p.thumbnail ?? p.image?.url ?? i.thumbnail ?? null) as string | null,
      };
    }),
    total: toHalalas(total),
    currency: String(currency).slice(0, 3),
    checkoutUrl: (c.checkout_url ?? c.cart_url ?? c.url ?? null) as string | null,
    cartCreatedAt: toDate(c.created_at),
    cartUpdatedAt: toDate(c.updated_at) ?? toDate(c.created_at),
  };
}

/** Fetches abandoned carts page by page (capped) using a merchant access token. */
export async function fetchAbandonedCarts(accessToken: string, maxPages = 10): Promise<MappedCart[]> {
  const out: MappedCart[] = [];
  for (let page = 1; page <= maxPages; page++) {
    const res = await fetch(`${SALLA_API}/carts/abandoned?page=${page}`, {
      headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) throw new Error(`Salla abandoned carts HTTP ${res.status}`);
    const json = (await res.json()) as Any;
    const rows = (Array.isArray(json.data) ? json.data : []) as Any[];
    for (const r of rows) {
      const m = mapCart(r);
      if (m) out.push(m);
    }
    const pg = json.pagination ?? json.meta?.pagination ?? {};
    const totalPages = Number(pg.totalPages ?? pg.total_pages ?? pg.last_page ?? 1);
    if (!rows.length || page >= totalPages) break;
  }
  return out;
}

/** Salla "Signature" webhook strategy: hex HMAC-SHA256 of the raw body with the webhook secret. */
export function verifySallaSignature(raw: Buffer | undefined, signature: string | undefined, secret: string): boolean {
  if (!raw || !signature || !secret) return false;
  const expected = createHmac('sha256', secret).update(raw).digest('hex');
  const a = Buffer.from(expected);
  const b = Buffer.from(signature.trim().replace(/^sha256=/, ''));
  return a.length === b.length && timingSafeEqual(a, b);
}

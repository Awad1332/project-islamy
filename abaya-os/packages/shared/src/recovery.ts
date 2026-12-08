import { z } from 'zod';

/**
 * Customer recovery (استرجاع العملاء): pure logic shared by the API and the web app.
 *
 * - Funnel stages a shopper can reach on the storefront, from browsing to payment.
 * - Page classification for Salla storefront URLs.
 * - Lead score, recommendations ("what should we do to convert this shopper?")
 *   and ready-to-send professional messages.
 *
 * Everything here is deterministic and side-effect free so it can be unit-tested.
 */

export const FUNNEL_STAGES = [
  'BROWSED', 'VIEWED_PRODUCT', 'ADDED_TO_CART', 'VIEWED_CART', 'STARTED_CHECKOUT', 'SHIPPING', 'PAYMENT', 'PURCHASED',
] as const;
export type FunnelStage = (typeof FUNNEL_STAGES)[number];

export const TRACK_EVENT_TYPES = ['PAGE_VIEW', 'CLICK', 'SCROLL', 'ADD_TO_CART', 'CHECKOUT', 'PURCHASE', 'IDENTIFY', 'LEAVE'] as const;
export type TrackEventType = (typeof TRACK_EVENT_TYPES)[number];

export const PAGE_TYPES = ['HOME', 'PRODUCT', 'CATEGORY', 'CART', 'CHECKOUT', 'THANK_YOU', 'SEARCH', 'ACCOUNT', 'BLOG', 'PAGE', 'OTHER'] as const;
export type PageType = (typeof PAGE_TYPES)[number];

export const RECOVERY_STATUSES = ['OPEN', 'CONTACTED', 'RECOVERED', 'DISMISSED'] as const;
export type RecoveryStatus = (typeof RECOVERY_STATUSES)[number];

export function stageRank(s: FunnelStage): number {
  return FUNNEL_STAGES.indexOf(s);
}
export function maxStage(...stages: (FunnelStage | null | undefined)[]): FunnelStage {
  let best: FunnelStage = 'BROWSED';
  for (const s of stages) if (s && stageRank(s) > stageRank(best)) best = s;
  return best;
}

/** Strips a leading locale segment (/ar, /en) and trailing slash. */
function normalizePath(path: string): string {
  let p = (path || '/').split(/[?#]/)[0].toLowerCase();
  try { p = decodeURIComponent(p); } catch { /* keep raw */ }
  p = p.replace(/^\/(ar|en)(?=\/|$)/, '') || '/';
  if (p.length > 1) p = p.replace(/\/+$/, '');
  return p || '/';
}

/**
 * Classifies a Salla storefront path. Salla product URLs end in `/p<id>`, categories in `/c<id>`.
 * Checkout sub-steps are detected from the path (…/shipping, …/payment) when the theme exposes them.
 */
export function classifyPage(path: string): PageType {
  const p = normalizePath(path);
  if (p === '/') return 'HOME';
  if (/(thank-?you|order-?(completed|success)|\/success$|payment-?success)/.test(p)) return 'THANK_YOU';
  if (/(^|\/)checkout(\/|$)|(^|\/)payment(\/|$)|(^|\/)shipping(\/|$)/.test(p)) return 'CHECKOUT';
  if (/(^|\/)cart(\/|$)/.test(p)) return 'CART';
  if (/\/p\d+$/.test(p) || /^\/products?\//.test(p)) return 'PRODUCT';
  if (/\/c\d+$/.test(p) || /^\/(categories|category|brands?)(\/|$)/.test(p)) return 'CATEGORY';
  if (/(^|\/)search(\/|$)/.test(p)) return 'SEARCH';
  if (/^\/(profile|customer|account|orders|wishlist|notifications|login|register)(\/|$)/.test(p)) return 'ACCOUNT';
  if (/^\/(blog|articles?)(\/|$)/.test(p)) return 'BLOG';
  if (/^\/(p|pages?)\//.test(p)) return 'PAGE';
  return 'OTHER';
}

/** Checkout sub-step from the path, or null. */
export function checkoutStep(path: string): FunnelStage | null {
  const p = normalizePath(path);
  if (/payment/.test(p)) return 'PAYMENT';
  if (/(shipping|address|delivery)/.test(p)) return 'SHIPPING';
  if (/checkout/.test(p)) return 'STARTED_CHECKOUT';
  return null;
}

export interface StageEvent { type: TrackEventType | string; pageType?: string | null; path?: string | null; step?: string | null }

/** Furthest funnel stage reached across a list of tracked events. */
export function stageFromEvents(events: StageEvent[]): FunnelStage {
  let s: FunnelStage = 'BROWSED';
  for (const e of events) {
    let cur: FunnelStage | null = null;
    if (e.type === 'PURCHASE' || e.pageType === 'THANK_YOU') cur = 'PURCHASED';
    else if (e.type === 'CHECKOUT') cur = (e.step && (FUNNEL_STAGES as readonly string[]).includes(e.step) ? (e.step as FunnelStage) : null) ?? (e.path ? checkoutStep(e.path) : null) ?? 'STARTED_CHECKOUT';
    else if (e.type === 'ADD_TO_CART') cur = 'ADDED_TO_CART';
    else if (e.type === 'PAGE_VIEW') {
      if (e.pageType === 'CHECKOUT') cur = (e.path ? checkoutStep(e.path) : null) ?? 'STARTED_CHECKOUT';
      else if (e.pageType === 'CART') cur = 'VIEWED_CART';
      else if (e.pageType === 'PRODUCT') cur = 'VIEWED_PRODUCT';
    }
    if (cur) s = maxStage(s, cur);
  }
  return s;
}

// ───────────────────────────── Lead profile ─────────────────────────────

export interface LeadSummary {
  stage: FunnelStage;
  sessions: number;
  pageViews: number;
  /** Product views, most viewed first. */
  products: { name: string; views: number; url?: string | null }[];
  sizeGuideClicks: number;
  contactClicks: number;
  /** Cart value in halalas (SAR × 100), if known. */
  cartValue?: number | null;
  lastSeenAt: Date | string;
  hasPhone: boolean;
  hasEmail: boolean;
  /** Seconds actively on site (sum of page durations). */
  activeSeconds?: number;
}

export type Temperature = 'HOT' | 'WARM' | 'COLD';

const STAGE_WEIGHT: Record<FunnelStage, number> = {
  BROWSED: 5, VIEWED_PRODUCT: 20, ADDED_TO_CART: 45, VIEWED_CART: 50, STARTED_CHECKOUT: 65, SHIPPING: 75, PAYMENT: 85, PURCHASED: 0,
};

/** 0–100 purchase-intent score. */
export function leadScore(l: LeadSummary, now: Date = new Date()): number {
  if (l.stage === 'PURCHASED') return 0;
  let s = STAGE_WEIGHT[l.stage];
  s += Math.min(3, Math.max(0, l.sessions - 1)) * 5;
  s += Math.min(10, l.products.reduce((a, p) => a + p.views, 0) * 2);
  if (l.sizeGuideClicks > 0) s += 5;
  if (l.contactClicks > 0) s += 5;
  const hours = (now.getTime() - new Date(l.lastSeenAt).getTime()) / 3_600_000;
  if (hours <= 24) s += 10;
  else if (hours <= 72) s += 5;
  else if (hours > 24 * 14) s -= 15;
  const value = l.cartValue ?? 0;
  if (value >= 100_000) s += 10;
  else if (value >= 50_000) s += 5;
  return Math.max(0, Math.min(100, Math.round(s)));
}

export function temperature(score: number): Temperature {
  return score >= 70 ? 'HOT' : score >= 40 ? 'WARM' : 'COLD';
}

// ───────────────────────────── Recommendations ─────────────────────────────

export type RecommendationCode =
  | 'PAYMENT_FRICTION' | 'SHIPPING_CONCERN' | 'CHECKOUT_HELP' | 'CART_REMINDER' | 'PRODUCT_HESITATION'
  | 'SIZE_DOUBT' | 'HIGH_VALUE_CALL' | 'RETURNING_OFFER' | 'WANTED_TO_TALK' | 'RETARGET_ONLY' | 'CAPTURE_CONTACT';

export interface RecoveryRecommendation {
  code: RecommendationCode;
  priority: 1 | 2 | 3;
  titleAr: string; titleEn: string;
  whyAr: string; whyEn: string;
  actionAr: string; actionEn: string;
}

const REC: Record<RecommendationCode, Omit<RecoveryRecommendation, 'code' | 'priority'>> = {
  PAYMENT_FRICTION: {
    titleAr: 'توقّف عند الدفع', titleEn: 'Stopped at payment',
    whyAr: 'وصل لآخر خطوة ثم خرج — غالباً مشكلة في وسيلة الدفع أو تردد في المبلغ.',
    whyEn: 'Reached the last step and left — usually a payment-method issue or hesitation about the amount.',
    actionAr: 'تواصل خلال ساعة، اعرض وسائل بديلة (مدى، أبل باي، التقسيط عبر تابي/تمارا، التحويل البنكي) وأرسل رابط إكمال الطلب مباشرة.',
    actionEn: 'Reach out within the hour, offer alternatives (mada, Apple Pay, Tabby/Tamara instalments, bank transfer) and send the direct checkout link.',
  },
  SHIPPING_CONCERN: {
    titleAr: 'تردد في الشحن', titleEn: 'Shipping hesitation',
    whyAr: 'توقّف عند خطوة الشحن — تكلفة الشحن أو مدة التوصيل هي السبب الأكثر شيوعاً.',
    whyEn: 'Stopped at the shipping step — shipping cost or delivery time is the most common reason.',
    actionAr: 'وضّح مدة التوصيل لمدينته، واعرض شحناً مجانياً أو مخفّضاً لهذا الطلب إن كان الهامش يسمح.',
    actionEn: 'Clarify delivery time to their city and offer free or discounted shipping for this order if margin allows.',
  },
  CHECKOUT_HELP: {
    titleAr: 'بدأ إتمام الطلب ولم يكمل', titleEn: 'Started checkout, did not finish',
    whyAr: 'دخل صفحة إتمام الطلب — قد يكون تعثّر في تسجيل الدخول أو إدخال العنوان.',
    whyEn: 'Entered checkout — may have struggled with login or address entry.',
    actionAr: 'أرسل رابط السلة المباشر واعرض إتمام الطلب عنه عبر واتساب.',
    actionEn: 'Send the direct cart link and offer to complete the order for them over WhatsApp.',
  },
  CART_REMINDER: {
    titleAr: 'سلة تنتظر', titleEn: 'Cart waiting',
    whyAr: 'أضاف منتجات للسلة ولم يبدأ الدفع.',
    whyEn: 'Added items to the cart but did not start checkout.',
    actionAr: 'تذكير لطيف بالمنتجات مع صورها ورابط السلة، وذكر سياسة الاستبدال والاسترجاع لطمأنته.',
    actionEn: 'A gentle reminder with product photos and the cart link, mentioning the exchange/return policy for reassurance.',
  },
  PRODUCT_HESITATION: {
    titleAr: 'متردد في منتج معيّن', titleEn: 'Hesitating on a product',
    whyAr: 'شاهد نفس المنتج أكثر من مرة دون إضافته للسلة.',
    whyEn: 'Viewed the same product several times without adding it to the cart.',
    actionAr: 'أرسل صوراً/فيديو إضافياً للمنتج وتفاصيل القماش، واعرض استشارة سريعة.',
    actionEn: 'Send extra photos/video and fabric details, and offer a quick consultation.',
  },
  SIZE_DOUBT: {
    titleAr: 'متردد في المقاس', titleEn: 'Unsure about size',
    whyAr: 'فتح دليل المقاسات — عدم التأكد من المقاس من أكبر أسباب ترك الشراء في الأزياء.',
    whyEn: 'Opened the size guide — size uncertainty is a top reason for fashion drop-off.',
    actionAr: 'اعرض اقتراح المقاس حسب الطول والوزن، وأكّد إمكانية الاستبدال المجاني للمقاس.',
    actionEn: 'Offer a size recommendation from height and weight, and confirm free size exchange.',
  },
  HIGH_VALUE_CALL: {
    titleAr: 'سلة عالية القيمة', titleEn: 'High-value cart',
    whyAr: 'قيمة السلة مرتفعة — يستحق تواصلاً شخصياً.',
    whyEn: 'High cart value — worth a personal touch.',
    actionAr: 'اتصال أو رسالة صوتية من فريق المبيعات، مع هدية بسيطة أو تغليف مميز.',
    actionEn: 'A call or voice note from the sales team, with a small gift or premium wrapping.',
  },
  RETURNING_OFFER: {
    titleAr: 'زائر متكرر لم يشترِ', titleEn: 'Returning visitor, no purchase',
    whyAr: 'زار المتجر عدة مرات — مهتم لكن ينتظر دافعاً.',
    whyEn: 'Visited several times — interested but waiting for a nudge.',
    actionAr: 'أرسل كود خصم شخصي محدود المدة (مثلاً 10% لمدة 48 ساعة).',
    actionEn: 'Send a personal time-limited discount code (e.g. 10% for 48 hours).',
  },
  WANTED_TO_TALK: {
    titleAr: 'حاول التواصل معكم', titleEn: 'Tried to contact you',
    whyAr: 'ضغط على زر واتساب أو التواصل — لديه سؤال قبل الشراء.',
    whyEn: 'Clicked WhatsApp/contact — has a question before buying.',
    actionAr: 'بادر بالرد فوراً واسأله إن كان يحتاج مساعدة في الاختيار.',
    actionEn: 'Reply right away and ask if they need help choosing.',
  },
  RETARGET_ONLY: {
    titleAr: 'اهتمام مبدئي', titleEn: 'Early interest',
    whyAr: 'زيارة قصيرة — التواصل المباشر قد يكون مزعجاً.',
    whyEn: 'Short visit — direct contact may feel intrusive.',
    actionAr: 'أضفه لجمهور إعادة الاستهداف (سناب، تيك توك، ميتا) بدلاً من مراسلته.',
    actionEn: 'Add to a retargeting audience (Snap, TikTok, Meta) instead of messaging.',
  },
  CAPTURE_CONTACT: {
    titleAr: 'لا توجد بيانات تواصل', titleEn: 'No contact details',
    whyAr: 'زائر غير مسجّل — لا يمكن مراسلته مباشرة.',
    whyEn: 'Anonymous visitor — cannot be messaged directly.',
    actionAr: 'فعّل نافذة "سجّل واحصل على خصم" أو الدخول بالجوال في المتجر لالتقاط بيانات الزوار المهتمين.',
    actionEn: 'Enable a "sign up for a discount" popup or mobile login in the store to capture interested visitors.',
  },
};

export function recommend(l: LeadSummary): RecoveryRecommendation[] {
  const out: RecoveryRecommendation[] = [];
  const add = (code: RecommendationCode, priority: 1 | 2 | 3) => out.push({ code, priority, ...REC[code] });
  if (l.stage === 'PURCHASED') return out;
  if (l.stage === 'PAYMENT') add('PAYMENT_FRICTION', 1);
  else if (l.stage === 'SHIPPING') add('SHIPPING_CONCERN', 1);
  else if (l.stage === 'STARTED_CHECKOUT') add('CHECKOUT_HELP', 1);
  else if (l.stage === 'ADDED_TO_CART' || l.stage === 'VIEWED_CART') add('CART_REMINDER', 1);
  if (l.contactClicks > 0) add('WANTED_TO_TALK', 1);
  if (l.sizeGuideClicks > 0) add('SIZE_DOUBT', 2);
  if ((l.cartValue ?? 0) >= 100_000) add('HIGH_VALUE_CALL', 2);
  if (l.stage === 'VIEWED_PRODUCT' && (l.products[0]?.views ?? 0) >= 2) add('PRODUCT_HESITATION', 2);
  if (l.sessions >= 3) add('RETURNING_OFFER', 2);
  if (l.stage === 'BROWSED' || (l.stage === 'VIEWED_PRODUCT' && l.pageViews <= 2 && l.sessions <= 1)) add('RETARGET_ONLY', 3);
  if (!l.hasPhone && !l.hasEmail) add('CAPTURE_CONTACT', 3);
  return out.sort((a, b) => a.priority - b.priority);
}

// ───────────────────────────── Messages ─────────────────────────────

export type MessageKind = 'REMINDER' | 'HELP' | 'OFFER';
export interface MessageInput {
  stage: FunnelStage;
  customerName?: string | null;
  storeName: string;
  products?: string[];
  /** Checkout/cart link, product link or store link. */
  link?: string | null;
  /** e.g. "10%" or "شحن مجاني"; when set the OFFER variant uses it. */
  offer?: string | null;
  couponCode?: string | null;
  locale?: 'ar' | 'en';
  /** Grammatical gender used in Arabic. Default feminine (abaya stores). */
  audience?: 'f' | 'm';
}
export interface RecoveryMessage { kind: MessageKind; subject: string; body: string }

function firstName(n?: string | null) {
  return (n ?? '').trim().split(/\s+/)[0] || '';
}
function joinAr(items: string[]) {
  if (items.length <= 1) return items[0] ?? '';
  return `${items.slice(0, -1).join('، ')} و${items[items.length - 1]}`;
}

/** Builds three professional message variants (reminder, help, offer) for a stage. */
export function buildMessages(m: MessageInput): RecoveryMessage[] {
  return (m.locale ?? 'ar') === 'en' ? buildEn(m) : buildAr(m);
}

function buildAr(m: MessageInput): RecoveryMessage[] {
  const f = (m.audience ?? 'f') === 'f';
  const g = (fem: string, masc: string) => (f ? fem : masc);
  const name = firstName(m.customerName);
  const hello = name ? `أهلاً ${name} 🌸` : `أهلاً بك${g('ِ', '')} 🌸`;
  const products = (m.products ?? []).filter(Boolean).slice(0, 2);
  const what = products.length ? `«${joinAr(products)}»` : g('اختياراتكِ', 'اختياراتك');
  const link = m.link ? `\n\n${m.link}` : '';
  const sign = `\n\nفريق ${m.storeName}`;

  let reason: string;
  let help: string;
  switch (m.stage) {
    case 'PAYMENT':
      reason = `لاحظنا أن طلب${g('كِ', 'ك')} ${what} وصل لخطوة الدفع ولم يكتمل.`;
      help = `إذا واجهت${g('ِ', '')} أي صعوبة في الدفع، يسعدنا مساعدت${g('كِ', 'ك')}: نوفّر مدى وأبل باي والتقسيط والتحويل البنكي، ويمكننا إكمال الطلب عن${g('كِ', 'ك')} هنا مباشرة.`;
      break;
    case 'SHIPPING':
      reason = `لاحظنا أن طلب${g('كِ', 'ك')} ${what} توقّف عند خطوة الشحن.`;
      help = `يسعدنا توضيح مدة التوصيل لمدينت${g('كِ', 'ك')} وخيارات الشحن المتاحة — فقط أرسل${g('ي', '')} لنا اسم المدينة.`;
      break;
    case 'STARTED_CHECKOUT':
      reason = `بدأت${g('ِ', '')} إتمام طلب${g('كِ', 'ك')} ${what} ولم يكتمل بعد.`;
      help = `إذا احتجت${g('ِ', '')} مساعدة في التسجيل أو إدخال العنوان، نقدر نكمل الطلب عن${g('كِ', 'ك')} هنا خلال دقيقة.`;
      break;
    case 'ADDED_TO_CART':
    case 'VIEWED_CART':
      reason = `${what} ما زالت في سلت${g('كِ', 'ك')} بانتظار${g('كِ', 'ك')}.`;
      help = `إذا عند${g('كِ', 'ك')} أي سؤال عن المقاس أو القماش أو التوصيل، نحن هنا للمساعدة. ويمكن${g('كِ', 'ك')} الاستبدال بسهولة إذا لم يناسب${g('كِ', 'ك')} المقاس.`;
      break;
    case 'VIEWED_PRODUCT':
      reason = `سعدنا باهتمام${g('كِ', 'ك')} بـ ${what}.`;
      help = `يسعدنا إرسال صور وفيديو إضافي أو مساعدت${g('كِ', 'ك')} في اختيار المقاس المناسب — فقط أرسل${g('ي', '')} لنا طول${g('كِ', 'ك')} ووزن${g('كِ', 'ك')} التقريبي.`;
      break;
    default:
      reason = `شكراً لزيارت${g('كِ', 'ك')} متجر ${m.storeName}.`;
      help = `إذا كنت${g('ِ', '')} تبحث${g('ين', '')} عن قطعة معيّنة، أخبرنا ونساعد${g('كِ', 'ك')} في الاختيار.`;
  }

  const offerText = m.offer
    ? `وتقديراً لاهتمام${g('كِ', 'ك')}، جهّزنا لك${g('ِ', '')} ${m.offer}${m.couponCode ? ` بالكود ${m.couponCode}` : ''} صالح لمدة 48 ساعة.`
    : `وتقديراً لاهتمام${g('كِ', 'ك')}، جهّزنا لك${g('ِ', '')} خصماً خاصاً${m.couponCode ? ` بالكود ${m.couponCode}` : ' [اكتب العرض هنا]'} صالح لمدة 48 ساعة.`;

  return [
    { kind: 'REMINDER', subject: `${what} بانتظار${g('كِ', 'ك')} في ${m.storeName}`, body: `${hello}\n${reason}\nيمكن${g('كِ', 'ك')} إكمال طلب${g('كِ', 'ك')} بسهولة من الرابط:${link || ' [رابط السلة]'}${sign}` },
    { kind: 'HELP', subject: `هل نساعد${g('كِ', 'ك')} في إكمال طلب${g('كِ', 'ك')}؟`, body: `${hello}\n${reason}\n${help}${link}${sign}` },
    { kind: 'OFFER', subject: `عرض خاص لك${g('ِ', '')} من ${m.storeName}`, body: `${hello}\n${reason}\n${offerText}${link}${sign}` },
  ];
}

function buildEn(m: MessageInput): RecoveryMessage[] {
  const name = firstName(m.customerName);
  const hello = name ? `Hi ${name} 🌸` : 'Hi there 🌸';
  const products = (m.products ?? []).filter(Boolean).slice(0, 2);
  const what = products.length ? `“${products.join('” and “')}”` : 'your picks';
  const link = m.link ? `\n\n${m.link}` : '';
  const sign = `\n\nThe ${m.storeName} team`;
  const reasons: Partial<Record<FunnelStage, [string, string]>> = {
    PAYMENT: [`We noticed your order for ${what} reached payment but wasn't completed.`, 'If anything went wrong with payment, we can help: we accept mada, Apple Pay, instalments and bank transfer, and can complete the order for you right here.'],
    SHIPPING: [`We noticed your order for ${what} stopped at the shipping step.`, 'Happy to confirm delivery time to your city and the shipping options — just send us your city.'],
    STARTED_CHECKOUT: [`You started checking out ${what} but didn't finish.`, 'If login or the address form gave you trouble, we can complete the order for you here in a minute.'],
    ADDED_TO_CART: [`${what} are still waiting in your cart.`, 'Any questions about size, fabric or delivery? We are here to help — and size exchanges are easy.'],
    VIEWED_CART: [`${what} are still waiting in your cart.`, 'Any questions about size, fabric or delivery? We are here to help — and size exchanges are easy.'],
    VIEWED_PRODUCT: [`Thanks for your interest in ${what}.`, 'We can send more photos or a video, or help you pick the right size — just share your height and approximate weight.'],
  };
  const [reason, help] = reasons[m.stage] ?? [`Thanks for visiting ${m.storeName}.`, 'Looking for something specific? Tell us and we will help you choose.'];
  const offerText = `As a thank-you, here is ${m.offer ?? 'a special discount [describe offer]'}${m.couponCode ? ` with code ${m.couponCode}` : ''}, valid for 48 hours.`;
  return [
    { kind: 'REMINDER', subject: `${what} are waiting for you at ${m.storeName}`, body: `${hello}\n${reason}\nYou can complete your order here:${link || ' [cart link]'}${sign}` },
    { kind: 'HELP', subject: 'Can we help you complete your order?', body: `${hello}\n${reason}\n${help}${link}${sign}` },
    { kind: 'OFFER', subject: `A special offer from ${m.storeName}`, body: `${hello}\n${reason}\n${offerText}${link}${sign}` },
  ];
}

/** Saudi-friendly WhatsApp deep link (wa.me) for manual one-to-one sending. */
export function whatsappLink(phone: string, text: string): string | null {
  let d = phone.replace(/[^\d]/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  if (d.startsWith('05') && d.length === 10) d = `966${d.slice(1)}`;
  else if (d.startsWith('5') && d.length === 9) d = `966${d}`;
  if (d.length < 8) return null;
  return `https://wa.me/${d}?text=${encodeURIComponent(text)}`;
}

/** Recognises clicks on size-guide / contact elements from their visible text or link. */
export function clickIntent(text?: string | null, href?: string | null): 'SIZE_GUIDE' | 'CONTACT' | null {
  const t = `${text ?? ''} ${href ?? ''}`.toLowerCase();
  if (/(دليل المقاس|جدول المقاس|المقاسات|size ?guide|size ?chart)/.test(t)) return 'SIZE_GUIDE';
  if (/(wa\.me|whatsapp|واتس|تواصل|اتصل|contact|tel:)/.test(t)) return 'CONTACT';
  return null;
}

// ───────────────────────────── Input schemas ─────────────────────────────

/** One beacon from the storefront tracker (short keys keep payloads small). */
export const trackEventSchema = z.object({
  t: z.enum(TRACK_EVENT_TYPES),
  p: z.string().max(500).default('/'),
  ti: z.string().max(200).optional(),
  x: z.number().int().min(0).max(1000).optional(),
  y: z.number().int().min(0).max(1000).optional(),
  vw: z.number().int().min(0).max(10000).optional(),
  dh: z.number().int().min(0).max(100000).optional(),
  sp: z.number().int().min(0).max(100).optional(),
  d: z.number().int().min(0).max(86_400_000).optional(),
  el: z.string().max(120).optional(),
  hr: z.string().max(300).optional(),
  pid: z.string().max(64).optional(),
  pn: z.string().max(200).optional(),
  pr: z.number().min(0).max(10_000_000).optional(),
  st: z.enum(FUNNEL_STAGES).optional(),
  ts: z.number().int().optional(),
});
export const trackBatchSchema = z.object({
  v: z.string().min(8).max(64).regex(/^[\w-]+$/),
  s: z.string().min(4).max(64).regex(/^[\w-]+$/),
  o: z.string().max(200).optional(),
  ref: z.string().max(500).optional(),
  utm: z.object({ source: z.string().max(100).optional(), medium: z.string().max(100).optional(), campaign: z.string().max(150).optional() }).partial().optional(),
  dev: z.enum(['mobile', 'tablet', 'desktop']).optional(),
  u: z.object({
    id: z.union([z.string(), z.number()]).transform(String).optional(),
    name: z.string().max(150).optional(),
    email: z.string().max(200).optional(),
    mobile: z.string().max(30).optional(),
  }).partial().optional(),
  e: z.array(trackEventSchema).min(1).max(50),
});
export type TrackBatch = z.infer<typeof trackBatchSchema>;

const days = z.coerce.number().int().min(1).max(90).default(7);
export const recoveryVisitorQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  q: z.string().trim().max(100).optional(),
  days,
  stage: z.enum(FUNNEL_STAGES).optional(),
  status: z.enum(RECOVERY_STATUSES).optional(),
  identified: z.enum(['true', 'false']).optional(),
});
export const recoveryCartQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  q: z.string().trim().max(100).optional(),
  stage: z.enum(FUNNEL_STAGES).optional(),
  status: z.enum(RECOVERY_STATUSES).optional(),
});
export const recoveryDaysSchema = z.object({ days });
export const heatmapQuerySchema = z.object({
  days,
  path: z.string().max(500).default('/'),
  device: z.enum(['mobile', 'desktop', 'all']).default('all'),
});
export const recoveryMessageSchema = z.object({
  visitorId: z.string().optional(),
  cartId: z.string().optional(),
  locale: z.enum(['ar', 'en']).default('ar'),
  audience: z.enum(['f', 'm']).default('f'),
  offer: z.string().trim().max(80).optional(),
  couponCode: z.string().trim().max(40).optional(),
}).refine((b) => Boolean(b.visitorId) !== Boolean(b.cartId), { message: 'visitorId_or_cartId' });
export const recoveryContactSchema = z.object({
  visitorId: z.string().optional(),
  cartId: z.string().optional(),
  channel: z.enum(['WHATSAPP', 'EMAIL', 'MANUAL']),
  subject: z.string().trim().max(200).optional(),
  message: z.string().trim().min(1).max(4000),
}).refine((b) => Boolean(b.visitorId) !== Boolean(b.cartId), { message: 'visitorId_or_cartId' });
export const recoveryStatusSchema = z.object({ status: z.enum(RECOVERY_STATUSES) });
export const trackingSettingsSchema = z.object({
  enabled: z.boolean().optional(),
  allowedOrigins: z.array(z.string().url().max(200)).max(10).optional(),
});

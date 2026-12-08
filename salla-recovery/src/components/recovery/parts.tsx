'use client';
import { useState } from 'react';
import { toast } from 'sonner';
import { Copy, Flame, Lightbulb, MessageCircle, RefreshCw, Send, Snowflake, Sun } from 'lucide-react';
import { whatsappLink, type FunnelStage } from '@/lib/recovery';
import { api } from '@/lib/api';
import { useAction } from '@/lib/hooks';
import { useI18n } from '@/i18n';
import { cn } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input, Select, Textarea } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';

const STAGE_TONE: Record<string, 'secondary' | 'gold' | 'warning' | 'danger' | 'success'> = {
  BROWSED: 'secondary', VIEWED_PRODUCT: 'secondary', ADDED_TO_CART: 'gold', VIEWED_CART: 'gold',
  STARTED_CHECKOUT: 'warning', SHIPPING: 'warning', PAYMENT: 'danger', PURCHASED: 'success',
};
export function StageBadge({ stage }: { stage: string }) {
  const { t } = useI18n();
  return <Badge variant={STAGE_TONE[stage] ?? 'secondary'}>{t(`recovery.stages.${stage}`, stage)}</Badge>;
}

export function TempBadge({ temp, score }: { temp: 'HOT' | 'WARM' | 'COLD'; score?: number }) {
  const { t, num } = useI18n();
  const Icon = temp === 'HOT' ? Flame : temp === 'WARM' ? Sun : Snowflake;
  return (
    <Badge variant={temp === 'HOT' ? 'danger' : temp === 'WARM' ? 'warning' : 'secondary'}>
      <Icon className="size-3" />{t(`recovery.temps.${temp}`)}{score != null && <span className="num opacity-70">· {num(score)}</span>}
    </Badge>
  );
}

export function RecoveryStatusBadge({ status }: { status: string }) {
  const { t } = useI18n();
  const v = status === 'RECOVERED' ? 'success' : status === 'CONTACTED' ? 'gold' : status === 'DISMISSED' ? 'outline' : 'secondary';
  return <Badge variant={v}>{t(`recovery.statuses.${status}`, status)}</Badge>;
}

/** "5 min / 3 h / 2 d" since a date. */
export function useAgo() {
  const { t, num } = useI18n();
  return (d: string | Date | null | undefined) => {
    if (!d) return '—';
    const m = Math.max(0, Math.round((Date.now() - new Date(d).getTime()) / 60_000));
    if (m < 60) return `${num(m)} ${t('recovery.minutes')}`;
    if (m < 60 * 48) return `${num(Math.round(m / 60))} ${t('recovery.hours')}`;
    return `${num(Math.round(m / 1440))} ${t('recovery.daysShort')}`;
  };
}

export function duration(sec: number, t: (k: string) => string) {
  if (sec < 60) return `${sec}${t('recovery.seconds')}`;
  const m = Math.floor(sec / 60);
  return `${m}:${String(sec % 60).padStart(2, '0')}`;
}

/** Single-series horizontal funnel: one hue, direct value labels, drop-off from the previous stage. */
export function FunnelChart({ data }: { data: { stage: FunnelStage; count: number }[] }) {
  const { t, num } = useI18n();
  const max = Math.max(1, ...data.map((d) => d.count));
  const first = data[0]?.count || 0;
  return (
    <div className="space-y-1.5" role="table" aria-label={t('recovery.funnel')}>
      {data.map((d, i) => {
        const prev = i ? data[i - 1].count : null;
        const drop = prev ? Math.round(((prev - d.count) / prev) * 100) : null;
        const share = first ? Math.round((d.count / first) * 100) : 0;
        return (
          <div key={d.stage} role="row" className="group grid grid-cols-[8.5rem_1fr_auto] items-center gap-3 rounded-md px-1 py-1 hover:bg-muted/60"
            title={`${t(`recovery.stages.${d.stage}`)}: ${num(d.count)} (${share}%)${drop != null ? ` · −${drop}%` : ''}`}>
            <span role="cell" className="truncate text-sm">{t(`recovery.stages.${d.stage}`)}</span>
            <div role="cell" className="h-6 rounded-e-[4px] bg-transparent">
              <div className={cn('h-full rounded-e-[4px] transition-[width]', d.stage === 'PURCHASED' ? 'bg-emerald-700' : 'bg-gold-600')} style={{ width: `${Math.max(d.count ? 1.5 : 0, (d.count / max) * 100)}%` }} />
            </div>
            <span role="cell" className="w-24 text-end text-sm">
              <span className="num font-semibold">{num(d.count)}</span>
              {drop != null && drop > 0 && <span className="ms-1 text-xs text-muted-foreground num">−{drop}%</span>}
            </span>
          </div>
        );
      })}
    </div>
  );
}

export interface RecoveryRec { code: string; priority: number; titleAr: string; titleEn: string; whyAr: string; whyEn: string; actionAr: string; actionEn: string }
export function Recommendations({ items }: { items: RecoveryRec[] }) {
  const { t, locale } = useI18n();
  const ar = locale === 'ar';
  return (
    <Card>
      <CardHeader><CardTitle className="flex items-center gap-2"><Lightbulb className="size-4 text-gold" />{t('recovery.recommendations')}</CardTitle></CardHeader>
      <CardContent className="space-y-3">
        {items.length === 0 && <p className="text-sm text-muted-foreground">—</p>}
        {items.map((r) => (
          <div key={r.code} className={cn('rounded-lg border p-3', r.priority === 1 && 'border-gold-300 bg-gold-100/40')}>
            <div className="flex items-center gap-2 font-medium">
              <span className={cn('flex size-5 items-center justify-center rounded-full text-[11px] text-white num', r.priority === 1 ? 'bg-gold-700' : r.priority === 2 ? 'bg-gold' : 'bg-charcoal-50')}>{r.priority}</span>
              {ar ? r.titleAr : r.titleEn}
            </div>
            <p className="mt-1 text-sm text-muted-foreground">{ar ? r.whyAr : r.whyEn}</p>
            <p className="mt-1.5 text-sm"><span className="font-medium">{t('recovery.action')}: </span>{ar ? r.actionAr : r.actionEn}</p>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

export interface RecoveryMsg { kind: 'REMINDER' | 'HELP' | 'OFFER'; subject: string; body: string; whatsappUrl: string | null }

/** Three editable message variants + send (own WhatsApp / WhatsApp Business / email) + outreach log. */
export function MessageComposer({ target, initial, phone, invalidate, defaultAudience = 'm' }: {
  target: { visitorId?: string; cartId?: string }; initial: RecoveryMsg[]; phone: string | null; email?: string | null; invalidate: unknown[][]; defaultAudience?: 'f' | 'm';
}) {
  const { t, locale } = useI18n();
  const [msgs, setMsgs] = useState<RecoveryMsg[]>(initial);
  const [kind, setKind] = useState<RecoveryMsg['kind']>(initial[0]?.kind ?? 'REMINDER');
  const [offer, setOffer] = useState('');
  const [coupon, setCoupon] = useState('');
  const [audience, setAudience] = useState<'f' | 'm'>(defaultAudience);
  const [busy, setBusy] = useState(false);
  const cur = msgs.find((m) => m.kind === kind) ?? msgs[0];
  const setBody = (body: string) => setMsgs((all) => all.map((m) => (m.kind === kind ? { ...m, body } : m)));

  const regenerate = async () => {
    setBusy(true);
    try {
      const r = await api<RecoveryMsg[]>('/recovery/messages', { body: { ...target, locale, audience, offer: offer || undefined, couponCode: coupon || undefined } });
      setMsgs(r);
    } catch { toast.error(t('common.error')); } finally { setBusy(false); }
  };
  const contact = useAction((v: { channel: 'WHATSAPP' | 'MANUAL' }) => api('/recovery/contact', { body: { ...target, channel: v.channel, message: cur.body, subject: cur.subject } }), {
    invalidate: invalidate as never, success: t('common.saved'),
  });
  const openWhatsapp = () => {
    const url = phone ? whatsappLink(phone, cur.body) : null;
    if (!url) return;
    window.open(url, '_blank', 'noopener');
    contact.mutate({ channel: 'MANUAL' });
  };
  const copy = async () => {
    await navigator.clipboard.writeText(cur.body);
    toast.success(t('common.copied'));
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><MessageCircle className="size-4 text-gold" />{t('recovery.messages')}</CardTitle>
        <CardDescription>{t('recovery.messagesSub')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap gap-1.5" role="tablist">
          {msgs.map((m) => (
            <button key={m.kind} role="tab" aria-selected={kind === m.kind} onClick={() => setKind(m.kind)}
              className={cn('rounded-full border px-3 py-1 text-xs font-medium', kind === m.kind ? 'border-gold bg-gold-100 text-gold-700' : 'text-muted-foreground hover:bg-muted')}>
              {t(`recovery.kinds.${m.kind}`)}
            </button>
          ))}
        </div>
        {kind === 'OFFER' && (
          <div className="grid gap-2 sm:grid-cols-2">
            <Input placeholder={t('recovery.offerPh')} value={offer} onChange={(e) => setOffer(e.target.value)} aria-label={t('recovery.offer')} />
            <Input placeholder={t('recovery.coupon')} value={coupon} onChange={(e) => setCoupon(e.target.value)} dir="ltr" aria-label={t('recovery.coupon')} />
          </div>
        )}
        <Textarea className="min-h-[180px] leading-7" value={cur?.body ?? ''} onChange={(e) => setBody(e.target.value)} aria-label={t('recovery.messages')} />
        <div className="flex flex-wrap items-center gap-2">
          {locale === 'ar' && (
            <Select className="h-8 w-28 text-xs" value={audience} onChange={(e) => setAudience(e.target.value as 'f' | 'm')} aria-label={t('recovery.audience')}>
              <option value="f">{t('recovery.fem')}</option><option value="m">{t('recovery.masc')}</option>
            </Select>
          )}
          <Button size="sm" variant="ghost" onClick={regenerate} loading={busy}><RefreshCw />{t('recovery.regenerate')}</Button>
        </div>
        <div className="flex flex-wrap gap-2 border-t pt-3">
          <Button variant="gold" disabled={!phone} onClick={openWhatsapp} title={phone ? undefined : t('recovery.noPhone')}><MessageCircle />{t('recovery.sendWhatsapp')}</Button>
          <Button variant="outline" onClick={copy}><Copy />{t('recovery.copy')}</Button>
              <Button variant="outline" disabled={!phone} loading={contact.isPending && contact.variables?.channel === 'WHATSAPP'} onClick={() => contact.mutate({ channel: 'WHATSAPP' })}><Send />{t('recovery.sendApi')}</Button>
              <Button variant="ghost" onClick={() => contact.mutate({ channel: 'MANUAL' })}>{t('recovery.logContact')}</Button>
        </div>
        <p className="text-xs text-muted-foreground">{t('recovery.consentNote')}</p>
      </CardContent>
    </Card>
  );
}

export function ContactHistory({ items }: { items: { id: string; channel: string; status: string; body: string; createdAt: string }[] }) {
  const { t, date } = useI18n();
  return (
    <Card>
      <CardHeader><CardTitle>{t('recovery.history')}</CardTitle></CardHeader>
      <CardContent className="space-y-2">
        {items.length === 0 && <p className="text-sm text-muted-foreground">{t('recovery.noHistory')}</p>}
        {items.map((c) => (
          <details key={c.id} className="rounded-md border p-2 text-sm">
            <summary className="flex cursor-pointer items-center justify-between gap-2">
              <span className="flex items-center gap-2"><Badge variant="outline">{c.channel}</Badge><Badge variant={c.status === 'FAILED' ? 'danger' : 'secondary'}>{c.status}</Badge></span>
              <span className="text-xs text-muted-foreground">{date(c.createdAt, true)}</span>
            </summary>
            <p className="mt-2 whitespace-pre-wrap text-muted-foreground">{c.body}</p>
          </details>
        ))}
      </CardContent>
    </Card>
  );
}

/** PDPL: records that the customer agreed to marketing contact; gates automated WhatsApp sends. */
export function ConsentToggle({ kind, id, value, invalidate }: { kind: 'visitors' | 'carts'; id: string; value: boolean; invalidate: unknown[][] }) {
  const { t } = useI18n();
  const m = useAction((v: boolean) => api(`/recovery/${kind}/${id}`, { method: 'PATCH', body: { marketingConsent: v } }), { invalidate: invalidate as never });
  return (
    <label className="flex items-center gap-2 text-sm" title={t('recovery.consentHint')}>
      <Switch checked={value} disabled={m.isPending} onCheckedChange={(v) => m.mutate(v)} />{t('recovery.consent')}
    </label>
  );
}

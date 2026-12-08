'use client';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, Check, Clock, Eye, Mail, Monitor, MousePointerClick, Phone, ShoppingCart, Smartphone, X } from 'lucide-react';
import { api } from '@/lib/api';
import { useAction } from '@/lib/hooks';
import { useI18n } from '@/i18n';
import { PageHeader } from '@/components/page';
import { QueryState } from '@/components/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Select } from '@/components/ui/input';
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table';
import { ConsentToggle, ContactHistory, MessageComposer, Recommendations, RecoveryStatusBadge, StageBadge, TempBadge, duration, useAgo } from '@/components/recovery/parts';
import { Heatmap } from '@/components/recovery/heatmap';

export default function VisitorPage() {
  const { id } = useParams<{ id: string }>();
  const { t, num, money, date, locale } = useI18n();
  const ago = useAgo();
  const q = useQuery({ queryKey: ['recovery-visitor', id], queryFn: () => api<any>(`/recovery/visitors/${id}`) });
  const status = useAction((s: string) => api(`/recovery/visitors/${id}`, { method: 'PATCH', body: { status: s } }), { invalidate: [['recovery-visitor', id], ['recovery-visitors']] });
  return (
    <QueryState q={q} rows={8}>
      {(d) => {
        const v = d.visitor;
        return (
          <>
            <Link href="/#visitors" className="mb-3 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowRight className="size-4 ltr:rotate-180" />{t('recovery.tabs.visitors')}</Link>
            <PageHeader title={v.name ?? t('recovery.anonymous')} description={`${t('recovery.lastSeen')}: ${ago(v.lastSeenAt)} · ${t('recovery.profile')}`}
              actions={(
                <>
                  <RecoveryStatusBadge status={v.status} />
                  {v.status !== 'RECOVERED' && <Button size="sm" variant="outline" onClick={() => status.mutate('RECOVERED')}><Check />{t('recovery.markRecovered')}</Button>}
                  {v.status === 'DISMISSED' ? <Button size="sm" variant="ghost" onClick={() => status.mutate('OPEN')}>{t('recovery.reopen')}</Button>
                    : <Button size="sm" variant="ghost" onClick={() => status.mutate('DISMISSED')}><X />{t('recovery.dismiss')}</Button>}
                </>
              )} />
            <div className="grid gap-4 lg:grid-cols-3">
              <div className="space-y-4 lg:col-span-2">
                <Card>
                  <CardContent className="grid gap-4 p-5 sm:grid-cols-2 lg:grid-cols-4">
                    <Info label={t('recovery.stage')}><StageBadge stage={d.summary.stage} /></Info>
                    <Info label={t('recovery.score')}><TempBadge temp={d.temperature} score={d.score} /></Info>
                    <Info label={t('recovery.contact')}>
                      <div dir="ltr" className="space-y-0.5 text-sm">
                        {v.phone && <div className="flex items-center gap-1"><Phone className="size-3.5" />{v.phone}</div>}
                        {v.email && <div className="flex items-center gap-1"><Mail className="size-3.5" />{v.email}</div>}
                        {!v.phone && !v.email && <span className="text-muted-foreground">—</span>}
                      </div>
                      <div className="mt-2"><ConsentToggle kind="visitors" id={v.id} value={v.marketingConsent} invalidate={[['recovery-visitor', id]]} /></div>
                    </Info>
                    <Info label={t('recovery.cartTotal')}><span className="num font-semibold">{d.summary.cartValue ? money(d.summary.cartValue) : '—'}</span></Info>
                    <Info label={t('recovery.sessions')}><span className="num">{num(v.sessionsCount)}</span> · <span className="num">{num(v.pageViews)}</span> {t('recovery.pages')}</Info>
                    <Info label={t('recovery.time')}><span className="num">{duration(v.activeSeconds, t)}</span></Info>
                    <Info label={t('recovery.device')}><span className="flex items-center gap-1 text-sm">{v.device === 'mobile' ? <Smartphone className="size-4" /> : <Monitor className="size-4" />}{v.device ?? '—'}</span></Info>
                    <Info label={t('recovery.source')}><span className="text-sm" dir="ltr">{v.utmSource ?? (v.referrer ? new URL(v.referrer).hostname : '—')}</span></Info>
                  </CardContent>
                </Card>

                {d.carts.length > 0 && (
                  <Card>
                    <CardHeader><CardTitle className="flex items-center gap-2"><ShoppingCart className="size-4 text-gold" />{t('recovery.tabs.carts')}</CardTitle></CardHeader>
                    <CardContent className="space-y-2">
                      {d.carts.map((c: any) => (
                        <Link key={c.id} href={`/carts/${c.id}`} className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-3 text-sm hover:border-gold">
                          <span className="flex items-center gap-2"><StageBadge stage={c.stage} /><RecoveryStatusBadge status={c.status} /></span>
                          <span className="truncate text-muted-foreground">{(c.items as any[]).map((i) => i.name).join('، ')}</span>
                          <span className="num font-semibold">{money(c.total)}</span>
                        </Link>
                      ))}
                    </CardContent>
                  </Card>
                )}

                <Card>
                  <CardHeader><CardTitle className="flex items-center gap-2"><Eye className="size-4 text-gold" />{t('recovery.pagesVisited')}</CardTitle></CardHeader>
                  <Table>
                    <THead><TR><TH>{t('recovery.page')}</TH><TH>{t('recovery.views')}</TH><TH>{t('recovery.time')}</TH><TH>{t('recovery.scroll')}</TH><TH>{t('recovery.clicks')}</TH></TR></THead>
                    <TBody>
                      {d.pages.map((p: any) => (
                        <TR key={p.path}>
                          <TD className="max-w-[18rem]">
                            <div className="truncate text-sm font-medium">{p.title || p.path}</div>
                            <div className="flex items-center gap-1 text-xs text-muted-foreground"><Badge variant="outline" className="px-1.5 py-0">{t(`recovery.pageTypes.${p.pageType}`, p.pageType)}</Badge><span dir="ltr" className="truncate">{p.path}</span></div>
                          </TD>
                          <TD className="num">{num(p.views)}</TD>
                          <TD className="num">{p.seconds ? duration(p.seconds, t) : '—'}</TD>
                          <TD>{p.maxScroll ? <div className="flex items-center gap-2"><div className="h-2 w-16 rounded-full bg-muted"><div className="h-full rounded-full bg-gold-600" style={{ width: `${p.maxScroll}%` }} /></div><span className="num text-xs">{p.maxScroll}%</span></div> : '—'}</TD>
                          <TD className="num">{num(p.clicks)}</TD>
                        </TR>
                      ))}
                    </TBody>
                  </Table>
                </Card>

                <PersonalHeatmap clicks={d.clicks} origin={d.storeOrigin} />

                <Card>
                  <CardHeader><CardTitle className="flex items-center gap-2"><Clock className="size-4 text-gold" />{t('recovery.journey')}</CardTitle></CardHeader>
                  <CardContent className="space-y-5">
                    {d.sessions.map((s: any, i: number) => (
                      <div key={s.sessionKey}>
                        <p className="mb-2 text-xs font-medium text-muted-foreground">{t('recovery.session')} {num(d.sessions.length - i)} · {date(s.startedAt, true)}</p>
                        <ol className="space-y-1 border-s-2 border-beige ps-4">
                          {s.events.filter((e: any) => e.type !== 'LEAVE').map((e: any, k: number) => (
                            <li key={k} className="relative text-sm">
                              <span className="absolute -start-[1.4rem] top-1.5 size-2.5 rounded-full border-2 border-card bg-gold" />
                              <span className="text-muted-foreground">{new Date(e.at).toLocaleTimeString(locale === 'ar' ? 'ar-SA-u-nu-latn' : 'en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Riyadh' })} · </span>
                              <span className="font-medium">{t(`recovery.events.${e.type}`, e.type)}</span>{' '}
                              {e.type === 'CLICK' ? <span>«{e.element}»</span> : <span>{e.productName || e.title || t(`recovery.pageTypes.${e.pageType}`, e.pageType)}</span>}
                              {e.step && e.type === 'PAGE_VIEW' && <> <StageBadge stage={e.step} /></>}
                            </li>
                          ))}
                        </ol>
                      </div>
                    ))}
                    {d.sessions.length === 0 && <p className="text-sm text-muted-foreground">—</p>}
                  </CardContent>
                </Card>
              </div>
              <div className="space-y-4">
                <Recommendations items={d.recommendations} />
                <MessageComposer defaultAudience={d.audience} target={{ visitorId: v.id }} initial={d.messages} phone={v.phone} email={v.email} invalidate={[['recovery-visitor', id], ['recovery-visitors']]} />
                <ContactHistory items={d.contacts} />
              </div>
            </div>
          </>
        );
      }}
    </QueryState>
  );
}

function Info({ label, children }: { label: string; children: React.ReactNode }) {
  return <div><p className="mb-1 text-xs text-muted-foreground">{label}</p>{children}</div>;
}

function PersonalHeatmap({ clicks, origin }: { clicks: { path: string; x: number; y: number; device: string | null; element: string | null; aspect: number | null }[]; origin: string | null }) {
  const { t, num } = useI18n();
  const paths = useMemo(() => [...new Set(clicks.map((c) => c.path))], [clicks]);
  const [path, setPath] = useState('');
  const sel = path || paths[0];
  if (!paths.length) return null;
  const pts = clicks.filter((c) => c.path === sel);
  const mobile = pts.some((p) => p.device === 'mobile');
  return (
    <Card>
      <CardHeader><CardTitle className="flex items-center gap-2"><MousePointerClick className="size-4 text-gold" />{t('recovery.personalHeatmap')}</CardTitle></CardHeader>
      <CardContent className="grid gap-4 sm:grid-cols-[minmax(0,320px)_1fr]">
        <div>
          {paths.length > 1 && (
            <Select className="mb-2" value={sel} onChange={(e) => setPath(e.target.value)} dir="ltr" aria-label={t('recovery.page')}>
              {paths.map((p) => <option key={p} value={p}>{p}</option>)}
            </Select>
          )}
          <Heatmap points={pts.map((p) => ({ x: p.x, y: p.y, v: 1 }))} aspect={pts.find((p) => p.aspect)?.aspect ?? (mobile ? 4 : 2.5)} frameWidth={mobile ? 390 : 1280} frameUrl={null} />
        </div>
        <ol className="space-y-1 text-sm">
          {pts.map((p, i) => <li key={i} className="truncate"><span className="num text-muted-foreground">{num(i + 1)}.</span> {p.element ?? '—'}</li>)}
          {origin && <li className="pt-2 text-xs text-muted-foreground" dir="ltr">{origin}{sel}</li>}
        </ol>
      </CardContent>
    </Card>
  );
}

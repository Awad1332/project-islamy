'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Check, Copy, ExternalLink, KeyRound, MousePointerClick, RefreshCw, ShoppingCart, UserSearch } from 'lucide-react';
import { FUNNEL_STAGES } from '@abaya/shared';
import { toast } from 'sonner';
import { api, type Paged } from '@/lib/api';
import { useAction } from '@/lib/hooks';
import { useAuth } from '@/lib/auth';
import { useI18n } from '@/i18n';
import { PageHeader, Pagination, Stat } from '@/components/page';
import { EmptyState, QueryState } from '@/components/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input, Select } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { FunnelChart, RecoveryStatusBadge, StageBadge, TempBadge, duration, useAgo } from '@/components/recovery/parts';
import { Heatmap } from '@/components/recovery/heatmap';

const TABS = ['overview', 'visitors', 'carts', 'heatmap', 'setup'] as const;

export default function RecoveryPage() {
  const { t } = useI18n();
  const [tab, setTab] = useState<string>('overview');
  const [days, setDays] = useState(7);
  useEffect(() => {
    const fromHash = () => {
      const h = window.location.hash.slice(1);
      if ((TABS as readonly string[]).includes(h)) setTab(h);
    };
    fromHash();
    window.addEventListener('hashchange', fromHash);
    return () => window.removeEventListener('hashchange', fromHash);
  }, []);
  const change = (v: string) => { setTab(v); history.replaceState(null, '', `#${v}`); };
  return (
    <>
      <PageHeader title={t('recovery.title')} description={t('recovery.sub')}
        actions={tab !== 'carts' && tab !== 'setup' && (
          <Select className="w-36" value={days} onChange={(e) => setDays(Number(e.target.value))} aria-label={t('recovery.days')}>
            {[1, 7, 14, 30, 90].map((n) => <option key={n} value={n}>{t('recovery.lastDays').replace('{n}', String(n))}</option>)}
          </Select>
        )} />
      <Tabs value={tab} onValueChange={change}>
        <div className="overflow-x-auto pb-1"><TabsList>{TABS.map((k) => <TabsTrigger key={k} value={k}>{t(`recovery.tabs.${k}`)}</TabsTrigger>)}</TabsList></div>
        <TabsContent value="overview"><Overview days={days} onTab={change} /></TabsContent>
        <TabsContent value="visitors"><Visitors days={days} /></TabsContent>
        <TabsContent value="carts"><Carts /></TabsContent>
        <TabsContent value="heatmap"><HeatmapTab days={days} /></TabsContent>
        <TabsContent value="setup"><Setup /></TabsContent>
      </Tabs>
    </>
  );
}

function Overview({ days, onTab }: { days: number; onTab: (t: string) => void }) {
  const { t, num, money } = useI18n();
  const q = useQuery({ queryKey: ['recovery-overview', days], queryFn: () => api<any>('/recovery/overview', { query: { days } }) });
  return (
    <QueryState q={q}>
      {(d) => (
        <div className="space-y-6">
          {!d.trackingInstalled && (
            <Card className="border-gold-300 bg-gold-100/40">
              <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4">
                <p className="text-sm">{t('recovery.setup.notInstalled')} — {t('recovery.setup.step1')}</p>
                <Button size="sm" variant="gold" onClick={() => onTab('setup')}>{t('recovery.tabs.setup')}</Button>
              </CardContent>
            </Card>
          )}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat label={t('recovery.visitors')} value={num(d.visitors)} hint={`${t('recovery.conversion')}: ${d.conversionRate}%`} />
            <Stat label={t('recovery.nonBuyers')} value={num(d.nonBuyers)} hint={`${t('recovery.identified')}: ${num(d.nonBuyersIdentified)}`} icon={UserSearch} />
            <Stat label={t('recovery.openCarts')} value={num(d.carts.open)} hint={`${t('recovery.openValue')}: ${money(d.carts.openValue)}`} icon={ShoppingCart} />
            <Stat label={t('recovery.recovered')} value={num(d.carts.recovered)} hint={`${t('recovery.recoveredValue')}: ${money(d.carts.recoveredValue)}`} icon={Check} />
          </div>
          <div className="grid gap-4 lg:grid-cols-5">
            <Card className="lg:col-span-3">
              <CardHeader><CardTitle>{t('recovery.funnel')}</CardTitle><CardDescription>{t('recovery.funnelSub')}</CardDescription></CardHeader>
              <CardContent><FunnelChart data={d.funnel} /></CardContent>
            </Card>
            <div className="space-y-4 lg:col-span-2">
              <Card>
                <CardHeader><CardTitle>{t('recovery.cartsByStage')}</CardTitle></CardHeader>
                <CardContent className="space-y-2">
                  {d.carts.byStage.length === 0 && <p className="text-sm text-muted-foreground">—</p>}
                  {d.carts.byStage.map((c: any) => (
                    <div key={c.stage} className="flex items-center justify-between text-sm">
                      <StageBadge stage={c.stage} />
                      <span><span className="num font-semibold">{num(c.count)}</span> · <span className="num text-muted-foreground">{money(c.value)}</span></span>
                    </div>
                  ))}
                </CardContent>
              </Card>
              <Card>
                <CardHeader><CardTitle>{t('recovery.topProducts')}</CardTitle></CardHeader>
                <CardContent className="space-y-2">
                  {d.topUnboughtProducts.length === 0 && <p className="text-sm text-muted-foreground">—</p>}
                  {d.topUnboughtProducts.map((p: any) => (
                    <div key={p.name} className="flex items-center justify-between gap-2 text-sm"><span className="truncate">{p.name}</span><span className="shrink-0 text-muted-foreground"><span className="num">{num(p.views)}</span> {t('recovery.views')}</span></div>
                  ))}
                </CardContent>
              </Card>
            </div>
          </div>
        </div>
      )}
    </QueryState>
  );
}

function Visitors({ days }: { days: number }) {
  const { t, num, money } = useI18n();
  const ago = useAgo();
  const [q, setQ] = useState('');
  const [stage, setStage] = useState('');
  const [identified, setIdentified] = useState(false);
  const [page, setPage] = useState(1);
  const list = useQuery({
    queryKey: ['recovery-visitors', days, q, stage, identified, page],
    queryFn: () => api<Paged<any>>('/recovery/visitors', { query: { days, q, stage, identified: identified ? 'true' : undefined, page } }),
  });
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Input className="max-w-xs" placeholder={t('common.search')} value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} />
        <Select className="w-48" value={stage} onChange={(e) => { setStage(e.target.value); setPage(1); }} aria-label={t('recovery.stage')}>
          <option value="">{t('recovery.allStages')}</option>
          {FUNNEL_STAGES.filter((s) => s !== 'PURCHASED').map((s) => <option key={s} value={s}>{t(`recovery.stages.${s}`)}</option>)}
        </Select>
        <label className="flex items-center gap-2 text-sm"><Switch checked={identified} onCheckedChange={(v) => { setIdentified(v); setPage(1); }} />{t('recovery.onlyIdentified')}</label>
      </div>
      <QueryState q={list} isEmpty={(d) => d.items.length === 0} empty={<EmptyState icon={UserSearch} title={t('recovery.emptyVisitors')} description={t('recovery.emptyVisitorsSub')} />}>
        {(d) => (
          <Card>
            <Table>
              <THead><TR><TH>{t('recovery.customer')}</TH><TH>{t('recovery.stage')}</TH><TH>{t('recovery.interest')}</TH><TH>{t('recovery.score')}</TH><TH>{t('recovery.nextStep')}</TH><TH>{t('recovery.lastSeen')}</TH></TR></THead>
              <TBody>
                {d.items.map((v: any) => (
                  <TR key={v.id}>
                    <TD>
                      <Link href={`/recovery/visitors/${v.id}`} className="font-medium hover:text-gold-700">{v.name ?? t('recovery.anonymous')}</Link>
                      <div className="text-xs text-muted-foreground" dir="ltr">{v.phone ?? v.email ?? ''}</div>
                      <div className="mt-0.5 text-xs text-muted-foreground">{num(v.sessions)} {t('recovery.sessions')} · {num(v.pageViews)} {t('recovery.pages')}{v.activeSeconds ? ` · ${duration(v.activeSeconds, t)}` : ''}{v.utmSource ? ` · ${v.utmSource}` : ''}</div>
                    </TD>
                    <TD><div className="flex flex-col items-start gap-1"><StageBadge stage={v.stage} />{v.status !== 'OPEN' && <RecoveryStatusBadge status={v.status} />}</div>{v.cartValue ? <div className="mt-1 text-xs num">{money(v.cartValue)}</div> : null}</TD>
                    <TD className="max-w-[14rem] text-xs">{v.topProducts.map((p: any) => <div key={p.name} className="truncate">{p.name} <span className="text-muted-foreground num">×{p.views}</span></div>)}</TD>
                    <TD><TempBadge temp={v.temperature} score={v.score} /></TD>
                    <TD className="max-w-[16rem] text-xs">{v.topRecommendation ? <RecTitle r={v.topRecommendation} /> : '—'}</TD>
                    <TD className="whitespace-nowrap text-xs">{ago(v.lastSeenAt)}</TD>
                  </TR>
                ))}
              </TBody>
            </Table>
            <div className="p-4"><Pagination page={d.page} pageCount={d.pageCount} total={d.total} onPage={setPage} /></div>
          </Card>
        )}
      </QueryState>
    </>
  );
}

function RecTitle({ r }: { r: { titleAr: string; titleEn: string; actionAr: string; actionEn: string } }) {
  const { locale } = useI18n();
  return <span title={locale === 'ar' ? r.actionAr : r.actionEn}>{locale === 'ar' ? r.titleAr : r.titleEn}</span>;
}

function Carts() {
  const { t, money } = useI18n();
  const { can } = useAuth();
  const ago = useAgo();
  const [q, setQ] = useState('');
  const [stage, setStage] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const list = useQuery({ queryKey: ['recovery-carts', q, stage, status, page], queryFn: () => api<Paged<any>>('/recovery/carts', { query: { q, stage, status, page } }) });
  const sync = useAction(() => api<{ synced: number }>('/recovery/sync', { method: 'POST' }), {
    invalidate: [['recovery-carts'], ['recovery-overview']], success: false,
    onSuccess: (r) => toast.success(t('recovery.synced').replace('{n}', String(r.synced))),
  });
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Input className="max-w-xs" placeholder={t('common.search')} value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} />
        <Select className="w-48" value={stage} onChange={(e) => { setStage(e.target.value); setPage(1); }} aria-label={t('recovery.stage')}>
          <option value="">{t('recovery.allStages')}</option>
          {FUNNEL_STAGES.filter((s) => !['BROWSED', 'VIEWED_PRODUCT', 'PURCHASED'].includes(s)).map((s) => <option key={s} value={s}>{t(`recovery.stages.${s}`)}</option>)}
        </Select>
        <Select className="w-40" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} aria-label={t('common.status')}>
          <option value="">{t('recovery.allStatuses')}</option>
          {['OPEN', 'CONTACTED', 'RECOVERED', 'DISMISSED'].map((s) => <option key={s} value={s}>{t(`recovery.statuses.${s}`)}</option>)}
        </Select>
        {can('customers:write') && <Button variant="outline" className="ms-auto" loading={sync.isPending} onClick={() => sync.mutate(undefined)}><RefreshCw />{t('recovery.sync')}</Button>}
      </div>
      <QueryState q={list} isEmpty={(d) => d.items.length === 0} empty={<EmptyState icon={ShoppingCart} title={t('recovery.emptyCarts')} description={t('recovery.emptyCartsSub')} />}>
        {(d) => (
          <Card>
            <Table>
              <THead><TR><TH>{t('recovery.customer')}</TH><TH>{t('recovery.stage')}</TH><TH>{t('recovery.items')}</TH><TH>{t('recovery.cartTotal')}</TH><TH>{t('common.status')}</TH><TH>{t('recovery.age')}</TH></TR></THead>
              <TBody>
                {d.items.map((c: any) => (
                  <TR key={c.id}>
                    <TD>
                      <Link href={`/recovery/carts/${c.id}`} className="font-medium hover:text-gold-700">{c.customerName ?? t('recovery.anonymous')}</Link>
                      <div className="text-xs text-muted-foreground" dir="ltr">{c.phone ?? c.email ?? ''}</div>
                      {c.city && <div className="text-xs text-muted-foreground">{c.city}</div>}
                    </TD>
                    <TD><StageBadge stage={c.stage} /></TD>
                    <TD className="max-w-[16rem] text-xs">{(c.items as any[]).slice(0, 3).map((i, k) => <div key={k} className="truncate">{i.name} <span className="text-muted-foreground num">×{i.quantity}</span></div>)}</TD>
                    <TD className="num font-medium">{money(c.total)}</TD>
                    <TD><RecoveryStatusBadge status={c.status} /></TD>
                    <TD className="whitespace-nowrap text-xs">{c.ageMinutes != null ? ago(c.cartUpdatedAt) : '—'}</TD>
                  </TR>
                ))}
              </TBody>
            </Table>
            <div className="p-4"><Pagination page={d.page} pageCount={d.pageCount} total={d.total} onPage={setPage} /></div>
          </Card>
        )}
      </QueryState>
    </>
  );
}

function HeatmapTab({ days }: { days: number }) {
  const { t, num } = useI18n();
  const [path, setPath] = useState('');
  const [device, setDevice] = useState<'all' | 'mobile' | 'desktop'>('mobile');
  const [showPage, setShowPage] = useState(false);
  const pages = useQuery({ queryKey: ['recovery-pages', days], queryFn: () => api<any[]>('/recovery/pages', { query: { days } }) });
  const selected = path || pages.data?.[0]?.path || '';
  const hm = useQuery({ queryKey: ['recovery-heatmap', selected, days, device], enabled: Boolean(selected), queryFn: () => api<any>('/recovery/heatmap', { query: { path: selected, days, device } }) });
  return (
    <QueryState q={pages} isEmpty={(d) => d.length === 0} empty={<EmptyState icon={MousePointerClick} title={t('recovery.noClicks')} description={t('recovery.emptyVisitorsSub')} />}>
      {(list) => (
        <div className="grid gap-4 lg:grid-cols-[18rem_1fr]">
          <Card className="h-fit">
            <CardHeader><CardTitle>{t('recovery.page')}</CardTitle></CardHeader>
            <CardContent className="max-h-[640px] space-y-1 overflow-y-auto p-2">
              {list.map((p: any) => (
                <button key={p.path} onClick={() => setPath(p.path)}
                  className={`w-full rounded-md px-3 py-2 text-start text-sm transition hover:bg-muted ${selected === p.path ? 'bg-gold-100 text-gold-700' : ''}`}>
                  <div className="truncate font-medium">{p.title || p.path}</div>
                  <div className="flex items-center gap-2 text-xs text-muted-foreground">
                    <Badge variant="outline" className="px-1.5 py-0">{t(`recovery.pageTypes.${p.pageType}`, p.pageType)}</Badge>
                    <span className="num">{num(p.views)}</span> {t('recovery.views')} · <span className="num">{num(p.clicks)}</span> {t('recovery.clicks')}
                  </div>
                </button>
              ))}
            </CardContent>
          </Card>
          <div className="space-y-4">
            <Card>
              <CardHeader>
                <CardTitle>{t('recovery.heatmap')}</CardTitle>
                <CardDescription dir="ltr" className="truncate text-start">{selected}</CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="flex flex-wrap items-center gap-3">
                  <Select className="w-36" value={device} onChange={(e) => setDevice(e.target.value as typeof device)} aria-label={t('recovery.device')}>
                    <option value="mobile">{t('recovery.mobile')}</option><option value="desktop">{t('recovery.desktop')}</option><option value="all">{t('recovery.allDevices')}</option>
                  </Select>
                  <label className="flex items-center gap-2 text-sm" title={t('recovery.showPageHint')}><Switch checked={showPage} onCheckedChange={setShowPage} />{t('recovery.showPage')}</label>
                </div>
                <QueryState q={hm}>
                  {(h) => (
                    <div className="grid gap-4 xl:grid-cols-[minmax(0,420px)_1fr]">
                      <div>
                        {h.clicks === 0 && <p className="mb-2 text-sm text-muted-foreground">{t('recovery.noClicks')}</p>}
                        <Heatmap points={h.points} aspect={h.aspect} scrollReach={h.scrollReach} frameUrl={showPage ? h.pageUrl : null} frameWidth={device === 'desktop' ? 1280 : 390} />
                      </div>
                      <div className="space-y-4">
                        <div className="grid grid-cols-3 gap-2">
                          <Stat label={t('recovery.views')} value={num(h.views)} />
                          <Stat label={t('recovery.clicks')} value={num(h.clicks)} />
                          <Stat label={t('recovery.avgTime')} value={duration(h.avgSeconds, t)} />
                        </div>
                        <div>
                          <p className="mb-2 text-sm font-medium">{t('recovery.scrollReach')}</p>
                          <div className="space-y-1.5">
                            {h.scrollReach.map((s: any) => (
                              <div key={s.depth} className="grid grid-cols-[3rem_1fr_3rem] items-center gap-2 text-xs">
                                <span className="num">{s.depth}%</span>
                                <div className="h-3"><div className="h-full rounded-e-[4px] bg-gold-600" style={{ width: `${s.share}%` }} /></div>
                                <span className="num text-end">{s.share}%</span>
                              </div>
                            ))}
                          </div>
                        </div>
                        <div>
                          <p className="mb-2 text-sm font-medium">{t('recovery.topElements')}</p>
                          <Table>
                            <TBody>
                              {h.topElements.map((e: any) => (
                                <TR key={e.element}>
                                  <TD className="max-w-[16rem] truncate text-xs">{e.element} {e.intent && <Badge variant="gold" className="ms-1">{t(`recovery.intents.${e.intent}`)}</Badge>}</TD>
                                  <TD className="num text-end text-xs">{num(e.count)}</TD>
                                </TR>
                              ))}
                            </TBody>
                          </Table>
                        </div>
                      </div>
                    </div>
                  )}
                </QueryState>
              </CardContent>
            </Card>
          </div>
        </div>
      )}
    </QueryState>
  );
}

function Setup() {
  const { t, date, num } = useI18n();
  const { can } = useAuth();
  const q = useQuery({ queryKey: ['recovery-setup'], queryFn: () => api<any>('/recovery/setup') });
  const [origins, setOrigins] = useState<string | null>(null);
  const rotate = useAction(() => api('/recovery/setup/rotate-key', { method: 'POST' }), { invalidate: [['recovery-setup']] });
  const save = useAction((o: string[]) => api('/recovery/setup', { method: 'PUT', body: { allowedOrigins: o } }), { invalidate: [['recovery-setup']] });
  const copy = async (s: string) => { await navigator.clipboard.writeText(s); toast.success(t('common.copied')); };
  return (
    <QueryState q={q}>
      {(s) => (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card className="lg:col-span-2">
            <CardHeader>
              <CardTitle>{t('recovery.setup.step1')}</CardTitle>
              <CardDescription>{t('recovery.setup.step1Sub')}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="flex items-start gap-2">
                <code dir="ltr" className="block flex-1 overflow-x-auto whitespace-pre rounded-md bg-charcoal p-3 text-xs text-ivory">{s.snippet}</code>
                <Button variant="outline" size="icon" onClick={() => copy(s.snippet)} aria-label={t('common.copy')}><Copy /></Button>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-sm">
                {s.installed ? <Badge variant="success"><Check className="size-3" />{t('recovery.setup.installed')}: {date(s.lastEventAt, true)}</Badge> : <Badge variant="warning">{t('recovery.setup.notInstalled')}</Badge>}
                {s.lastOrigin && <Badge variant="outline" dir="ltr">{s.lastOrigin}</Badge>}
                <span className="text-muted-foreground">{t('recovery.setup.events24h')}: <span className="num">{num(s.events24h)}</span></span>
                {can('integrations:manage') && (
                  <Button size="sm" variant="ghost" className="ms-auto" loading={rotate.isPending} onClick={() => confirm(t('recovery.setup.rotateConfirm')) && rotate.mutate(undefined)}><KeyRound />{t('recovery.setup.rotate')}</Button>
                )}
              </div>
              {can('integrations:manage') && (
                <div className="space-y-1">
                  <p className="text-sm font-medium">{t('recovery.setup.origins')}</p>
                  <div className="flex gap-2">
                    <Input dir="ltr" placeholder="https://mystore.com" value={origins ?? s.allowedOrigins.join(', ')} onChange={(e) => setOrigins(e.target.value)} />
                    <Button variant="outline" loading={save.isPending} onClick={() => save.mutate((origins ?? '').split(/[\s,]+/).filter(Boolean))}>{t('common.save')}</Button>
                  </div>
                  <p className="text-xs text-muted-foreground">{t('recovery.setup.originsHint')}</p>
                </div>
              )}
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>{t('recovery.setup.step2')}</CardTitle>
              <CardDescription>{t('recovery.setup.step2Sub')}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <Badge variant={s.salla.connected ? 'success' : 'warning'}>{t(`integrations.statuses.${s.salla.status}`)}</Badge>
                {s.salla.lastSyncAt && <span className="text-muted-foreground">{t('recovery.setup.lastSync')}: {date(s.salla.lastSyncAt, true)}</span>}
              </div>
              {s.salla.lastSyncError && <p className="text-xs text-red-700" dir="ltr">{s.salla.lastSyncError}</p>}
              <Link href="/integrations" className="inline-flex items-center gap-1 text-sm text-gold-700 hover:underline"><ExternalLink className="size-4" />{t('recovery.setup.goIntegrations')}</Link>
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>{t('recovery.setup.step3')}</CardTitle>
              <CardDescription>{t('recovery.setup.step3Sub')}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="flex items-start gap-2">
                <code dir="ltr" className="block flex-1 overflow-x-auto rounded-md bg-muted p-2 text-xs">{s.webhookUrl}</code>
                <Button variant="outline" size="icon" onClick={() => copy(s.webhookUrl)} aria-label={t('common.copy')}><Copy /></Button>
              </div>
              <Badge variant={s.salla.webhookSecretSet ? 'success' : 'warning'}>{t(s.salla.webhookSecretSet ? 'recovery.setup.secretSet' : 'recovery.setup.secretMissing')}</Badge>
            </CardContent>
          </Card>
          <Card className="lg:col-span-2">
            <CardHeader><CardTitle>{t('recovery.setup.privacy')}</CardTitle></CardHeader>
            <CardContent><p className="text-sm text-muted-foreground">{t('recovery.setup.privacyText').replace('{n}', String(s.retentionDays))}</p></CardContent>
          </Card>
        </div>
      )}
    </QueryState>
  );
}

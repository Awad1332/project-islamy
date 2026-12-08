'use client';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, Check, ExternalLink, Mail, Phone, UserSearch, X } from 'lucide-react';
import { api } from '@/lib/api';
import { useAction } from '@/lib/hooks';
import { useI18n } from '@/i18n';
import { PageHeader } from '@/components/page';
import { QueryState } from '@/components/states';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table';
import { ConsentToggle, ContactHistory, MessageComposer, Recommendations, RecoveryStatusBadge, StageBadge, TempBadge, useAgo } from '@/components/recovery/parts';

export default function CartPage() {
  const { id } = useParams<{ id: string }>();
  const { t, num, money, date } = useI18n();
  const ago = useAgo();
  const q = useQuery({ queryKey: ['recovery-cart', id], queryFn: () => api<any>(`/recovery/carts/${id}`) });
  const status = useAction((s: string) => api(`/recovery/carts/${id}`, { method: 'PATCH', body: { status: s } }), { invalidate: [['recovery-cart', id], ['recovery-carts']] });
  return (
    <QueryState q={q} rows={8}>
      {(d) => {
        const c = d.cart;
        return (
          <>
            <Link href="/#carts" className="mb-3 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowRight className="size-4 ltr:rotate-180" />{t('recovery.tabs.carts')}</Link>
            <PageHeader title={c.customerName ?? t('recovery.anonymous')} description={`${t('recovery.cartTotal')}: ${money(c.total)} · ${ago(c.cartUpdatedAt)}`}
              actions={(
                <>
                  <RecoveryStatusBadge status={c.status} />
                  {c.status !== 'RECOVERED' && <Button size="sm" variant="outline" onClick={() => status.mutate('RECOVERED')}><Check />{t('recovery.markRecovered')}</Button>}
                  {c.status === 'DISMISSED' ? <Button size="sm" variant="ghost" onClick={() => status.mutate('OPEN')}>{t('recovery.reopen')}</Button>
                    : <Button size="sm" variant="ghost" onClick={() => status.mutate('DISMISSED')}><X />{t('recovery.dismiss')}</Button>}
                </>
              )} />
            <div className="grid gap-4 lg:grid-cols-3">
              <div className="space-y-4 lg:col-span-2">
                <Card>
                  <CardContent className="grid gap-4 p-5 sm:grid-cols-2 lg:grid-cols-4">
                    <div><p className="mb-1 text-xs text-muted-foreground">{t('recovery.stage')}</p><StageBadge stage={d.summary.stage} /></div>
                    <div><p className="mb-1 text-xs text-muted-foreground">{t('recovery.score')}</p><TempBadge temp={d.temperature} score={d.score} /></div>
                    <div>
                      <p className="mb-1 text-xs text-muted-foreground">{t('recovery.contact')}</p>
                      <div dir="ltr" className="space-y-0.5 text-sm">
                        {c.phone && <div className="flex items-center gap-1"><Phone className="size-3.5" />{c.phone}</div>}
                        {c.email && <div className="flex items-center gap-1"><Mail className="size-3.5" />{c.email}</div>}
                        {c.city && <div className="text-muted-foreground">{c.city}</div>}
                      </div>
                      <div className="mt-2"><ConsentToggle kind="carts" id={c.id} value={c.marketingConsent} invalidate={[['recovery-cart', id]]} /></div>
                    </div>
                    <div><p className="mb-1 text-xs text-muted-foreground">{t('common.date')}</p><span className="text-sm">{date(c.cartUpdatedAt ?? c.createdAt, true)}</span></div>
                  </CardContent>
                </Card>
                <Card>
                  <CardHeader className="flex-row items-center justify-between">
                    <CardTitle>{t('recovery.items')}</CardTitle>
                    <div className="flex gap-3 text-sm">
                      {c.checkoutUrl && <a href={c.checkoutUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-gold-700 hover:underline"><ExternalLink className="size-4" />{t('recovery.openInSalla')}</a>}
                      {d.visitorId && <Link href={`/visitors/${d.visitorId}`} className="inline-flex items-center gap-1 text-gold-700 hover:underline"><UserSearch className="size-4" />{t('recovery.journey')}</Link>}
                    </div>
                  </CardHeader>
                  <Table>
                    <THead><TR><TH>{t('common.name')}</TH><TH>{t('orders.quantity')}</TH><TH>{t('common.total')}</TH></TR></THead>
                    <TBody>
                      {(c.items as any[]).map((i, k) => (
                        <TR key={k}>
                          <TD><div className="flex items-center gap-2">{i.image && <img src={i.image} alt="" className="size-10 rounded object-cover" />}<span>{i.name}</span></div></TD>
                          <TD className="num">{num(i.quantity)}</TD>
                          <TD className="num">{money(i.price * i.quantity)}</TD>
                        </TR>
                      ))}
                      <TR><TD className="font-medium">{t('recovery.cartTotal')}</TD><TD /><TD className="num font-semibold">{money(c.total)}</TD></TR>
                    </TBody>
                  </Table>
                </Card>
                <ContactHistory items={d.contacts} />
              </div>
              <div className="space-y-4">
                <Recommendations items={d.recommendations} />
                <MessageComposer defaultAudience={d.audience} target={{ cartId: c.id }} initial={d.messages} phone={c.phone} email={c.email} invalidate={[['recovery-cart', id], ['recovery-carts']]} />
              </div>
            </div>
          </>
        );
      }}
    </QueryState>
  );
}

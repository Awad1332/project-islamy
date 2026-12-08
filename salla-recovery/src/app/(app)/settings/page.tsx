'use client';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Check, Copy, KeyRound, Plug, Settings as SettingsIcon, ShieldCheck, Users } from 'lucide-react';
import { useI18n } from '@/i18n';
import { api } from '@/lib/api';
import { useAction } from '@/lib/hooks';
import { useAuth } from '@/lib/me';
import { PageHeader } from '@/components/page';
import { QueryState } from '@/components/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input, Select } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table';

export default function SettingsPage() {
  const { t } = useI18n();
  const { can } = useAuth();
  const owner = can('settings:write');
  const q = useQuery({ queryKey: ['settings'], queryFn: () => api<any>('/settings') });
  return (
    <>
      <PageHeader title={t('settings.title')} icon={SettingsIcon} />
      {!owner && <p className="mb-4 rounded-md border bg-muted/50 p-3 text-sm text-muted-foreground">{t('errors.OWNER_ONLY')}</p>}
      <QueryState q={q} rows={8}>
        {(s) => (
          <div className="grid gap-4 lg:grid-cols-2">
            <Tracking s={s} owner={owner} />
            <Salla s={s} owner={owner} />
            <Webhook s={s} />
            <Store s={s} owner={owner} />
            <WhatsApp s={s} owner={owner} />
            {owner && <Team />}
            <Card className="lg:col-span-2">
              <CardHeader><CardTitle className="flex items-center gap-2"><ShieldCheck className="size-4 text-gold" />{t('recovery.setup.privacy')}</CardTitle></CardHeader>
              <CardContent><p className="text-sm leading-7 text-muted-foreground">{t('recovery.setup.privacyText').replace('{n}', String(s.tracking.retentionDays))}</p></CardContent>
            </Card>
          </div>
        )}
      </QueryState>
    </>
  );
}

function useCopy() {
  const { t } = useI18n();
  return async (v: string) => { await navigator.clipboard.writeText(v); toast.success(t('common.copied')); };
}
function useSave() {
  return useAction((b: Record<string, unknown>) => api('/settings', { method: 'PUT', body: b }), { invalidate: [['settings'], ['me'], ['recovery-overview']] });
}

function Tracking({ s, owner }: { s: any; owner: boolean }) {
  const { t, date, num } = useI18n();
  const copy = useCopy();
  const save = useSave();
  const [origins, setOrigins] = useState<string | null>(null);
  const rotate = useAction(() => api('/settings/rotate-key', { method: 'POST' }), { invalidate: [['settings']] });
  const tr = s.tracking;
  return (
    <Card className="lg:col-span-2">
      <CardHeader>
        <CardTitle>{t('recovery.setup.step1')}</CardTitle>
        <CardDescription>{t('recovery.setup.step1Sub')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex items-start gap-2">
          <code dir="ltr" className="block flex-1 overflow-x-auto whitespace-pre rounded-md bg-charcoal p-3 text-xs text-ivory">{tr.snippet}</code>
          <Button variant="outline" size="icon" onClick={() => copy(tr.snippet)} aria-label={t('common.copy')}><Copy /></Button>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          {tr.installed ? <Badge variant="success"><Check className="size-3" />{t('recovery.setup.installed')}: {date(tr.lastEventAt, true)}</Badge> : <Badge variant="warning">{t('recovery.setup.notInstalled')}</Badge>}
          {tr.lastOrigin && <Badge variant="outline" dir="ltr">{tr.lastOrigin}</Badge>}
          <span className="text-muted-foreground">{t('recovery.setup.events24h')}: <span className="num">{num(tr.events24h)}</span></span>
          {owner && (
            <div className="ms-auto flex items-center gap-3">
              <label className="flex items-center gap-2"><Switch checked={tr.enabled} onCheckedChange={(v) => save.mutate({ trackingEnabled: v })} />{t('settings.tracking')}</label>
              <Button size="sm" variant="ghost" loading={rotate.isPending} onClick={() => confirm(t('recovery.setup.rotateConfirm')) && rotate.mutate(undefined)}><KeyRound />{t('recovery.setup.rotate')}</Button>
            </div>
          )}
        </div>
        {owner && (
          <div className="space-y-1">
            <p className="text-sm font-medium">{t('recovery.setup.origins')}</p>
            <div className="flex gap-2">
              <Input dir="ltr" placeholder="https://mystore.com" value={origins ?? tr.allowedOrigins.join(', ')} onChange={(e) => setOrigins(e.target.value)} />
              <Button variant="outline" loading={save.isPending} onClick={() => save.mutate({ allowedOrigins: (origins ?? tr.allowedOrigins.join(',')).split(/[\s,]+/).filter(Boolean) })}>{t('common.save')}</Button>
            </div>
            <p className="text-xs text-muted-foreground">{t('recovery.setup.originsHint')}</p>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function SecretField({ label, value, onChange, current, hint }: { label: string; value: string; onChange: (v: string) => void; current?: string | null; hint?: string }) {
  const { t } = useI18n();
  return (
    <label className="block space-y-1">
      <span className="text-sm font-medium">{label}</span>
      <Input dir="ltr" type="password" autoComplete="off" placeholder={current || ''} value={value} onChange={(e) => onChange(e.target.value)} />
      <span className="block text-xs text-muted-foreground">{hint ?? (current ? t('settings.keep') : '')}</span>
    </label>
  );
}

function Salla({ s, owner }: { s: any; owner: boolean }) {
  const { t, date } = useI18n();
  const sa = s.salla;
  const [f, setF] = useState({ sallaAccessToken: '', sallaRefreshToken: '', sallaClientId: sa.clientId ?? '', sallaClientSecret: '' });
  const save = useSave();
  const verify = useAction(() => api<{ ok: boolean; detail?: string }>('/settings/verify-salla', { method: 'POST' }), {
    invalidate: [['settings']], success: false,
    onSuccess: (r) => (r.ok ? toast.success(t('settings.connected')) : toast.error(`${t('settings.notConnected')}: ${r.detail ?? ''}`)),
  });
  const set = (k: keyof typeof f) => (v: string) => setF({ ...f, [k]: v });
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><Plug className="size-4 text-gold" />{t('recovery.setup.step2')}</CardTitle>
        <CardDescription className="leading-6">{t('recovery.setup.step2Sub')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <Badge variant={sa.connected ? 'success' : 'warning'}>{sa.connected ? t('settings.connected') : t('settings.notConnected')}</Badge>
          {sa.storeName && <span>{t('settings.storeFromSalla')}: <b>{sa.storeName}</b></span>}
          {sa.tokenExpiresAt && <span className="text-muted-foreground">{t('settings.expires')}: {date(sa.tokenExpiresAt)}</span>}
          {sa.lastSyncAt && <span className="text-muted-foreground">{t('recovery.setup.lastSync')}: {date(sa.lastSyncAt, true)}</span>}
        </div>
        {sa.error && <p className="text-xs text-red-700" dir="ltr">{sa.error}</p>}
        {sa.lastSyncError && <p className="text-xs text-red-700" dir="ltr">{sa.lastSyncError}</p>}
        {owner && (
          <>
            <SecretField label={t('settings.token')} value={f.sallaAccessToken} onChange={set('sallaAccessToken')} current={sa.token} />
            <SecretField label={t('settings.refresh')} value={f.sallaRefreshToken} onChange={set('sallaRefreshToken')} current={sa.hasRefreshToken ? '••••••••' : null} />
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block space-y-1"><span className="text-sm font-medium">{t('settings.clientId')}</span><Input dir="ltr" value={f.sallaClientId} onChange={(e) => set('sallaClientId')(e.target.value)} /></label>
              <SecretField label={t('settings.clientSecret')} value={f.sallaClientSecret} onChange={set('sallaClientSecret')} current={sa.clientSecret} />
            </div>
            <div className="flex gap-2">
              <Button variant="gold" loading={save.isPending} onClick={() => save.mutate(f, { onSuccess: () => setF({ ...f, sallaAccessToken: '', sallaRefreshToken: '', sallaClientSecret: '' }) })}>{t('common.save')}</Button>
              <Button variant="outline" loading={verify.isPending} onClick={() => verify.mutate(undefined)}>{t('settings.verify')}</Button>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}

function Webhook({ s }: { s: any }) {
  const { t, date } = useI18n();
  const { can } = useAuth();
  const copy = useCopy();
  const sa = s.salla;
  const [secret, setSecret] = useState('');
  const save = useSave();
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('recovery.setup.step3')}</CardTitle>
        <CardDescription className="leading-6">{t('recovery.setup.step3Sub')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex items-start gap-2">
          <code dir="ltr" className="block flex-1 overflow-x-auto rounded-md bg-muted p-2 text-xs">{sa.webhookUrl}</code>
          <Button variant="outline" size="icon" onClick={() => copy(sa.webhookUrl)} aria-label={t('common.copy')}><Copy /></Button>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <Badge variant={sa.webhookSecret ? 'success' : 'warning'}>{t(sa.webhookSecret ? 'recovery.setup.secretSet' : 'recovery.setup.secretMissing')}</Badge>
          {sa.lastWebhook && (
            <span className="text-muted-foreground">
              {t('recovery.setup.lastWebhook')}: <span dir="ltr">{sa.lastWebhook.event}</span> · {date(sa.lastWebhook.at, true)}{' '}
              <Badge variant={sa.lastWebhook.ok ? 'success' : 'danger'}>{sa.lastWebhook.ok ? '✓' : sa.lastWebhook.detail ?? '✗'}</Badge>
            </span>
          )}
        </div>
        {can('settings:write') && (
          <div className="flex items-end gap-2">
            <div className="flex-1"><SecretField label={t('settings.webhookSecret')} value={secret} onChange={setSecret} current={sa.webhookSecret} /></div>
            <Button variant="outline" className="mb-5" disabled={!secret} loading={save.isPending} onClick={() => save.mutate({ sallaWebhookSecret: secret }, { onSuccess: () => setSecret('') })}>{t('common.save')}</Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function Store({ s, owner }: { s: any; owner: boolean }) {
  const { t } = useI18n();
  const [name, setName] = useState<string>(s.storeName);
  const save = useSave();
  return (
    <Card>
      <CardHeader><CardTitle>{t('settings.store')}</CardTitle></CardHeader>
      <CardContent className="space-y-3">
        <label className="block space-y-1"><span className="text-sm font-medium">{t('settings.storeName')}</span><Input disabled={!owner} value={name} onChange={(e) => setName(e.target.value)} /></label>
        <label className="block space-y-1">
          <span className="text-sm font-medium">{t('settings.audience')}</span>
          <Select disabled={!owner} value={s.messageAudience} onChange={(e) => save.mutate({ messageAudience: e.target.value })}>
            <option value="m">{t('settings.masc')}</option><option value="f">{t('settings.fem')}</option>
          </Select>
        </label>
        {owner && <Button variant="outline" disabled={!name.trim() || name === s.storeName} loading={save.isPending} onClick={() => save.mutate({ storeName: name.trim() })}>{t('common.save')}</Button>}
      </CardContent>
    </Card>
  );
}

function WhatsApp({ s, owner }: { s: any; owner: boolean }) {
  const { t } = useI18n();
  const w = s.whatsapp;
  const [f, setF] = useState({ waToken: '', waPhoneNumberId: w.phoneNumberId ?? '' });
  const save = useSave();
  const verify = useAction(() => api<{ ok: boolean; detail?: string }>('/settings/verify-whatsapp', { method: 'POST' }), {
    invalidate: [['settings']], success: false,
    onSuccess: (r) => (r.ok ? toast.success(t('settings.connected')) : toast.error(`${t('settings.notConnected')}: ${r.detail ?? ''}`)),
  });
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('settings.whatsapp')}</CardTitle>
        <CardDescription className="leading-6">{t('settings.whatsappSub')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <Badge variant={w.connected ? 'success' : 'secondary'}>{w.connected ? t('settings.connected') : t('settings.notConnected')}</Badge>
        {w.error && <p className="text-xs text-red-700" dir="ltr">{w.error}</p>}
        {owner && (
          <>
            <SecretField label={t('settings.waToken')} value={f.waToken} onChange={(v) => setF({ ...f, waToken: v })} current={w.token} />
            <label className="block space-y-1"><span className="text-sm font-medium">{t('settings.waPhone')}</span><Input dir="ltr" value={f.waPhoneNumberId} onChange={(e) => setF({ ...f, waPhoneNumberId: e.target.value })} /></label>
            <div className="flex gap-2">
              <Button variant="gold" loading={save.isPending} onClick={() => save.mutate(f, { onSuccess: () => setF({ ...f, waToken: '' }) })}>{t('common.save')}</Button>
              <Button variant="outline" loading={verify.isPending} onClick={() => verify.mutate(undefined)}>{t('settings.verify')}</Button>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}

function Team() {
  const { t } = useI18n();
  const q = useQuery({ queryKey: ['users'], queryFn: () => api<any[]>('/users') });
  const [f, setF] = useState({ name: '', email: '', password: '' });
  const add = useAction((b: typeof f) => api('/users', { body: b }), { invalidate: [['users']], onSuccess: () => setF({ name: '', email: '', password: '' }) });
  const toggle = useAction((v: { id: string; isActive: boolean }) => api(`/users/${v.id}`, { method: 'PATCH', body: { isActive: v.isActive } }), { invalidate: [['users']] });
  return (
    <Card className="lg:col-span-2">
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><Users className="size-4 text-gold" />{t('settings.team')}</CardTitle>
        <CardDescription>{t('settings.teamSub')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <QueryState q={q} rows={2}>
          {(users) => (
            <Table>
              <THead><TR><TH>{t('common.name')}</TH><TH>{t('auth.email')}</TH><TH>{t('common.status')}</TH><TH /></TR></THead>
              <TBody>
                {users.map((u) => (
                  <TR key={u.id}>
                    <TD>{u.name} <Badge variant="outline" className="ms-1">{t(`settings.${u.role === 'OWNER' ? 'owner' : 'staff'}`)}</Badge></TD>
                    <TD dir="ltr" className="text-start text-sm">{u.email}</TD>
                    <TD><Badge variant={u.isActive ? 'success' : 'secondary'}>{t(u.isActive ? 'settings.active' : 'settings.disabled')}</Badge></TD>
                    <TD className="text-end">{u.role !== 'OWNER' && <Button size="sm" variant="ghost" onClick={() => toggle.mutate({ id: u.id, isActive: !u.isActive })}>{t(u.isActive ? 'settings.disable' : 'settings.enable')}</Button>}</TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          )}
        </QueryState>
        <form className="grid gap-2 sm:grid-cols-[1fr_1fr_1fr_auto]" onSubmit={(e) => { e.preventDefault(); add.mutate(f); }}>
          <Input required minLength={2} placeholder={t('auth.name')} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
          <Input required type="email" dir="ltr" placeholder={t('auth.email')} value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
          <Input required type="password" dir="ltr" minLength={10} placeholder={t('auth.passwordHint')} value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} autoComplete="new-password" />
          <Button type="submit" variant="gold" loading={add.isPending}>{t('settings.addUser')}</Button>
        </form>
      </CardContent>
    </Card>
  );
}

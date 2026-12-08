'use client';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Undo2 } from 'lucide-react';
import { useI18n } from '@/i18n';
import { api, errorText } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';

export default function LoginPage() {
  const { t } = useI18n();
  const setup = useQuery({ queryKey: ['needs-setup'], queryFn: () => api<{ needsSetup: boolean; tokenRequired: boolean }>('/auth/setup') });
  const needsSetup = setup.data?.needsSetup ?? false;
  const [f, setF] = useState({ name: '', email: '', password: '', setupToken: '' });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setErr(null);
    try {
      if (needsSetup) await api('/auth/setup', { body: { name: f.name, email: f.email, password: f.password, setupToken: f.setupToken || undefined } });
      else await api('/auth/login', { body: { email: f.email, password: f.password } });
      window.location.href = needsSetup ? '/settings' : '/';
    } catch (x) { setErr(errorText(x, t)); setBusy(false); }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-ivory-50 p-4">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex flex-col items-center gap-2 text-center">
          <span className="flex size-12 items-center justify-center rounded-2xl bg-gold-100 text-gold-700"><Undo2 className="size-6" /></span>
          <h1 className="font-display text-2xl font-semibold">{t('app.name')}</h1>
          <p className="text-sm text-muted-foreground">{t('app.tagline')}</p>
        </div>
        <Card>
          <CardHeader>
            <CardTitle>{needsSetup ? t('auth.setupTitle') : t('auth.welcome')}</CardTitle>
            {needsSetup && <CardDescription>{t('auth.setupSub')}</CardDescription>}
          </CardHeader>
          <CardContent>
            <form onSubmit={submit} className="space-y-3">
              {needsSetup && <Field label={t('auth.name')}><Input required minLength={2} value={f.name} onChange={set('name')} autoComplete="name" /></Field>}
              <Field label={t('auth.email')}><Input required type="email" dir="ltr" value={f.email} onChange={set('email')} autoComplete="email" /></Field>
              <Field label={t('auth.password')} hint={needsSetup ? t('auth.passwordHint') : undefined}>
                <Input required type="password" dir="ltr" minLength={needsSetup ? 10 : 1} value={f.password} onChange={set('password')} autoComplete={needsSetup ? 'new-password' : 'current-password'} />
              </Field>
              {needsSetup && setup.data?.tokenRequired && <Field label={t('auth.setupToken')} hint={t('auth.setupTokenHint')}><Input required dir="ltr" value={f.setupToken} onChange={set('setupToken')} /></Field>}
              {err && <p role="alert" className="text-sm text-red-700">{err}</p>}
              <Button type="submit" variant="gold" className="w-full" loading={busy} disabled={setup.isLoading}>{needsSetup ? t('auth.create') : t('auth.login')}</Button>
            </form>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="block space-y-1">
      <span className="text-sm font-medium">{label}</span>
      {children}
      {hint && <span className="block text-xs text-muted-foreground">{hint}</span>}
    </label>
  );
}

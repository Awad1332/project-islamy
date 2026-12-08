'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { LayoutDashboard, LogOut, Settings, Undo2 } from 'lucide-react';
import { useI18n } from '@/i18n';
import { api } from '@/lib/api';
import { useMe } from '@/lib/me';
import { cn } from '@/lib/utils';

export default function AppLayout({ children }: { children: React.ReactNode }) {
  const { t } = useI18n();
  const path = usePathname();
  const me = useMe();
  const nav = [
    { href: '/', label: t('nav.dashboard'), icon: LayoutDashboard, active: path === '/' || path.startsWith('/visitors') || path.startsWith('/carts') },
    { href: '/settings', label: t('nav.settings'), icon: Settings, active: path.startsWith('/settings') },
  ];
  const logout = async () => { await api('/auth/logout', { method: 'POST' }).catch(() => null); window.location.href = '/login'; };
  return (
    <div className="min-h-screen bg-background">
      <header className="sticky top-0 z-30 border-b bg-card/90 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-7xl items-center gap-4 px-4">
          <Link href="/" className="flex items-center gap-2 font-display text-lg font-semibold">
            <span className="flex size-8 items-center justify-center rounded-lg bg-gold-100 text-gold-700"><Undo2 className="size-4" /></span>
            {t('app.name')}
            {me.data?.storeName && <span className="hidden text-sm font-normal text-muted-foreground sm:inline">· {me.data.storeName}</span>}
          </Link>
          <nav className="flex items-center gap-1">
            {nav.map((n) => (
              <Link key={n.href} href={n.href} className={cn('flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm transition', n.active ? 'bg-gold-100 text-gold-700' : 'text-muted-foreground hover:bg-muted hover:text-foreground')}>
                <n.icon className="size-4" /><span className="hidden sm:inline">{n.label}</span>
              </Link>
            ))}
          </nav>
          <div className="ms-auto flex items-center gap-3 text-sm">
            {me.data && <span className="hidden text-muted-foreground md:inline">{me.data.user.name} · {t(`settings.${me.data.user.role === 'OWNER' ? 'owner' : 'staff'}`)}</span>}
            <button onClick={logout} className="flex items-center gap-1 rounded-md px-2 py-1.5 text-muted-foreground hover:bg-muted hover:text-foreground" aria-label={t('common.logout')}><LogOut className="size-4" /></button>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-7xl px-4 py-6">{children}</main>
    </div>
  );
}

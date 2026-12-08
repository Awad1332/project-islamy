'use client';
import { createContext, useContext, useMemo } from 'react';
import { ar, type Dict } from './i18n-ar';

interface I18n {
  locale: 'ar';
  dict: Dict;
  t: (path: string, fallback?: string) => string;
  money: (halalas: number | null | undefined) => string;
  date: (d: string | Date | null | undefined, withTime?: boolean) => string;
  num: (n: number) => string;
}
const Ctx = createContext<I18n | null>(null);
const TAG = 'ar-SA-u-nu-latn';

export function I18nProvider({ children }: { children: React.ReactNode }) {
  const value = useMemo<I18n>(() => {
    const t = (path: string, fallback?: string) => {
      const v = path.split('.').reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined), ar);
      return typeof v === 'string' ? v : fallback ?? path.split('.').pop() ?? path;
    };
    const nf = new Intl.NumberFormat(TAG, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return {
      locale: 'ar', dict: ar, t,
      money: (h) => (h == null ? '—' : `${nf.format(h / 100)} ر.س`),
      date: (d, withTime) => (d ? new Intl.DateTimeFormat(TAG, { timeZone: 'Asia/Riyadh', dateStyle: 'medium', ...(withTime ? { timeStyle: 'short' } : {}) }).format(new Date(d)) : '—'),
      num: (n) => new Intl.NumberFormat(TAG).format(n),
    };
  }, []);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useI18n() {
  const v = useContext(Ctx);
  if (!v) throw new Error('I18nProvider missing');
  return v;
}

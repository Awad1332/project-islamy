'use client';
import * as React from 'react';
import * as T from '@radix-ui/react-tabs';
import { cn } from '@/lib/utils';
import { useI18n } from '@/i18n';

/** Radix defaults to dir="ltr"; follow the UI locale so Arabic tabs render right-to-left. */
export const Tabs = ({ dir, ...p }: React.ComponentPropsWithoutRef<typeof T.Root>) => {
  const { locale } = useI18n();
  return <T.Root dir={dir ?? (locale === 'ar' ? 'rtl' : 'ltr')} {...p} />;
};
export const TabsList = ({ className, ...p }: React.ComponentPropsWithoutRef<typeof T.List>) => (
  <T.List className={cn('inline-flex h-10 items-center gap-1 rounded-lg bg-muted p-1', className)} {...p} />
);
export const TabsTrigger = ({ className, ...p }: React.ComponentPropsWithoutRef<typeof T.Trigger>) => (
  <T.Trigger className={cn('rounded-md px-3 py-1.5 text-sm font-medium text-muted-foreground transition data-[state=active]:bg-card data-[state=active]:text-foreground data-[state=active]:shadow-sm', className)} {...p} />
);
export const TabsContent = ({ className, ...p }: React.ComponentPropsWithoutRef<typeof T.Content>) => <T.Content className={cn('mt-4 focus-visible:outline-none', className)} {...p} />;

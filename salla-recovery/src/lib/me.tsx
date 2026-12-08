'use client';
import { useQuery } from '@tanstack/react-query';
import { api } from './api';

export interface Me { user: { id: string; name: string; email: string; role: 'OWNER' | 'STAFF' }; storeName: string }
export function useMe() {
  return useQuery({ queryKey: ['me'], queryFn: () => api<Me>('/auth/me'), staleTime: 60_000 });
}
/** Staff can view and contact customers; only the owner changes settings. */
export function useAuth() {
  const me = useMe();
  return { me: me.data, can: (perm: string) => perm !== 'settings:write' || me.data?.user.role === 'OWNER' };
}

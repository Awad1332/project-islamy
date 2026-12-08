import { requireUser } from '@/lib/auth';
import { getSettings } from '@/lib/settings';
import { json, route } from '@/lib/http';

export const dynamic = 'force-dynamic';
export const GET = route(async () => {
  const user = await requireUser();
  const s = await getSettings();
  return json({ user, storeName: s.sallaStoreName ?? s.storeName });
});

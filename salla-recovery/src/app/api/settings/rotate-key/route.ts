import { prisma } from '@/lib/db';
import { requireUser } from '@/lib/auth';
import { json, route } from '@/lib/http';
import { getSettings, newPublicKey } from '@/lib/settings';

export const POST = route(async () => {
  await requireUser('OWNER');
  await getSettings();
  await prisma.settings.update({ where: { id: 1 }, data: { publicKey: newPublicKey(), lastEventAt: null } });
  return json({ ok: true });
});

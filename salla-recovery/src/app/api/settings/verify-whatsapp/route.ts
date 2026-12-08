import { requireUser } from '@/lib/auth';
import { json, route } from '@/lib/http';
import { verifyWhatsApp } from '@/lib/settings';

export const POST = route(async () => { await requireUser('OWNER'); return json(await verifyWhatsApp()); });

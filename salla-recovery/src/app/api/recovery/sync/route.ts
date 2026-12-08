import { requireUser } from '@/lib/auth';
import { json, route } from '@/lib/http';
import { syncCarts } from '@/lib/service';

export const POST = route(async () => { await requireUser(); return json(await syncCarts()); });

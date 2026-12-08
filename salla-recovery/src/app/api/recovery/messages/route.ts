import { requireUser } from '@/lib/auth';
import { body, json, route } from '@/lib/http';
import { recoveryMessageSchema } from '@/lib/recovery';
import { messages } from '@/lib/service';

export const POST = route(async (req: Request) => { await requireUser(); return json(await messages(await body(req, recoveryMessageSchema))); });

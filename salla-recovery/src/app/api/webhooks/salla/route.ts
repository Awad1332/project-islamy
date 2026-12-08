import { json, route } from '@/lib/http';
import { sallaWebhook } from '@/lib/service';

export const dynamic = 'force-dynamic';

/** Salla webhooks, "Signature" strategy: x-salla-signature = hex HMAC-SHA256(raw body, webhook secret). */
export const POST = route(async (req: Request) => {
  const raw = await req.text();
  return json(await sallaWebhook(raw, req.headers.get('x-salla-signature')));
});

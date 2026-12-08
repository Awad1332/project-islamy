import { collect } from '@/lib/service';
import { HttpError } from '@/lib/http';

export const dynamic = 'force-dynamic';
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '86400' };

export function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS });
}

/** Tracker beacons: text/plain JSON (no CORS preflight), at most 64 KB. */
export async function POST(req: Request, ctx: { params: Promise<{ key: string }> }) {
  const { key } = await ctx.params;
  const text = await req.text();
  if (text.length > 65_536) return new Response(null, { status: 413, headers: CORS });
  try {
    await collect(key, text, req.headers.get('origin') ?? undefined);
    return new Response(null, { status: 204, headers: CORS });
  } catch (e) {
    const status = e instanceof HttpError ? e.status : 500;
    if (status === 500) console.error(e);
    return Response.json({ error: { code: e instanceof HttpError ? e.code : 'INTERNAL' } }, { status, headers: CORS });
  }
}

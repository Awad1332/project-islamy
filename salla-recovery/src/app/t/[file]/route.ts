import { appUrl } from '@/lib/env';
import { getSettings } from '@/lib/settings';
import { trackerScript } from '@/lib/tracker';

export const dynamic = 'force-dynamic';

/** GET /t/<publicKey>.js — the storefront tracker pasted into the Salla store. */
export async function GET(_req: Request, ctx: { params: Promise<{ file: string }> }) {
  const key = (await ctx.params).file.replace(/\.js$/, '');
  const s = await getSettings();
  if (key !== s.publicKey || !s.trackingEnabled) return new Response('/* unknown or disabled tracking key */', { status: 404, headers: { 'Content-Type': 'application/javascript; charset=utf-8' } });
  return new Response(trackerScript(s.publicKey, `${appUrl()}/api/collect/${s.publicKey}`), {
    headers: {
      'Content-Type': 'application/javascript; charset=utf-8',
      'Cache-Control': 'public, max-age=3600',
      'Cross-Origin-Resource-Policy': 'cross-origin',
      'Access-Control-Allow-Origin': '*',
    },
  });
}

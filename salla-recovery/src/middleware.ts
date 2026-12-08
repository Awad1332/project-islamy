import { NextResponse, type NextRequest } from 'next/server';
import { jwtVerify } from 'jose';

/** Dashboard pages need a valid session; API routes check it themselves. */
export async function middleware(req: NextRequest) {
  const token = req.cookies.get('sr_session')?.value;
  let ok = false;
  if (token && process.env.SESSION_SECRET) {
    try { await jwtVerify(token, new TextEncoder().encode(process.env.SESSION_SECRET)); ok = true; } catch { ok = false; }
  }
  if (!ok) {
    const url = req.nextUrl.clone();
    url.pathname = '/login';
    url.search = '';
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

export const config = { matcher: ['/', '/visitors/:path*', '/carts/:path*', '/settings/:path*'] };

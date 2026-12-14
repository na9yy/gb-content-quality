import { NextResponse } from 'next/server';
import { COOKIE, authToken } from './lib/auth';

export const config = { matcher: ['/((?!_next/static|_next/image|favicon.png|logo.png|icon.png|login|api/login|api/health|api/cron|api/queue/worker|api/queue/tick).*)'] };

export async function middleware(req) {
  if (!process.env.DASHBOARD_PASSWORD) {
    return new NextResponse('Setup needed: add DASHBOARD_PASSWORD in Vercel environment variables, then redeploy.', { status: 500 });
  }
  // Machine access for the pre-publish draft check (n8n / Claude skill): Authorization: Bearer <DRAFT_API_KEY>.
  const apiKey = process.env.DRAFT_API_KEY || '';
  if (apiKey.length >= 20 && req.nextUrl.pathname === '/api/draft' && req.headers.get('authorization') === `Bearer ${apiKey}`) {
    return NextResponse.next();
  }
  const got = req.cookies.get(COOKIE)?.value;
  if (got && got === (await authToken())) return NextResponse.next();
  if (req.nextUrl.pathname.startsWith('/api/')) return NextResponse.json({ error: 'Not logged in' }, { status: 401 });
  const url = req.nextUrl.clone(); url.pathname = '/login'; url.search = '';
  return NextResponse.redirect(url);
}

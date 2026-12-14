import { NextResponse } from 'next/server';
import { startWorkers } from '@/lib/queue';
import { db } from '@/lib/supabase';
export const dynamic = 'force-dynamic';
export const fetchCache = 'force-no-store';
export const revalidate = 0;
export const maxDuration = 30;

// Pinged every minute by a Supabase pg_cron job (only while the queue has pending pages).
// Tops the worker pool back up to the saved worker count.
async function handle(req) {
  // Secret lives in queue_settings (key tick_secret, service role only) so the Supabase cron and the app share it.
  const { data } = await db().from('queue_settings').select('value').eq('key', 'tick_secret').maybeSingle();
  const ok = [data?.value, process.env.CRON_SECRET].filter(v => typeof v === 'string' && v.length >= 20).some(s => req.headers.get('authorization') === `Bearer ${s}`);
  if (!ok) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  try { return NextResponse.json(await startWorkers(new URL(req.url).origin)); }
  catch (e) { return NextResponse.json({ error: String(e.message || e) }, { status: 500 }); }
}
export const GET = handle;
export const POST = handle;

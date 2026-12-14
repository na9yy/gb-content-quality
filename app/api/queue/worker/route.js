import { NextResponse } from 'next/server';
import { processNext } from '@/lib/queue';
import { fireSelf } from '@/lib/selfcall';
import { db } from '@/lib/supabase';
export const dynamic = 'force-dynamic';
export const fetchCache = 'force-no-store';
export const revalidate = 0;
export const maxDuration = 300;

// Background worker: works the queue for up to ~3.5 min.
// Pool mode (workerId): exits, /api/queue/tick starts the next one. Fallback (hop): hands off to a fresh worker.
export async function POST(req) {
  if (req.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const { workerId, hop = 0 } = await req.json().catch(() => ({}));
  const t0 = Date.now(); let n = 0, empty = false;
  try {
    // Stop taking new pages after 200s so a slow page (Firecrawl retries + Claude) still ends before the 300s limit.
    while (Date.now() - t0 < 200000) {
      const r = await processNext({ bulk: true }).catch(e => ({ error: String(e.message || e) }));
      if (r.done) { empty = true; break; }
      if (r.rateLimited) { await new Promise(res => setTimeout(res, 20000)); continue; }
      n++;
    }
  } finally {
    if (workerId) await db().from('queue_workers').update({ finished_at: new Date().toISOString(), processed: n }).eq('id', workerId);
  }
  if (!workerId && !empty && hop < 200) await fireSelf(new URL(req.url).origin, '/api/queue/worker', { hop: hop + 1 });
  return NextResponse.json({ processed: n, empty, hop });
}

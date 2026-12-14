import { NextResponse } from 'next/server';
import { productsView, discoverProducts, enqueueSegment } from '@/lib/products';
import { startWorkers } from '@/lib/queue';
export const dynamic = 'force-dynamic';
export const fetchCache = 'force-no-store';
export const revalidate = 0;
export const maxDuration = 120;

// GET ?segment=accounts → segment summary + rows for that segment.
export async function GET(req) {
  try { return NextResponse.json(await productsView(new URL(req.url).searchParams.get('segment') || 'all')); }
  catch (e) { return NextResponse.json({ error: String(e.message || e) }, { status: 500 }); }
}

// POST { action: 'discover' } → refresh the product URL list from the sitemaps.
// POST { action: 'run', segment, mode: 'unscored'|'all', workers } → queue the segment and start workers.
export async function POST(req) {
  const { action, segment = 'all', mode = 'unscored', workers = 4 } = await req.json().catch(() => ({}));
  try {
    if (action === 'discover') return NextResponse.json(await discoverProducts());
    if (action === 'run') {
      const q = await enqueueSegment(segment, mode);
      // Always top up workers: pages may already be pending from an earlier run.
      const w = await startWorkers(new URL(req.url).origin, workers);
      return NextResponse.json({ ...q, ...w });
    }
    return NextResponse.json({ error: 'Unknown action' }, { status: 400 });
  } catch (e) { return NextResponse.json({ error: String(e.message || e) }, { status: 500 }); }
}

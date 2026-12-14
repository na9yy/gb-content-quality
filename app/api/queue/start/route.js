import { NextResponse } from 'next/server';
import { startWorkers } from '@/lib/queue';
export const dynamic = 'force-dynamic';
export const fetchCache = 'force-no-store';
export const revalidate = 0;
export const maxDuration = 30;

// Start N background workers (minus ones already running), so processing continues with the tab closed.
export async function POST(req) {
  const { workers = 4 } = await req.json().catch(() => ({}));
  return NextResponse.json(await startWorkers(new URL(req.url).origin, workers));
}

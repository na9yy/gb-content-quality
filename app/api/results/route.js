import { NextResponse } from 'next/server';
import { getResult, listResults, deletePageByCrawl } from '@/lib/results';

export const dynamic = 'force-dynamic';
export const fetchCache = 'force-no-store';
export const revalidate = 0;

export async function GET(req) {
  const id = new URL(req.url).searchParams.get('id');
  try {
    if (id) {
      const r = await getResult(id);
      return r ? NextResponse.json(r) : NextResponse.json({ error: 'Not found' }, { status: 404 });
    }
    return NextResponse.json({ results: await listResults() });
  } catch (e) {
    return NextResponse.json({ error: String(e.message || e) }, { status: 500 });
  }
}

export async function DELETE(req) {
  const id = new URL(req.url).searchParams.get('id');
  if (!/^\d+$/.test(id || '')) return NextResponse.json({ error: 'Bad id' }, { status: 400 });
  try { return (await deletePageByCrawl(id)) ? NextResponse.json({ ok: true }) : NextResponse.json({ error: 'Not found' }, { status: 404 }); }
  catch (e) { return NextResponse.json({ error: String(e.message || e) }, { status: 500 }); }
}

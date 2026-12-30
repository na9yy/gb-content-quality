import { NextResponse } from 'next/server';
import { deleteDraft } from '@/lib/drafts';

export const dynamic = 'force-dynamic';

// Separate path on purpose: the DRAFT_API_KEY only opens /api/draft, so deleting needs a login.
export async function DELETE(req, { params }) {
  if (!/^\d+$/.test(params.id)) return NextResponse.json({ error: 'Bad id' }, { status: 400 });
  try { return (await deleteDraft(params.id)) ? NextResponse.json({ ok: true }) : NextResponse.json({ error: 'Not found' }, { status: 404 }); }
  catch (e) { return NextResponse.json({ error: String(e.message || e) }, { status: 500 }); }
}

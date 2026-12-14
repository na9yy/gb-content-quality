// Bulk import queue: add URLs (or sitemaps), process them one by one.
import { db } from './supabase';
import { runCheck, normalizeUrl } from './pipeline';
import { RateLimitError } from './firecrawl';
import { chunk } from './db-utils';
import { fireSelf } from './selfcall';

export async function expandSitemap(url, filter, max = 2000, depth = 0) {
  const r = await fetch(url, { headers: { 'user-agent': 'GameBoost-ContentQuality/1.0' } });
  if (!r.ok) throw new Error(`Sitemap ${r.status}: ${url}`);
  const xml = await r.text();
  const locs = [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map(m => m[1].replace(/&amp;/g, '&'));
  if (/<sitemapindex/i.test(xml) && depth < 2) {
    const out = [];
    for (const sm of locs) { if (out.length >= max) break; out.push(...await expandSitemap(sm, filter, max - out.length, depth + 1)); }
    return out;
  }
  return locs.filter(u => !filter || u.includes(filter)).slice(0, max);
}

export async function enqueue(urls, source = 'manual') {
  const clean = [...new Set(urls.map(u => { try { return normalizeUrl(u); } catch { return null; } }).filter(Boolean))];
  if (!clean.length) return { added: 0, skipped: 0 };
  const s = db();
  // Skip URLs already waiting or running. Checked in small batches (long URL lists break the request).
  const busy = new Set();
  for (const part of chunk(clean, 100)) {
    const { data: active, error } = await s.from('queue').select('url').in('status', ['pending', 'running']).in('url', part);
    if (error) throw new Error(error.message);
    for (const r of active || []) busy.add(r.url);
  }
  const rows = clean.filter(u => !busy.has(u)).map(url => ({ url, source }));
  for (let i = 0; i < rows.length; i += 500) {
    const { error } = await s.from('queue').insert(rows.slice(i, i + 500));
    if (error) throw new Error(error.message);
  }
  return { added: rows.length, skipped: clean.length - rows.length };
}

export async function processNext({ bulk = false } = {}) {
  const s = db();
  const { data, error } = await s.rpc('claim_queue_item');
  if (error) throw new Error(error.message);
  const item = data?.[0];
  if (!item) return { done: true };
  try {
    const r = await runCheck(item.url, { bulk });
    await s.from('queue').update({ status: r.unchanged ? 'skipped' : 'done', crawl_id: r.crawlId, finished_at: new Date().toISOString(), error: null }).eq('id', item.id);
    return { id: item.id, url: item.url, status: r.unchanged ? 'skipped' : 'done', crawlId: r.crawlId };
  } catch (e) {
    const msg = String(e.message || e).slice(0, 500);
    const limited = e instanceof RateLimitError || /\b429\b|rate.?limit/i.test(msg);
    if (limited) {
      // Rate limited: put it back without using up an attempt. The worker backs off.
      await s.from('queue').update({ status: 'pending', attempts: Math.max(0, item.attempts - 1), error: 'Waiting: rate limited, will retry' }).eq('id', item.id);
      return { id: item.id, url: item.url, status: 'pending', rateLimited: true };
    }
    await s.from('queue').update({ status: item.attempts >= 3 ? 'error' : 'pending', error: msg, finished_at: new Date().toISOString() }).eq('id', item.id);
    return { id: item.id, url: item.url, status: 'error', error: msg };
  }
}

export async function queueStatus() {
  const s = db();
  const counts = {};
  for (const st of ['pending', 'running', 'done', 'skipped', 'error']) {
    const { count } = await s.from('queue').select('id', { count: 'exact', head: true }).eq('status', st);
    counts[st] = count || 0;
  }
  const { data: recent } = await s.from('queue').select('id, url, status, error, crawl_id, created_at, started_at, finished_at').order('started_at', { ascending: false, nullsFirst: false }).order('id', { ascending: true }).limit(60);
  return { counts, recent: recent || [], ...(await workerStatus().catch(() => ({}))) };
}

export async function clearQueue(what) {
  const s = db();
  if (what === 'pending') await s.from('queue').delete().eq('status', 'pending');
  if (what === 'finished') await s.from('queue').delete().in('status', ['done', 'skipped', 'error']);
  if (what === 'retry') await s.from('queue').update({ status: 'pending', attempts: 0, error: null }).eq('status', 'error');
}

// Worker pool. Two modes:
// - Pool mode (after migration 005): workers are tracked in queue_workers, each runs one invocation and exits;
//   a Supabase cron pings /api/queue/tick every minute to top the pool up.
// - Fallback (no migration): workers hand off to a fresh worker when done, and an open Products/Import tab
//   restarts them if the queue stalls (Vercel cuts off long self-call chains).
const ALIVE_MS = 295000;
// Real GET, not head: a HEAD request doesn't report a missing table.
async function poolReady() {
  const { data, error } = await db().from('queue_workers').select('id').limit(1);
  return !error && Array.isArray(data);
}
export async function getWantWorkers() {
  const { data, error } = await db().from('queue_settings').select('value').eq('key', 'workers').maybeSingle();
  return error ? 4 : Math.max(1, Math.min(8, Number(data?.value) || 4));
}
async function aliveCount(pool) {
  const s = db();
  if (pool) {
    const { count } = await s.from('queue_workers').select('id', { count: 'exact', head: true }).is('finished_at', null).gte('started_at', new Date(Date.now() - ALIVE_MS).toISOString());
    return count || 0;
  }
  const { count } = await s.from('queue').select('id', { count: 'exact', head: true }).eq('status', 'running').gte('started_at', new Date(Date.now() - 5 * 60000).toISOString());
  return count || 0;
}
export async function startWorkers(origin, want) {
  const s = db();
  const pool = await poolReady();
  if (pool && want != null) await s.from('queue_settings').upsert({ key: 'workers', value: Math.max(1, Math.min(8, Number(want) || 4)) });
  want = want != null ? Math.max(1, Math.min(8, Number(want) || 4)) : await getWantWorkers();
  const alive = await aliveCount(pool);
  const { count: pending } = await s.from('queue').select('id', { count: 'exact', head: true }).eq('status', 'pending');
  const start = Math.max(0, Math.min(want - alive, pending || 0));
  if (start) {
    const { data: rows, error } = pool ? await s.from('queue_workers').insert(Array.from({ length: start }, () => ({}))).select('id') : { data: null };
    if (pool && !error && rows?.length) {
      await Promise.all(rows.map(r => fireSelf(origin, '/api/queue/worker', { workerId: r.id })));
    } else {
      // No pool table (or insert failed): self-handoff workers.
      await Promise.all(Array.from({ length: start }, () => fireSelf(origin, '/api/queue/worker', { hop: 0 })));
    }
  }
  return { started: start, alreadyRunning: alive, pending: pending || 0, want, pool };
}
// stalled = pages pending but nothing picked up in 2+ minutes. The UI restarts workers when it sees this.
export async function workerStatus() {
  const s = db();
  const pool = await poolReady();
  const [workers, want, { count: pending }, { data: last }] = await Promise.all([
    aliveCount(pool), getWantWorkers(),
    s.from('queue').select('id', { count: 'exact', head: true }).eq('status', 'pending'),
    s.from('queue').select('started_at').not('started_at', 'is', null).order('started_at', { ascending: false }).limit(1).maybeSingle(),
  ]);
  const idleMs = last?.started_at ? Date.now() - Date.parse(last.started_at) : Infinity;
  return { workers, want, pool, stalled: (pending || 0) > 0 && idleMs > 120000 };
}

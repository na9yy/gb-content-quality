// Product catalog: every GameBoost product URL (EN), tagged by segment, plus bulk runs per segment.
import { db } from './supabase';
import { fetchAll, chunk } from './db-utils';
import { SEGMENTS, segmentFromUrl } from './segments';
import { normalizeUrl } from './pipeline';
import { enqueue, workerStatus } from './queue';

// EN product sitemaps. Override with PRODUCT_SITEMAPS (comma separated) if the sitemap layout changes.
const DEFAULT_SITEMAPS = [
  'https://gameboost.com/sitemaps/sitemap_categories_en_1.xml',
  'https://gameboost.com/sitemaps/sitemap_giftcards_en_1.xml',
];
const sitemapList = () => {
  const env = (process.env.PRODUCT_SITEMAPS || '').split(',').map(x => x.trim()).filter(Boolean);
  return env.length ? env : DEFAULT_SITEMAPS;
};

const decode = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
const locsIn = text => {
  // 1) real XML  2) XML rendered as HTML (browser XML viewer, escaped tags)  3) any gameboost URL in the text
  let m = [...text.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map(x => decode(x[1]));
  if (m.length) return m;
  const plain = decode(text.replace(/<[^>]+>/g, ''));
  m = [...plain.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map(x => x[1]);
  if (m.length) return m;
  return [...new Set(plain.match(/https:\/\/(www\.)?gameboost\.com\/[^\s<>"']+/g) || [])].filter(u => !/\.xml$/.test(u));
};

// Direct fetch first. If Cloudflare blocks the server, fall back to Firecrawl (1 credit per sitemap).
export async function fetchSitemapLocs(url) {
  try {
    const r = await fetch(url, { headers: { 'user-agent': 'GameBoost-ContentQuality/1.0', accept: 'application/xml,text/xml' }, cache: 'no-store' });
    if (r.ok) { const locs = locsIn(await r.text()); if (locs.length) return { locs, via: 'direct' }; }
  } catch {}
  const r = await fetch('https://api.firecrawl.dev/v2/scrape', {
    method: 'POST',
    headers: { authorization: `Bearer ${process.env.FIRECRAWL_API_KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify({ url, formats: ['rawHtml'], onlyMainContent: false, timeout: 60000, maxAge: 0 }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.success) throw new Error(`Could not read sitemap ${url} (direct blocked, Firecrawl ${r.status}: ${j.error || 'error'})`);
  const locs = locsIn(j.data?.rawHtml || '');
  if (!locs.length) throw new Error(`Sitemap ${url} has no URLs`);
  return { locs, via: 'firecrawl' };
}

// Read the sitemaps, tag each product URL with its segment, store in product_catalog.
export async function discoverProducts() {
  const s = db();
  const now = new Date().toISOString();
  const found = new Map(), sources = [];
  for (const sm of sitemapList()) {
    const { locs, via } = await fetchSitemapLocs(sm);
    sources.push({ sitemap: sm, urls: locs.length, via });
    for (const raw of locs) {
      let url; try { url = normalizeUrl(raw); } catch { continue; }
      const seg = segmentFromUrl(url);
      if (!seg || seg.lang !== 'en') continue;
      found.set(url, { url, segment: seg.segment, game: seg.game, lang: seg.lang, last_seen: now, active: true });
    }
  }
  const rows = [...found.values()];
  if (rows.length < 50) throw new Error(`Only ${rows.length} product URLs found. Sitemap layout may have changed, nothing was updated.`);
  for (const part of chunk(rows, 500)) {
    const { error } = await s.from('product_catalog').upsert(part, { onConflict: 'url' });
    if (error) throw new Error(`product_catalog: ${error.message}`);
  }
  // URLs that dropped out of the sitemaps stay in history but are hidden.
  await s.from('product_catalog').update({ active: false }).lt('last_seen', now).eq('active', true);
  const bySeg = {};
  for (const r of rows) bySeg[r.segment] = (bySeg[r.segment] || 0) + 1;
  return { total: rows.length, bySegment: bySeg, sources, at: now };
}

async function catalog(segment) {
  return fetchAll(() => {
    let q = db().from('product_catalog').select('url, segment, game, last_seen').eq('active', true).order('segment').order('url');
    if (segment && segment !== 'all') q = q.eq('segment', segment);
    return q;
  });
}

async function latestByUrl(urls) {
  const out = {};
  for (const part of chunk(urls, 100)) {
    const { data, error } = await db().from('latest_page_scores').select('page_id, crawl_id, overall, scored_at, url, title').in('url', part);
    if (error) throw new Error(error.message);
    for (const r of data || []) out[r.url] = { ...r, overall: r.overall == null ? null : Number(r.overall) };
  }
  return out;
}

async function dimsFor(crawlIds) {
  const out = {};
  for (const part of chunk(crawlIds, 100)) {
    const { data } = await db().from('dimension_scores').select('crawl_id, dimension, score').in('crawl_id', part);
    for (const d of data || []) (out[d.crawl_id] ||= {})[d.dimension] = d.score == null ? null : Number(d.score);
  }
  return out;
}

async function queueByUrl() {
  const rows = await fetchAll(() => db().from('queue').select('url, status, error, id').in('status', ['pending', 'running', 'error']).order('id'));
  return Object.fromEntries(rows.map(r => [r.url, { status: r.status, error: r.error }]));
}

const avg = a => a.length ? Math.round((a.reduce((x, y) => x + y, 0) / a.length) * 100) / 100 : null;

// Segment summary for all segments, plus page rows for the selected one.
export async function productsView(segment = 'all') {
  const all = await catalog('all');
  const [latest, queue] = await Promise.all([latestByUrl(all.map(r => r.url)), queueByUrl()]);
  const summarize = list => {
    const scored = list.map(r => latest[r.url]).filter(x => x && x.overall != null);
    return { total: list.length, scored: scored.length, avg: avg(scored.map(x => x.overall)), below3: scored.filter(x => x.overall < 3).length,
      queued: list.filter(r => ['pending', 'running'].includes(queue[r.url]?.status)).length, errors: list.filter(r => queue[r.url]?.status === 'error').length };
  };
  const segments = [{ key: 'all', label: 'All products', ...summarize(all) },
    ...SEGMENTS.map(sg => ({ ...sg, ...summarize(all.filter(r => r.segment === sg.key)) }))];
  const pick = segment === 'all' ? all : all.filter(r => r.segment === segment);
  const dims = await dimsFor(pick.map(r => latest[r.url]?.crawl_id).filter(Boolean));
  const rows = pick.map(r => { const l = latest[r.url]; const q = queue[r.url];
    return { url: r.url, segment: r.segment, game: r.game, crawlId: l?.crawl_id || null, overall: l?.overall ?? null, scoredAt: l?.scored_at || null, title: l?.title || null,
      dims: l ? dims[l.crawl_id] || {} : {}, queue: q?.status || null, error: q?.error || null }; });
  const lastSeen = all.reduce((m, r) => (r.last_seen > m ? r.last_seen : m), '');
  return { segments, rows, lastDiscovered: lastSeen || null, ...(await workerStatus().catch(() => ({}))) };
}

// Queue every product URL in a segment ('all' = every product). mode: 'unscored' | 'all'.
export async function enqueueSegment(segment = 'all', mode = 'unscored') {
  let list = await catalog(segment);
  if (!list.length) throw new Error('No product URLs yet. Click "Refresh URL list" first.');
  if (mode === 'unscored') { const latest = await latestByUrl(list.map(r => r.url)); list = list.filter(r => !latest[r.url]); }
  if (!list.length) return { found: 0, added: 0, skipped: 0 };
  return { found: list.length, ...(await enqueue(list.map(r => r.url), `products:${segment}`)) };
}

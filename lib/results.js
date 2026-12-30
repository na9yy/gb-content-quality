import { db } from './supabase';
import { DIMENSIONS, scoreLabel } from './rubric';
import { getGsc } from './gsc';
import { getSuggestions } from './suggest';
import { fetchAll } from './db-utils';

export async function getResult(crawlId) {
  const s = db();
  const [{ data: ps }, { data: cr }, { data: dims }, { data: checks }] = await Promise.all([
    s.from('page_scores').select('page_id, overall, is_ymyl, rubric_version, scored_at').eq('crawl_id', crawlId).single(),
    s.from('crawls').select('crawled_at, word_count, metadata').eq('id', crawlId).single(),
    s.from('dimension_scores').select('*').eq('crawl_id', crawlId),
    s.from('checks').select('dimension, check_key, method, verdict, weight, evidence, reason').eq('crawl_id', crawlId).order('id'),
  ]);
  if (!ps) return null;
  const { data: pg } = await s.from('pages').select('url, title, page_type, game').eq('id', ps.page_id).single();
  ps.pages = pg || {};
  const byDim = Object.fromEntries((dims || []).map(d => [d.dimension, d]));
  const [gsc, suggestions] = await Promise.all([getGsc(ps.page_id).catch(() => null), getSuggestions(crawlId).catch(() => null)]);
  return {
    crawlId: Number(crawlId), pageId: ps.page_id, gsc, suggestions, url: ps.pages.url, title: ps.pages.title, pageType: ps.pages.page_type, game: ps.pages.game,
    overall: ps.overall == null ? null : Number(ps.overall), verdict: scoreLabel(ps.overall == null ? null : Number(ps.overall), 'overall'),
    isYmyl: ps.is_ymyl, scoredAt: ps.scored_at, wordCount: cr?.word_count, meta: cr?.metadata || {},
    dimensions: DIMENSIONS.map(d => {
      const r = byDim[d.key] || {};
      const score = r.score == null ? null : Number(r.score);
      return { dim: d.key, label: d.label, inOverall: d.inOverall, score, verdict: scoreLabel(score, d.key, r.confidence), passed: r.passed || 0, failed: r.failed || 0, unclear: r.unclear || 0, confidence: r.confidence, summary: r.summary || '',
        checks: (checks || []).filter(c => c.dimension === d.key).map(c => ({ key: c.check_key, method: c.method, verdict: c.verdict, weight: Number(c.weight), evidence: c.evidence, reason: c.reason })) };
    }),
  };
}

// Latest check per page (all pages, paged past Supabase's 1000-row cap).
export async function listResults() {
  const rows = await fetchAll(() => db().from('latest_page_scores').select('crawl_id, overall, is_ymyl, scored_at, url, title, page_type, product_type, game').order('scored_at', { ascending: false }));
  return rows.map(r => ({ crawlId: r.crawl_id, overall: r.overall == null ? null : Number(r.overall), isYmyl: r.is_ymyl, scoredAt: r.scored_at, url: r.url, title: r.title, pageType: r.page_type, productType: r.product_type, game: r.game }));
}

// Deletes the page behind a check. Its crawls, scores, checks and GSC rows go with it (on delete cascade).
export async function deletePageByCrawl(crawlId) {
  const s = db();
  const { data: ps, error } = await s.from('page_scores').select('page_id').eq('crawl_id', crawlId).maybeSingle();
  if (error) throw new Error(error.message);
  if (!ps) return false;
  const { error: delErr } = await s.from('pages').delete().eq('id', ps.page_id);
  if (delErr) throw new Error(delErr.message);
  return true;
}

# GameBoost Content Quality

Internal tool that scores gameboost.com blogs and product pages on helpful-content dimensions
(originality, effort, helpfulness, skill, accuracy, trust, people-first, spam).

Stack: Next.js on Vercel, Supabase (tables in `public`, service role only), Firecrawl, DataForSEO, Claude. Similarity via MinHash + TF-IDF (no embeddings API).

## Setup
1. Apply `supabase/migrations/001_init.sql`.
2. Add env vars from `.env.example` in Vercel.

## Products tab (bulk scoring of every product URL)

- **Refresh URL list** reads the EN product sitemaps (`sitemap_categories_en_1.xml`, `sitemap_giftcards_en_1.xml`) and stores every product URL in `product_catalog`, tagged by segment: Accounts, Accounts subpages, Items, Items subpages, Currencies, Top Ups, Gift Cards. If Cloudflare blocks the server, it falls back to Firecrawl (1 credit per sitemap). Override the sitemap list with `PRODUCT_SITEMAPS` (comma separated).
- Click a segment to see its pages, scores per dimension and queue status. **Run <segment>** or **Run all products** queues the URLs and starts background workers (same queue as Import).
- Mode "Only pages not scored yet" skips pages that already have a score. "Everything" re-checks all; pages with unchanged content and the same rubric version only cost a Firecrawl credit.
- Segment logic lives in `lib/segments.js`. Migration: `supabase/migrations/004_product_catalog.sql`.

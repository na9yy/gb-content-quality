-- 004: product catalog (all EN product URLs from the sitemaps, tagged by segment)
create table if not exists product_catalog (
  url         text primary key,
  segment     text not null check (segment in ('accounts','accounts-sub','items','items-sub','currencies','top-ups','gift-cards')),
  game        text,
  lang        text not null default 'en',
  active      boolean not null default true,
  first_seen  timestamptz not null default now(),
  last_seen   timestamptz not null default now()
);
create index if not exists product_catalog_segment on product_catalog (segment) where active;
alter table product_catalog enable row level security;
grant all on product_catalog to service_role;

create index if not exists queue_url_status on queue (url, status);

-- Expose the segment in the latest-scores view.
create or replace view latest_page_scores with (security_invoker = true) as
 SELECT DISTINCT ON (ps.page_id) ps.page_id, ps.crawl_id, ps.overall, ps.is_ymyl, ps.scored_at,
    p.url, p.title, p.page_type, p.game,
    (c.metadata ->> 'author') AS author, (c.metadata ->> 'dateModified') AS date_modified,
    (c.metadata ->> 'datePublished') AS date_published, c.word_count, p.product_type
   FROM page_scores ps JOIN pages p ON p.id = ps.page_id JOIN crawls c ON c.id = ps.crawl_id
  ORDER BY ps.page_id, ps.scored_at DESC;

-- Backfill segment on product pages already scored.
update pages set product_type = case
  when url ~ '^https://gameboost\.com/([a-z]{2}/)?gift-cards(/|$)' or url ~ '^https://gameboost\.com/([a-z]{2}/)?[^/]+/gift-cards$' then 'gift-cards'
  when url ~ '^https://gameboost\.com/([a-z]{2}/)?[^/]+/accounts$' then 'accounts'
  when url ~ '^https://gameboost\.com/([a-z]{2}/)?[^/]+/accounts/' then 'accounts-sub'
  when url ~ '^https://gameboost\.com/([a-z]{2}/)?[^/]+/items$' then 'items'
  when url ~ '^https://gameboost\.com/([a-z]{2}/)?[^/]+/items/' then 'items-sub'
  when url ~ '^https://gameboost\.com/([a-z]{2}/)?[^/]+/([a-z0-9-]*-)?top-?up$' then 'top-ups'
  when url ~ '^https://gameboost\.com/([a-z]{2}/)?[^/]+/[^/]+$' then 'currencies'
  else null end
where page_type = 'product' and url like 'https://gameboost.com/%';

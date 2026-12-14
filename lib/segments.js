// Product segments. Pure functions, safe to import in client and server code.
export const SEGMENTS = [
  { key: 'accounts', label: 'Accounts', hint: '/game/accounts' },
  { key: 'accounts-sub', label: 'Accounts subpages', hint: '/game/accounts/category/…' },
  { key: 'items', label: 'Items', hint: '/game/items' },
  { key: 'items-sub', label: 'Items subpages', hint: '/game/items/category/…' },
  { key: 'currencies', label: 'Currencies', hint: '/game/robux, /game/v-bucks…' },
  { key: 'top-ups', label: 'Top Ups', hint: '/game/top-up' },
  { key: 'gift-cards', label: 'Gift Cards', hint: '/gift-cards/…' },
];
export const SEGMENT_LABEL = Object.fromEntries(SEGMENTS.map(s => [s.key, s.label]));

// First path parts that are never a game (site sections).
const NOT_GAME = new Set(['blog', 'reviews', 'tools', 'games', 'collections', 'help', 'legal', 'about', 'search', 'account', 'dashboard', 'checkout']);

// Which product segment a gameboost.com URL belongs to. null = not a product page we segment.
export function segmentFromUrl(url) {
  let u; try { u = new URL(url); } catch { return null; }
  if (!/(^|\.)gameboost\.com$/.test(u.hostname)) return null;
  const parts = u.pathname.split('/').filter(Boolean);
  let lang = 'en';
  if (parts.length > 1 && /^[a-z]{2}$/.test(parts[0])) lang = parts.shift();
  if (!parts.length || NOT_GAME.has(parts[0]) || parts.includes('blog') || parts.includes('reviews')) return null;
  const [a, b] = parts;
  if (a === 'gift-cards') return { segment: 'gift-cards', game: b && b !== 'search' ? b : null, lang };
  if (!b) return null;
  if (b === 'gift-cards' && parts.length === 2) return { segment: 'gift-cards', game: a, lang };
  if (b === 'accounts') return { segment: parts.length === 2 ? 'accounts' : 'accounts-sub', game: a, lang };
  if (b === 'items') return { segment: parts.length === 2 ? 'items' : 'items-sub', game: a, lang };
  if (parts.length === 2 && /(^|-)top-?up$/.test(b)) return { segment: 'top-ups', game: a, lang };
  if (parts.length === 2) return { segment: 'currencies', game: a, lang };
  return null;
}

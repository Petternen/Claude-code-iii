// Leser én annonseside når brukeren selv limer inn eller deler lenken, slik en lenkeforhåndsvisning gjør.
// Aldri søkesider og aldri i bakgrunnen. Blir siden avvist, respekteres det, og brukeren fyller inn selv.
import { conditionRank } from './match.js';
import { parsePrice } from './parse.js';

const MAX = 3e6;
const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const chr = n => { try { return String.fromCodePoint(n); } catch { return ''; } };
const decode = s => String(s ?? '').replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (m, e) => e[0] !== '#' ? NAMED[e.toLowerCase()] ?? m : chr(/^#x/i.test(e) ? parseInt(e.slice(2), 16) : Number(e.slice(1))));
const one = v => Array.isArray(v) ? v[0] : v;
const name = v => typeof one(v) === 'object' ? one(v)?.name : one(v);

export function readable(url) {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && !u.port && !u.username && /\.[a-z]{2,}$/i.test(u.hostname) && !/\.(local|internal|localhost)$/i.test(u.hostname);
  } catch { return false; }
}

function product(html) {
  for (const [, raw] of html.matchAll(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    let j; try { j = JSON.parse(raw); } catch { continue; }
    const hit = [j].flat().flatMap(x => x?.['@graph'] || x).find(x => [x?.['@type']].flat().some(t => /^(Product|Vehicle|Car|IndividualProduct|ProductGroup)$/.test(t)));
    if (hit) return hit;
  }
  return {};
}

export function extract(html) {
  const metas = {};
  for (const [tag] of html.matchAll(/<meta\b[^>]*>/gi)) {
    const k = tag.match(/\b(?:property|name)\s*=\s*["']([^"']+)/i)?.[1]?.toLowerCase(), v = tag.match(/\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    if (k && v && !(k in metas)) metas[k] = decode(v[1] ?? v[2]);
  }
  const p = product(html), o = one(p.offers) || {}, page = metas['og:title'] || decode(html.match(/<title[^>]*>([^<]*)/i)?.[1]);
  let title = decode(name(p.name) || page).replace(/\s*[|·•]\s*(FINN|Tise|eBay)[^|]*$/i, '').trim();
  const brand = decode(name(p.brand) || ''), img = one(p.image);
  const year = /bruktbil/i.test(page) && page.match(/ - ((?:19|20)\d\d)\b/)?.[1];
  const description = decode(p.description || metas['og:description'] || metas.description || '').slice(0, 4000);
  // FINN viser «Tilstand: Pent brukt - I god stand», mer presist enn schema.org-verdien.
  const shown = decode(html.match(/Tilstand(?:<!-- -->)?:?\s*<b>([^<]{2,60})<\/b>/i)?.[1]);
  const schema = String(p.itemCondition || o.itemCondition || '');
  return {
    title: title.slice(0, 200), brand: brand.slice(0, 60), year: year || null,
    price: parsePrice(o.price ?? o.lowPrice ?? o.priceSpecification?.price ?? metas['product:price:amount']),
    currency: o.priceCurrency || o.priceSpecification?.priceCurrency || metas['product:price:currency'] || null,
    image: (typeof img === 'object' ? img?.contentUrl || img?.url : img) || metas['og:image'] || null,
    description,
    conditionRank: conditionRank(shown) || conditionRank(`${title}. ${description}`) || (/New/.test(schema) ? 6 : /Refurb/.test(schema) ? 5 : /Used/.test(schema) ? 3 : 0),
    sold: /OutOfStock|SoldOut|Discontinued/.test(String(o.availability || ''))
  };
}

export async function readPage(url) {
  let u = url, res;
  for (let i = 0; i < 4; i++) {
    if (!readable(u)) return null;
    res = await fetch(u, { redirect: 'manual', signal: AbortSignal.timeout(12000), headers: { 'user-agent': 'BedreFunn/1.0 (link preview)', accept: 'text/html', 'accept-language': 'nb-NO,nb;q=0.9' } });
    const next = res.status >= 300 && res.status < 400 && res.headers.get('location');
    if (!next) break;
    u = new URL(next, u).href;
  }
  if (!res.ok) throw new Error(`Siden svarte ${res.status}`);
  if (!/html/.test(res.headers.get('content-type') || '')) return null;
  const reader = res.body.getReader(), dec = new TextDecoder();
  let html = '', size = 0;
  for (let r; size < MAX && !(r = await reader.read()).done;) { size += r.value.length; html += dec.decode(r.value, { stream: true }); }
  reader.cancel().catch(() => {});
  const out = extract(html);
  return out.title ? { ...out, url: u } : null;
}

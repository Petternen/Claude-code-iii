import { conditionRank } from './match.js';
let cached;

// Norske varenavn gir nesten ingen treff på eBay. Vanlige ord oversettes; ord etter en modellbetegnelse droppes.
const EN = { hodetelefoner: 'headphones', øretelefoner: 'earbuds', høyttaler: 'speaker', kamera: 'camera', kamerahus: 'body', objektiv: 'lens', klokke: 'watch', jakke: 'jacket',
  dunjakke: 'down jacket', bukse: 'trousers', sko: 'shoes', støvler: 'boots', genser: 'sweater', kjole: 'dress', veske: 'bag', ryggsekk: 'backpack', sykkel: 'bike', ski: 'skis',
  stol: 'chair', bord: 'table', lampe: 'lamp', skjerm: 'monitor', tastatur: 'keyboard', gitar: 'guitar', forsterker: 'amplifier', platespiller: 'turntable', telt: 'tent',
  sovepose: 'sleeping bag', skjorte: 'shirt', skjørt: 'skirt', ring: 'ring', sølv: 'silver', gull: 'gold', svart: 'black', hvit: 'white', blå: 'blue', rød: 'red', grønn: 'green', dame: 'women', herre: 'men' };
export function ebayQuery(q) {
  const w = q.split(/\s+/), last = w.findLastIndex(t => /\p{L}/u.test(t) && /\d/.test(t));
  return w.filter((t, i) => last < 1 || i <= last || !/[a-zæøå]{6,}/i.test(t) || EN[t.toLowerCase()] === t).map(t => EN[t.toLowerCase()] || t).join(' ');
}

async function token(env) {
  if (cached && cached.until > Date.now()) return cached.value;
  const res = await fetch(`${env.EBAY_BASE || 'https://api.ebay.com'}/identity/v1/oauth2/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', authorization: 'Basic ' + btoa(`${env.EBAY_CLIENT_ID}:${env.EBAY_CLIENT_SECRET}`) },
    body: new URLSearchParams({ grant_type: 'client_credentials', scope: 'https://api.ebay.com/oauth/api_scope' })
  });
  if (!res.ok) throw new Error(`eBay-innlogging feilet (${res.status})`);
  const j = await res.json();
  cached = { value: j.access_token, until: Date.now() + (j.expires_in - 120) * 1000 };
  return cached.value;
}

async function get(env, path, market) {
  const res = await fetch(`${env.EBAY_BASE || 'https://api.ebay.com'}/buy/browse/v1${path}`, {
    headers: { authorization: `Bearer ${await token(env)}`, 'X-EBAY-C-MARKETPLACE-ID': market, 'X-EBAY-C-ENDUSERCTX': 'contextualLocation=country%3DNO' }
  });
  if (!res.ok) throw new Error(`eBay svarte ${res.status}`);
  return res.json();
}

export function normalize(i) {
  const p = i.price || i.currentBidPrice || {};
  const ship = i.shippingOptions?.map(o => o.shippingCost).filter(c => c?.value != null && c.currency === p.currency).map(c => Number(c.value));
  return {
    id: 'ebay:' + (i.legacyItemId || i.itemId), source: 'ebay', title: i.title, url: i.itemWebUrl,
    image: i.image?.imageUrl || i.thumbnailImages?.[0]?.imageUrl || null,
    price: p.value == null ? null : Number(p.value), currency: p.currency,
    shipping: ship?.length ? Math.min(...ship) : null, country: i.itemLocation?.country || null,
    condition: i.condition || null, conditionRank: conditionRank(i.condition, i.conditionId),
    feedbackPct: i.seller?.feedbackPercentage == null ? null : Number(i.seller.feedbackPercentage),
    feedbackCount: i.seller?.feedbackScore ?? null
  };
}

export async function searchEbay(env, search, settings) {
  await token(env); // Hentes én gang før de parallelle kallene.
  const pages = await Promise.all(settings.markets.map(m => get(env, '/item_summary/search?' + new URLSearchParams({
    q: ebayQuery(search.query), limit: '50', filter: 'deliveryCountry:NO,buyingOptions:{FIXED_PRICE}'
  }), m)));
  return pages.flatMap(p => (p.itemSummaries || []).map(normalize));
}

// Nye eksemplarer med fastpris, som grunnlag for et anslag på nypris.
export async function searchNew(env, search, settings) {
  const pages = await Promise.all(settings.markets.slice(0, 2).map(m => get(env, '/item_summary/search?' + new URLSearchParams({
    q: ebayQuery(search.query), limit: '50', filter: 'deliveryCountry:NO,buyingOptions:{FIXED_PRICE},conditions:{NEW}'
  }), m)));
  return pages.flatMap(p => (p.itemSummaries || []).map(normalize));
}

export async function lookupEbay(env, url) {
  const id = url.match(/\/itm\/(?:[^/?]+\/)?(\d{9,})/)?.[1];
  if (!id) return null;
  const tld = new URL(url).hostname;
  const market = tld.endsWith('.co.uk') ? 'EBAY_GB' : tld.endsWith('.de') ? 'EBAY_DE' : 'EBAY_US';
  const i = await get(env, `/item/get_item_by_legacy_id?legacy_item_id=${id}`, market);
  return { ...normalize(i), url, description: i.shortDescription || '' };
}

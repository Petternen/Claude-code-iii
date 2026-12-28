// Finn via Apify-Actoren logiover/finn-no-scraper. Av som standard: FINN krever skriftlig tillatelse
// for automatisert innhenting (https://www.finn.no/robots.txt), så brukeren må velge det per søk.
import { conditionRank } from './match.js';
import { parsePrice } from './parse.js';

export const FINN_COST = 0.0035; // USD per treff på Apifys gratisnivå
const ACTOR = 'logiover~finn-no-scraper';
export const isCar = url => /finn\.no\/(mobility|car)\//.test(url || '');

export function finnInput(search, max) {
  return { category: isCar(search.ref.url) ? 'car/used' : 'bap/forsale', searchQuery: search.query, maxResults: max, proxyConfiguration: { useApifyProxy: true } };
}

export function normalizeFinn(i) {
  const title = [i.title, i.modelSpec, i.year].filter(Boolean).join(' ');
  return {
    id: 'finn:' + i.finnkode, source: 'finn', title, url: i.url, image: i.imageUrl || null,
    price: parsePrice(i.price), currency: 'NOK', shipping: null, country: 'NO',
    conditionRank: conditionRank(title), location: i.location ? String(i.location).slice(0, 60) : null, feedbackPct: null, feedbackCount: null
  };
}

export async function searchFinn(env, search, settings) {
  const max = settings.finnMax, cap = (max * FINN_COST + 0.01).toFixed(3);
  const res = await fetch(`${env.APIFY_BASE || 'https://api.apify.com'}/v2/acts/${ACTOR}/run-sync-get-dataset-items?timeout=240&maxTotalChargeUsd=${cap}`, {
    method: 'POST', headers: { authorization: `Bearer ${env.APIFY_TOKEN}`, 'content-type': 'application/json' }, body: JSON.stringify(finnInput(search, max))
  });
  if (!res.ok) throw new Error(res.status === 401 ? 'Apify-nøkkelen ble avvist' : res.status === 402 ? 'Apify-kontoen er tom for kreditt' : `Finn-søket feilet (${res.status})`);
  return (await res.json()).map(normalizeFinn);
}

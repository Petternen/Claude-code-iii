// Anslått totalpris i NOK. Satsene er redigerbare i Innstillinger, fordi de er anslag og kan endres.
export const COST_DEFAULTS = { vatPct: 25, dutyPct: 0, clearanceFee: 200, clearanceOver: 3000 };

export function landed(item, rates, s = COST_DEFAULTS) {
  const rate = item.currency === 'NOK' ? 1 : rates[item.currency];
  if (item.price == null || !rate) return { totalNok: null, breakdown: null };
  const goods = item.price * rate;
  const shipping = (item.shipping || 0) * rate;
  const foreign = item.country && item.country !== 'NO';
  const duty = foreign && goods >= s.clearanceOver ? goods * s.dutyPct / 100 : 0;
  const vat = foreign ? (goods + shipping + duty) * s.vatPct / 100 : 0;
  const fee = foreign && goods >= s.clearanceOver ? s.clearanceFee : 0;
  const r = Math.round;
  return {
    totalNok: r(goods + shipping + duty + vat + fee),
    breakdown: { goods: r(goods), shipping: item.shipping == null ? null : r(shipping), duty: r(duty), vat: r(vat), fee }
  };
}

export async function fetchRates(base = 'https://data.norges-bank.no') {
  const res = await fetch(`${base}/api/data/EXR/B.USD+EUR+GBP+SEK+DKK+PLN+CAD+AUD+CHF.NOK.SP?lastNObservations=1&format=sdmx-json`);
  if (!res.ok) throw new Error(`Norges Bank svarte ${res.status}`);
  return parseRates(await res.json());
}

export function parseRates({ data }) {
  const st = data.structure, out = {};
  const curs = st.dimensions.series.find(d => d.id === 'BASE_CUR').values;
  const mi = st.attributes.series.findIndex(a => a.id === 'UNIT_MULT');
  const mults = st.attributes.series[mi].values;
  for (const [key, s] of Object.entries(data.dataSets[0].series)) {
    // SEK, DKK m.fl. noteres per 100 enheter (UNIT_MULT = 2).
    out[curs[key.split(':')[1]].id] = Number(Object.values(s.observations)[0][0]) / 10 ** Number(mults[s.attributes[mi]].id);
  }
  return out;
}

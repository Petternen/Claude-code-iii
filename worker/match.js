// Regelbasert sammenligning av annonser. Ingen KI.
const STOP = new Set(('selger selges til salgs gir bort kjøpt pent brukt nesten ny nytt nye helt god stand tilstand meget veldig fin fint ' +
  'billig rimelig raskt salg med uten og i på av for fra som er en et ei den det kr nok original originalt stk inkl inkludert ' +
  'the a an and with for of in to new used very good condition excellent free shipping genuine sale').split(' '));
const ACCESSORY = ('deksel cover case etui skjermbeskytter protector lader charger kabel cable reim strap band veske bag manual ' +
  'bruksanvisning eske box reservedel reservedeler del deler parts spares hülle adapter batteri battery tom empty').split(' ');
const DEFECT = /\b(defekt\w*|ødelagt\w*|knust\w*|virker ikke|fungerer ikke|for parts|not working|spares or repair|faulty|broken|cracked|reparasjonsobjekt|deleobjekt|defekt)\b/i;
const NEGATED = /\b(ikke|ingen|uten|aldri|not|no|never|without)\s+(\w+\s+)?(defekt\w*|ødelagt\w*|knust\w*|faulty|broken|cracked)/gi;

export const CONDITIONS = ['Ukjent', 'Defekt', 'Slitt', 'Brukt', 'Pent brukt', 'Som ny', 'Ny'];

export function tokens(s) {
  return [...new Set((String(s || '').toLowerCase().normalize('NFC').match(/[\p{L}\p{N}]+/gu) || [])
    .filter(t => !STOP.has(t) && (t.length > 1 || /\d/.test(t))))];
}

export function suggestQuery(title) {
  return tokens(title).slice(0, 6).join(' ');
}

// Andel av referansens ord som finnes i kandidaten. Modellbetegnelser (tall) veier tyngst.
export function similarity(ref, cand) {
  const a = tokens(ref), b = tokens(cand);
  if (!a.length || !b.length) return 0;
  const set = new Set(b), joined = b.join('');
  let got = 0, sum = 0, missingModel = 0;
  a.forEach((t, i) => {
    const model = /\d/.test(t);
    const w = (model ? 3 : 1) + (i < 2 ? 1 : 0);
    sum += w;
    const hit = set.has(t) || (t.length > 3 && joined.includes(t)) || (!model && t.length > 4 && b.some(x => x.length > 4 && (x.startsWith(t) || t.startsWith(x))));
    if (hit) got += w; else if (model) missingModel++;
  });
  let s = got / sum;
  if (missingModel) s *= 0.75;
  if (ACCESSORY.some(w => set.has(w) && !a.includes(w))) s *= 0.5;
  return Math.round(s * 100) / 100;
}

// 0 ukjent, 1 defekt ... 6 ny
export function conditionRank(text, ebayConditionId) {
  const id = Number(ebayConditionId);
  if (id) {
    if (id === 7000) return 1;
    if (id >= 6000) return 2;
    if (id >= 5000) return 3;
    if (id >= 4000) return 4;
    if (id >= 3000) return 3;
    if (id >= 2000) return 5;
    return id >= 1500 ? 5 : 6;
  }
  const s = String(text || '').toLowerCase();
  if (DEFECT.test(s.replace(NEGATED, ''))) return 1;
  if (/helt ny|\bubrukt|uåpnet|aldri brukt|brand new|sealed|med prislapp|new with tags/.test(s)) return 6;
  if (/som ny|nesten ny|like new|knapt brukt|open box/.test(s)) return 5;
  if (/pent brukt|(meget|veldig|svært) (god|bra|fin|pen)|very good|excellent|lite brukt|god stand/.test(s)) return 4;
  if (/godt brukt|slitt|slitasje|riper|bruksmerker|worn|scratches/.test(s)) return 2;
  if (/brukt|used|pre-owned/.test(s)) return 3;
  if (/^\s*(ny|new)\s*$/.test(s)) return 6;
  return 0;
}

export function median(xs) {
  const s = xs.filter(Number.isFinite).sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : null;
}

// Median av nye eksemplarer. Ytterpunkter (tilbehør og overpris) fjernes, og for få treff gir ikke noe anslag.
export function estimateNew(name, items) {
  const all = items.filter(h => h.conditionRank === 6 && h.totalNok > 0 && similarity(name, h.title) >= 0.75).map(h => h.totalNok);
  const mid = median(all), near = all.filter(x => x > mid * 0.5 && x < mid * 2);
  return near.length >= 3 ? { nok: Math.round(median(near)), count: near.length } : null;
}

// Vurderer alle treff mot referansen ut fra de valgte kriteriene.
export function evaluate(ref, items, criteria, { minSimilarity = 0.6 } = {}) {
  const like = items.map(h => ({ ...h, similarity: similarity(ref.match || ref.title, h.title) }))
    .filter(h => h.similarity >= minSimilarity);
  const mid = median(like.map(h => h.totalNok));
  return like.map(h => {
    const good = [], bad = [], unknown = [];
    let score = h.similarity * 20;
    const saving = ref.priceNok && h.totalNok != null ? ref.priceNok - h.totalNok : null;
    const priceOk = saving != null && saving > 0;
    const samePrice = saving != null && saving >= -ref.priceNok * 0.02;
    const cond = h.conditionRank && ref.conditionRank ? h.conditionRank - ref.conditionRank : null;
    const cheap = mid != null && like.length >= 5 && h.totalNok != null && h.totalNok < mid * 0.4;
    const weakSeller = h.feedbackPct != null && (h.feedbackPct < 97 || h.feedbackCount < 10);

    if (criteria.price) {
      if (saving == null) unknown.push('Pris ukjent');
      else {
        score += Math.max(-40, Math.min(40, saving / ref.priceNok * 80));
        if (!priceOk) bad.push('Dyrere');
      }
    }
    if (criteria.condition) {
      if (cond == null) unknown.push('Tilstand ukjent');
      else {
        score += cond * 10;
        if (cond > 0) good.push('Bedre tilstand'); else if (cond < 0) bad.push('Dårligere tilstand');
      }
    } else if (h.conditionRank === 1 && ref.conditionRank !== 1) bad.push('Defekt');
    if (criteria.trust) {
      if (cheap) { bad.push('Mistenkelig lav pris'); score -= 30; }
      if (h.feedbackPct == null) unknown.push('Selger ikke vurdert');
      else if (weakSeller) { bad.push('Svak selgerhistorikk'); score -= 15; }
      else { good.push('Trygg selger'); score += 10; }
    }
    // «Bedre» = slår referansen på pris eller tilstand, uten å være dårligere på noe som er valgt.
    const wins = (criteria.price && priceOk) || (criteria.condition && cond > 0 && (!criteria.price || samePrice)) ||
      (!criteria.price && !criteria.condition && criteria.trust && good.includes('Trygg selger') && samePrice);
    const blocking = bad.filter(b => !(b === 'Dyrere' && samePrice && cond > 0));
    return { ...h, saving, good, bad, unknown, better: Boolean(wins && !blocking.length), score: Math.round(score) };
  }).sort((a, b) => b.better - a.better || b.score - a.score);
}

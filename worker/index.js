import { DurableObject } from 'cloudflare:workers';
import { evaluate, estimateNew, conditionRank, suggestQuery, CONDITIONS } from './match.js';
import { landed, fetchRates, COST_DEFAULTS } from './cost.js';
import { parseShared, parsePrice, sourceOf } from './parse.js';
import { searchEbay, searchNew, lookupEbay } from './ebay.js';
import { searchFinn, isCar, FINN_COST } from './finn.js';
import { readPage } from './page.js';
import { createVapid, sendPush, b64u } from './push.js';

const HOUR = 3600e3, DAY = 24 * HOUR;
const DEFAULTS = { ...COST_DEFAULTS, markets: ['EBAY_GB', 'EBAY_DE'], finnMax: 30, budgetUsd: 5, minSimilarity: 0.6,
  criteria: { price: true, condition: false, trust: true }, sources: { ebay: true, finn: false }, intervalHours: 24 };
const json = (d, status = 200, headers = {}) => Response.json(d, { status, headers: { 'cache-control': 'no-store', ...headers } });
const fail = (status, error) => json({ error }, status);
const hash = async s => b64u(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
const rand = (n = 32) => b64u(crypto.getRandomValues(new Uint8Array(n)));
const web = u => { try { return /^https?:$/.test(new URL(u).protocol) ? String(u) : null; } catch { return null; } };
const str = (v, n) => String(v ?? '').trim().slice(0, n);
const plain = s => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const clamp = (v, a, b, d) => Number.isFinite(Number(v)) && v !== '' && v != null ? Math.min(b, Math.max(a, Number(v))) : d;

export default {
  async fetch(req, env) {
    if (!new URL(req.url).pathname.startsWith('/api/')) return env.ASSETS.fetch(req);
    return env.VAULT.get(env.VAULT.idFromName('meg')).fetch(req);
  }
};

export class Vault extends DurableObject {
  get db() { return this.ctx.storage; }
  async settings() { return { ...DEFAULTS, ...(await this.db.get('settings')) }; }
  async vapid() {
    let v = await this.db.get('vapid');
    if (!v) await this.db.put('vapid', v = await createVapid());
    return v;
  }
  async importKey() {
    let k = await this.db.get('importKey');
    if (!k) await this.db.put('importKey', k = rand(24));
    return k;
  }
  async searches() { return [...(await this.db.list({ prefix: 'search:' })).values()].sort((a, b) => b.created - a.created); }
  spendKey() { return 'spend:' + new Date().toISOString().slice(0, 7); }

  async fetch(req) {
    try { return await this.route(req, new URL(req.url)); }
    catch (e) { console.error(e); return fail(500, 'Noe gikk galt på serveren.'); }
  }

  async route(req, url) {
    const path = url.pathname.slice(5), m = req.method;
    if (!this.env.APP_PASSWORD) return fail(503, 'APP_PASSWORD er ikke satt på serveren.');
    const body = m === 'GET' || m === 'DELETE' ? {} : await req.json().catch(() => ({}));
    if (m !== 'GET' && m !== 'DELETE' && !req.headers.get('content-type')?.startsWith('application/json')) return fail(415, 'Forventet JSON.');

    if (path === 'login' && m === 'POST') {
      const g = (await this.db.get('guard')) || { n: 0, until: 0 };
      if (g.until > Date.now()) return fail(429, 'For mange forsøk. Vent litt.');
      if (await hash(String(body.password)) !== await hash(this.env.APP_PASSWORD)) {
        const n = g.n + 1;
        await this.db.put('guard', { n, until: n >= 5 ? Date.now() + Math.min(HOUR, 2 ** (n - 5) * 30e3) : 0 });
        return fail(401, 'Feil passord.');
      }
      await this.db.delete('guard');
      const s = rand();
      await this.db.put('session:' + await hash(s), Date.now() + 365 * DAY);
      const secure = url.protocol === 'https:' ? ' Secure;' : '';
      return json({ ok: true }, 200, { 'set-cookie': `s=${s}; HttpOnly;${secure} SameSite=Lax; Path=/; Max-Age=31536000` });
    }

    const bearer = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '');
    const viaShortcut = path === 'import' && m === 'POST' && bearer && await hash(bearer) === await hash(await this.importKey());
    if (!viaShortcut) {
      const c = req.headers.get('cookie')?.match(/(?:^|;\s*)s=([\w-]+)/)?.[1];
      const until = c && await this.db.get('session:' + await hash(c));
      if (!until || until < Date.now()) return fail(401, 'Logg inn.');
    }

    if (path === 'state' && m === 'GET') {
      return json({ searches: await this.searches(), settings: await this.settings(), conditions: CONDITIONS,
        spendUsd: (await this.db.get(this.spendKey())) || 0, finnCost: FINN_COST, vapidKey: (await this.vapid()).publicKey, importKey: await this.importKey(),
        connected: { ebay: Boolean(this.env.EBAY_CLIENT_ID && this.env.EBAY_CLIENT_SECRET), finn: Boolean(this.env.APIFY_TOKEN) } });
    }
    if (path === 'preview' && m === 'POST') return json(await this.reference(body));
    if (path === 'import' && m === 'POST') {
      const ref = await this.reference(body);
      if (!ref.title) return fail(422, `${ref.note || 'Fant ikke tittelen'}. Åpne appen og skriv den inn.`);
      const { query, note, sold, ...clean } = ref;
      const s = await this.create({ ref: clean, query }, true);
      return json({ ok: true, id: s.id, message: `Søker etter «${s.query}»` });
    }
    if (path === 'searches' && m === 'POST') {
      const ref = this.cleanRef(body.ref || {});
      if (!ref.title) return fail(422, 'Annonsen må ha en tittel.');
      return json(await this.create({ ...body, ref }));
    }
    const [, id, action] = path.match(/^searches\/([\w-]+)(?:\/(\w+))?$/) || [];
    if (id) {
      const key = 'search:' + id, s = await this.db.get(key);
      if (!s) return fail(404, 'Fant ikke søket.');
      if (m === 'DELETE') { await this.db.delete(key); return json({ ok: true }); }
      if (action === 'run') { s.status = 'queued'; s.nextRun = Date.now(); await this.db.put(key, s); await this.schedule(); return json(s); }
      if (action === 'hide') { s.hidden = [...new Set([...(s.hidden || []), str(body.id, 200)])].slice(-300); s.hits = s.hits.filter(h => h.id !== body.id); await this.db.put(key, s); return json(s); }
      if (action === 'add') {
        const r = await this.reference(body);
        if (!r.title) return fail(422, 'Annonsen må ha en tittel.');
        s.manual = [...(s.manual || []).filter(x => x.url !== r.url), { ...r, id: 'egen:' + (r.url || rand(6)), manual: true }].slice(-50);
        await this.db.put(key, s);
        return json(await this.rescore(key));
      }
      if (m === 'PATCH') {
        const requery = (body.query && str(body.query, 120) !== s.query) || (body.sources && JSON.stringify(this.cleanSources(body.sources)) !== JSON.stringify(s.sources));
        if (requery) s.newEbay = null;
        if ('newPrice' in body) { const n = parsePrice(body.newPrice); s.newPrice = n > 0 ? n : null; }
        if (body.query) s.query = str(body.query, 120);
        if (body.criteria) s.criteria = this.cleanCriteria(body.criteria);
        if (body.sources) s.sources = this.cleanSources(body.sources);
        if ('intervalHours' in body) { s.intervalHours = clamp(body.intervalHours, 0, 168, 0); s.nextRun = s.intervalHours ? Date.now() + s.intervalHours * HOUR : null; }
        if (requery) { s.status = 'queued'; s.nextRun = Date.now(); }
        await this.db.put(key, s);
        await this.schedule();
        return json(requery ? s : await this.rescore(key));
      }
    }
    if (path === 'settings' && m === 'PATCH') {
      const o = await this.settings(), n = { ...o };
      for (const [k, a, b] of [['vatPct', 0, 50], ['dutyPct', 0, 50], ['clearanceFee', 0, 2000], ['clearanceOver', 0, 1e5], ['finnMax', 5, 200], ['budgetUsd', 0, 200], ['minSimilarity', 0.3, 1]]) if (k in body) n[k] = clamp(body[k], a, b, o[k]);
      if (Array.isArray(body.markets)) n.markets = body.markets.filter(x => /^EBAY_[A-Z]{2}$/.test(x)).slice(0, 6);
      await this.db.put('settings', n);
      return json(n);
    }
    if (path === 'push' && m === 'POST') {
      // Bare kjente push-tjenester, så serveren ikke kan brukes til å kalle vilkårlige adresser.
      const host = web(body.endpoint) && new URL(body.endpoint).hostname;
      if (!host || !/(^|\.)(push\.apple\.com|fcm\.googleapis\.com|push\.services\.mozilla\.com|notify\.windows\.com)$/.test(host) || !body.keys?.p256dh || !body.keys?.auth) return fail(422, 'Ugyldig varslingsabonnement.');
      await this.db.put('push:' + await hash(body.endpoint), { endpoint: body.endpoint, keys: { p256dh: str(body.keys.p256dh, 200), auth: str(body.keys.auth, 100) } });
      return json({ sent: await this.notify({ title: 'Varsler er på', body: 'Du får beskjed når det dukker opp noe bedre.', url: '/' }) });
    }
    return fail(404, 'Finnes ikke.');
  }

  cleanCriteria(c) { const o = { price: !!c.price, condition: !!c.condition, trust: !!c.trust }; return o.price || o.condition || o.trust ? o : { ...o, price: true }; }
  cleanSources(s) { return { ebay: !!s.ebay, finn: !!s.finn }; }
  cleanRef(r) {
    const currency = /^[A-Z]{3}$/.test(r.currency) ? r.currency : 'NOK';
    const description = str(r.description, 4000), rank = clamp(r.conditionRank, 0, 6, 0);
    const u = web(r.url);
    return { title: str(r.title, 200), price: parsePrice(r.price), currency, url: u, source: u ? sourceOf(u) : null, image: web(r.image),
      shipping: r.shipping ?? null, country: /^[A-Z]{2}$/.test(r.country) ? r.country : currency === 'NOK' ? 'NO' : null, description,
      feedbackPct: r.feedbackPct ?? null, feedbackCount: r.feedbackCount ?? null,
      conditionRank: rank || conditionRank(str(r.condition, 100)) || conditionRank(`${str(r.title, 200)}. ${description}`) };
  }

  // Leser annonsen fra lenken. Det brukeren selv har skrevet går alltid foran.
  async reference(b) {
    const shared = b.text ? parseShared(b.text) : {};
    const has = o => Object.fromEntries(Object.entries(o || {}).filter(([k, v]) => k !== 'text' && v !== '' && v != null));
    const given = has(b), url = given.url || shared.url;
    let page = null, note = null;
    if (url && !(given.title && given.price != null)) {
      try {
        if (sourceOf(url) !== 'ebay') page = await readPage(url);
        else if (this.env.EBAY_CLIENT_ID) page = await lookupEbay(this.env, url);
        else note = 'eBay-lenker kan først leses når eBay-nøkkelen er lagt inn';
        if (!page && !note) note = 'Fant ingen annonse på siden';
      } catch (e) { console.error('lesing', url, e); note = e.name === 'TimeoutError' ? 'Siden svarte ikke i tide' : e.message; }
    }
    const raw = { ...has(shared), ...has(page), ...given, url: page?.url || url };
    const ref = this.cleanRef(raw), brand = str(raw.brand, 60);
    // Uten varemerket ville en tittel som «Jakke» gitt et ubrukelig søk.
    const query = suggestQuery(brand && !plain(ref.title).includes(plain(brand)) ? `${brand} ${ref.title}` : ref.title);
    if (raw.year && !given.title && !ref.title.includes(raw.year)) ref.title += ' ' + raw.year;
    return { ...ref, query, note, sold: Boolean(page?.sold) };
  }

  async create(b, shortcut = false) {
    const d = await this.settings();
    const s = { id: rand(9), created: Date.now(), ref: b.ref, query: str(b.query, 120) || suggestQuery(b.ref.title),
      criteria: this.cleanCriteria(b.criteria || d.criteria), sources: this.cleanSources(b.sources || d.sources),
      intervalHours: clamp(b.intervalHours, 0, 168, d.intervalHours), status: 'queued', nextRun: Date.now(), hits: [], raw: [], manual: [], hidden: [], notified: [], notifyFirst: shortcut };
    await this.db.put('search:' + s.id, s);
    await this.db.put('settings', { ...d, criteria: s.criteria, sources: { ...s.sources, finn: false }, intervalHours: s.intervalHours });
    await this.schedule();
    return s;
  }

  async schedule() {
    const next = (await this.searches()).map(s => s.nextRun).filter(Boolean);
    if (next.length) await this.db.setAlarm(Math.max(Date.now(), Math.min(...next)));
    else await this.db.deleteAlarm();
  }

  async alarm() {
    for (const s of await this.searches()) if (s.nextRun && s.nextRun <= Date.now() + 1000) await this.run(s.id);
    for (const [k, until] of await this.db.list({ prefix: 'session:' })) if (until < Date.now()) await this.db.delete(k);
    await this.schedule();
  }

  async affordable(n) { return ((await this.db.get(this.spendKey())) || 0) + n * FINN_COST <= (await this.settings()).budgetUsd; }
  async paid(fn) {
    const r = await fn(), n = Array.isArray(r) ? r.length : r ? 1 : 0, k = this.spendKey();
    await this.db.put(k, ((await this.db.get(k)) || 0) + n * FINN_COST);
    return r;
  }
  async rates() {
    const c = await this.db.get('rates');
    if (c && c.at > Date.now() - DAY) return c.rates;
    try { const rates = await fetchRates(this.env.NB_BASE); await this.db.put('rates', { at: Date.now(), rates }); return rates; }
    catch (e) { if (c) return c.rates; console.error(e); return {}; }
  }

  async run(id) {
    const key = 'search:' + id;
    let s = await this.db.get(key);
    if (!s) return;
    s.status = 'running';
    // Neste kjøring settes først, så en feil aldri gir en evig løkke.
    s.nextRun = s.intervalHours ? Date.now() + s.intervalHours * HOUR : null;
    await this.db.put(key, s);
    const settings = await this.settings(), jobs = [], errors = [];
    // eBay gir bildeler, ikke biler, og avgiftene ved bilimport kan ikke anslås her.
    const car = isCar(s.ref.url), use = { ...s.sources, ebay: s.sources.ebay && !car }, found = {};
    if (use.ebay) jobs.push(['ebay', this.env.EBAY_CLIENT_ID ? searchEbay(this.env, s, settings) : Promise.reject(new Error('eBay mangler nøkkel'))]);
    if (use.finn) jobs.push(['finn', !this.env.APIFY_TOKEN ? Promise.reject(new Error('Finn mangler Apify-nøkkel'))
      : await this.affordable(settings.finnMax) ? this.paid(() => searchFinn(this.env, s, settings)) : Promise.reject(new Error('Månedstaket for Finn er nådd'))]);
    const fresh$ = use.ebay && this.env.EBAY_CLIENT_ID ? searchNew(this.env, s, settings).catch(e => { console.error('nypris', e); return null; }) : null;
    const done = await Promise.allSettled(jobs.map(j => j[1])), brandNew = await fresh$;
    const rates = brandNew && await this.rates();
    s = await this.db.get(key); // Kan være endret eller slettet mens vi ventet.
    if (!s) return;
    done.forEach((r, i) => {
      const src = jobs[i][0];
      if (r.status === 'fulfilled') { s.raw = [...s.raw.filter(h => h.source !== src), ...r.value]; found[src] = r.value.length; }
      else { console.error(src, r.reason); errors.push(r.reason.message); }
    });
    s.raw = [...new Map(s.raw.filter(h => use[h.source] && web(h.url)).map(h => [h.id, h])).values()].slice(0, 400);
    s.errors = errors;
    s.found = found;
    if (brandNew) s.newEbay = estimateNew(s.query, brandNew.map(h => ({ ...h, ...landed(h, rates, settings) })));
    if (s.status === 'running') s.status = 'done';
    s.lastRun = Date.now();
    await this.db.put(key, s);
    s = await this.rescore(key);
    const seen = new Set(s.notified), fresh = s.hits.filter(h => h.better && !seen.has(h.id));
    const first = !s.ran;
    s.ran = true;
    s.hits.forEach(h => { h.isNew = !first && h.better && !seen.has(h.id); });
    s.notified = [...s.notified, ...fresh.map(h => h.id)].slice(-1000);
    await this.db.put(key, s);
    if (fresh.length && (!first || s.notifyFirst)) {
      const b = fresh[0];
      await this.notify({ title: fresh.length === 1 ? 'Nytt bedre funn' : `${fresh.length} bedre funn`, tag: s.id, url: '/#s=' + s.id,
        body: `${b.title.slice(0, 80)}${b.totalNok == null ? '' : `, ${b.totalNok.toLocaleString('nb-NO')} kr`}${b.saving > 0 ? ` (${b.saving.toLocaleString('nb-NO')} kr spart)` : ''}` });
    } else if (first && s.notifyFirst) await this.notify({ title: 'Ingen bedre akkurat nå', body: s.ref.title, tag: s.id, url: '/#s=' + s.id });
  }

  async rescore(key) {
    const s = await this.db.get(key), settings = await this.settings(), rates = await this.rates();
    const cost = landed(s.ref, rates, settings);
    s.ref.priceNok = cost.totalNok;
    const gone = new Set(s.hidden), wasNew = new Set(s.hits.filter(h => h.isNew).map(h => h.id));
    const items = [...s.raw, ...(s.manual || [])].filter(h => !gone.has(h.id) && h.url !== s.ref.url && h.title).map(h => ({ ...h, ...landed(h, rates, settings) }));
    s.hits = evaluate({ ...s.ref, match: s.query }, items, s.criteria, settings).slice(0, 80).map(({ description, ...h }) => ({ ...h, isNew: wasNew.has(h.id) }));
    await this.db.put(key, s);
    return s;
  }

  async notify(data) {
    const vapid = await this.vapid();
    let sent = 0;
    for (const [k, sub] of await this.db.list({ prefix: 'push:' })) {
      try {
        const st = await sendPush(sub, data, vapid, this.env.PUSH_SUBJECT || 'https://bedre-funn.invalid');
        if (st === 404 || st === 410) await this.db.delete(k); else if (st < 300) sent++; else console.error('push', st);
      } catch (e) { console.error(e); }
    }
    return sent;
  }
}

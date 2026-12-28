const $ = (s, r = document) => r.querySelector(s), app = $('#app'), sheet = $('#sheet');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const safe = u => /^https?:\/\//i.test(u || '') ? esc(u) : '#';
const kr = n => n == null ? 'Pris ukjent' : Math.round(n).toLocaleString('nb-NO') + ' kr';
const SRC = { finn: 'Finn', ebay: 'eBay', tise: 'Tise' }, EVERY = { 0: 'Av', 6: 'Hver 6. time', 24: 'Daglig', 168: 'Ukentlig' };
const CRIT = { price: 'Lavere pris', condition: 'Bedre tilstand', trust: 'Trygg handel' };
let st, cur = -1, poll;

async function api(path, method = 'GET', body) {
  const r = await fetch('/api/' + path, { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body && JSON.stringify(body) });
  const j = await r.json().catch(() => ({ error: 'Serveren svarte ikke som ventet.' }));
  if (r.status === 401 && path !== 'login') { login(); throw new Error('Logg inn først.'); }
  if (!r.ok) throw new Error(j.error);
  return j;
}
let tt;
const toast = m => { const t = $('#toast'); t.textContent = m; t.classList.add('on'); clearTimeout(tt); tt = setTimeout(() => t.classList.remove('on'), 3500); };
const attempt = fn => async e => { e?.preventDefault?.(); try { await fn(e); } catch (x) { toast(x.message || 'Ingen kontakt med serveren.'); } };
const pic = u => u ? `<img class="pic" src="${safe(u)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : '<div class="pic"></div>';
const checks = (o, val, type = 'checkbox', name = '') => Object.entries(o).map(([k, l]) => `<label><input type="${type}" name="${name || 'c_' + k}" value="${k}" ${(type === 'radio' ? String(val) === k : val[k]) ? 'checked' : ''}><span>${l}</span></label>`).join('');
const picked = (root, keys) => Object.fromEntries(keys.map(k => [k, $(`[name=c_${k}]`, root).checked]));
const close = () => sheet.open && sheet.close();
function open(html) { sheet.innerHTML = html; if (!sheet.open) sheet.showModal(); $('[data-close]', sheet)?.addEventListener('click', close); }
const hunt = () => st?.searches.find(s => s.id === location.hash.match(/^#s=([\w-]+)/)?.[1]);

function login() {
  clearTimeout(poll); close();
  app.innerHTML = `<form style="padding-top:18vh"><h1>Bedre funn</h1><p class="mute">Finn samme ting, bare bedre.</p>
    <label class="f">Passord<input type="password" name="p" autocomplete="current-password" required autofocus></label><button class="primary wide">Logg inn</button></form>`;
  $('form').onsubmit = attempt(async e => { await api('login', 'POST', { password: e.target.p.value }); await start(); });
}

function home() {
  const c = st.connected;
  app.innerHTML = `<header><h1>Bedre funn</h1><button class="quiet" data-set>Innstillinger</button></header>
  ${c.ebay ? '' : '<p class="note">eBay er ikke koblet til ennå. README viser hvordan du legger inn nøkkelen.</p>'}
  ${st.searches.length ? `<ul class="hunts">${st.searches.map(s => {
    const n = s.hits.filter(h => h.better).length, w = s.hits.filter(h => h.isNew).length, busy = s.status !== 'done';
    return `<li><a href="#s=${s.id}">${pic(s.ref.image)}<div><div class="t">${esc(s.ref.title)}</div><small class="num">${kr(s.ref.priceNok)} · ${s.intervalHours ? EVERY[s.intervalHours] || `Hver ${s.intervalHours}. time` : 'Varsler av'}</small></div>
    <div class="count ${n ? '' : 'none'}">${busy ? 'Søker' : `<b class="num">${n}</b>${w ? w + ' nye' : 'bedre'}`}</div></a></li>`;
  }).join('')}</ul>` : `<div class="empty"><h2>Hva vil du finne billigere?</h2><p class="mute">Kopier lenken til en annonse fra Finn, eBay eller Tise, og trykk på knappen under. Appen leser resten selv.</p></div>`}
  <p class="mute keys"><kbd>N</kbd> ny annonse, <kbd>J</kbd> <kbd>K</kbd> flytt, <kbd>Enter</kbd> åpne</p>
  <div class="dock"><div><button class="primary" data-new>Lim inn annonse</button></div></div>`;
  $('[data-new]').onclick = paste; $('[data-set]').onclick = settings;
}

async function paste() {
  let text = '';
  try { text = await navigator.clipboard.readText(); } catch {}
  if (/https?:\/\//.test(text)) return attempt(() => review({ text }))();
  form({});
}
async function review(input) { toast('Leser annonsen'); form(await api('preview', 'POST', input)); }

function form(r) {
  const s = st.settings, forHunt = hunt();
  open(`<form><header><h1>${r.title ? 'Stemmer dette?' : 'Ny annonse'}</h1><button type="button" class="quiet" data-close>Avbryt</button></header>
  ${r.note ? `<p class="note">${esc(r.note)}. Fyll inn det som mangler.</p>` : ''}${r.sold ? '<p class="note">Denne annonsen er merket som solgt. Du kan likevel finne lignende.</p>' : ''}
  ${r.image ? `<img class="cover" src="${safe(r.image)}" alt="" referrerpolicy="no-referrer">` : ''}
  <label class="f">Lenke${r.url ? '' : '<small>Lim inn, så fylles resten ut</small>'}<input name="url" type="url" value="${esc(r.url)}" placeholder="https://"></label>
  <label class="f">Tittel<input name="title" value="${esc(r.title)}" required maxlength="200"></label>
  <div class="two"><label class="f">Pris (${esc(r.currency || 'NOK')})<input name="price" inputmode="decimal" value="${esc(r.price)}"></label>
  <label class="f">Tilstand<select name="conditionRank">${st.conditions.map((c, i) => `<option value="${i}" ${i === (r.conditionRank || 0) ? 'selected' : ''}>${c}</option>`).join('')}</select></label></div>
  <label class="f">Søkeord<small>Kortere gir flere treff</small><input name="query" value="${esc(r.query)}" maxlength="120"></label>
  <h2>Bedre betyr</h2><fieldset class="chips" aria-label="Kriterier">${checks(CRIT, s.criteria)}</fieldset>
  <h2>Søk i</h2><fieldset class="chips" aria-label="Kilder">${checks({ ebay: 'eBay', finn: 'Finn via Apify' }, s.sources)}</fieldset><p class="mute">Finn tillater ikke automatisk innhenting uten skriftlig samtykke. Uten avkrysning får du en ferdig søkelenke i stedet.</p>
  <h2>Søk igjen og varsle</h2><fieldset class="chips" aria-label="Hyppighet">${checks(EVERY, s.intervalHours, 'radio', 'every')}</fieldset>
  <button class="primary wide">Finn bedre</button>
  ${forHunt ? '<button type="button" class="wide" data-add style="margin-top:10px">Sammenlign i dette søket</button>' : ''}</form>`);
  const f = $('form', sheet), val = n => f.elements[n].value;
  const get = () => ({ ...r, title: val('title'), url: val('url'), price: val('price'), conditionRank: val('conditionRank') });
  // En ny lenke i feltet leses med en gang.
  let read = r.url || '';
  f.elements.url.oninput = attempt(async () => {
    const u = val('url').trim();
    if (u === read || !/^https:\/\/[^\s/]+\/\S{3,}/.test(u)) return;
    read = u; toast('Leser annonsen');
    const n = await api('preview', 'POST', { text: u });
    if (sheet.open && f.isConnected && val('url').trim() === u) form(n);
  });
  f.onsubmit = attempt(async () => {
    const n = await api('searches', 'POST', { ref: get(), query: val('query'), criteria: picked(f, Object.keys(CRIT)), sources: picked(f, ['finn', 'ebay']), intervalHours: val('every') });
    close(); st.searches.unshift(n); location.hash = 's=' + n.id; render(); watch(); askPush();
  });
  $('[data-add]', f)?.addEventListener('click', attempt(async () => { put(await api(`searches/${forHunt.id}/add`, 'POST', get())); close(); toast('Lagt til i sammenligningen'); }));
}

const newOf = s => s?.newPrice || s?.newEbay?.nok || null;
const under = (price, fresh) => { const p = Math.round((1 - price / fresh) * 100); return p > 0 ? `${p} % under ny` : p === 0 ? 'Samme pris som ny' : `${-p} % over ny`; };
const hitHtml = (h, i) => `<article class="hit" data-i="${i}">${pic(h.image)}<a href="${safe(h.url)}" target="_blank" rel="noopener noreferrer"><div class="t">${esc(h.title)}</div>
  <div class="row num"><b>${kr(h.totalNok)}</b>${h.saving > 0 ? `<span class="win">${kr(h.saving)} spart</span>` : h.saving < 0 ? `<span class="mute">${kr(-h.saving)} dyrere</span>` : ''}</div>
  <div class="meta">${[SRC[h.source] || esc(h.source), h.isNew && '<span class="win">Ny</span>', h.conditionRank && st.conditions[h.conditionRank], h.totalNok && newOf(hunt()) && under(h.totalNok, newOf(hunt())), h.feedbackPct != null && `${h.feedbackPct} % (${h.feedbackCount})`, h.location && esc(h.location)].filter(Boolean).join(' · ')}</div>
  <div class="meta">${[...h.good.map(x => `<span class="win">${x}</span>`), ...h.bad.filter(x => x !== 'Dyrere').map(x => `<span class="bad">${x}</span>`), ...h.unknown].join(' · ')}</div>
  ${h.breakdown && (h.breakdown.vat || h.breakdown.shipping == null) ? `<div class="meta num">${h.breakdown.vat ? `Anslått mva. ${kr(h.breakdown.vat)}` : ''}${h.breakdown.vat && h.breakdown.shipping == null ? ', ' : ''}${h.breakdown.shipping == null ? 'Frakt kommer i tillegg' : ''}</div>` : ''}</a>
  <button class="quiet" data-hide="${esc(h.id)}">Skjul</button></article>`;

function detail(s) {
  const good = s.hits.filter(h => h.better), rest = s.hits.filter(h => !h.better), busy = s.status !== 'done', q = encodeURIComponent(s.query);
  const car = /finn\.no\/(mobility|car)\//.test(s.ref.url || ''), manual = car && !s.sources.finn;
  const year = car && s.ref.title.match(/\b(?:19|20)\d\d$/)?.[0], qCar = encodeURIComponent(s.query.replace(/\s*\b(?:19|20)\d\d$/, ''));
  const max = s.criteria.price && s.ref.priceNok ? `&price_to=${s.ref.priceNok}` : '';
  const finn = car ? `https://www.finn.no/mobility/search/car?q=${qCar}${max}${year ? '&year_from=' + year : ''}` : `https://www.finn.no/recommerce/forsale/search?q=${q}${max}`;
  const fresh = newOf(s), out = 'target="_blank" rel="noopener noreferrer"';
  const searched = Object.entries(s.found || {}).map(([k, n]) => `${SRC[k]}: ${n} annonser funnet, ${s.hits.filter(h => h.source === k).length} ligner`).join('. ');
  app.innerHTML = `<header><a class="btn quiet" href="#">Tilbake</a><button class="quiet danger" data-del>Slett</button></header>
  <div class="tag"><div class="price num">${kr(s.ref.priceNok)}</div><div class="t">${s.ref.url ? `<a href="${safe(s.ref.url)}" target="_blank" rel="noopener noreferrer">${esc(s.ref.title)}</a>` : esc(s.ref.title)}</div><div>${st.conditions[s.ref.conditionRank]}</div></div>
  ${car ? '' : `<form id="ny" class="ny"><div>${fresh ? `<b class="num">Ny: ${s.newPrice ? '' : 'ca. '}${kr(fresh)}</b><div class="${s.ref.priceNok && s.ref.priceNok > fresh * 0.8 ? 'bad' : 'mute'} num">${s.ref.priceNok ? `Annonsen er ${under(s.ref.priceNok, fresh).toLowerCase()}. ` : ''}${s.newPrice ? 'Pris du la inn.' : `Anslag fra ${s.newEbay.count} nye på eBay, med mva.`}</div>` : '<b>Hva koster den ny?</b><div class="mute">Finn prisen på Prisjakt og skriv den inn.</div>'}</div>
  <div class="two"><a class="btn" ${out} href="https://www.prisjakt.no/search?search=${q}">Se på Prisjakt</a><input name="newPrice" inputmode="decimal" enterkeyhint="done" aria-label="Nypris i kroner" placeholder="Nypris i kr" value="${s.newPrice || ''}"></div></form>`}
  <fieldset class="chips" id="crit" aria-label="Bedre betyr">${checks(CRIT, s.criteria)}</fieldset>
  ${(s.errors || []).map(e => `<p class="note">${esc(e)}</p>`).join('')}
  ${manual ? `<h2>Biler finner du i Finn</h2><p>Lenken er ferdig filtrert på ${[max && 'lavere pris', year && `årsmodell fra ${year}`].filter(Boolean).join(' og ') || 'samme modell'}. Trykk «Lagre søk» i Finn for å få varsel om nye. Kopier en bil du liker og lim den inn her for å sammenligne.</p>
  <a class="btn primary wide" ${out} href="${esc(finn)}">Se bilene i Finn</a><p class="mute" style="margin-top:10px">eBay brukes ikke for biler.</p>` : ''}
  <h2 ${manual && !good.length ? 'hidden' : ''}>${busy ? 'Søker nå' : good.length ? `${good.length} bedre` : 'Ingen bedre akkurat nå'}</h2>
  ${busy ? '<p class="mute">Dette kan ta et par minutter. Du kan lukke appen.</p>' : !good.length && !manual ? `<p class="mute">${s.intervalHours ? 'Du får varsel når noe dukker opp.' : 'Slå på gjentatte søk under for å få varsel.'}</p>` : ''}
  ${searched && !busy ? `<p class="mute num">${searched}.</p>` : ''}
  ${good.map(hitHtml).join('')}
  ${manual ? '' : `<h2>Let selv</h2><div class="links"><a class="btn" ${out} href="${esc(finn)}">Åpne i Finn</a>${car ? '' : `<a class="btn" ${out} href="https://tise.com/search/tise?search=${q}">Åpne i Tise</a>`}</div>`}
  ${rest.length ? `<details><summary class="btn wide">Vis ${rest.length} andre lignende</summary>${rest.map((h, i) => hitHtml(h, good.length + i)).join('')}</details>` : ''}
  <h2 ${manual ? 'hidden' : ''}>Søk igjen og varsle</h2><fieldset ${manual ? 'hidden' : ''} class="chips" id="every" aria-label="Hyppighet">${checks(EVERY, s.intervalHours, 'radio', 'every')}</fieldset>
  <h2>Søkeord</h2><form id="q"><input name="q" aria-label="Søkeord" value="${esc(s.query)}" required maxlength="120"></form>
  <p class="mute" style="margin-top:14px">${s.lastRun ? 'Sist søkt ' + new Date(s.lastRun).toLocaleString('nb-NO', { dateStyle: 'medium', timeStyle: 'short' }) : ''}</p>
  <p class="mute keys"><kbd>J</kbd> <kbd>K</kbd> flytt, <kbd>Enter</kbd> åpne, <kbd>X</kbd> skjul, <kbd>R</kbd> søk igjen, <kbd>1</kbd> til <kbd>3</kbd> kriterier, <kbd>Esc</kbd> tilbake</p>
  <div class="dock"><div><button data-new>Lim inn</button><button class="primary" data-run ${busy ? 'disabled' : ''}>${busy ? 'Søker' : 'Søk igjen'}</button></div></div>`;
  const patch = b => attempt(async () => { put(await api('searches/' + s.id, 'PATCH', b())); watch(); });
  $('#crit').onchange = patch(() => ({ criteria: picked($('#crit'), Object.keys(CRIT)) }));
  $('#every').onchange = patch(() => ({ intervalHours: $('#every :checked').value }));
  const ny = $('#ny');
  if (ny) { ny.onchange = patch(() => ({ newPrice: ny.newPrice.value })); ny.onsubmit = e => { e.preventDefault(); ny.newPrice.blur(); }; }
  $('#q').onsubmit = patch(() => ({ query: $('#q input').value }));
  $('[data-run]').onclick = attempt(async () => { put(await api(`searches/${s.id}/run`, 'POST', {})); watch(); });
  $('[data-new]').onclick = paste;
  $('[data-del]').onclick = attempt(async () => { if (!confirm('Slette dette søket?')) return; await api('searches/' + s.id, 'DELETE'); st.searches = st.searches.filter(x => x.id !== s.id); location.hash = ''; });
  app.querySelectorAll('[data-hide]').forEach(b => b.onclick = attempt(async () => put(await api(`searches/${s.id}/hide`, 'POST', { id: b.dataset.hide }))));
}

function settings() {
  const s = st.settings, on = 'Notification' in window && Notification.permission === 'granted';
  open(`<div class="in"><header><h1>Innstillinger</h1><button class="quiet" data-close>Lukk</button></header>
  <h2>Varsler</h2><p class="mute">På iPhone må appen ligge på Hjem-skjermen: Del, så «Legg til på Hjem-skjerm».</p><button class="wide" data-push>${on ? 'Send testvarsel' : 'Slå på varsler'}</button>
  <h2>Del rett fra iPhone</h2><p>Del en annonse fra Finn, Tise eller Safari, så starter søket og svaret kommer som varsel. Settes opp én gang i Snarveier-appen:</p>
  <ol><li>Lag en ny snarvei. Slå på «Vis i Del-arket», og la den ta imot URL-er.</li>
  <li>Legg til handlingen «Hent innhold fra URL» med denne adressen. <button class="quiet" data-copy="url">Kopier adressen</button></li>
  <li>Velg metoden POST, og legg til overskriften Authorization. <button class="quiet" data-copy="key">Kopier verdien</button></li>
  <li>Velg JSON som forespørselstekst. Legg til et tekstfelt med navnet <b>text</b>, og sett verdien til «Snarveiinndata».</li></ol>
  <form><h2>Kostnad for Finn-søk</h2><p class="mute num">Brukt denne måneden: ca. ${st.spendUsd.toFixed(2)} USD. Ett søk koster inntil ${(s.finnMax * st.finnCost).toFixed(2)} USD.</p>
  <div class="two"><label class="f">Månedstak i USD<input name="budgetUsd" inputmode="decimal" value="${s.budgetUsd}"></label><label class="f">Treff per søk<input name="finnMax" inputmode="numeric" value="${s.finnMax}"></label></div>
  <h2>Kjøp fra utlandet</h2><p class="mute">Satsene er anslag. Kontroller hos Tolletaten før du kjøper.</p>
  <div class="two"><label class="f">Mva. i prosent<input name="vatPct" inputmode="decimal" value="${s.vatPct}"></label><label class="f">Toll i prosent<input name="dutyPct" inputmode="decimal" value="${s.dutyPct}"></label>
  <label class="f">Fortollingsgebyr<input name="clearanceFee" inputmode="numeric" value="${s.clearanceFee}"></label><label class="f">Toll og gebyr fra (kr)<input name="clearanceOver" inputmode="numeric" value="${s.clearanceOver}"></label></div>
  <h2>eBay-markeder</h2><fieldset class="chips" id="mk">${checks({ EBAY_GB: 'Storbritannia', EBAY_DE: 'Tyskland', EBAY_US: 'USA', EBAY_FR: 'Frankrike' }, Object.fromEntries(s.markets.map(m => [m, 1])))}</fieldset>
  <button class="primary wide">Lagre</button></form></div>`);
  $('[data-push]').onclick = attempt(async () => { const n = await enablePush(); toast(n ? 'Testvarsel sendt' : 'Varselet kunne ikke sendes'); });
  sheet.querySelectorAll('[data-copy]').forEach(b => b.onclick = attempt(async () => { await navigator.clipboard.writeText(b.dataset.copy === 'key' ? 'Bearer ' + st.importKey : location.origin + '/api/import'); toast('Kopiert'); }));
  $('form', sheet).onsubmit = attempt(async e => {
    const b = Object.fromEntries([...new FormData(e.target)].filter(([k]) => !k.startsWith('c_')).map(([k, v]) => [k, v.replace(',', '.')]));
    b.markets = [...sheet.querySelectorAll('#mk :checked')].map(x => x.value);
    st.settings = await api('settings', 'PATCH', b); close(); toast('Lagret');
  });
}

async function enablePush() {
  if (!('PushManager' in window)) throw new Error('Legg appen på Hjem-skjermen først, og åpne den derfra.');
  if (await Notification.requestPermission() !== 'granted') throw new Error('Varsler er blokkert. Slå dem på i innstillingene på telefonen.');
  const reg = await navigator.serviceWorker.ready;
  const key = Uint8Array.from(atob(st.vapidKey.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
  const sub = await reg.pushManager.getSubscription() || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  return (await api('push', 'POST', sub.toJSON())).sent;
}
function askPush() { if ('PushManager' in window && Notification.permission === 'default') toast('Slå på varsler i Innstillinger for å få beskjed.'); }

function put(s) { const i = st.searches.findIndex(x => x.id === s.id); if (i >= 0) st.searches[i] = s; render(); }
function render() { const y = scrollY, d = $('details', app)?.open, s = hunt(); s ? detail(s) : home(); if (d && $('details', app)) $('details', app).open = true; scrollTo(0, y); mark(); }
function watch() {
  clearTimeout(poll);
  if (!st.searches.some(s => s.status !== 'done')) return;
  poll = setTimeout(async () => { try { st = await api('state'); if (!sheet.open && !/INPUT/.test(document.activeElement?.tagName)) render(); } catch {} watch(); }, 2500);
}
const rows = () => [...app.querySelectorAll('.hit,.hunts li')].filter(e => e.offsetParent);
function mark() { rows().forEach((e, i) => e.setAttribute('aria-current', i === cur)); }

addEventListener('keydown', e => {
  if (!st || sheet.open || e.metaKey || e.ctrlKey || e.altKey || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) && !/checkbox|radio/.test(e.target.type)) return;
  const k = e.key.toLowerCase(), r = rows();
  if (k === 'j' || k === 'k') { cur = Math.max(0, Math.min(r.length - 1, cur + (k === 'j' ? 1 : -1))); mark(); r[cur]?.scrollIntoView({ block: 'center' }); }
  else if (k === 'enter' && r[cur] && !/^(A|BUTTON|SUMMARY)$/.test(e.target.tagName)) r[cur].querySelector('a').click();
  else if (k === 'n') { e.preventDefault(); paste(); }
  else if (k === 'x') r[cur]?.querySelector('[data-hide]')?.click();
  else if (k === 'r') $('[data-run]')?.click();
  else if (k === 'escape' && hunt()) location.hash = '';
  else if (/^[123]$/.test(k)) app.querySelectorAll('#crit input')[k - 1]?.click();
});
// Cmd/Ctrl+V hvor som helst starter et nytt søk.
addEventListener('paste', e => { const text = e.clipboardData.getData('text'); if (st && !sheet.open && !/INPUT/.test(e.target.tagName) && /https?:/.test(text)) attempt(() => review({ text }))(); });
addEventListener('hashchange', () => { cur = -1; if (st) { render(); scrollTo(0, 0); } });
document.addEventListener('visibilitychange', () => { if (!document.hidden && st) api('state').then(n => { st = n; if (!sheet.open) render(); watch(); }).catch(() => {}); });

async function start() { st = await api('state'); render(); watch(); }
navigator.serviceWorker?.register('/sw.js');
start().catch(x => { if (!$('form', app)) app.innerHTML = `<p class="note">${esc(x.message)}</p>`; });

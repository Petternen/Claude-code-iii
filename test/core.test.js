import test from 'node:test';
import assert from 'node:assert/strict';
import { similarity, conditionRank, evaluate, suggestQuery } from '../worker/match.js';
import { landed, parseRates } from '../worker/cost.js';
import { parseShared, parsePrice, sourceOf } from '../worker/parse.js';
import { encrypt, b64u, unb64u } from '../worker/push.js';

test('likhet skiller modeller og tilbehør', () => {
  const ref = 'Sony WH-1000XM4 hodetelefoner';
  assert.ok(similarity(ref, 'Sony WH-1000XM4 headphones black') >= 0.6);
  assert.ok(similarity(ref, 'Sony WH-1000XM3 headphones') < 0.6);
  assert.ok(similarity(ref, 'Case for Sony WH-1000XM4') < 0.6);
  assert.ok(similarity('iPhone 13 128GB', 'Apple iPhone 13 - 128 GB') >= 0.6);
  assert.ok(similarity('iPhone 13 128GB', 'iPhone 12 128GB') < 0.6);
});
test('tilstand', () => {
  assert.equal(conditionRank('Pent brukt'), 4);
  assert.equal(conditionRank('Ingen defekter, som ny'), 5);
  assert.equal(conditionRank('Skjermen er knust'), 1);
  assert.equal(conditionRank('', 1000), 6);
  assert.equal(conditionRank('For parts', 7000), 1);
  assert.equal(conditionRank(''), 0);
});
test('bedre avhenger av valgte kriterier', () => {
  const ref = { title: 'Canon EOS R6', priceNok: 10000, conditionRank: 3 };
  const mk = (id, totalNok, conditionRank, x = {}) => ({ id, title: 'Canon EOS R6', totalNok, conditionRank, feedbackPct: null, ...x });
  const by = (c, items) => Object.fromEntries(evaluate(ref, items, c).map(h => [h.id, h.better]));
  const items = [mk('billig-slitt', 8000, 2), mk('billig-fin', 9000, 5), mk('dyr-fin', 12000, 6), mk('lik-fin', 10100, 5)];
  assert.deepEqual(by({ price: true }, items), { 'billig-slitt': true, 'billig-fin': true, 'dyr-fin': false, 'lik-fin': false });
  assert.deepEqual(by({ price: true, condition: true }, items), { 'billig-slitt': false, 'billig-fin': true, 'dyr-fin': false, 'lik-fin': true });
  assert.equal(by({ condition: true }, items)['dyr-fin'], true);
  const risky = [mk('svindel', 1000, 5), ...[1, 2, 3, 4].map(n => mk('n' + n, 9000, 3))];
  assert.equal(by({ price: true, trust: true }, risky).svindel, false);
  assert.equal(by({ price: true }, risky).svindel, true);
});
test('totalpris', () => {
  assert.equal(landed({ price: 500, currency: 'NOK', country: 'NO' }, {}).totalNok, 500);
  assert.equal(landed({ price: 100, shipping: 10, currency: 'EUR', country: 'DE' }, { EUR: 10 }).totalNok, 1375);
  assert.equal(landed({ price: 400, shipping: 0, currency: 'EUR', country: 'DE' }, { EUR: 10 }).totalNok, 5200);
  assert.equal(landed({ price: 1, currency: 'XYZ' }, {}).totalNok, null);
});
test('Norges Bank-enheter', () => {
  const r = parseRates({ data: { dataSets: [{ series: { '0:0:0:0': { attributes: [0], observations: { 0: ['95.0'] } } } }],
    structure: { dimensions: { series: [{ id: 'FREQ' }, { id: 'BASE_CUR', values: [{ id: 'SEK' }] }] }, attributes: { series: [{ id: 'UNIT_MULT', values: [{ id: '2' }] }] } } } });
  assert.equal(r.SEK, 0.95);
});
test('delt tekst', () => {
  const p = parseShared('Canon EOS R6 kamerahus | FINN torget\n12 500 kr\nhttps://www.finn.no/recommerce/forsale/item/123');
  assert.equal(p.title, 'Canon EOS R6 kamerahus'); assert.equal(p.price, 12500); assert.equal(p.source, 'finn');
  assert.equal(parsePrice('1.299,50'), 1299.5); assert.equal(parsePrice('1,299.00'), 1299); assert.equal(parsePrice('4 500,-'), 4500);
  assert.equal(sourceOf('https://notfinn.no/x'), 'notfinn.no');
  assert.equal(suggestQuery('Selger pent brukt Canon EOS R6'), 'canon eos r6');
});
test('push-kryptering kan dekrypteres av mottaker', async () => {
  const s = crypto.subtle, te = new TextEncoder();
  const ua = await s.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const uaPub = new Uint8Array(await s.exportKey('raw', ua.publicKey)), auth = crypto.getRandomValues(new Uint8Array(16));
  const msg = await encrypt('hei', { p256dh: b64u(uaPub), auth: b64u(auth) });
  const salt = msg.slice(0, 16), pub = msg.slice(21, 86), ct = msg.slice(86);
  const peer = await s.importKey('raw', pub, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const secret = await s.deriveBits({ name: 'ECDH', public: peer }, ua.privateKey, 256);
  const hk = async (salt, ikm, info, n) => s.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, await s.importKey('raw', ikm, 'HKDF', false, ['deriveBits']), n * 8);
  const ikm = await hk(auth, secret, Buffer.concat([te.encode('WebPush: info\0'), uaPub, pub]), 32);
  const cek = await s.importKey('raw', await hk(salt, ikm, te.encode('Content-Encoding: aes128gcm\0'), 16), 'AES-GCM', false, ['decrypt']);
  const out = new Uint8Array(await s.decrypt({ name: 'AES-GCM', iv: await hk(salt, ikm, te.encode('Content-Encoding: nonce\0'), 12) }, cek, ct));
  assert.equal(new TextDecoder().decode(out.slice(0, -1)), 'hei'); assert.equal(out.at(-1), 2);
});

import { ebayQuery } from '../worker/ebay.js';
test('eBay-søk uten norske varenavn', () => {
  assert.equal(ebayQuery('sony wh 1000xm4 hodetelefoner'), 'sony wh 1000xm4');
  assert.equal(ebayQuery('fjällräven ryggsekk'), 'fjällräven backpack');
  assert.equal(ebayQuery('iphone 13 128gb'), 'iphone 13 128gb');
});

import { normalizeFinn, finnInput } from '../worker/finn.js';
test('Finn-svar fra Apify', () => {
  const h = normalizeFinn({ finnkode: '455806676', url: 'https://www.finn.no/mobility/item/455806676', title: 'BMW i5', modelSpec: 'xDrive40', year: '2025', price: '728 500 kr', location: 'Fredrikstad' });
  assert.equal(h.id, 'finn:455806676'); assert.equal(h.price, 728500); assert.equal(h.title, 'BMW i5 xDrive40 2025');
  assert.equal(finnInput({ query: 'x', ref: { url: h.url } }, 5).category, 'car/used');
  assert.equal(finnInput({ query: 'x', ref: {} }, 5).category, 'bap/forsale');
});

import { extract, readable } from '../worker/page.js';
test('leser annonsesider', () => {
  const finn = extract(`<title>sony wh 1000xm4 | FINN-torget</title><script type="application/ld+json">{"@type":"Product","name":"sony wh 1000xm4","brand":"Sony","image":"https://i/x","itemCondition":"UsedCondition","offers":{"price":"1200","priceCurrency":"NOK","availability":"https://schema.org/InStock"}}</script><p>Tilstand<!-- -->: <b>Pent brukt - I god stand</b></p>`);
  assert.deepEqual([finn.title, finn.price, finn.conditionRank, finn.sold, finn.image], ['sony wh 1000xm4', 1200, 4, false, 'https://i/x']);
  const bil = extract(`<meta property="og:title" content="Bruktbil til salgs: BMW i5 - 2024 - Svart | FINN.no"><script type="application/ld+json">{"@type":"BreadcrumbList"}</script><script type="application/ld+json">{"@type":"Product","name":"BMW i5","image":[{"contentUrl":"https://i/b"}],"brand":{"name":"BMW"},"offers":{"price":529000}}</script>`);
  assert.deepEqual([bil.title, bil.year, bil.price, bil.image], ['BMW i5', '2024', 529000, 'https://i/b']);
  const og = extract(`<meta content='Stol &amp; bord &#8211; Tise' property="og:title"><meta property="product:price:amount" content="450.00">`);
  assert.deepEqual([og.title, og.price], ['Stol & bord – Tise', 450]);
  assert.equal(extract('<script type="application/ld+json">{ødelagt</script>').title, '');
});
test('leser bare offentlige https-adresser', () => {
  assert.ok(readable('https://tise.com/t/x'));
  for (const u of ['http://tise.com', 'https://127.0.0.1/', 'https://[::1]/', 'https://localhost/', 'https://x.internal/', 'https://a.no:8443/', 'file:///etc']) assert.equal(readable(u), false, u);
});

import { estimateNew } from '../worker/match.js';
test('nypris-anslag', () => {
  const n = (totalNok, title = 'Sony WH-1000XM4', conditionRank = 6) => ({ totalNok, title, conditionRank });
  assert.deepEqual(estimateNew('sony wh 1000xm4', [n(2400), n(2500), n(2600), n(90), n(20000), n(900, 'Sony WH-1000XM4', 3), n(50, 'Case for Sony WH-1000XM4')]), { nok: 2500, count: 3 });
  assert.equal(estimateNew('sony wh 1000xm4', [n(2400), n(2500)]), null);
});

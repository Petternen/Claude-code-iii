export function sourceOf(url) {
  try {
    const h = new URL(url).hostname;
    if (/(^|\.)finn\.no$/.test(h)) return 'finn';
    if (/(^|\.)tise\.com$/.test(h)) return 'tise';
    if (/(^|\.)ebay\.[a-z.]+$/.test(h)) return 'ebay';
    return h.replace(/^www\./, '');
  } catch { return null; }
}

export function parsePrice(s) {
  if (typeof s === 'number') return s;
  let t = String(s ?? '').replace(/[\s\u00a0\u202f]/g, '').match(/\d[\d.,]*/)?.[0];
  if (!t) return null;
  t = t.replace(/[.,]+$/, '');
  const dec = t.match(/[.,](\d{1,2})$/);
  const whole = (dec ? t.slice(0, -dec[0].length) : t).replace(/[.,]/g, '');
  return Number(whole + (dec ? '.' + dec[1] : ''));
}

// Tar imot det Del-menyen eller utklippstavlen gir: lenke, tekst eller begge.
export function parseShared(text) {
  const s = String(text || '').trim();
  const url = s.match(/https?:\/\/[^\s<>"]+/)?.[0] || null;
  const rest = s.replace(url || '', '').trim();
  const pm = rest.match(/(?:kr\.?|nok)\s*(\d[\d .,\u00a0]*)|(\d[\d .\u00a0]*)(?:,-|\s*kr\b|\s*nok\b)/i);
  const title = rest.split('\n').map(l => l.trim()).find(l => /\p{L}{2}/u.test(l) && !/^(kr|nok)?\s*[\d .,]+(kr|,-)?$/i.test(l)) || '';
  return {
    url, source: url && sourceOf(url),
    title: title.replace(/\s*[|–-]\s*(FINN(\.no)?( torget)?|eBay|Tise).*$/i, '').slice(0, 200),
    price: pm ? parsePrice(pm[1] || pm[2]) : null, currency: 'NOK',
    description: rest.slice(0, 4000)
  };
}

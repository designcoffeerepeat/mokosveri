// Offline test for full fund holdings from SEC N-PORT: the parser on DXYZ
// style private holdings and AIPO style listed stocks, series lookup, name to
// ticker matching, caching, and the misses. Run: node test/fundholdings.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseNport, parseNportAtom, fundHoldings, normName } from '../src/sources/fundholdings.js';
import { raw } from '../src/sources/yahoo.js';

for (const f of ['src/sources/fundholdings.js', 'src/analyze.js', 'public/app.js']) assert.ok(!readFileSync(new URL('../' + f, import.meta.url), 'utf8').includes(String.fromCharCode(0x2014)), `${f} has no em dash`);

// Yahoo's empty {} is "no value" (this crashed the DXYZ page on .toFixed).
assert.equal(raw({}), null);
assert.equal(raw({ raw: 3.5, fmt: '3.50' }), 3.5);
assert.equal(raw(7), 7);
assert.equal(raw(undefined), null);

const inv = (o) => `<invstOrSec>
        <name>${o.name}</name><lei>N/A</lei><title>${o.title || o.name}</title><cusip>${o.cusip || 'N/A'}</cusip>
        <identifiers>${o.ticker ? `<isin value="US0000000000"/><ticker value="${o.ticker}"/>` : '<other otherDesc="USER DEFINED" value="DES:x"/>'}</identifiers>
        <balance>${o.bal || 100}</balance><units>NS</units><curCd>USD</curCd><valUSD>${o.val}</valUSD><pctVal>${o.pct}</pctVal>
        <payoffProfile>${o.short ? 'Short' : 'Long'}</payoffProfile>
        ${o.cond ? `<assetConditional assetCat="OTHER" desc="${o.cond}"/>` : `<assetCat>${o.cat || 'EC'}</assetCat>`}
        <issuerCat>CORP</issuerCat><invCountry>${o.country || 'US'}</invCountry><isRestrictedSec>${o.restricted ? 'Y' : 'N'}</isRestrictedSec>
      </invstOrSec>`;
const doc = (series, items) => `<?xml version="1.0" encoding="UTF-8"?><edgarSubmission xmlns="http://www.sec.gov/edgar/nport"><formData>
    <genInfo><regName>${series} Trust</regName><seriesName>${series}</seriesName><seriesId>S000090210</seriesId><repPdEnd>2026-12-31</repPdEnd><repPdDate>2026-09-30</repPdDate></genInfo>
    <fundInfo><totAssets>1839121226.07</totAssets><netAssets>1826366694.000000000000</netAssets></fundInfo>
    <invstOrSecs>${items.map(inv).join('\n')}</invstOrSecs></formData></edgarSubmission>`;

const dxyz = doc('Destiny Tech100 Inc.', [
  { name: 'AlpacaDB, Inc.', val: '1999998.66', pct: '0.1095069608', restricted: true },
  { name: 'Magnitude ANC III, LLC (economic exposure to Anthropic PBC Series B Preferred Shares)', val: '382870000', pct: '20.964005201', cond: 'Special Purpose Vehicle', restricted: true },
  { name: 'First American Treasury Obligations, Class X, 3.78%', ticker: 'FXFXX', val: '529650000', pct: '28.9999095319', cat: 'STIV' },
  { name: 'Astranis Space Technologies Corp. - Series E Preferred Stock', val: '2499998', pct: '0.1368836832', cat: 'EP', restricted: true },
  { name: 'Chime Financial, Inc.', ticker: 'CHYM', cusip: '16935C109', val: '1619312.4', pct: '0.0886630492' },
  { name: 'Revolut Group Holdings Ltd.', val: '17236000', pct: '0.9437310731', restricted: true, country: 'GB' },
]);
const p = parseNport(dxyz);
assert.equal(p.fund, 'Destiny Tech100 Inc.');
assert.equal(p.asOf, '2026-09-30');
assert.equal(p.netAssets, 1826366694);
assert.equal(p.count, 6);
assert.equal(p.holdings[0].name, 'First American Treasury Obligations, Class X, 3.78%', 'largest first');
assert.equal(p.holdings[0].kind, 'Cash');
assert.equal(p.holdings[1].kind, 'Special Purpose Vehicle', 'assetConditional desc is used');
assert.ok(Math.abs(p.holdings[1].pct - 0.20964005201) < 1e-12, 'percent becomes a fraction like Yahoo');
assert.equal(p.holdings[1].restricted, true);
assert.equal(p.holdings.find((h) => h.name.startsWith('Astranis')).kind, 'Preferred');
assert.equal(p.holdings.find((h) => h.name.startsWith('Chime')).ticker, 'CHYM');
assert.equal(p.holdings.find((h) => h.name.startsWith('Chime')).cusip, '16935C109');
assert.equal(p.holdings.find((h) => h.name.startsWith('AlpacaDB')).cusip, null, 'N/A is null');
assert.equal(parseNport(dxyz, 2).holdings.length, 2, 'capped rows');
assert.equal(parseNport(dxyz, 2).count, 6, 'count is the full number');
assert.equal(parseNport('<edgarSubmission></edgarSubmission>').count, 0);

// EDGAR browse Atom: only N-PORT entries, newest first, filer CIK.
const atom = (cik, entries) => `<?xml version="1.0" encoding="ISO-8859-1" ?><feed xmlns="http://www.w3.org/2005/Atom"><company-info><cik>${cik}</cik><conformed-name>X</conformed-name></company-info>
${entries.map(([form, acc, filed]) => `<entry><category label="form type" scheme="https://www.sec.gov/" term="${form}"/><content type="text/xml"><accession-number>${acc}</accession-number><filing-date>${filed}</filing-date><filing-type>${form}</filing-type></content></entry>`).join('\n')}</feed>`;
const a1 = parseNportAtom(atom('0001924868', [['NPORT-P', '0000894189-26-012332', '2026-04-21'], ['NPORT-P', '0002000324-26-005820', '2026-10-26'], ['N-CSR', '0000000000-26-000001', '2026-11-01']]));
assert.equal(a1.cik, 1924868);
assert.deepEqual(a1.filings.map((f) => f.acc), ['0002000324-26-005820', '0000894189-26-012332']);
assert.deepEqual(parseNportAtom('').filings, []);

assert.equal(normName('Advanced Micro Devices Inc'), normName('ADVANCED MICRO DEVICES INC'));
assert.equal(normName('AES Corp/The'), normName('AES CORP'));
assert.equal(normName('Vistra Corp.'), 'vistra');

// End to end with a stand-in SEC and KV.
const kv = new Map();
const env = {
  SEC_USER_AGENT: 'test test@example.com',
  CACHE: { get: async (k, t) => (kv.has(k) ? (t === 'json' ? JSON.parse(kv.get(k)) : kv.get(k)) : null), put: async (k, v) => kv.set(k, v) },
};
kv.set('tickers:list:v1', ['AMD\tADVANCED MICRO DEVICES INC', 'AES\tAES CORP', 'VST\tVistra Corp.', 'CHYM\tChime Financial, Inc.', 'BRK-B\tBERKSHIRE HATHAWAY INC', 'BRK-A\tBERKSHIRE HATHAWAY INC'].join('\n'));
const aipo = doc('Defiance AI & Power Infrastructure ETF', [
  { name: 'Advanced Micro Devices Inc', ticker: 'AMD', val: '21800455.36', pct: '2.4162375287516986' },
  { name: 'AES Corp/The', val: '4257339.46', pct: '0.4718591059690366' },
  { name: 'Vistra Corp', val: '30000000', pct: '3.3' },
  { name: 'Some Private Co', val: '10', pct: '0.001', restricted: true },
  { name: 'US Treasury Bill', title: 'United States Treasury Bill 0% 2026-12-31', val: '5000', pct: '0.4', cat: 'DBT' },
]);
const calls = [];
globalThis.fetch = async (url) => {
  const u = String(url);
  calls.push(u);
  const ok = (body, type = 'text/xml') => new Response(body, { status: 200, headers: { 'content-type': type } });
  if (u.endsWith('company_tickers_mf.json')) return ok(JSON.stringify({ fields: ['cik', 'seriesId', 'classId', 'symbol'], data: [[1924868, 'S000090210', 'C000257147', 'AIPO'], [36405, 'S000002848', 'C000007808', 'VTI']] }), 'application/json');
  if (u.includes('CIK=S000090210')) return ok(atom('0001924868', [['NPORT-P', '0002000324-26-005820', '2026-10-26']]));
  if (u.includes('/1924868/000200032426005820/primary_doc.xml')) return ok(aipo);
  if (u.includes('CIK=DXYZ')) return ok(atom('0001843974', [['NPORT-P', '0000894189-26-030445', '2026-11-16']]));
  if (u.includes('/1843974/000089418926030445/primary_doc.xml')) return ok(dxyz);
  if (u.includes('CIK=AAPL')) return ok(atom('0000320193', [['4', '0000320193-26-000001', '2026-12-01']]));
  if (u.includes('CIK=S000002848')) return ok(atom('0000036405', [['NPORT-P', '0000036405-26-000009', '2026-11-20']]));
  if (u.includes('/36405/000003640526000009/primary_doc.xml')) return new Response('x', { status: 200, headers: { 'content-length': String(25e6) } });
  return new Response('nope', { status: 404 });
};

const r1 = await fundHoldings(env, 'AIPO');
assert.equal(r1.source, 'SEC Form N-PORT');
assert.equal(r1.fund, 'Defiance AI & Power Infrastructure ETF');
assert.equal(r1.count, 5);
assert.equal(r1.asOf, '2026-09-30');
assert.equal(r1.filed, '2026-10-26');
assert.ok(r1.url.endsWith('/1924868/000200032426005820/0002000324-26-005820-index.htm'));
const sym = Object.fromEntries(r1.holdings.map((h) => [h.name, h.symbol]));
assert.equal(sym['Advanced Micro Devices Inc'], 'AMD', 'ticker from the filing');
assert.equal(sym['AES Corp/The'], 'AES', 'ticker matched by name');
assert.equal(sym['Vistra Corp'], 'VST');
assert.equal(sym['Some Private Co'], null);
assert.equal(sym['US Treasury Bill'], null, 'bonds never get a name match');
assert.equal(r1.holdings.find((h) => h.kind === 'Bond').title, 'United States Treasury Bill 0% 2026-12-31');
assert.ok(!('cusip' in r1.holdings[0]), 'internal ids are dropped');
assert.ok(calls.some((u) => u.includes('CIK=S000090210')), 'series id, not the trust, is looked up');

const n = calls.length;
await fundHoldings(env, 'AIPO');
assert.equal(calls.length, n, 'second call is served from cache');

// A closed end fund with no fund ticker row falls back to its own ticker.
const r2 = await fundHoldings(env, 'DXYZ');
assert.equal(r2.fund, 'Destiny Tech100 Inc.');
assert.equal(r2.count, 6);
assert.equal(r2.holdings[1].name.includes('Anthropic'), true);
assert.equal(r2.holdings.find((h) => h.name.startsWith('Chime')).symbol, 'CHYM');

// A stock: a miss, cached so the next look costs no SEC call.
const r3 = await fundHoldings(env, 'AAPL');
assert.equal(r3.none, true);
const m = calls.length;
assert.equal((await fundHoldings(env, 'AAPL')).none, true);
assert.equal(calls.length, m, 'miss is cached');

// Too big to parse: a clean miss, not a crash.
const r4 = await fundHoldings(env, 'VTI');
assert.equal(r4.none, true);
assert.ok(/too large/.test(r4.reason));

console.log('fundholdings ok');

// Insider buying rule: plan purchases (TSMC's ESPP), same-price batches and
// mismatched tickers. Run: node test/insiders.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseForm4, isRealPurchase, resolveTicker, dropPlanBatches, recentInsiderBuys } from '../src/sources/sec.js';
import { aggregatePurchases } from '../src/sources/openinsider.js';

const d = (n) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);

// A TSMC-style ESPP filing: code P, a real price, footnoted as bought by the
// plan administrator, held "By ESPP Trust".
const espp = (txNote, natureNote) => `<ownershipDocument><aff10b5One>0</aff10b5One>
<issuer><issuerCik>0001046179</issuerCik><issuerName>TAIWAN SEMICONDUCTOR MANUFACTURING CO LTD</issuerName><issuerTradingSymbol>TSM</issuerTradingSymbol></issuer>
<reportingOwner><reportingOwnerId><rptOwnerCik>0002113717</rptOwnerCik><rptOwnerName>Wei Che-Chia</rptOwnerName></reportingOwnerId><reportingOwnerRelationship><isDirector>1</isDirector><isOfficer>1</isOfficer><officerTitle>Chairman and CEO</officerTitle></reportingOwnerRelationship></reportingOwner>
<nonDerivativeTable><nonDerivativeTransaction><securityTitle><value>Common Shares</value></securityTitle><transactionDate><value>${d(5)}</value></transactionDate>
<transactionCoding><transactionFormType>4</transactionFormType><transactionCode>P</transactionCode>${txNote ? '<footnoteId id="F1"/>' : ''}</transactionCoding>
<transactionAmounts><transactionShares><value>155</value></transactionShares><transactionPricePerShare><value>70.50</value><footnoteId id="F2"/></transactionPricePerShare><transactionAcquiredDisposedCode><value>A</value></transactionAcquiredDisposedCode></transactionAmounts>
<postTransactionAmounts><sharesOwnedFollowingTransaction><value>18435</value></sharesOwnedFollowingTransaction></postTransactionAmounts>
<ownershipNature><directOrIndirectOwnership><value>I</value></directOrIndirectOwnership><natureOfOwnership><value>By ESPP Trust</value>${natureNote ? '<footnoteId id="F3"/>' : ''}</natureOfOwnership></ownershipNature></nonDerivativeTransaction></nonDerivativeTable>
<footnotes><footnote id="F1">Common Shares purchased by the administrator of the issuer's Employee Stock Purchase Plan ("ESPP") on behalf of the filer pursuant to terms predetermined by the issuer.</footnote>
<footnote id="F2">The price was translated from the average purchase price of NT$2,309.9996 in New Taiwan dollars, at the rate of NT$32.768 to US$1.</footnote>
<footnote id="F3">Common Shares purchased and held under the issuer's Employee Stock Purchase Plan ("ESPP").</footnote></footnotes></ownershipDocument>`;

assert.equal(isRealPurchase(parseForm4(espp(true, true)).transactions[0]), false, 'ESPP footnote on the trade excludes it');
assert.equal(isRealPurchase(parseForm4(espp(false, true)).transactions[0]), false, 'held "By ESPP Trust" excludes it');
assert.equal(isRealPurchase(parseForm4(espp(false, false)).transactions[0]), false, 'ESPP named in the nature of ownership alone excludes it');
const direct = espp(false, false).replace('<value>I</value>', '<value>D</value>').replace('<natureOfOwnership><value>By ESPP Trust</value></natureOfOwnership>', '');
assert.equal(isRealPurchase(parseForm4(direct).transactions[0]), true, 'the same buy held directly with no plan note still counts');

// Ticker resolution against the issuer CIK's listed tickers.
assert.equal(resolveTicker('HRNG', ['HNRG']), 'HNRG', 'typo resolves to the listed ticker');
assert.equal(resolveTicker('NYSE:FLG', ['FLG', 'FLG-PA']), 'FLG', 'exchange prefix');
assert.equal(resolveTicker('BRK.B', ['BRK-B', 'BRK-A']), 'BRK-B', 'share class');
assert.equal(resolveTicker('PPTINC', ['SQFT', 'SQFTP', 'SQFTW']), 'SQFT');
assert.equal(resolveTicker('LBTYK', ['LBTYA', 'LBTYB', 'LBTYK']), 'LBTYK', 'a valid class is kept');
assert.equal(resolveTicker('NONE', []), null, 'unlisted issuer is dropped');
assert.equal(resolveTicker('N/A', null), null);

// Same-day, same-price batches.
const batch = Array.from({ length: 6 }, (_, i) => ({ ticker: 'TSM', owner: `Exec ${i}`, code: 'P', date: d(5), price: 70.5, value: 3500 }));
const real = [
  { ticker: 'ACME', owner: 'A', code: 'P', date: d(3), price: 10.1, value: 1e5 },
  { ticker: 'ACME', owner: 'B', code: 'P', date: d(3), price: 10.25, value: 2e5 },
];
assert.equal(dropPlanBatches([...batch, ...real], (r) => r.ticker).length, 2);
const agg = aggregatePurchases([...batch, { ticker: 'TSM', owner: 'Burns', title: 'Director', code: 'P', date: d(2), price: 363.665, value: 500039 }, ...real]);
assert.deepEqual(agg.map((g) => [g.ticker, g.buyers]), [['ACME', 2], ['TSM', 1]], 'the TSM batch no longer counts as 7 insiders');

// The D1 aggregation, run on SQLite with the real schema.
let sqlite = null;
try {
  sqlite = await import('node:sqlite');
} catch {}
if (sqlite) {
  const db = new sqlite.DatabaseSync(':memory:');
  db.exec(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'));
  const stmt = (sql) => {
    let args = [];
    const o = { bind: (...a) => ((args = a), o), all: async () => ({ results: db.prepare(sql).all(...args) }) };
    return o;
  };
  const env = { DB: { prepare: stmt } };
  for (const [t, cik] of [['TSM', '0001046179'], ['HNRG', '0000788965'], ['ACME', '0000000001']]) db.prepare('INSERT INTO tickers VALUES (?,?,?)').run(t, cik, t);
  const ins = db.prepare('INSERT INTO insider_tx (accession, ticker, issuer, issuer_cik, owner, owner_cik, title, code, tx_date, filed_date, shares, price, value) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)');
  for (let i = 0; i < 30; i++) ins.run(`a${i}`, 'TSM', 'TSMC', '0001046179', `Exec ${i}`, `c${i}`, 'VP', 'P', d(5), d(4), 50, 70.5, 3525);
  ins.run('b1', 'TSM', 'TSMC', '0001046179', 'Burns', 'cb', 'Director', 'P', d(2), d(1), 1375, 363.665, 500039);
  ins.run('h1', 'HRNG', 'HALLADOR', '0000788965', 'H', 'ch', 'CEO', 'P', d(2), d(1), 100, 9, 900);
  ins.run('n1', 'NONE', 'Some Private Fund', '0009999999', 'F', 'cf', 'Director', 'P', d(2), d(1), 100, 10, 1000);
  ins.run('x1', 'ACME', 'Acme', '0000000001', 'A', 'ca', 'CEO', 'P', d(3), d(2), 100, 10.1, 1010);
  ins.run('x2', 'ACME', 'Acme', '0000000001', 'B', 'cb2', 'CFO', 'P', d(3), d(2), 100, 10.2, 1020);
  const rows = await recentInsiderBuys(env, 30, 25);
  const by = Object.fromEntries(rows.map((r) => [r.ticker, r]));
  assert.equal(by.TSM.buyers, 1, 'the 30-person ESPP batch is dropped, the director buy stays');
  assert.equal(Math.round(by.TSM.total_value), 500039);
  assert.ok(by.HNRG && !by.HRNG, 'typo ticker resolved by CIK');
  assert.equal(by.ACME.buyers, 2);
  assert.ok(!rows.some((r) => r.ticker === 'NONE'), 'unlisted issuers dropped');
}
console.log('insiders: all tests passed');

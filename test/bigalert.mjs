// Offline tests for the twice a day big options alert (src/bigalert.js) and
// its home page banner (public/bigalert.js). Run: node test/bigalert.mjs
import assert from 'node:assert/strict';
import { bestSide, alertPhase, cronAlertJobs, buildAlert, alertView, historyView, addToHistory, scanFar, composeAlert, runBigAlert, ALERT_KEY, FAR_KEY, HISTORY_KEY, SHOW_MS } from '../src/bigalert.js';
import { UNUSUAL_CRON } from '../src/index.js';

// The banner module imports '/unusual.js' (a browser path); load it with the
// import rewritten to the real file.
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const dir = mkdtempSync(join(tmpdir(), 'bigalert-'));
const src = readFileSync(new URL('../public/bigalert.js', import.meta.url), 'utf8').replace("from '/unusual.js'", `from '${new URL('../public/unusual.js', import.meta.url).href}'`);
writeFileSync(join(dir, 'bigalert.mjs'), src);
const { alertHtml, historyHtml, itemText, clusterText } = await import(join(dir, 'bigalert.mjs'));

// Wed 2026-12-16 (New York is UTC-5 in December).
const at = (hhmm) => Date.parse(`2026-12-16T${hhmm}:00Z`);
assert.equal(alertPhase(at('14:49')), null, '9:49 AM: nothing yet');
assert.deepEqual(alertPhase(at('14:51')), { phase: 'far', slot: '2026-12-16-am', label: '10:30 AM' }, '9:51 AM: months-out scan');
assert.equal(alertPhase(at('15:31')).phase, 'compose', '10:31 AM: check');
assert.equal(alertPhase(at('15:46')), null, '10:46 AM: done');
assert.equal(alertPhase(at('19:21')).phase, 'far', '2:21 PM');
assert.deepEqual(alertPhase(at('20:01')), { phase: 'compose', slot: '2026-12-16-pm', label: '3:00 PM' }, '3:01 PM');
assert.equal(alertPhase(Date.parse('2026-12-19T15:31:00Z')), null, 'Saturday');
assert.equal(alertPhase(Date.parse('2026-07-15T14:31:00Z')).phase, 'compose', 'daylight time: 10:31 AM is 14:31 UTC');

assert.deepEqual(cronAlertJobs(at('17:01')), ['unusual'], 'midday: regular scan');
assert.deepEqual(cronAlertJobs(at('14:51')), ['bigalert'], 'every other run in the window scans months out');
assert.deepEqual(cronAlertJobs(at('14:53')), ['unusual']);
assert.deepEqual(cronAlertJobs(at('15:31')), ['unusual', 'bigalert'], 'check after the regular scan');
// The cron must actually fire inside both windows (odd minutes, these UTC hours).
const hours = UNUSUAL_CRON.split(' ')[1].split('-').map(Number);
for (const h of [14, 15, 19, 20]) assert.ok(h >= hours[0] && h <= hours[1], `cron covers ${h}:00 UTC`);

const sec = (iso) => Date.parse(iso) / 1000;
const JAN = sec('2027-01-15T21:00:00Z');
const JUN = sec('2027-06-18T21:00:00Z');
const NOW = at('15:31');
const SLOT = '2026-12-16-am';
const h = (o) => ({ ticker: 'XYZ', type: 'C', strike: 110, exp: JAN, volume: 10000, oi: 1000, ratio: 10, price: 6, premium: 6e6, otmPct: 5, side: 'ask', ...o });

const near = {
  tickers: {
    XYZ: { day: '2026-12-16', hits: [h({}), h({ strike: 100, premium: 4e6, ratio: 20 })] }, // $6M at 10x: flagged
    ABC: { day: '2026-12-16', hits: [h({ ticker: 'ABC', premium: 9e6, ratio: 3 })] }, // big but only 3x OI
    OLD: { day: '2026-12-15', hits: [h({ ticker: 'OLD', premium: 50e6 })] }, // yesterday: ignored
    QQQ: { day: '2026-12-16', hits: [h({ ticker: 'QQQ', type: 'P', premium: 3e6, ratio: 4, side: 'ask' }), h({ ticker: 'QQQ', type: 'P', strike: 90, premium: 3.5e6, ratio: 4 })] },
  },
};
const far = { slot: SLOT, scanned: 40, hits: { QQQ: [{ ticker: 'QQQ', type: 'P', strike: 80, exp: JUN, dte: 184, volume: 5000, oi: 100, ratio: 50, price: 8, premium: 4e6, otmPct: 20, lean: 'down' }] } };
const a = buildAlert(near, far, SLOT, NOW);
assert.equal(a.found, true);
assert.deepEqual(a.items.map((i) => i.ticker), ['XYZ'], 'only the $5M+ contract at 5x+ open interest');
assert.equal(a.clusters.length, 1, 'QQQ: three put bets, $10.5M leaning down');
assert.equal(a.clusters[0].ticker, 'QQQ');
assert.equal(a.clusters[0].lean, 'down');
assert.equal(a.clusters[0].count, 3);
assert.equal(a.checked.near, 3);
assert.equal(a.checked.far, 40);
assert.equal(buildAlert(near, { ...far, slot: '2026-12-15-pm' }, SLOT, NOW).clusters.length, 0, 'an old months-out batch is not used');

const quiet = buildAlert({ tickers: { ABC: near.tickers.ABC } }, null, SLOT, NOW);
assert.equal(quiet.found, false);
assert.equal(alertView(quiet, NOW).alert, null, 'nothing found, no alert');
assert.equal(alertView(quiet, NOW).last.slot, SLOT, 'but the latest check is named');
assert.deepEqual(alertView(null, NOW), { alert: null, last: null });
assert.ok(alertView({ ...a, label: '10:30 AM' }, NOW).alert);
assert.equal(alertView(a, NOW + SHOW_MS + 1).alert, null, 'old alerts expire');

// Banner: empty when nothing, plain words when something.
assert.equal(alertHtml(null), '', 'nothing before the first answer');
assert.match(alertHtml({ alert: null, last: null }), /No big options alert\..*href="#\/options-alerts"/, 'quiet note links to past alerts');
assert.match(alertHtml({ alert: null, last: { label: '3:00 PM', day: '2026-12-16' } }), /No big options alert at the latest check \(3:00 PM Wednesday, Dec 16\)/);
const html = alertHtml(alertView({ ...a, label: '10:30 AM' }, NOW));
assert.match(html, /Big options alert/);
assert.match(html, /XYZ \$110 calls expiring Jan 15: 10,000 contracts, about \$6\.0M in premium, 10x the open interest/);
assert.match(html, /QQQ: about \$11M across 3 put contracts, betting on a drop/);
assert.match(html, /10:30 AM check/);
// Closed by default: only the biggest order is outside the hidden part.
const [shown, folded] = html.split('id="bigAlertMore"');
assert.match(shown, /XYZ \$110 calls/);
assert.ok(!/QQQ/.test(shown), 'the other orders are folded away');
assert.match(shown, /aria-expanded="false".*>Show \d+ more</);
assert.match(folded, /^ hidden>/);
assert.match(alertHtml(alertView({ ...a, label: '10:30 AM' }, NOW), true), /aria-expanded="true".*>Hide</);
assert.ok(!/\u2014/.test(html), 'no em dashes');
assert.match(itemText(h({ oi: 0 })), /no open interest before today/);
// Buy or sell, always labelled as an estimate.
assert.deepEqual(a.items[0].read.side, 'bought', 'last trade at the ask reads as a buy');
assert.equal(a.items[0].read.confidence, 'low');
assert.match(html, /10x the open interest, likely a buy \(low confidence\)/);
assert.match(html, /betting on a drop \(likely puts bought or calls sold\)/);
// Never unclear: fall back to the midpoint, then the base rate.
assert.deepEqual(bestSide({ type: 'C', bid: 1, ask: 1.2, last: 1.15, otmPct: 5 }).side, 'bought', 'above the midpoint');
assert.deepEqual(bestSide({ type: 'C', bid: 1, ask: 1.2, last: 1.05, otmPct: 5 }).side, 'sold', 'below the midpoint');
assert.equal(bestSide({ type: 'P', otmPct: 10, oi: 0, ratio: 900 }).side, 'bought', 'new out of the money positions');
assert.match(bestSide({ type: 'P', otmPct: 10, oi: 0, ratio: 900 }).why[0], /usually bought/);
assert.equal(bestSide({ type: 'C', otmPct: -5, oi: 10, ratio: 50 }).side, 'sold', 'in the money');
assert.equal(bestSide({ type: 'C', otmPct: -5, oi: 10, ratio: 50 }).confidence, 'low');
assert.equal(bestSide({ type: 'C', side: 'ask', otmPct: 5 }).why[0], 'last trade at or near the ask', 'the scan read comes first');
assert.match(itemText(h({ side: null, read: null, lean: 'up' })), /likely a buy \(low confidence\)/, 'old saved checks still get a call');
assert.equal(buildAlert({ tickers: { Q: { day: '2026-12-16', hits: [h({ ticker: 'Q', type: 'P', side: 'bid', read: null })] } } }, null, SLOT, NOW).items[0].lean, 'up', 'puts sold lean up');
assert.match(itemText(h({ read: { side: 'sold', confidence: 'high' } })), /, a sell \(high confidence\)/);
assert.equal(buildAlert({ tickers: { XYZ: { day: '2026-12-16', hits: [h({ side: 'ask', read: { side: 'sold', confidence: 'medium', why: ['iv fell'] } })] } } }, null, SLOT, NOW).items[0].read.side, 'sold', 'the scan\'s fuller read wins');
assert.match(clusterText({ ticker: 'T', premium: 2e7, count: 4, calls: 2, puts: 2, lean: 'up' }), /4 calls and puts, betting on a rise/);
// A cluster made mostly of the headline order is not repeated.
const solo = alertHtml({ alert: { label: '3:00 PM', day: '2026-12-16', items: [h({ premium: 9e6, lean: 'up' })], clusters: [{ ticker: 'XYZ', lean: 'up', premium: 10e6, count: 3, calls: 3, puts: 0 }], rules: {} } });
assert.ok(!/across 3 call contracts/.test(solo));

// Jobs against a fake D1 cache table and fake Yahoo.
function fakeEnv() {
  const rows = new Map();
  return {
    rows,
    DB: {
      prepare(sql) {
        return {
          bind(...args) {
            return {
              async first() {
                return rows.has(args[0]) ? { v: rows.get(args[0]) } : null;
              },
              async run() {
                rows.set(args[0], args[1]);
              },
              async all() {
                return { results: [] };
              },
            };
          },
        };
      },
    },
  };
}
const exps = [sec('2026-12-18T21:00:00Z'), sec('2027-02-19T21:00:00Z'), sec('2027-04-16T21:00:00Z'), JUN, sec('2027-09-17T21:00:00Z')];
let calls = 0;
const yahoo = async (url) => {
  calls++;
  const t = decodeURIComponent(url.match(/options\/([^?]+)/)[1]);
  const date = Number((url.match(/date=(\d+)/) || [])[1]) || exps[0];
  const big = t === 'BIG' && date === JUN;
  const body = {
    optionChain: {
      result: [
        {
          underlyingSymbol: t,
          expirationDates: exps,
          quote: { regularMarketPrice: 100 },
          options: [{ expirationDate: date, calls: big ? [{ strike: 120, bid: 9.9, ask: 10.1, lastPrice: 10.1, openInterest: 200, volume: 8000, impliedVolatility: 0.5 }] : [], puts: [] }],
        },
      ],
    },
  };
  return { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) };
};
const deps = { fetch: yahoo, getCrumb: async () => ({ crumb: 'c', cookie: 'k' }), sleep: async () => {}, now: at('14:51'), tickers: ['AAA', 'BIG', 'CCC', 'DDD', 'EEE', 'FFF', 'GGG', 'HHH'] };
const env = fakeEnv();
const r1 = await scanFar(env, SLOT, deps);
assert.equal(r1.scanned, 6, '6 tickers per run (4 fetches each, 26 max)');
assert.ok(r1.fetches <= 26);
const r2 = await runBigAlert(env, { ...deps, now: at('14:55') });
assert.equal(r2.cursor, 8);
const fs = JSON.parse(env.rows.get(FAR_KEY));
assert.equal(fs.done, true);
assert.equal(fs.hits.BIG[0].premium, 8e6);
assert.equal((await runBigAlert(env, { ...deps, now: at('14:59') })).skipped, 'all tickers scanned');

env.rows.set('unusual:v1', JSON.stringify(near));
const c = await runBigAlert(env, { now: NOW });
assert.equal(c.found, true);
assert.equal(c.items, 2, 'XYZ near dated plus BIG months out');
assert.equal((await composeAlert(env, SLOT, '10:30 AM', { now: NOW + 120e3 })).skipped, 'already checked');
const saved = JSON.parse(env.rows.get(ALERT_KEY));
assert.equal(saved.label, '10:30 AM');
assert.deepEqual(saved.items.map((i) => i.ticker), ['BIG', 'XYZ']);
// A quiet afternoon check clears the banner.
env.rows.set('unusual:v1', JSON.stringify({ tickers: {} }));
await runBigAlert(env, { now: at('20:01') });
assert.equal(alertView(JSON.parse(env.rows.get(ALERT_KEY)), at('20:05')).alert, null);
// Both checks are kept; the past alerts page lists only the one that found something.
const hist = JSON.parse(env.rows.get(HISTORY_KEY));
assert.deepEqual(hist.checks.map((c) => c.slot), ['2026-12-16-pm', SLOT], 'newest first');
const hv = historyView(hist);
assert.equal(hv.checks, 2);
assert.deepEqual(hv.alerts.map((c) => c.slot), [SLOT]);
assert.equal(hv.last.found, false);
assert.equal(addToHistory(hist, { ...hist.checks[0], found: true }).checks.length, 2, 'same slot replaced, not doubled');
assert.equal(addToHistory({ checks: Array.from({ length: 5 }, (_, i) => ({ slot: `s${i}`, at: i })) }, { slot: 'new', at: 99 }, 3).checks.length, 3, 'history is capped');
const page = historyHtml(hv);
assert.match(page, /Past big options alerts/);
assert.match(page, /Wed, Dec 16, 2026, 10:30 AM check/);
assert.match(page, /BIG \$120 calls/);
assert.match(page, /2 checks on record since .*, 1 with an alert\./);
assert.match(historyHtml(historyView(null)), /No big options alerts so far/);
assert.ok(!/\u2014/.test(page), 'no em dashes');
assert.ok(!/unclear/.test(page + html), 'always a best call');
assert.match(html, /Buy or sell: last trade at or near the ask/);

console.log('bigalert tests passed');

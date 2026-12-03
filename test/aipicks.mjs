// Offline test for the AI picks page: grouping by horizon, consensus, the
// insider query (Form 4 code P only) and the page HTML. Run: node test/aipicks.mjs
import assert from 'node:assert/strict';
import { groupPicks, consensus, allTickers, insiderBuys, MODELS, POST } from '../src/aipicks.js';
import { aiPicksHtml, insiderLine, pickCard, modelTable } from '../public/aipicks.js';

const models = [
  { id: 'chatgpt', name: 'ChatGPT', picks: [{ ticker: 'nvda', amount: 30000, horizon: 'medium', why: 'AI capex' }, { ticker: 'SPY', pct: 20, horizon: 'long', why: 'Core' }] },
  { id: 'claude', name: 'Claude', picks: [{ ticker: 'NVDA', amount: 20000, horizon: 'long', why: 'Moat' }, { ticker: 'TSLA', amount: 5000, horizon: 'near', why: 'Earnings' }] },
  { id: 'gemini', name: 'Gemini', picks: [{ ticker: 'NVDA', pct: 25, horizon: 'long', why: 'Data centers' }] },
  { id: 'grok', name: 'Grok', picks: [] },
];

const g = groupPicks(models, 100000);
assert.deepEqual(g.map((x) => x.id), ['near', 'medium', 'long']);
assert.deepEqual(g[0].picks.map((p) => p.ticker), ['TSLA']);
assert.deepEqual(g[1].picks.map((p) => p.ticker), []);
// NVDA: two of three AIs said long term, so it goes there; picked by 3.
const nvda = g[2].picks.find((p) => p.ticker === 'NVDA');
assert.equal(nvda.count, 3);
assert.equal(nvda.by[0].pct, 30);
assert.equal(g[2].picks[0].ticker, 'NVDA', 'most AIs first');
assert.deepEqual(consensus(g).map((p) => p.ticker), ['NVDA']);
assert.deepEqual(allTickers(models).sort(), ['NVDA', 'SPY', 'TSLA']);

// A tie goes to the longer horizon.
const tie = groupPicks([{ id: 'a', name: 'A', picks: [{ ticker: 'X', horizon: 'near' }] }, { id: 'b', name: 'B', picks: [{ ticker: 'X', horizon: 'long' }] }]);
assert.equal(tie[2].picks[0].ticker, 'X');

// Insider query filters on code P, a real price and value.
let sql = '', binds = [];
const env = { DB: { prepare: (q) => ((sql = q), { bind: (...b) => ((binds = b), { all: async () => ({ results: [{ ticker: 'NVDA', buys: 2, buyers: 1, value: 250000, plan_rows: 1, last: '2026-11-20' }] }) }) }) } };
const ins = await insiderBuys(env, ['NVDA', 'TSLA']);
assert.match(sql, /code = 'P'/);
assert.match(sql, /price > 0 AND value > 0/);
assert.equal(binds.length, 3);
assert.equal(ins.get('NVDA').buys, 2);
assert.equal(ins.get('NVDA').plan10b5, true);
assert.match(insiderLine(ins.get('NVDA'), 90), /10b5-1 plan/);
assert.match(insiderLine(null, 90), /No open market insider buys in 90 days/);

// Page HTML.
const d = { post: POST, groups: g.map((x) => ({ ...x, picks: x.picks.map((p) => ({ ...p, live: { price: 100, change1d: 1.2, ret1m: 5, spark: [1, 2, 3] }, insider: null })) })), consensus: ['NVDA'], models: models.map((m) => ({ ...m, picks: m.picks.map((p) => ({ ...p, ticker: p.ticker.toUpperCase(), pct: p.pct ?? p.amount / 1000 })) })), insiderDays: 90 };
const html = aiPicksHtml(d);
assert.match(html, /Where the AIs agree/);
assert.match(html, /Near term/);
assert.match(html, /\$30K \(30%\)/);
assert.match(html, /<b>Claude:<\/b> Moat/);
assert.match(pickCard(d.groups[2].picks[0], 90), /3 AIs/);
assert.match(modelTable(d.models[0]), /50% invested/);
assert.match(aiPicksHtml({ groups: [{ picks: [] }], models: [] }), /Picks coming soon/);
// Escapes text from the post.
assert.doesNotMatch(pickCard({ ticker: 'X', name: '<b>', by: [{ model: 'A', why: '<script>' }], count: 1, live: null }, 90), /<script>/);

// Every pick in the shipped data is well formed.
for (const m of MODELS) for (const p of m.picks) {
  assert.ok(/^[A-Z.\-]{1,10}$/.test(String(p.ticker).toUpperCase()), `${m.name} ticker ${p.ticker}`);
  assert.ok(['near', 'medium', 'long'].includes(p.horizon), `${m.name} ${p.ticker} horizon`);
  assert.ok(p.amount != null || p.pct != null, `${m.name} ${p.ticker} allocation`);
}
console.log('aipicks: ok');

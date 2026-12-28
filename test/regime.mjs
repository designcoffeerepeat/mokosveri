// Offline tests for the market regime board math (public/regime.js).
// Run: node test/regime.mjs
import assert from 'node:assert/strict';
import { verdictFor, overallVerdict, cleanCustom, addCustom, removeCustom, plainRead, gammaBS, contractsFrom, strikeTable, netAt, findFlip, regimeOf, sizeLevels, expectedMove, normalDay, moveRead, agreement, pairRatio, trendAt, expClose } from '../public/regime.js';

const now = Date.UTC(2026, 11, 7, 15, 0, 0); // Monday 10 AM New York
const exp = Date.UTC(2026, 11, 11) / 1000; // Friday
const c = (strike, oi, iv = 0.2, extra = {}) => ({ strike, oi, iv, vol: 0, bid: 1, ask: 1.2, last: 1.1, ...extra });

// Gamma: positive, largest at the money, zero for bad input
assert.ok(gammaBS(100, 100, 0.1, 0.2) > gammaBS(100, 110, 0.1, 0.2));
assert.equal(gammaBS(100, 100, 0, 0.2), 0);
assert.equal(expClose(exp), Date.UTC(2026, 11, 11, 21));

// Calls carry positive dealer gamma, puts negative
const calls = [c(100, 1000), c(101, 5000), c(102, 9000), c(103, 4000), c(104, 500)];
const puts = [c(96, 600), c(97, 4000), c(98, 8000), c(99, 3000), c(100, 1000)];
const chains = [{ expiration: exp, calls, puts }];
const cons = contractsFrom(chains, now);
assert.equal(cons.length, 10);
const rows = strikeTable(cons, 100);
const r102 = rows.find((r) => r.k === 102);
const r98 = rows.find((r) => r.k === 98);
assert.ok(r102.call > 0 && r102.net > 0);
assert.ok(r98.put < 0 && r98.net < 0);
// Expired chains are ignored, junk IV borrows the expiration median
assert.equal(contractsFrom([{ expiration: Date.UTC(2026, 11, 4) / 1000, calls, puts }], now).length, 0);
const junk = contractsFrom([{ expiration: exp, calls: [c(100, 10, 0.00001), c(101, 10, 0.3), c(102, 10, 0.3)], puts: [] }], now);
assert.equal(junk[0].iv, 0.3);

// Flip: between the put cluster and the call cluster, net positive above it
const flip = findFlip(cons, 100);
assert.ok(flip > 97 && flip < 101, `flip ${flip}`);
assert.ok(netAt(cons, 102) > 0 && netAt(cons, 97) < 0);
assert.equal(regimeOf(netAt(cons, 102), 102, flip), 'absorbing');
assert.equal(regimeOf(netAt(cons, 97), 97, flip), 'extending');
assert.equal(regimeOf(1, flip * 1.001, flip), 'flip');
assert.equal(findFlip(contractsFrom([{ expiration: exp, calls, puts: [] }], now), 100), null);

// Size levels: walls, clusters and the edge facing price
const lv = sizeLevels(strikeTable(cons, 100), 100);
assert.equal(lv.callWall, 102);
assert.equal(lv.putWall, 98);
const top = lv.nodes.find((n) => n.k === 102);
assert.ok(top.from <= 101 && top.to >= 102, JSON.stringify(top));
assert.equal(top.edge, top.from); // above price: the low edge faces price
const bot = lv.nodes.find((n) => n.k === 98);
assert.equal(bot.edge, bot.to); // below price: the high edge faces price
assert.equal(bot.side, 'below');

// Expected move from ATM IV, straddle from the nearest expiration
const em = expectedMove([{ expiration: exp, calls: [c(100, 1, 0.16, { bid: 2, ask: 2.2 })], puts: [c(100, 1, 0.16, { bid: 1.8, ask: 2 })] }], 100, now);
assert.ok(Math.abs(em.move - 100 * 0.16 / Math.sqrt(252)) < 1e-9);
assert.ok(Math.abs(em.straddle.price - 4) < 1e-9);

// Normal day: 20 day realized volatility
const bars = Array.from({ length: 30 }, (_, i) => ({ c: 100 * (i % 2 ? 1.01 : 1), h: 101.5, l: 99.5 }));
const nd = normalDay(bars);
assert.ok(nd.sd > 0.009 && nd.sd < 0.011, `sd ${nd.sd}`);
assert.ok(nd.rangePct > 1.9 && nd.rangePct < 2.1);
assert.equal(normalDay(bars.slice(0, 10)), null);
assert.match(moveRead(1.4), /bigger/);
assert.match(moveRead(0.6), /quieter/);
assert.match(moveRead(1), /normal/);

// Index agreement: two of three, else stand aside
assert.deepEqual(agreement(['absorbing', 'absorbing', 'extending']), { state: 'absorbing', count: 2, of: 3 });
assert.equal(agreement(['extending', 'extending', 'extending']).count, 3);
assert.equal(agreement(['absorbing', 'extending', 'flip']).state, 'disagree');
assert.equal(agreement(['absorbing', 'extending']).state, 'disagree');
assert.equal(agreement(['extending', 'extending']).state, 'extending');
assert.equal(agreement(['absorbing']).state, 'unknown');
assert.equal(agreement(['flip', 'flip', 'absorbing']).state, 'flip');

// Futures ratio at a shared bar, else last prices
const pr = pairRatio([{ t: 600, c: 6100 }, { t: 900, c: 6120 }, { t: 1200, c: 6130 }], [{ t: 600, c: 6000 }, { t: 900, c: 6010 }]);
assert.ok(pr.matched && Math.abs(pr.ratio - 6120 / 6010) < 1e-12);
const pr2 = pairRatio([{ t: 99999, c: 21000 }], [{ t: 600, c: 500 }]);
assert.ok(!pr2.matched && pr2.ratio === 42);

// Building and draining through the session
const t0 = now;
const snaps = (vals) => vals.map((v, i) => ({ t: t0 + i * 5 * 60e3, d: { SPX: { s: 6000, n: { 6050: v } } } }));
assert.equal(trendAt(snaps([100]), 'SPX', 6050, t0).state, 'tracking');
assert.equal(trendAt(snaps([100, 110]), 'SPX', 6050, t0).state, 'tracking'); // under 15 minutes
assert.equal(trendAt(snaps([100, 105, 110, 120, 130]), 'SPX', 6050).state, 'building');
assert.equal(trendAt(snaps([-100, -90, -80, -70]), 'SPX', 6050).state, 'draining');
assert.equal(trendAt(snaps([100, 101, 99, 102]), 'SPX', 6050).state, 'steady');
assert.equal(trendAt(snaps([100, 50, -20, -40]), 'SPX', 6050).state, 'flipped');
// Compares against about 45 minutes ago, not the session start
const long = snaps([100, 300, 300, 300, 300, 300, 300, 300, 300, 300, 300, 290, 280, 260, 250]);
assert.equal(trendAt(long, 'SPX', 6050).state, 'draining');

// Plain English read
const node = (k, net, spot) => ({ k, net, from: k, to: k, edge: k, inside: false, side: k > spot ? 'above' : 'below' });
const spx = { id: 'SPX', spot: 6000, regime: 'absorbing', ratio: 1.4, em: { move: 50 }, levels: { nodes: [node(6100, 9e9, 6000), node(5950, -2e9, 6000)] } };
const qqq = { id: 'QQQ', spot: 500, regime: 'absorbing', ratio: 1.3, em: { move: 5 }, levels: { nodes: [node(490, -5e9, 500), node(505, 1e9, 500)] } };
const ratios = { SPX: { ratio: 1.01, fut: 'ES' }, QQQ: { ratio: 42, fut: 'NQ' } };
let pr3 = plainRead({ state: 'absorbing', count: 2, of: 3 }, [spx, qqq, { id: 'SPY', error: 'x' }], ratios);
assert.equal(pr3.tone, 'up');
assert.equal(pr3.plays.length, 2);
assert.match(pr3.plays[0], /^SPX: the pull is up toward the biggest size at SPX 6,100 \(ES 6,161\)/);
assert.match(pr3.plays[0], /pullback into the edge of the level at SPX 5,950 \(ES 6,010\)/);
assert.match(pr3.plays[1], /^QQQ: the pull is down toward/);
assert.match(pr3.plays[1], /bounce into/);
assert.match(pr3.points.join(' '), /bigger day/);
pr3 = plainRead({ state: 'extending', count: 2, of: 3 }, [{ ...spx, regime: 'extending' }], ratios);
assert.match(pr3.plays[0], /true end of range/);
assert.match(pr3.plays[0], /Never chase the breakout/);
assert.equal(plainRead({ state: 'disagree' }, [spx, qqq], ratios).plays[0].startsWith('Wait.'), true);
assert.match(plainRead({ state: 'flip', count: 2, of: 3 }, [spx], ratios).headline, /sit this one out/);
for (const t of [JSON.stringify(pr3)]) assert.ok(!t.includes('\u2014') && !t.includes('—'));

// Your own tickers
assert.equal(cleanCustom(' nvda '), 'NVDA');
assert.equal(cleanCustom('$brk.b'), 'BRK.B');
assert.equal(cleanCustom('SPY'), null); // already on the board
assert.equal(cleanCustom('bad ticker!'), null);
assert.equal(addCustom('tsla'), true);
assert.equal(addCustom('TSLA'), false); // duplicate
assert.equal(addCustom('AAPL'), true);
assert.equal(addCustom('AMD'), true);
assert.equal(addCustom('IWM'), false); // cap of 3
removeCustom('AMD');
assert.equal(addCustom('IWM'), true);
const tsla = { id: 'TSLA', ix: { custom: true }, spot: 400, regime: 'extending', em: { move: 12 }, levels: { nodes: [node(380, -4e8, 400), node(410, 1e8, 400)] } };
const mixed = plainRead({ state: 'absorbing', count: 2, of: 2 }, [spx, qqq, tsla], ratios);
assert.equal(mixed.plays.length, 2); // custom never joins the index plays
assert.equal(mixed.own.length, 1);
assert.match(mixed.own[0], /^TSLA \(its own read: trending \(extending\)\): the pull is down toward the biggest size at TSLA 380/);
assert.match(mixed.own[0], /true end of range/);
// Shown even when the indices say stand aside
assert.equal(plainRead({ state: 'disagree' }, [spx, qqq, tsla], ratios).own.length, 1);
assert.match(plainRead({ state: 'disagree' }, [{ ...tsla, regime: 'flip', flip: 401 }], ratios).own[0], /Sit it out/);

// Most likely action: calls, puts or nothing
const acts = (r) => Object.fromEntries(r.actions.map((a) => [a.label, a]));
let A = acts(plainRead({ state: 'absorbing', count: 2, of: 3 }, [spx, qqq], ratios));
assert.equal(A.SPX.act, 'calls'); // biggest size above price
assert.equal(A.QQQ.act, 'puts'); // biggest size below price
assert.match(A.SPX.when, /^Not yet\. Wait for a pullback into SPX 5,950 \(ES 6,010\)/);
assert.ok(!A.SPX.weak);
A = acts(plainRead({ state: 'absorbing', count: 2, of: 3 }, [{ ...spx, spot: 5950.5 }], ratios));
assert.match(A.SPX.when, /at the entry edge/);
A = acts(plainRead({ state: 'extending', count: 2, of: 3 }, [spx, qqq], ratios));
assert.equal(A.SPX.act, 'calls');
assert.ok(A.SPX.weak); // SPX itself reads absorbing
assert.match(A.SPX.when, /Never the breakout/);
A = acts(plainRead({ state: 'disagree' }, [spx, qqq, tsla], ratios));
assert.equal(A.SPX.act, 'none');
assert.equal(A.QQQ.act, 'none');
assert.equal(A.TSLA.act, 'puts'); // own ticker reads on its own
A = acts(plainRead({ state: 'absorbing', count: 2, of: 3 }, [{ ...spx, levels: { nodes: [{ ...node(6000, 9e9, 6000), inside: true }] } }], ratios));
assert.equal(A.SPX.act, 'none');
// SPY leads when it is there, on its own levels; your tickers are never main rows
const spyB = { id: 'SPY', spot: 600, regime: 'absorbing', em: { move: 5 }, levels: { nodes: [node(606, 9e9, 600)] } };
const tslaC = { ...tsla, ix: { custom: true } };
const both = plainRead({ state: 'absorbing', count: 2, of: 3 }, [spyB, spx, qqq, tslaC], { SPY: { ratio: 10.1, fut: 'ES' } });
assert.deepEqual(both.actions.filter((a) => a.main).map((a) => a.label), ['SPY', 'QQQ']);
assert.equal(both.actions.find((a) => a.label === 'TSLA').main, false);
assert.equal(both.actions[0].target, 'SPY 606 (ES 6,121)');

// Traffic lights
assert.deepEqual([verdictFor({ act: 'none', when: 'x' }).color, verdictFor({ act: 'none', when: 'x' }).title], ['yellow', 'Sit out']);
assert.equal(verdictFor({ act: 'calls', ready: true, when: '' }).title, 'Calls now');
assert.equal(verdictFor({ act: 'calls', ready: true, when: '' }).solid, true);
const w = verdictFor({ act: 'puts', ready: false, entry: 'ES 6,010', when: 'Not yet.' });
assert.deepEqual([w.color, w.solid, w.title], ['red', false, 'Puts, but wait']);
assert.equal(w.sub, 'Not yet.');
assert.equal(verdictFor({ act: 'calls', weak: true, when: '' }).color, 'yellow');
const ov = (acts, r) => overallVerdict(acts.map(([label, act, ready]) => ({ label, act, ready, when: '', main: label !== 'TSLA' })), r);
assert.equal(ov([['SPY', 'none'], ['QQQ', 'none']]).color, 'yellow');
assert.match(ov([['SPY', 'calls'], ['QQQ', 'puts']]).sub, /^Mixed/);
assert.deepEqual([ov([['SPY', 'calls', true], ['QQQ', 'calls']]).title, ov([['SPY', 'calls', true], ['QQQ', 'calls']]).solid], ['Calls now on SPY', true]);
assert.deepEqual([ov([['SPY', 'puts'], ['QQQ', 'none']]).color, ov([['SPY', 'puts'], ['QQQ', 'none']]).solid], ['red', false]);
assert.match(ov([['SPY', 'puts'], ['QQQ', 'puts']], 'extending').sub, /twice as much/);
const ent = overallVerdict([{ label: 'SPY', act: 'calls', entry: 'SPY 735 (ES 7,435)', when: '', main: true }, { label: 'QQQ', act: 'calls', entry: 'about QQQ 670', when: '', main: true }]);
assert.match(ent.sub, /wait for: SPY 735 \(ES 7,435\); QQQ: about QQQ 670\./);
assert.equal(ov([['TSLA', 'calls', true]]).color, 'yellow'); // own tickers never drive the headline

console.log('regime: all tests passed');

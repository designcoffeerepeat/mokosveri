// Paper trading simulator: loads accounts, catches them up with the market and
// answers /api/sim. The rules live in engine.js; the analysis behind the lights
// runs in the page (public/tradecheck.js) from the site's own endpoints, so a
// check costs the Worker nothing new here.
//
// Nothing needs a frequent job. A waiting order is matched against the 5 minute
// bars since it was placed, so it fills at the right price and time whenever
// somebody next looks. One run after the close (runSim) does that for everyone,
// saves the day's values and scores the lights whose date has come.
import { json, settle, cleanTicker, fetchWithTimeout, cached, BROWSER_UA, yahooSymbol, pool } from '../util.js';
import { currentUser, readJson, rateLimit } from '../auth.js';
import { chart, fetchChart, getCrumb } from '../sources/yahoo.js';
import { liveQuotes, refreshSeconds, marketLabel } from '../sources/live.js';
import { optionChain } from '../sources/options.js';
import { ACTIONS, GTC_DAYS, cleanTrade, tradable, itemKey, itemLabel, tradeText, contractIn, markOf, expDay, ok } from '../../public/simcommon.js';
import { newState, copy, valueOf, worth, reserved, available, review, fillFromBars, fillFromQuote, applyFill, drop, corporate, expire, sharesFor } from './engine.js';
import { sessionAt, lastClosed, closeOf, openOf, nyDay } from './clock.js';

const DAY = 864e5;
export const START_CASH = 100000;
export const MAX_SIM_WATCH = 40;
const TIMES = ['short', 'mid', 'long'];
const MAX_CHARTS = 12; // per request; the rest catch up on the next one
const r2 = (v) => (ok(v) ? Math.round(v * 100) / 100 : null);
const r4 = (v) => (ok(v) ? Math.round(v * 1e4) / 1e4 : null);

// ---------- prices ----------
// One quote with bid, ask, sizes and the day's range for the ticket.
export async function ticketQuote(env, ticker) {
  const full = await settle(
    cached(env, `simq:v1:${ticker}`, 15, async () => {
      for (let attempt = 0; attempt < 2; attempt++) {
        const { crumb, cookie } = await getCrumb(env, attempt > 0);
        const r = await fetchWithTimeout(`https://query2.finance.yahoo.com/v7/finance/quote?symbols=${encodeURIComponent(yahooSymbol(ticker))}&crumb=${encodeURIComponent(crumb)}`, { headers: { 'User-Agent': BROWSER_UA, Accept: 'application/json', Cookie: cookie } }, 6000);
        if (r.status === 401 || r.status === 403) continue;
        if (!r.ok) throw new Error(`Yahoo quote HTTP ${r.status}`);
        const q = (((await r.json()).quoteResponse || {}).result || [])[0];
        if (!q || !(q.regularMarketPrice > 0)) throw new Error('No quote');
        return {
          ticker, name: q.longName || q.shortName || ticker, type: q.quoteType || null, exchange: q.fullExchangeName || null,
          last: q.regularMarketPrice, change: q.regularMarketChange ?? null, changePct: q.regularMarketChangePercent ?? null,
          bid: q.bid > 0 ? q.bid : null, ask: q.ask > 0 ? q.ask : null, bidSize: q.bidSize ?? null, askSize: q.askSize ?? null,
          volume: q.regularMarketVolume ?? null, low: q.regularMarketDayLow ?? null, high: q.regularMarketDayHigh ?? null,
          time: q.regularMarketTime ? q.regularMarketTime * 1000 : null, state: q.marketState || null,
        };
      }
      throw new Error('Yahoo quote unauthorized');
    }),
  );
  if (full.ok) return full.value;
  const q = (await liveQuotes(env, [ticker])).get(ticker);
  if (!q) return null;
  return { ticker, name: q.name || ticker, type: null, exchange: null, last: q.price, change: q.change, changePct: q.change1d, bid: null, ask: null, bidSize: null, askSize: null, volume: null, low: null, high: null, time: q.time, state: q.marketState };
}

// Yahoo's symbol for one contract: AAPL270122C00350000.
export const occ = (t) => `${t.ticker.replace(/[^A-Z0-9]/g, '')}${expDay(t.exp).slice(2).replace(/-/g, '')}${t.type}${String(Math.round(t.strike * 1000)).padStart(8, '0')}`;

// Chains for a list of contracts, one request per ticker and expiration.
// While the market is open, a chain without bids and asks is looked at again
// after a minute: orders may be waiting for them.
const again = () => (sessionAt(Date.now()).on ? { blankMs: 55e3 } : {});
async function chainsFor(env, items) {
  const keys = [...new Set(items.filter((t) => t.kind === 'option').map((t) => `${t.ticker}|${t.exp}`))].slice(0, 20);
  const got = await pool(keys, 5, (k) => optionChain(env, k.split('|')[0], k.split('|')[1], again()));
  return new Map(keys.map((k, i) => [k, got[i] && got[i].chain && String(got[i].expiration) === k.split('|')[1] ? got[i] : null]));
}
// No price to fill at yet: nobody quoted on the side this order needs.
const noQuote = (o, ch) => {
  if (o.kind !== 'option') return false;
  const c = contractIn(ch, o);
  return !c || !((ACTIONS[o.action].side > 0 ? c.ask : c.bid) > 0);
};
const chainOf = (chains, t) => chains.get(`${t.ticker}|${t.exp}`) || null;
function priceOf(t, quotes, chains) {
  const q = quotes.get(t.ticker);
  if (t.kind === 'stock') return q ? q.price : null;
  const ch = chainOf(chains, t);
  return ch ? markOf(contractIn(ch, t), t.type, q ? q.price : ch.price) : null;
}

// ---------- the account ----------
const openAccount = (env, uid) => env.DB.prepare('SELECT * FROM sim_accounts WHERE user_id = ? AND closed_at IS NULL').bind(uid).first();
async function ensureAccount(env, uid, cash = START_CASH) {
  let a = await openAccount(env, uid);
  if (!a) {
    const spy = (await liveQuotes(env, ['SPY']).catch(() => new Map())).get('SPY');
    await env.DB.prepare('INSERT OR IGNORE INTO sim_accounts (user_id, start_cash, start_spy, created_at, state) VALUES (?, ?, ?, ?, ?)').bind(uid, cash, spy ? spy.price : null, Date.now(), JSON.stringify(newState(cash))).run();
    a = await openAccount(env, uid);
  }
  return a;
}
const parse = (a) => ({ ...a, state: JSON.parse(a.state) });
class Busy extends Error {}

// Saves a changed state with its log rows. The first number after the old one
// is taken by whoever gets there first; the other write fails as a whole.
async function save(env, acct, state, events, extra = []) {
  const seq = acct.seq + Math.max(1, events.length);
  const rows = events.length ? events : [];
  try {
    const r = await env.DB.batch([
      ...rows.map((e, i) =>
        env.DB.prepare('INSERT INTO sim_events (account_id, seq, at, kind, ticker, text, qty, price, amount, gain, order_id, check_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').bind(
          acct.id, acct.seq + 1 + i, e.at, e.kind, e.ticker ?? null, e.text, e.qty ?? null, r4(e.price), r2(e.amount), r2(e.gain), e.order_id ?? null, e.check_id ?? null,
        ),
      ),
      ...extra,
      env.DB.prepare('UPDATE sim_accounts SET state = ?, seq = ? WHERE id = ? AND seq = ? AND closed_at IS NULL').bind(JSON.stringify(state), seq, acct.id, acct.seq),
    ]);
    const last = r[r.length - 1];
    if (last && last.meta && last.meta.changes === 0) throw new Error('UNIQUE');
  } catch (e) {
    if (/UNIQUE|constraint/i.test(String(e && e.message))) throw new Busy('The account changed at the same moment. Try again.');
    throw e;
  }
  return { ...acct, state, seq };
}

const barsRange = (from, now) => (nyDay(from) === nyDay(now) ? '1d' : now - from < 4 * DAY ? '5d' : '1mo');

// Brings an account up to date: splits and dividends, waiting orders, expired
// options. Saves only when something changed.
export async function catchUp(env, acct, now = Date.now()) {
  const s = copy(acct.state);
  const events = [];
  const today = nyDay(now);
  const sess = sessionAt(now);
  let changed = false;

  // Splits and dividends, once per ticker per day.
  const held = [...new Set(s.pos.map((p) => p.ticker))];
  const settling = s.pos.filter((p) => p.kind === 'option' && now >= closeOf(expDay(p.exp)) + 10 * 60e3);
  const want = [...new Set([...settling.map((p) => p.ticker), ...held.filter((t) => s.done[t] !== today && now >= openOf(today))])].slice(0, MAX_CHARTS);
  const charts = new Map();
  await pool(want, 6, async (t) => {
    const old = settling.some((p) => p.ticker === t && now - p.exp * 1000 > 25 * DAY);
    charts.set(t, await chart(env, t, old ? '1y' : '1mo'));
  });
  for (const [t, c] of charts) {
    if (s.done[t] === today) continue;
    corporate(s, t, c, now, events);
    s.done[t] = today;
    changed = true;
  }
  for (const t of Object.keys(s.done)) if (!held.includes(t)) delete s.done[t];

  // Waiting orders, oldest first.
  if (s.orders.length) {
    const orders = [...s.orders].sort((a, b) => a.at - b.at).slice(0, MAX_CHARTS);
    const live = sess.on ? await liveQuotes(env, [...new Set(orders.map((o) => o.ticker))]).catch(() => new Map()) : new Map();
    // Option market orders still open at the close get that day's closing quote.
    const closing = (o) => o.kind === 'option' && o.otype === 'market' && now >= o.until && nyDay(now) === nyDay(o.until);
    const chains = await chainsFor(env, sess.on ? orders : orders.filter(closing));
    const bars = await pool(orders, 6, async (o) => {
      // No session has run since it was placed: nothing to look at.
      if (o.day > today || now < openOf(o.day)) return [];
      const from = Math.max(o.at, o.seen || 0);
      const c = await fetchChart(o.kind === 'option' ? occ(o) : o.ticker, barsRange(from, now), '5m');
      return c.bars.filter((b) => b.t * 1000 >= from && b.t * 1000 < o.until && b.t * 1000 >= openOf(nyDay(b.t * 1000)) && b.t * 1000 < closeOf(nyDay(b.t * 1000)));
    });
    for (const [i, o] of orders.entries()) {
      if (!s.orders.some((x) => x.id === o.id)) continue; // a split canceled it
      const list = Array.isArray(bars[i]) ? bars[i] : null;
      let fill = list ? fillFromBars(o, list) : null;
      const q = live.get(o.ticker);
      if (q) o.spot = q.price;
      if (!(fill && fill.px) && sess.on && now < o.until && q && q.marketState === 'REGULAR') {
        const c = o.kind === 'option' ? contractIn(chainOf(chains, o), o) : null;
        const ch = chainOf(chains, o);
        const quote = o.kind === 'stock' ? { last: q.price } : c && !ch.stale && ch.at >= sess.open ? { bid: c.bid, ask: c.ask, last: c.last } : null;
        const trig = !!(fill && fill.triggered);
        fill = fillFromQuote(trig ? { ...o, triggered: true } : o, quote, now) || fill;
      }
      if (!(fill && fill.px) && closing(o)) {
        const ch = chainOf(chains, o);
        const c = contractIn(ch, o);
        if (c && !ch.stale && ch.at >= openOf(o.day)) fill = fillFromQuote(o, { bid: c.bid, ask: c.ask, last: c.last }, o.until);
      }
      if (fill && fill.px) {
        applyFill(s, o, fill, events);
        changed = true;
      } else {
        if (fill && fill.triggered) {
          o.triggered = true;
          changed = true;
        }
        if (list && list.length) o.seen = list[list.length - 1].t * 1000;
        // Lapses only once its bars have been read. An option that never
        // traded has none, and a day's grace covers a source that fails.
        // The run at 4:43 PM gets a last try at a closing quote.
        if (now >= o.until + (closing(o) ? 60 : 5) * 60e3 && (list || now > o.until + DAY || o.kind === 'option')) {
          drop(s, o.id);
          events.push({ at: o.until, kind: 'lapsed', ticker: o.ticker, text: `${tradeText(o)}: not filled${o.tif === 'gtc' ? '' : ' that day'}, so it lapsed`, order_id: o.id, check_id: o.check });
          changed = true;
        }
      }
    }
  }

  for (const p of settling) {
    if (!s.pos.includes(p)) continue;
    const c = charts.get(p.ticker);
    const day = expDay(p.exp);
    const bar = c && c.bars.filter((b) => nyDay(b.t * 1000) <= day).pop();
    if (!bar || Math.abs(Date.parse(day) - Date.parse(nyDay(bar.t * 1000))) > 5 * DAY) continue;
    expire(s, p, bar.c, closeOf(day), events);
    changed = true;
  }
  if (!changed) return acct;
  events.sort((a, b) => a.at - b.at);
  return save(env, acct, s, events);
}

// Loads the account and catches it up. If another request is doing the same,
// its result is read instead.
async function current(env, uid, now = Date.now()) {
  const row = parse(await ensureAccount(env, uid));
  try {
    return await catchUp(env, row, now);
  } catch (e) {
    if (e instanceof Busy) return parse(await openAccount(env, uid));
    throw e;
  }
}

// ---------- the page ----------
const watchRows = async (env, uid) => ((await env.DB.prepare('SELECT * FROM sim_watch WHERE user_id = ? ORDER BY added_at DESC, id DESC').bind(uid).all()).results || []).map((w) => ({ ...w, trade: JSON.parse(w.trade), lights: w.lights ? JSON.parse(w.lights) : null }));

function positionView(s, p) {
  const m = p.kind === 'option' ? p.mult || 100 : 1;
  const gain = p.qty * ((ok(p.px) ? p.px : p.avg) - p.avg) * m - (p.fees || 0);
  const sh = p.kind === 'option' && p.type === 'C' && p.qty < 0 ? sharesFor(s, p.ticker) : null;
  return { ...p, key: itemKey(p), label: itemLabel(p), value: r2(worth(p)), gain: r2(gain), gainPct: r2((gain / Math.abs(p.avg * p.qty * m)) * 100), covered: sh ? sh.held >= sh.calls : null };
}

async function valued(env, acct, watch) {
  const s = acct.state;
  const live = watch.filter((w) => !w.ended_at).map((w) => w.trade);
  const all = [...s.pos, ...live, ...s.orders];
  const [quotes, chains] = await Promise.all([liveQuotes(env, [...new Set(['SPY', ...all.map((t) => t.ticker)])]).catch(() => new Map()), chainsFor(env, all)]);
  const positions = s.pos.map((p) => {
    const px = priceOf(p, quotes, chains);
    const q = quotes.get(p.ticker);
    if (ok(px)) p.px = px;
    if (q) p.spot = q.price;
    return { ...positionView(s, p), late: !ok(px), change1d: p.kind === 'stock' && q ? q.change1d : null };
  });
  const spy = quotes.get('SPY');
  return { positions, quotes, chains, spy: spy ? spy.price : null };
}

const watchView = (w, px) => {
  const p = w.ended_at ? w.last_px : ok(px) ? px : w.last_px;
  return { id: w.id, key: w.item, label: itemLabel(w.trade), trade: w.trade, lights: w.lights, addedAt: w.added_at, addedPx: w.px, spy: w.spy, px: p, pct: ok(p) && w.px > 0 ? r2((p / w.px - 1) * 100) : null, ended: !!w.ended_at };
};

export async function simPage(env, uid, full, now = Date.now()) {
  let acct = await current(env, uid, now);
  const watch = await watchRows(env, uid);
  const v = await valued(env, acct, watch);
  // An account opened while prices were down gets its yardstick now.
  if (!acct.start_spy && v.spy) {
    await env.DB.prepare('UPDATE sim_accounts SET start_spy = ? WHERE id = ? AND start_spy IS NULL').bind(v.spy, acct.id).run();
    acct = { ...acct, start_spy: v.spy };
  }
  const s = acct.state;
  const sess = sessionAt(now);
  const out = {
    id: acct.id, seq: acct.seq, startCash: acct.start_cash, startedAt: acct.created_at, cash: s.cash, value: valueOf(s), available: available(s), reserved: reserved(s), stats: s.stats,
    spyValue: acct.start_spy && v.spy ? r2((acct.start_cash * v.spy) / acct.start_spy) : null, spy: v.spy,
    positions: v.positions, orders: s.orders.map((o) => ({ ...o, text: tradeText(o), last: r4(priceOf(o, v.quotes, v.chains)), blank: sess.on && noQuote(o, chainOf(v.chains, o)) })),
    watch: watch.map((w) => watchView(w, priceOf(w.trade, v.quotes, v.chains))),
    market: marketLabel(v.quotes), refreshSec: Math.max(60, refreshSeconds(v.quotes)), session: sess, at: now,
  };
  if (!full) return out;
  const [ev, days, checks, score, past] = await env.DB.batch([
    env.DB.prepare('SELECT * FROM sim_events WHERE account_id = ? ORDER BY seq DESC LIMIT 200').bind(acct.id),
    env.DB.prepare('SELECT day, account_id, value, spy, watch FROM sim_days WHERE user_id = ? ORDER BY day DESC LIMIT 500').bind(uid),
    env.DB.prepare('SELECT id, at, ticker, trade, report, decision, results FROM sim_checks WHERE user_id = ? ORDER BY id DESC LIMIT 60').bind(uid),
    env.DB.prepare('SELECT report, results FROM sim_checks WHERE user_id = ? AND results IS NOT NULL ORDER BY id DESC LIMIT 500').bind(uid),
    env.DB.prepare('SELECT id, start_cash, created_at, closed_at, closed_value FROM sim_accounts WHERE user_id = ? AND closed_at IS NOT NULL AND seq > 0 ORDER BY id DESC LIMIT 100').bind(uid),
  ]);
  const byDay = (days.results || []).reverse();
  return {
    ...out,
    log: ev.results || [],
    days: byDay.filter((d) => d.account_id === acct.id).map((d) => ({ day: d.day, value: d.value, spy: acct.start_spy && d.spy ? r2((acct.start_cash * d.spy) / acct.start_spy) : null })),
    watchDays: byDay.filter((d) => d.watch).map((d) => ({ day: d.day, spy: d.spy, px: JSON.parse(d.watch) })),
    checks: checkRows(checks),
    score: scoreboard((score.results || []).map((c) => ({ lights: JSON.parse(c.report).lights, results: JSON.parse(c.results) }))),
    past: past.results || [],
  };
}

const checkRows = (r) => (r.results || []).map((c) => ({ ...c, trade: JSON.parse(c.trade), report: JSON.parse(c.report), results: c.results ? JSON.parse(c.results) : null }));

// An account that was closed by starting over: everything as it stood that day.
// Nothing is priced or settled any more, so this only reads.
export async function pastPage(env, uid, id) {
  const row = await env.DB.prepare('SELECT * FROM sim_accounts WHERE id = ? AND user_id = ? AND closed_at IS NOT NULL').bind(id, uid).first();
  if (!row) return null;
  const acct = parse(row);
  const s = acct.state;
  const [ev, days, checks] = await env.DB.batch([
    env.DB.prepare('SELECT * FROM sim_events WHERE account_id = ? ORDER BY seq DESC LIMIT 1000').bind(id),
    env.DB.prepare('SELECT day, value, spy FROM sim_days WHERE user_id = ? AND account_id = ? ORDER BY day').bind(uid, id),
    env.DB.prepare('SELECT id, at, ticker, trade, report, decision, results FROM sim_checks WHERE user_id = ? AND at >= ? AND at <= ? ORDER BY id DESC LIMIT 200').bind(uid, acct.created_at, acct.closed_at),
  ]);
  const same = (spy) => (acct.start_spy && spy ? r2((acct.start_cash * spy) / acct.start_spy) : null);
  const list = (days.results || []).map((d) => ({ day: d.day, value: d.value, spy: same(d.spy) }));
  const endSpy = s.endSpy ? same(s.endSpy) : list.length ? list[list.length - 1].spy : null;
  // The day it was closed may have no saved value of its own.
  const last = nyDay(acct.closed_at);
  if (list.length && list[list.length - 1].day < last) list.push({ day: last, value: acct.closed_value, spy: endSpy });
  return {
    id, startCash: acct.start_cash, startedAt: acct.created_at, closedAt: acct.closed_at, cash: s.cash, value: acct.closed_value, stats: s.stats, spyValue: endSpy,
    positions: s.pos.map((p) => positionView(s, p)), log: ev.results || [], days: list, checks: checkRows(checks),
  };
}

// Closes the account and opens a new one. Nothing is deleted: the old account
// keeps its holdings at their last prices, its log and its daily values.
async function startOver(env, uid, body, now) {
  const cash = Math.round(Number(body.cash));
  if (!(cash >= 100 && cash <= 1e8)) return { error: 'Pick a starting amount from $100 to $100,000,000.' };
  let acct = await current(env, uid, now);
  // Named by the page, so an old tab or a second tap cannot close the new one.
  if (acct.id !== Number(body.account)) return { error: 'This account was already closed. Reload the page.' };
  const s = copy(acct.state);
  if (acct.seq || s.pos.length || s.orders.length) {
    const v = await valued(env, { ...acct, state: s }, []);
    if (v.spy) s.endSpy = v.spy;
    const events = s.orders.map((o) => ({ at: now, kind: 'cancelled', ticker: o.ticker, text: `${tradeText(o)}: canceled because you started a new account`, order_id: o.id, check_id: o.check }));
    s.orders = [];
    acct = await save(env, acct, s, events);
  }
  const done = await env.DB.prepare('UPDATE sim_accounts SET closed_at = ?, closed_value = ? WHERE id = ? AND seq = ? AND closed_at IS NULL').bind(now, valueOf(acct.state), acct.id, acct.seq).run();
  if (!done.meta.changes) throw new Busy('The account changed at the same moment. Try again.');
  await ensureAccount(env, uid, cash);
  return { ok: true, past: acct.seq ? acct.id : null };
}

// How often the trades behind each color made money, per time frame.
export function scoreboard(rows) {
  const out = Object.fromEntries(TIMES.map((h) => [h, Object.fromEntries(['green', 'yellow', 'red'].map((l) => [l, { n: 0, won: 0 }]))]));
  for (const { lights, results } of rows) {
    for (const h of TIMES) {
      const r = results && results[h];
      const l = lights[h] && lights[h].light;
      if (!r || !out[h][l] || !ok(r.pnl)) continue;
      out[h][l].n++;
      if (r.pnl > 0) out[h][l].won++;
    }
  }
  return out;
}

// ---------- saving an analysis ----------
const LIGHTS = ['green', 'yellow', 'red', 'ended', 'none'];
const str = (v, n) => String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').slice(0, n);
const numOr = (v) => (ok(v) ? r4(v) : null);
// The page sends the lights it worked out. Only known fields are kept, at a
// bounded size.
export function cleanReport(x, now) {
  if (!x || typeof x !== 'object' || !x.lights) return null;
  const lights = {};
  for (const h of TIMES) {
    const l = x.lights[h];
    if (!l || !LIGHTS.includes(l.light)) return null;
    const day = /^\d{4}-\d{2}-\d{2}$/.test(l.day || '') ? l.day : null;
    lights[h] = { light: l.light, day: day && Date.parse(day) >= now - DAY && Date.parse(day) < now + 800 * DAY ? day : null, win: numOr(l.win), lo: numOr(l.lo), hi: numOr(l.hi), why: (Array.isArray(l.why) ? l.why : []).slice(0, 6).map((w) => ({ tone: ['good', 'bad', 'heads'].includes(w && w.tone) ? w.tone : 'heads', text: str(w && w.text, 260) })) };
  }
  return { lights, px: numOr(x.px), spot: numOr(x.spot), missing: (Array.isArray(x.missing) ? x.missing : []).slice(0, 20).map((m) => str(m, 60)) };
}
const dueOf = (report, results) => {
  const left = TIMES.filter((h) => !(results && results[h]) && report.lights[h].day && ['green', 'yellow', 'red'].includes(report.lights[h].light)).map((h) => closeOf(report.lights[h].day));
  return left.length ? Math.min(...left) : null;
};

// Scores lights whose date has come: would the trade have made money by then?
// Counted for every analysis, completed or passed, from the price at the time.
export async function scoreChecks(env, now = Date.now(), max = 6) {
  const rows = (await env.DB.prepare('SELECT id, trade, report, results, at, due_at FROM sim_checks WHERE due_at IS NOT NULL AND due_at <= ? ORDER BY due_at LIMIT ?').bind(now, max).all()).results || [];
  let scored = 0;
  for (const c of rows) {
    const trade = JSON.parse(c.trade);
    const report = JSON.parse(c.report);
    const results = c.results ? JSON.parse(c.results) : {};
    const px = await settle(chart(env, trade.ticker, '1y'));
    for (const h of TIMES) {
      const l = report.lights[h];
      if (results[h] || !l.day || now < closeOf(l.day)) continue;
      const bar = px.ok ? px.value.bars.filter((b) => nyDay(b.t * 1000) <= l.day).pop() : null;
      const split = px.ok ? (px.value.splits || []).filter((x) => x.t * 1000 > c.at).reduce((f, x) => f * x.ratio, 1) : 1;
      let end = null;
      if (bar && trade.kind === 'stock') end = bar.c * split;
      else if (bar && l.day >= expDay(trade.exp)) end = Math.max(0, trade.type === 'C' ? bar.c * split - trade.strike : trade.strike - bar.c * split);
      else if (trade.kind === 'option' && split === 1) {
        const ch = await settle(optionChain(env, trade.ticker, trade.exp));
        end = ch.ok && ch.value.chain ? markOf(contractIn(ch.value, trade), trade.type, ch.value.price) : null;
      }
      // No price a week later: closed without a result.
      if (ok(end) && ok(report.px)) {
        // A closing trade is right when what was given up lost money after.
        results[h] = { pnl: r2(ACTIONS[trade.action].side * (end - report.px) * trade.qty * (trade.kind === 'option' ? 100 : 1)), px: r4(end) };
        scored++;
      } else if (now > closeOf(l.day) + 7 * DAY) results[h] = { pnl: null };
    }
    const due = dueOf(report, results);
    // Tried again tomorrow when a price was missing today.
    await env.DB.prepare('UPDATE sim_checks SET results = ?, due_at = ? WHERE id = ?').bind(JSON.stringify(results), due && due <= now ? now + 20 * 3600e3 : due, c.id).run();
  }
  return scored;
}

// ---------- after the close ----------
export async function runSim(env, now = Date.now()) {
  const day = lastClosed(now);
  const users = (await env.DB.prepare('SELECT id, user_id FROM sim_accounts WHERE closed_at IS NULL').all()).results || [];
  let saved = 0;
  const failed = [];
  for (const u of users) {
    const r = await settle(closeDay(env, u.user_id, day, now));
    if (r.ok) saved += r.value ? 1 : 0;
    else failed.push(r.error);
  }
  const scored = await settle(scoreChecks(env, now));
  return { day, saved, scored: scored.ok ? scored.value : scored.error, ...(failed.length ? { failed } : {}) };
}
async function closeDay(env, uid, day, now) {
  const before = parse(await openAccount(env, uid));
  let watch = await watchRows(env, uid);
  // Nothing in the account and nothing watched: no value to save.
  if (!before.seq && !watch.length) return false;
  const acct = await current(env, uid, now);
  const v = await valued(env, acct, watch);
  const px = {};
  const writes = [];
  for (const w of watch) {
    if (w.ended_at) continue;
    let p = priceOf(w.trade, v.quotes, v.chains);
    if (w.trade.kind === 'option' && day >= expDay(w.trade.exp)) {
      const c = await settle(chart(env, w.trade.ticker, '1mo'));
      const bar = c.ok ? c.value.bars.filter((b) => nyDay(b.t * 1000) <= expDay(w.trade.exp)).pop() : null;
      if (!bar) continue;
      p = Math.max(0, w.trade.type === 'C' ? bar.c - w.trade.strike : w.trade.strike - bar.c);
      writes.push(env.DB.prepare('UPDATE sim_watch SET last_px = ?, ended_at = ? WHERE id = ?').bind(r4(p), closeOf(expDay(w.trade.exp)), w.id));
    } else if (ok(p)) writes.push(env.DB.prepare('UPDATE sim_watch SET last_px = ? WHERE id = ?').bind(r4(p), w.id));
    if (ok(p)) px[w.id] = r4(p);
  }
  // Last prices ride along in the state, so a day without quotes still adds up.
  await env.DB.batch([
    env.DB.prepare('INSERT OR REPLACE INTO sim_days (user_id, day, account_id, value, cash, spy, watch) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(uid, day, acct.id, valueOf(acct.state), acct.state.cash, v.spy, Object.keys(px).length ? JSON.stringify(px) : null),
    env.DB.prepare('UPDATE sim_accounts SET state = ? WHERE id = ? AND seq = ?').bind(JSON.stringify(acct.state), acct.id, acct.seq),
    ...writes,
  ]);
  return true;
}

// ---------- routes ----------
async function placeOrder(env, uid, body, now) {
  const t = cleanTrade(body.trade);
  if (t.error) return { error: t.error };
  const trade = t.trade;
  const sess = sessionAt(now);
  if (trade.kind === 'option' && now >= closeOf(expDay(trade.exp))) return { error: 'That option has already expired.' };
  const check = Number.isInteger(body.check) ? await env.DB.prepare('SELECT id, trade, decision FROM sim_checks WHERE id = ? AND user_id = ?').bind(body.check, uid).first() : null;
  if (!check) return { error: 'Run the analysis first.' };
  if (check.decision) return { error: 'This analysis was already used. Run it again for a new trade.' };
  if (JSON.stringify(cleanTrade(JSON.parse(check.trade)).trade) !== JSON.stringify(trade)) return { error: 'The trade changed after the analysis. Run it again.' };
  const acct = await current(env, uid, now);
  const [q, ch] = await Promise.all([ticketQuote(env, trade.ticker), trade.kind === 'option' ? settle(optionChain(env, trade.ticker, trade.exp, again())) : null]);
  if (!q) return { error: `No price for ${trade.ticker} right now. Try again in a minute.` };
  const chain = ch && ch.ok && ch.value.chain && ch.value.expiration === trade.exp ? ch.value : null;
  const c = chain ? contractIn(chain, trade) : null;
  if (trade.kind === 'option' && !c) return { error: `${itemLabel(trade)} was not found in the option chain.` };
  const s = copy(acct.state);
  // Value short positions at today's prices, so the margin check is current.
  for (const p of s.pos) if (p.ticker === trade.ticker) p.spot = q.last;
  const buy = ACTIONS[trade.action].side > 0;
  const est = trade.kind === 'stock' ? (buy ? q.ask : q.bid) || q.last : (buy ? c.ask : c.bid) || markOf(c, trade.type, q.last);
  const rv = review(s, trade, { px: est, spot: q.last, allowUncovered: body.uncovered === true });
  if (rv.error) return rv;
  const day = sess.day;
  // Good till canceled runs GTC_DAYS, an option order no longer than the option.
  const until = trade.tif === 'gtc' ? Math.min(now + GTC_DAYS * DAY, trade.kind === 'option' ? closeOf(expDay(trade.exp)) : Infinity) : sess.close;
  const o = { ...rv.order, id: s.next++, at: now, day, until, check: check.id, spot: q.last };
  s.orders.push(o);
  const events = [{ at: now, kind: 'placed', ticker: trade.ticker, text: tradeText(trade), qty: trade.qty, order_id: o.id, check_id: check.id }];
  let filled = false;
  if (sess.on && q.state === 'REGULAR') {
    const quote = trade.kind === 'stock' ? { bid: q.bid, ask: q.ask, last: q.last } : !chain.stale && chain.at >= sess.open ? { bid: c.bid, ask: c.ask, last: c.last } : null;
    const f = fillFromQuote(o, quote, now);
    if (f && f.px) filled = applyFill(s, o, f, events) === true;
    else if (f) o.triggered = true;
  }
  await save(env, acct, s, events, [env.DB.prepare("UPDATE sim_checks SET decision = 'placed' WHERE id = ? AND decision IS NULL").bind(check.id)]);
  return { ok: true, filled, text: events[events.length - 1].text, open: sess.on, opensAt: sess.open, blank: !filled && sess.on && noQuote(trade, chain) };
}

export async function handleSim(request, env, path) {
  if (path !== '/api/sim' && !path.startsWith('/api/sim/')) return null;
  const method = request.method;
  const now = Date.now();
  const qm = path.match(/^\/api\/sim\/quote\/([^/]+)$/);
  if (qm && method === 'GET') {
    const t = cleanTicker(decodeURIComponent(qm[1]));
    if (!t || !tradable(t)) return json({ error: 'The simulator trades US stocks, ETFs and their options.' }, 400);
    const q = await ticketQuote(env, t);
    return q ? json({ ...q, session: sessionAt(now) }) : json({ error: `Could not find a price for ${t}.` }, 404);
  }
  const u = await currentUser(env, request);
  if (!u) return json({ error: 'Please log in to use the simulator.' }, 401);
  if (method === 'GET') {
    if (path === '/api/sim' || path === '/api/sim/live') return json(await simPage(env, u.id, path === '/api/sim', now));
    const pm = path.match(/^\/api\/sim\/past\/(\d{1,12})$/);
    const old = pm && (await pastPage(env, u.id, Number(pm[1])));
    return old ? json(old) : json({ error: pm ? 'That account was not found.' : 'Not found' }, 404);
  }
  if (!(await rateLimit(env, `sim:${u.id}`, 60, 60))) return json({ error: 'Slow down a little.' }, 429);
  const body = await readJson(request);
  if (!body) return json({ error: 'Bad request' }, 400);
  const reply = (r) => json(r, r.error ? 400 : 200);
  try {
    if (path === '/api/sim/check' && method === 'POST') {
      const t = cleanTrade(body.trade);
      const report = cleanReport(body.report, now);
      if (t.error || !report) return reply({ error: t.error || 'The analysis did not finish. Run it again.' });
      const r = await env.DB.prepare('INSERT INTO sim_checks (user_id, at, ticker, trade, report, due_at) VALUES (?, ?, ?, ?, ?, ?)').bind(u.id, now, t.trade.ticker, JSON.stringify(t.trade), JSON.stringify(report), dueOf(report, null)).run();
      return json({ id: r.meta.last_row_id });
    }
    if (path === '/api/sim/pass' && method === 'POST') {
      await env.DB.prepare("UPDATE sim_checks SET decision = 'passed' WHERE id = ? AND user_id = ? AND decision IS NULL").bind(Number(body.check) || 0, u.id).run();
      return json({ ok: true });
    }
    if (path === '/api/sim/order' && method === 'POST') return reply(await placeOrder(env, u.id, body, now));
    if (path === '/api/sim/cancel' && method === 'POST') {
      const acct = await current(env, u.id, now);
      const o = acct.state.orders.find((x) => x.id === Number(body.order));
      if (!o) return reply({ error: 'That order is no longer open. It may have just filled.' });
      const s = copy(acct.state);
      drop(s, o.id);
      await save(env, acct, s, [{ at: now, kind: 'cancelled', ticker: o.ticker, text: `${tradeText(o)}: you canceled it`, order_id: o.id, check_id: o.check }]);
      return json({ ok: true });
    }
    if (path === '/api/sim/watch' && method === 'POST') {
      const x = body.trade || {};
      const stock = x.kind !== 'option';
      const t = cleanTrade({ ...x, kind: stock ? 'stock' : 'option', action: stock ? 'buy' : 'bto', qty: 1, otype: 'market' });
      if (t.error) return reply(t);
      const trade = stock ? { kind: 'stock', ticker: t.trade.ticker } : { kind: 'option', ticker: t.trade.ticker, type: t.trade.type, strike: t.trade.strike, exp: t.trade.exp };
      const [quotes, chains] = await Promise.all([liveQuotes(env, [trade.ticker, 'SPY']), chainsFor(env, [trade])]);
      const px = priceOf(trade, quotes, chains);
      if (!ok(px)) return reply({ error: `No price for ${itemLabel(trade)} right now.` });
      const lights = body.lights && TIMES.every((h) => LIGHTS.includes(body.lights[h])) ? JSON.stringify(Object.fromEntries(TIMES.map((h) => [h, body.lights[h]]))) : null;
      const spy = quotes.get('SPY');
      const r = await env.DB.prepare(
        `INSERT OR IGNORE INTO sim_watch (user_id, item, trade, lights, added_at, px, spy, last_px)
         SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?6 WHERE (SELECT COUNT(*) FROM sim_watch WHERE user_id = ?1) < ?8`,
      ).bind(u.id, itemKey(trade), JSON.stringify(trade), lights, now, r4(px), spy ? spy.price : null, MAX_SIM_WATCH).run();
      if (!r.meta.changes) {
        const had = await env.DB.prepare('SELECT id FROM sim_watch WHERE user_id = ? AND item = ?').bind(u.id, itemKey(trade)).first();
        return had ? json({ ok: true, had: true }) : reply({ error: `This watchlist holds up to ${MAX_SIM_WATCH}.` });
      }
      return json({ ok: true });
    }
    if (path === '/api/sim/watch' && method === 'DELETE') {
      await env.DB.prepare('DELETE FROM sim_watch WHERE id = ? AND user_id = ?').bind(Number(body.id) || 0, u.id).run();
      return json({ ok: true });
    }
    if (path === '/api/sim/reset' && method === 'POST') return reply(await startOver(env, u.id, body, now));
  } catch (e) {
    if (e instanceof Busy) return json({ error: e.message }, 409);
    throw e;
  }
  return json({ error: 'Not found' }, 404);
}

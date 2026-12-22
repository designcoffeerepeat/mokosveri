// What well-known investors and commentators have said or done about a stock,
// read from dated news headlines. The headline itself is always shown word for
// word with its outlet, date and link. This module only decides who it is
// about, whether it is a view or a trade, which way it points and whether it
// names a time frame, and it says "no clear call" whenever the wording is not
// explicit. Nothing is paraphrased and nothing is invented.
import { whenOf } from './horizons.js';
import { nameMatcher, namedIn, tokenize } from './names.js';
import { cleanCopy } from '../analysis/summary.js';
import { normTitle } from '../marketnews.js';

// What each person is known for, in words that do not go stale when they
// change jobs. `q` marks the people searched for by name on a schedule.
export const PEOPLE = [
  { id: 'burry', name: 'Michael Burry', known: '"The Big Short" investor', q: 'Michael Burry stock' },
  { id: 'wood', name: 'Cathie Wood', known: 'ARK Invest founder', q: 'Cathie Wood price target stock' },
  { id: 'cramer', name: 'Jim Cramer', known: '"Mad Money" host', q: 'Jim Cramer says stock' },
  { id: 'lee', name: 'Tom Lee', known: 'Fundstrat co-founder', q: 'Tom Lee Fundstrat stocks' },
  { id: 'ives', name: 'Dan Ives', known: 'tech analyst', q: 'Dan Ives price target' },
  { id: 'munster', name: 'Gene Munster', known: 'tech investor, Deepwater', q: 'Gene Munster stock' },
  { id: 'niles', name: 'Dan Niles', known: 'tech investor', q: 'Dan Niles stock' },
  { id: 'druckenmiller', name: 'Stanley Druckenmiller', known: 'Duquesne founder', q: 'Stanley Druckenmiller stock' },
  { id: 'ackman', name: 'Bill Ackman', known: 'Pershing Square founder', q: 'Bill Ackman stock' },
  { id: 'tepper', name: 'David Tepper', known: 'Appaloosa founder', q: 'David Tepper stock' },
  { id: 'loeb', name: 'Dan Loeb', alt: ['Daniel Loeb'], known: 'Third Point founder', q: 'Dan Loeb Third Point' },
  { id: 'einhorn', name: 'David Einhorn', known: 'Greenlight founder', q: 'David Einhorn stock' },
  { id: 'eisman', name: 'Steve Eisman', known: '"The Big Short" investor', q: 'Steve Eisman stock' },
  { id: 'chanos', name: 'Jim Chanos', known: 'short seller', q: 'Jim Chanos short' },
  { id: 'dalio', name: 'Ray Dalio', known: 'Bridgewater founder', q: 'Ray Dalio stocks' },
  { id: 'jones', name: 'Paul Tudor Jones', known: 'Tudor founder', q: 'Paul Tudor Jones stocks' },
  { id: 'gundlach', name: 'Jeffrey Gundlach', alt: ['Jeff Gundlach'], known: 'DoubleLine founder', q: 'Jeffrey Gundlach stocks' },
  { id: 'marks', name: 'Howard Marks', known: 'Oaktree co-founder', q: 'Howard Marks market' },
  { id: 'grantham', name: 'Jeremy Grantham', known: 'GMO co-founder', q: 'Jeremy Grantham bubble' },
  { id: 'gerstner', name: 'Brad Gerstner', known: 'Altimeter founder', q: 'Brad Gerstner stock' },
  { id: 'chamath', name: 'Chamath Palihapitiya', known: 'Social Capital founder', q: 'Chamath Palihapitiya stock' },
  { id: 'aschenbrenner', name: 'Leopold Aschenbrenner', known: 'AI hedge fund founder', q: 'Leopold Aschenbrenner stock' },
  { id: 'brown', name: 'Josh Brown', known: 'CNBC commentator', q: 'Josh Brown CNBC stock' },
  { id: 'gerber', name: 'Ross Gerber', known: 'money manager', q: 'Ross Gerber stock' },
  { id: 'black', name: 'Gary Black', known: 'fund manager, Tesla watcher', q: 'Gary Black Tesla stock' },
  { id: 'baron', name: 'Ron Baron', known: 'Baron Capital founder', q: 'Ron Baron stock' },
  { id: 'oleary', name: "Kevin O'Leary", known: '"Shark Tank" investor', q: "Kevin O'Leary stock" },
  { id: 'nathan', name: 'Dan Nathan', known: 'CNBC commentator', q: 'Dan Nathan stock' },
  { id: 'yardeni', name: 'Ed Yardeni', known: 'market strategist', q: 'Ed Yardeni S&P 500' },
  { id: 'wilson', name: 'Mike Wilson', alt: ["Morgan Stanley's Wilson"], known: 'Wall Street strategist', q: 'Mike Wilson Morgan Stanley S&P 500' },
  { id: 'subramanian', name: 'Savita Subramanian', known: 'Wall Street strategist', q: 'Savita Subramanian S&P 500' },
  { id: 'siegel', name: 'Jeremy Siegel', known: 'economist, "Stocks for the Long Run"', q: 'Jeremy Siegel stocks' },
  { id: 'elerian', name: 'Mohamed El-Erian', known: 'economist', q: 'Mohamed El-Erian markets' },
  { id: 'rieder', name: 'Rick Rieder', known: 'bond fund manager', q: 'Rick Rieder stocks' },
  { id: 'sonders', name: 'Liz Ann Sonders', known: 'market strategist', q: 'Liz Ann Sonders stocks' },
  // Read when a stock's own headlines name them, not searched for by name.
  { id: 'laffont', name: 'Philippe Laffont', known: 'Coatue founder' },
  { id: 'thiel', name: 'Peter Thiel', known: 'venture investor' },
  { id: 'cohen', name: 'Steve Cohen', known: 'Point72 founder' },
  { id: 'griffin', name: 'Ken Griffin', known: 'Citadel founder' },
  { id: 'soros', name: 'George Soros', known: "Soros fund's founder" },
  { id: 'klarman', name: 'Seth Klarman', known: 'Baupost founder' },
  { id: 'icahn', name: 'Carl Icahn', known: 'activist investor' },
  { id: 'peltz', name: 'Nelson Peltz', known: 'activist investor' },
  { id: 'taleb', name: 'Nassim Taleb', alt: ['Nassim Nicholas Taleb'], known: '"The Black Swan" author' },
  { id: 'bass', name: 'Kyle Bass', known: 'hedge fund manager' },
];
const LAST = { cramer: 'Cramer', burry: 'Burry', munster: 'Munster', druckenmiller: 'Druckenmiller', ackman: 'Ackman', tepper: 'Tepper', eisman: 'Eisman', yardeni: 'Yardeni', gundlach: 'Gundlach', aschenbrenner: 'Aschenbrenner', gerstner: 'Gerstner', dalio: 'Dalio', einhorn: 'Einhorn', chanos: 'Chanos' };
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const spellings = (p) => [p.name, ...(p.alt || []), ...(LAST[p.id] ? [LAST[p.id]] : [])];
const NAME_RE = PEOPLE.map((p) => [p.id, new RegExp(`\\b(?:${spellings(p).map(esc).join('|')})\\b`, 'i')]);
// All of them in one pattern, for a first look at every headline.
const WHO = new Map(PEOPLE.flatMap((p) => spellings(p).map((n) => [n.toLowerCase(), p.id])));
const ANYONE = new RegExp(`\\b(?:${[...WHO.keys()].sort((a, b) => b.length - a.length).map(esc).join('|')})\\b`, 'gi');
const byId = new Map(PEOPLE.map((p) => [p.id, p]));
export const personOf = (id) => byId.get(id) || null;

const plain = (s) => String(s || '').replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/\s+/g, ' ').trim();
export const peopleIn = (text) => [...new Set((plain(text).match(ANYONE) || []).map((n) => WHO.get(n.toLowerCase())))];

// Made-up quotes ("what Buffett might have said"), tributes and lists of
// lookalikes are not views.
const HYPOTHETICAL = /\b(might have said|would have said|would say|might say|would think|if .{3,40} were|lessons? from|successor|inspired by|quotes?)\b/i;
// Someone else talking about the person.
const TARGET_OF = (name) => new RegExp(`\\b(?:slams?|slammed|blasts?|blasted|mocks?|mocked|criticizes?|criticized|disagrees? with|responds? to|(?:hits?|fires?|claps?|pushes?) back (?:at|on|against)|takes? aim at|rips?|dismisses?)\\b(?: \\S+){0,4}? ${name}`, 'i');

// Splits a headline into sentences without breaking "U.S.", "vs." and the like.
// A closing credit ("..., Ed Yardeni") stays with the sentence it belongs to.
export function sentences(text) {
  const out = [];
  for (const raw of plain(text)
    .replace(/\b(U\.S|U\.K|vs|St|Inc|Corp|Co|Mr|Ms|Dr|Jr|Sr|No|W\.R|J\.P)\./g, '$1\u0001')
    .split(/(?<=[.!?]["']?)\s+|\s+[\u2014\u2013]\s+|\s+--\s+|\s*;\s+/)) {
    const s = raw.replace(/\u0001/g, '.').trim();
    if (!s) continue;
    if (out.length && s.split(' ').length <= 4 && NAME_RE.some(([, re]) => re.test(s))) out[out.length - 1] += `, says ${s}`;
    else out.push(s);
  }
  return out;
}
// Clauses, so a verb about one company is not read onto the next one.
const clauses = (s) => s.split(/,\s+(?=\S)|\s+(?:and|but|as|while|after|before|despite|even as|amid|because|since|when|with|than)\s+/i);

// "Hasn't returned to", "isn't worried about": the opposite of the phrase, and
// not clear enough to flip, so it counts as nothing.
const NEGATED = /\b(?:not|never|hasn't|haven't|hadn't|isn't|aren't|wasn't|didn't|doesn't|don't|won't|wouldn't|can't|cannot|no longer|refuses to|stops?|stopped)\b/i;
const says = (list, c) => list.some((re) => {
  const m = c.match(re);
  return !!m && !NEGATED.test(lead(c, m));
});
// The few words before a match, back to the last colon.
const lead = (c, m) => (c.slice(Math.max(0, m.index - 36), m.index).split(/[:;]/).pop() || '') + m[0];

const NEARBY = '(?:\\s(?!@@)[^\\s,;:]+){0,5}?\\s+@@';
const BEYOND = "(?:'s)?(?:\\s[^\\s,;:]+){0,8}?\\s+";
const rx = (s) => new RegExp(s, 'i');

// Trades and holdings: something already done, as of the article's date.
const TRADES = [
  ['short', rx(`\\b(?:short(?:s|ing|ed)?|re-?short(?:s|ing|ed)?|(?:betting|bets?) against|puts (?:on|against)|bearish bets? (?:on|against))\\b${NEARBY}`)],
  ['sold', rx(`\\b(?:sold|sells?(?! off| out)|selling|unload(?:s|ed|ing)|dump(?:s|ed|ing)(?! on)|exit(?:s|ed|ing)?|trim(?:s|med|ming)|slash(?:es|ed) (?:his|her|its|their)|ditch(?:es|ed|ing)?|offload(?:s|ed|ing)|liquidat(?:es|ed|ing)|bail(?:s|ed) on|(?:reduc|cut)\\S* (?:his|her|its|their|the)?\\s?(?:stake|position|holding)s? in)\\b${NEARBY}`)],
  ['sold', rx(`\\b(?:sells|cuts?|trims?|reduces?|slashes) @@ (?:stock|shares|stake|position|holdings?|\\d+%)|@@(?: stock| shares| stake)? exit\\b`)],
  ['bought', rx(`\\b(?:bought|buys|buying(?! opportunity)|purchased|add(?:s|ed|ing)(?: to)?|opened|opens|built|builds|boost(?:s|ed) (?:(?:his|her|its|their) )?|increas(?:es|ed) (?:(?:his|her|its|their) )?|pil(?:es|ed|ing) into|load(?:s|ed|ing) up on|snap(?:s|ped) up|scoop(?:s|ed) up|(?:doubles|doubled) down on|takes?(?: a)?(?: new)? (?:stake|position) in|went long|goes long|returns to|buys into|invests in|invested in|(?:betting|bets?) on)\\b${NEARBY}`)],
  ['bought', rx(`\\b(?:lifts?|boosts?|boosted|raises?|raised|grew|grows|hikes?) (?:(?:his|her|its|their) )?@@(?:'s)? (?:stake|position|holdings?|bet|\\d+%)`)],
  ['owns', rx(`\\b(?:owns?|holds?|held|still owns|still holds|keeps|kept|(?:biggest|largest|top) (?:holding|bet|position)s?(?: \\S+){0,2}? (?:is|was|in|on))\\b${NEARBY}|@@[:,]?(?: \\S+){0,3}? among(?: \\S+){0,4}? (?:picks|holdings|bets)\\b`)],
];

// A view that it goes up, or down. Written for how headlines word them.
const UP = [
  rx(`\\b(?:bullish(?: call)? on|upbeat on|optimistic (?:on|about)|likes|loves|favou?rs|recommends|too (?:negative|bearish|pessimistic) on|(?:more |big |huge )?upside (?:in|for|ahead for)|buying opportunity (?:in|for)|(?:says?|just said|calls?|would|to|:) (?:to )?buy|start buying|stick(?:s|ing)? with|defends|case for)\\b${NEARBY}`),
  rx(`(?:rais|hik|lift|boost|upp)(?:e?s|ed|ing) (?:\\S+ ){0,3}?@@(?:'s)?(?: stock| shares)?(?: price)? target`),
  rx(`@@(?:'s)?(?: stock| shares)?(?: price)? target (?:raised|hiked|lifted|boosted|increased|to rise)`),
  rx(`@@${BEYOND}(?:will|could|can|may|might|to|set to|likely|poised to|expected to|ready to)(?: \\S+){0,3}? (?:soar|surge|rally|outperform|double|triple|climb|rise|jump|rebound|recover|break out|skyrocket|gain|beat|win|bounce)\\b`),
  rx(`@@${BEYOND}(?:a buy|a strong buy|a bargain|a steal|cheap|undervalued|too cheap|oversold|the best there is|a winner|too low|start buying|start a position|decent level|buy the dip|buying opportunity|more upside|biggest potential|huge upside|undervalued|underappreciated|opportunity of|much higher|come back stronger)\\b`),
  rx(`@@(?: \\S+){0,4}? (?:top|best|favou?rite|no\\. 1|number one)(?: \\S+){0,3}? (?:pick|idea|stock|bet)`),
  rx(`(?:top|best|favou?rite)(?: \\S+){0,3}? (?:pick|idea|stock|bet)s?(?: \\S+){0,3}? @@`),
  rx(`(?:sees?|predicts?|forecasts?|expects?)(?: \\S+){0,4}? (?:\\d+% (?:upside|gain|rally|growth|jump)|rally ahead|(?:bull|strong|robust) (?:run|rally|market))(?: \\S+){0,4}? @@`),
  rx(`sees?(?: \\S+){0,3}? (?:buying opportunity|more upside)(?: \\S+){0,2}? @@`),
  rx(`@@(?: \\S+){0,6}? sees(?: \\S+){0,3}? \\d+% (?:upside|growth|gains?)`),
];
const DOWN = [
  rx(`\\b(?:bearish(?: call)? on|sours? on|(?:warns?|warned|warning) (?:about|on|against|for|investors (?:about|on))|sounds? the alarm (?:on|about)|new risks? (?:for|to)|trouble (?:for|ahead for)|avoid(?:s|ing)?|stay(?:s|ing)? away from|(?:says?|just said|to|:) sell|get out of|too (?:bullish|optimistic|positive) on|doubts|skeptical (?:of|on|about)|concerned about|worried about|worries about|case against)\\b${NEARBY}`),
  rx(`(?:cut|lower|slash|trim|reduc)(?:e?s|ed|ing|ting)? (?:\\S+ ){0,3}?@@(?:'s)?(?: stock| shares)?(?: price)? target`),
  rx(`@@(?:'s)?(?: stock| shares)?(?: price)? target (?:cut|lowered|slashed|trimmed|reduced)`),
  rx(`@@${BEYOND}(?:will|could|can|may|might|to|set to|poised to|expected to)(?: \\S+){0,3}? (?:fall|drop|crash|plunge|collapse|sink|fail|go bankrupt|go to zero|decline|tumble|slide|halve|be cut in half|shrink|disappoint)\\b`),
  rx(`@@${BEYOND}(?:a sell|overvalued|too high|too expensive|a bubble(?: stock)?|bubble stock|priced for perfection|uninvestable|broken|dead money|in trouble|in for a fall|a long way to go|a value trap|headwinds|brutal year|bankrupt(?:cy)?|sounds the alarm|laughable(?: valuation)?|(?:\\S+ )?retest)\\b`),
  rx(`\\bretest(?: \\S+){0,2}? @@`),
  rx(`(?:sees?|predicts?|forecasts?|expects?|warns of)(?: \\S+){0,4}? (?:\\d+% (?:drop|decline|downside|fall)|(?:bear|brutal|tough) (?:market|year))(?: \\S+){0,4}? @@`),
];
// Phrases that hold across a whole sentence, past a comma or an "as".
const UP_WHOLE = rx(`(?:buying opportunity (?:as|in|for|after|with)(?: \\S+){0,3}? @@|@@(?: \\S+){0,8}? biggest potential|best (?:stocks|ideas|picks)(?: \\S+){0,3}?:(?: \\S+){0,8}? @@)`);
const FENCE = [
  rx(`\\b(?:not interested in|on the sidelines (?:on|with)|neutral on|cautious on|be patient (?:on|with)|wait(?:ing)? on)\\b${NEARBY}`),
  rx(`@@(?: \\S+){0,14}? (?:on the sidelines|not interested|hold rating|be patient|wait and see)\\b`),
];

// "raises Nvidia price target to $250" and "cuts target to $342".
const TARGET_NUM = /\btarget (?:to|of|at|is) (?:about |around )?\$?(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\b/i;

// Reads one headline for one person and one company (already tokenized to @@).
// `said` is the day it ran, and `today` the day the time frame counts from.
// Returns null when the headline does not tie the two together.
export function readHeadline(raw, token, personId, said, { others = [], today = said } = {}) {
  const p = byId.get(personId);
  // Quote marks are dropped for reading (the page shows the headline as is),
  // and two phrases that would read as a short bet are set right.
  const text = token
    .replace(/(^|[\s(])["']+(?=\S)/g, '$1')
    .replace(/["']+(?=[\s.,;:!?)]|$)/g, '')
    .replace(/\b(?:the )?big short(?:'s)?\b/gi, 'BigShort')
    .replace(/\bwarn(?:s|ing) (?:for |to |against )?(?:\S+ )?(?:who (?:is|are) )?(?:betting against|shorting|selling)\b/gi, 'bullish on')
    .replace(/\b(?:don't|do not|never|stop|not|nobody should|no one should)(?: \S+)? (?:bet(?:ting)? against|short(?:ing)?|sell(?:ing)?)\b/gi, 'bullish on')
    .replace(/\b(?:don't|do not|never|won't|will not|wouldn't|would not|not|isn't|stop) buy(?:ing)?\b/gi, 'avoid')
    .replace(/\b(?:is |are )?not coming back\b/gi, 'is in for a fall');
  if (!p || !text.includes('@@') || HYPOTHETICAL.test(text)) return null;
  const nameRe = NAME_RE.find(([id]) => id === personId)[1];
  const nameSrc = [p.name, ...(LAST[personId] ? [LAST[personId]] : [])].map(esc).join('|');
  if (TARGET_OF(`(?:${nameSrc})`).test(text)) return null;
  const parts = sentences(text);
  const alone = !others.length;
  // The person's own sentences about the company. A sentence that does not
  // name them counts only when nobody else is quoted and it is not a market
  // recap or another analyst's number.
  const mine = parts.filter((s) => s.includes('@@') && !/\?["']?$/.test(s) && (nameRe.test(s) || (alone && !/\b(analysts?|strategists?|goldman|jpmorgan|wall street|bank of america|citi|ubs|ceo|report|omdia|raymond james|motley fool)\b/i.test(s))));
  if (!mine.length) return null;

  let act = null;
  let up = false;
  let down = false;
  let fence = false;
  for (const s of mine) {
    const isTarget = /\btarget\b/i.test(s);
    // Direction words are read clause by clause, so a verb about one company
    // is not read onto the next.
    for (const c of clauses(s)) {
      if (!c.includes('@@')) continue;
      if (!act && !isTarget) act = (TRADES.find(([, re]) => says([re], c)) || [null])[0];
      up = up || says(UP, c);
      down = down || says(DOWN, c);
    }
    up = up || UP_WHOLE.test(s);
    fence = fence || FENCE.some((re) => re.test(s));
    // "cuts target to $342" after the company was named as the subject.
    if (isTarget && !up && !down) {
      if (/\b(?:rais|hik|lift|boost)(?:e?s|ed|ing) (?:\S+ ){0,2}?(?:price )?target\b/i.test(s)) up = true;
      else if (/\b(?:cut|lower|slash|trim)(?:s|ed|ing|ting)? (?:\S+ ){0,2}?(?:price )?target\b|\btarget cut\b/i.test(s)) down = true;
    }
  }
  // Named in a different sentence and nothing said about the stock: skip it.
  if (!act && !up && !down && !fence && !mine.some((s) => nameRe.test(s))) return null;
  const dir = up && !down ? 1 : down && !up ? -1 : fence && !up && !down ? 0 : null;
  const target = dir ? mine.map((s) => s.match(TARGET_NUM)).filter(Boolean).map((m) => Number(m[1].replace(/,/g, '')))[0] || null : null;
  // A trade is a past action. Only a stated view gets a time frame.
  const when = act && dir == null ? null : whenOf(mine.filter((s) => s.includes('@@')).join('. ').replace(/@@/g, 'it'), said, { today }) || (target && dir ? { h: 'long', end: null, words: 'price target' } : null);
  return { who: personId, kind: dir != null ? 'said' : act ? 'did' : 'said', dir, act, target, mixed: up && down, h: when ? when.h : null, end: when ? when.end : null, words: when ? when.words : null, ...(when && when.past ? { past: true } : {}) };
}

const DAY = 864e5;
export const VIEW_MAX_DAYS = 150;
// A call that names no time frame, and a trade, go stale sooner than "in 2027".
const UNDATED_DAYS = 60;
const TRADE_DAYS = 90;
// Whether a reading still says something about the future.
const current = (r, ageDays) => !r.past && (r.kind === 'did' ? ageDays <= TRADE_DAYS : r.h ? true : ageDays <= UNDATED_DAYS);

// Every usable headline about one company. `items` are {title, link, pub, time}.
export function peopleViews(ticker, name, items, now = Date.now()) {
  const today = new Date(now).toISOString().slice(0, 10);
  return collect(relevant(ticker, name, items, now), nameMatcher(ticker, name), today, now);
}

// The headlines that name both a followed person and this company, newest
// first and without repeats. This is what a stock keeps between visits.
export function relevant(ticker, name, items, now = Date.now()) {
  const matcher = nameMatcher(ticker, name);
  const seen = new Set();
  const out = [];
  for (const it of items || []) {
    if (!it || !it.title || !it.time || !/^https?:\/\//.test(it.link || '')) continue;
    if (!namedIn(it.title, matcher)) continue;
    const age = now - Date.parse(it.time);
    if (!(age <= VIEW_MAX_DAYS * DAY) || age < -2 * DAY || !peopleIn(it.title).length) continue;
    const key = normTitle(it.title).slice(0, 90);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(it);
  }
  return out.sort((a, b) => String(b.time).localeCompare(String(a.time)));
}

function collect(items, matcher, today, now) {
  const out = [];
  for (const it of items) {
    const age = now - Date.parse(it.time);
    const token = tokenize(it.title, matcher);
    if (!token.includes('@@')) continue;
    const who = peopleIn(it.title);
    const said = it.time.slice(0, 10) > today ? today : it.time.slice(0, 10);
    for (const id of who) {
      const r = readHeadline(it.title, token, id, said, { others: who.filter((x) => x !== id), today });
      if (r && current(r, age / DAY)) out.push({ ...r, name: byId.get(id).name, known: byId.get(id).known, title: cleanCopy(it.title), pub: cleanCopy(it.pub || ''), link: it.link, date: it.time.slice(0, 10) });
    }
  }
  return fold(out);
}

// Outlets repeat one story for days: the same person with the same call is
// kept once, newest first, with a count of the other reports.
function fold(list) {
  const out = [];
  for (const r of list) {
    const same = out.find((o) => o.who === r.who && o.dir === r.dir && o.act === r.act && o.h === r.h && o.kind === r.kind && Math.abs(Date.parse(o.date) - Date.parse(r.date)) <= 21 * DAY);
    if (same) same.also = (same.also || 0) + 1;
    else out.push({ ...r });
  }
  return out;
}

// One vote per person and time frame: their newest clear call.
export function peopleVotes(views, h) {
  const seen = new Set();
  const v = { up: [], down: [], fence: [] };
  for (const r of views) {
    if (r.kind !== 'said' || r.dir == null || r.h !== h || seen.has(r.who)) continue;
    seen.add(r.who);
    (r.dir > 0 ? v.up : r.dir < 0 ? v.down : v.fence).push(r.name);
  }
  return v;
}

// ---------- the whole market ----------
const MARKET = /\b(?:the )?(?:s&p 500(?: index)?|s&p|(?:us |u\.s\. |american )?stock market|stock markets|(?:us |u\.s\. )?stocks|the market|markets|equities|nasdaq(?: 100)?|dow(?: jones)?|wall street|bull market|bear market)\b(?! (?:street|surge))/gi;
const MARKET_UP = /\b(bull run|bull market (?:has resumed|is|remains|will)|remains? in a bull|bullish|stupid cheap|stocks are cheap|buy the dip|rally (?:ahead|hopes)|robust rally|(?:make|making) investors a lot of money|best years?|outperform|(?:surge|gain|rise|rally|climb|jump|upside)\b.{0,24}\d+%|\d+%.{0,14}\b(?:gain|upside|rally|surge|rise|return)|can reach|could reach|expects? .{0,30}(?:surge|rally|rise|gain)|strong .{0,16}call|raises? .{0,24}target|fat pitch|heading higher|new highs?)\b/i;
const MARKET_DOWN = /\b(crash|bear market|bubble|short (?:stocks|the market|the whole year)|be short|shorting stocks|worst year|brutal|tough year|most challenging|fresh lows|not interested in buying|hollow tree|collapse|sell-?off ahead|recession|downward spiral|wiped out|warns? (?:the |us |u\.s\. |of |stocks|investors)|cuts? .{0,24}target|(?:drop|decline|fall|plunge)\b.{0,16}\d+%|\d+%.{0,20}\b(?:drop|decline|fall|plunge|correction)|years of losses|lose|losses)\b/i;
const LEVEL = /\b(?:s&p(?: 500)?)\b.{0,50}?\b(?:target (?:of|to|at)|reach|to|hit|at) (\d{1,2},\d{3}|\d{4,5})\b|\b(\d{1,2},\d{3})\b(?=.{0,30}\bs&p)/i;

// Calls on the whole market by the same people. `level` is where the S&P 500
// stands now, so a stated target ("8,500 by May") can be read as up or down.
export function marketViews(items, { now = Date.now(), level = null } = {}) {
  const today = new Date(now).toISOString().slice(0, 10);
  const seen = new Set();
  const out = [];
  for (const it of [...(items || [])].sort((a, b) => String(b.time || '').localeCompare(String(a.time || '')))) {
    if (!it || !it.title || !it.time || !/^https?:\/\//.test(it.link || '')) continue;
    const age = now - Date.parse(it.time);
    if (!(age <= VIEW_MAX_DAYS * DAY) || age < -2 * DAY) continue;
    const s = plain(it.title);
    const who = peopleIn(s);
    MARKET.lastIndex = 0;
    if (who.length !== 1 || !MARKET.test(s) || HYPOTHETICAL.test(s) || TARGET_OF(`(?:${esc(byId.get(who[0]).name)})`).test(s)) continue;
    const key = normTitle(s).slice(0, 90);
    if (seen.has(key)) continue;
    seen.add(key);
    const nameRe = NAME_RE.find(([id]) => id === who[0])[1];
    const parts = sentences(s).filter((x) => !/\?["']?$/.test(x));
    const own = parts.filter((x) => nameRe.test(x));
    const body = (own.length ? own : parts).join('. ');
    MARKET.lastIndex = 0;
    if (!body || !MARKET.test(body)) continue;
    const m = body.match(LEVEL);
    const goal = m ? Number((m[1] || m[2]).replace(/,/g, '')) : null;
    let dir = null;
    if (goal && level && goal > level * 0.4 && goal < level * 2.5) dir = goal > level * 1.01 ? 1 : goal < level * 0.99 ? -1 : 0;
    else {
      const up = says([MARKET_UP], body);
      const down = says([MARKET_DOWN], body);
      dir = up && !down ? 1 : down && !up ? -1 : null;
    }
    if (dir == null) continue; // market commentary without a direction is noise here
    const said = it.time.slice(0, 10) > today ? today : it.time.slice(0, 10);
    const w = whenOf(body, said, { today }) || whenOf(parts.join('. '), said, { today });
    if (!current({ kind: 'said', h: w && w.h, past: w && w.past }, age / DAY)) continue;
    out.push({ who: who[0], name: byId.get(who[0]).name, known: byId.get(who[0]).known, kind: 'said', dir, act: null, target: goal && level && dir != null ? goal : null, h: w ? w.h : null, end: w ? w.end : null, words: w ? w.words : null, title: cleanCopy(it.title), pub: cleanCopy(it.pub || ''), link: it.link, date: it.time.slice(0, 10) });
  }
  return fold(out);
}

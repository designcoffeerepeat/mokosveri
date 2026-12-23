// The outlook's three time frames, and a reader for the time frames people
// state in headlines and posts ("by May", "next week", "in 2027"). A view only
// counts toward a time frame when its own words give one. Everything else is
// kept apart as "no date given" and never guessed.
const DAY = 864e5;

export const HORIZONS = [
  { id: 'weeks', label: 'Next few weeks', span: 'now to 6 weeks', target: 30, maxDays: 45 },
  { id: 'near', label: 'Near term', span: '6 weeks to 6 months', target: 120, maxDays: 200 },
  { id: 'long', label: 'Long term', span: '6 months and beyond, mostly 1 year', target: 365, maxDays: Infinity },
];
export const H_IDS = HORIZONS.map((h) => h.id);
export const horizonOf = (days) => (days == null || !isFinite(days) ? null : HORIZONS.find((h) => days <= h.maxDays).id);

const at = (d) => Date.parse(`${d}T12:00:00Z`);
const iso = (ms) => new Date(ms).toISOString().slice(0, 10);
const ymd = (y, m, d) => iso(Date.UTC(y, m, d, 12));
const lastDay = (y, m) => ymd(y, m + 1, 0);
export const addDays = (d, n) => iso(at(d) + n * DAY);
export const daysUntil = (d, today) => Math.round((at(d) - at(today)) / DAY);

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MONTH = '(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept|sep|oct|nov|dec)';
const monthOf = (s) => MONTHS.indexOf(s.toLowerCase().slice(0, 3));
const yearOf = (s) => (Number(s) < 100 ? 2000 + Number(s) : Number(s));
const WORDS = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12, couple: 2, few: 3, several: 4 };
const NUM = '(\\d{1,3}|an?|one|two|three|four|five|six|seven|eight|nine|ten|twelve|couple(?: of)?|few|several)';
const count = (s) => {
  const k = String(s || '').toLowerCase().replace(/ of$/, '');
  return k in WORDS ? WORDS[k] : Number(k) || 0;
};
const UNIT = { day: 1, session: 1.4, week: 7, wk: 7, month: 30.4, mo: 30.4, quarter: 91, year: 365, yr: 365, decade: 3650 };

// Words that make "in two weeks" a look back ("fell 20% in two weeks", "is up
// 14% in a week") unless something in the same breath looks ahead ("will double
// in two weeks").
const BACK = /\b(?:up|down) (?:\S+ ){0,2}?[\d,.]+%(?:[^.;!?]|\.(?=\d))*$|\b(fell|falls|fallen|dropped|drops|lost|loses|gained|gains|soared|soars|surged|surges|slid|slides|tumbled|tumbles|plunged|rose|rises|jumped|jumps|climbed|climbs|ran|went|rallied|gapped|bounced|spiked|popped|crashed|tanked|sank|slipped|halved|cut in half|doubled|tripled|raised|hitting|boosted|bought|sold|dumped|was|were|had|did|made|since|past|last|previous|trailing|already|ago|yesterday|after \w+ing)\b(?:[^.;!?]|\.(?=\d))*$/i;
const AHEAD = /\b(will|would|could|can|may|might|should|gonna|going to|expects?|expected|predicts?|sees?|forecasts?|calls? for|calling for|likely)\b(?:[^.;!?]|\.(?=\d))*$/i;
// "Its best week in two years".
const SINCE = /\b(?:only|first|best|worst|biggest|largest|lowest|highest|busiest|strongest|weakest|longest|most)\b[^.,;!?]{0,40}$/i;
const looksBack = (before) => BACK.test(before) && !AHEAD.test(before);

// The day the words were written, taken apart once for all the rules.
function dayParts(said) {
  const Y = Number(said.slice(0, 4));
  const M = Number(said.slice(5, 7)) - 1;
  const dow = new Date(at(said)).getUTCDay(); // 0 is Sunday
  return {
    said,
    Y,
    M,
    dow,
    quarterEnd: (n = 0) => lastDay(Y, (Math.floor(M / 3) + n) * 3 + 2),
    thisFriday: addDays(said, dow === 6 ? 6 : 5 - dow),
    nextFriday: addDays(said, 11 - ((dow + 6) % 7)),
    // A month without a year is the next one to come.
    yearFor: (mon) => (mon < M ? Y + 1 : Y),
    // A day without a year is too, unless it went by in the last two months:
    // "the Nov 12 calls" said in December are over.
    dayFor: (mon, day) => ((M - mon + 12) % 12 <= 2 && ymd(mon > M ? Y - 1 : Y, mon, day) < said ? null : ymd(mon < M ? Y + 1 : Y, mon, day)),
  };
}

// Every rule is [pattern, reader], where a reader gets the match, the day
// parts and the text before and after it. The first one that yields a date
// wins, so they run from the most explicit to the vaguest.
const R = (src, fn) => [new RegExp(src, 'gi'), fn];
const COMMON = [
  // Parts of a year: "mid-2027", "first half of 2027", "Q2 2027", "early next year".
  R('\\b(mid|middle of|early|start of|beginning of|late|end of|spring(?: of)?|summer(?: of)?|fall(?: of)?|(?:first|1st|second|2nd) half of|h[12]|[12]h|q[1-4]|[1-4]q|(?:first|second|third|fourth) quarter of)[- ]?(?:the )?(20[2-9]\\d|next year)\\b', (m, c, before) => {
    if (/\bfiscal\s*$/i.test(before)) return null;
    const k = m[1].toLowerCase();
    const month = /^(mid|first half|1st half|h1|1h|q2|2q|second quarter)/.test(k) ? 5 : /^(early|start|beginning|q1|1q|first quarter)/.test(k) ? 2 : /^spring/.test(k) ? 4 : /^summer/.test(k) ? 7 : /^(q3|3q|third)/.test(k) ? 8 : /^fall/.test(k) ? 10 : 11;
    return lastDay(/next/i.test(m[2]) ? c.Y + 1 : Number(m[2]), month);
  }),
  // The first weeks of a year: "to start 2027 at 0.5", "a good 2027 start".
  R('\\b(?:start|begin|open|kick off|ring in|enter) (?:off )?(20[2-9]\\d)\\b|\\b(20[2-9]\\d) start\\b', (m, c) => (Number(m[1] || m[2]) > c.Y ? ymd(Number(m[1] || m[2]), 0, 31) : null)),
  // A month, with or without a day or year: "by May", "by Jan 15".
  R(`\\b(by|before|until|through|into|in|this|next|come|for|end of|late|early|mid)[- ](?:the )?(?:(end of|late|early|mid)[- ]?)?${MONTH}\\b\\.?(?: (3[01]|[12]\\d|0?[1-9])(?:st|nd|rd|th)?\\b(?![%,.]?\\d|%))?(?:,? (20[2-9]\\d|'\\d\\d\\b))?`, (m, c, before, after) => {
    if (/^,? (?:\S+ ){1,3}?(?:was|were|had|rose|fell|gained|lost)\b/i.test(after)) return null; // "by Aug 26 it was up"
    if (/^may$/i.test(m[3]) && /^(this|next)$/i.test(m[1])) return null; // "this may be the low"
    const mon = monthOf(m[3]);
    // "In October" said in December looks back, not ten months ahead.
    if (!m[5] && mon < c.M && c.M - mon <= 3) return null;
    if (!m[4] && !m[5] && /^(?:in|this)$/i.test(m[1]) && looksBack(before)) return null; // "sold off in Dec"
    const y = m[5] ? yearOf(m[5].replace("'", '')) : c.yearFor(mon);
    const part = `${m[1]} ${m[2] || ''}`.toLowerCase();
    const d = Number(m[4]);
    return d >= 1 && d <= 31 ? ymd(y, mon, d) : /early/.test(part) ? ymd(y, mon, 10) : /mid/.test(part) ? ymd(y, mon, 15) : lastDay(y, mon);
  }),
  R(`(?:(?<![$.,\\d])\\b(\\d{1,2})(?:st|nd|rd|th)? (?:of )?)?\\b${MONTH}\\.?(?: (\\d{1,2})(?:st|nd|rd|th)?)?,? (20[2-9]\\d)\\b`, (m, c) => {
    const day = Number(m[1] || m[3]);
    if (!day || day > 31) return lastDay(Number(m[4]), monthOf(m[2]));
    const d = ymd(Number(m[4]), monthOf(m[2]), day);
    return d > addDays(c.said, 1) ? d : null; // a dateline
  }),
  // The rest of this year: "by year end", "to finish 2026", "EOY".
  R('\\b(?:(?:by|through|into|before|to|at|for)?\\s*(?:the )?year[- ]end\\b(?! \\d| (?:deal|merger|bonus|party|review|report|letter|tax))|(?:by |the )*end of (?:the |this )?year\\b|eoy\\b(?! ?\\d)|(?:by|before|into|through) ye\\b|(?:to (?:end|finish|close(?: out)?)|(?:the )?(?:rest|remainder) of) (20\\d\\d)\\b)', (m, c) => (m[1] && Number(m[1]) !== c.Y ? null : `${c.Y}-12-31`)),
  // A season or holiday with no year. "By summer" means its start, "this
  // summer" its end. "This fall" said in December is the one that just ended,
  // and "next Christmas" said then is a year away.
  R('\\b(by|before|into|until|this|next|come) (?:the )?(spring|summer|fall|autumn|winter|christmas|xmas|thanksgiving|labor day)\\b|\\b(for|around|over) (christmas|xmas|thanksgiving)\\b(?! (?:presents?|gifts?|shopping|money|bonus|part(?:y|ies)|dinner|trees?|sales|trip|vacation))', (m, c, before) => {
    if (m[3] && looksBack(before) && !/\b(?:calls?|puts?)\b/i.test(before)) return null; // "sold off around Thanksgiving"
    const by = /^(?:by|before|into|until)$/i.test(m[1] || '');
    const md = { spring: by ? [2, 31] : [4, 31], summer: by ? [5, 30] : [7, 31], fall: by ? [8, 30] : [10, 30], autumn: by ? [8, 30] : [10, 30], winter: by ? [11, 21] : [2, 20], christmas: [11, 25], xmas: [11, 25], thanksgiving: [10, 26], 'labor day': [8, 7] }[(m[2] || m[4]).toLowerCase()];
    const d = ymd(c.Y, ...md);
    const away = daysUntil(d, c.said);
    if (/^this$/i.test(m[1] || '') && away < 0 && away > -90) return null;
    return away < 0 || (/^next$/i.test(m[1] || '') && away < 45) ? ymd(c.Y + 1, ...md) : d;
  }),
  // This quarter or the next one, by number: "in Q4", "by Q1".
  R('\\b(?:in|by|for|through|this|next|end of|into) q([1-4])\\b(?! ?20\\d\\d)', (m, c) => {
    const q = Number(m[1]) - 1;
    const now = Math.floor(c.M / 3);
    if (/^in/i.test(m[0]) && !/^into/i.test(m[0]) && now - q === 1) return null; // "in Q3" said in Q4 is over
    return lastDay(q < now ? c.Y + 1 : c.Y, q * 3 + 2);
  }),
  // A later year: "in 2027", "his top 2027 pick", "by 2031", "'28". "By" the
  // very next year could mean days or a year away, so it is left undated.
  R("\\b((?:by|in|for|into|heading into|through|until|of|before) )?(20[2-9]\\d)\\b|(?<![\\w'])'(2[6-9]|3\\d)(?![\\w'])|(?<![$\\w.,])(2[6-9]|3\\d)'(?!\\w)", (m, c, before, after) => {
    const y = yearOf(m[2] || m[3] || m[4]);
    // "Trades at 5 times 2027 earnings" is a yardstick, not a time frame.
    if (/^[\s-]*(?:fy|fiscal|eps|earnings|estimates?|revenues?|sales|consensus|guidance|profits?|ebitda|cash[- ]flow|fcf|p\/?e|(?:senior |convertible )?(?:bonds?|notes?|debt|converts?|convertibles?|loans?)|maturit\w+)\b/i.test(after)) return null;
    if (/^for/i.test(m[1] || '') && /\b(?:p\/?e|eps|earnings|sales|revenues?|multiple|guidance|estimates?)\s*$/i.test(before)) return null;
    if (y <= c.Y || y > c.Y + 25 || /\b(fiscal|fy)\s*$/i.test(before) || /[$,.\d]$/.test(before)) return null;
    if (/^until/i.test(m[1] || '')) return `${y - 1}-12-31`;
    if (/^before/i.test(m[1] || '')) return y > c.Y + 1 ? `${y - 1}-12-31` : null;
    return y === c.Y + 1 && /^by/i.test(m[1] || '') ? null : `${y}-12-31`;
  }),
  R('\\b(?:this time next year|(?:a|one) year from now|within a year|(?:over|in|within) the (?:next|coming) year|(?:(?:over|in|within|for) (?:the next )?)?(?:12|twelve)[- ]months?|(?:one|1|a)[- ](?:year|yr) (?:price )?(?:target|view|outlook|forecast))\\b(?! (?:low|high)s?\\b)', (m, c, before) => (/\b(past|last|previous|trailing)\s*$/i.test(before) || looksBack(before) ? null : addDays(c.said, 365))),
  R('\\b(?:by |in |for )?next (?:year|yr)\\b(?!\'s (?:earnings|eps|estimates?|sales|revenues?|profits?))', (m, c, before) => `${/\b(?:un)?till?\s*$/i.test(before) ? c.Y : c.Y + 1}-12-31`),
  // "His top 10-year pick".
  R('\\b(?:\\d(?:-| to ))?(\\d{1,2}|two|three|five|ten)[- ](?:year|yr) (?:pick|hold|bet|idea|play|horizon|outlook|(?:price )?target|view|call|plan|forecast|time ?frame)\\b', (m, c) => addDays(c.said, 365 * count(m[1]))),
  // Spans: "in 6 to 9 months", "within two weeks", "over the next few months".
  R(`\\b(in|within|over|next|coming|inside|just)(?: the)?(?: next| coming)?(?: about| just| roughly| less than| under| another| maybe| like| <)? ?(?:a )?${NUM}(?:(?: to | or |-)${NUM})?[- ](?:trading |business |calendar )?(day|week|wk|month|mo|quarter|year|yr|decade|session)s?\\b`, (m, c, before, after) => {
    const lead = m[0].toLowerCase();
    if (/^over/.test(lead) && !/next|coming/.test(lead)) return null;
    if (/^just/.test(lead) && !/^\s*(to go|left|until|away)/i.test(after)) return null;
    if (/\b(past|last|previous|trailing)\s*$/i.test(before)) return null;
    // "Sold it all in less than a week", "30 to 6 in just 6 months": over.
    // "Tesla to $2,000 in just four years" is not.
    if (/less than|under|<|^in just/.test(lead) && !AHEAD.test(before) && !/[a-z] to \$?[\d.,]+k? $/i.test(before)) return null;
    // "The only bearish one in 6 years", "10 days in a row".
    if (/^\s*(?:running|straight|in a row)\b/i.test(after) || (/^in/.test(lead) && SINCE.test(before) && !AHEAD.test(before))) return null;
    if (!/next|coming/.test(lead) && looksBack(before)) return null;
    const n = Math.max(count(m[2]), count(m[3]));
    return n ? addDays(c.said, Math.round(n * UNIT[m[4].toLowerCase()])) : null;
  }),
  // "Six months from now", "give it two weeks".
  R(`\\b(?:${NUM}(?:(?: to | or |-)${NUM})?[- ](day|week|month|quarter|year)s? from (?:now|today)|give (?:it|this|them|her)(?: about| another| like| maybe| just)? (?:a )?${NUM}(?:(?: to | or |-)${NUM})?[- ](day|week|month|quarter|year)s?)\\b`, (m, c) => {
    const n = Math.max(count(m[1]), count(m[2]), count(m[4]), count(m[5]));
    return n ? addDays(c.said, Math.round(n * UNIT[(m[3] || m[6]).toLowerCase()])) : null;
  }),
  R('\\b(?:the )?coming (days|weeks|months|quarters)\\b', (m, c) => addDays(c.said, { days: 5, weeks: 21, months: 90, quarters: 180 }[m[1].toLowerCase()])),
  R('\\b(?:next|this coming) week\\b', (m, c) => c.nextFriday),
  R('\\bnext month\\b', (m, c) => lastDay(c.Y, c.M + 1)),
  R('\\bnext quarter\\b', (m, c) => c.quarterEnd(1)),
  R('\\b(?:by|before|until|through) (?:the )?end of (?:the |this )?(week|month|quarter)\\b', (m, c) => (/week/i.test(m[1]) ? c.thisFriday : /month/i.test(m[1]) ? lastDay(c.Y, c.M) : c.quarterEnd())),
  R('\\b(?:rest|remainder) of (?:the|this) year\\b', (m, c) => `${c.Y}-12-31`),
];

// Shorthand traders use on StockTwits.
const TRADER = [
  // The day first: "31 DEC 26", "by 15 Jan".
  R(`(?<![$.,\\d])\\b(3[01]|[12]\\d|0?[1-9])(st|nd|rd|th)? (?:of )?${MONTH}\\b\\.?(?:,? '?(20[2-9]\\d|2[6-9]|3\\d)\\b)?(?! (?:calls|puts)\\b)`, (m, c) => {
    if (/^(?:may|mar)$/i.test(m[3]) && !m[2] && !m[4]) return null; // "these 5 may run"
    return m[4] ? ymd(yearOf(m[4]), monthOf(m[3]), Number(m[1])) : c.dayFor(monthOf(m[3]), Number(m[1]));
  }),
  R(`\\b(first|1st|second|2nd|third|3rd|last) (?:trading )?(?:week|days?|half) (?:of|in) ${MONTH}\\b`, (m, c) => {
    const mon = monthOf(m[2]);
    const day = { f: 7, '1': 7, s: 15, '2': 15, t: 22, '3': 22 }[m[1][0].toLowerCase()];
    return c.dayFor(mon, day || Number(lastDay(c.yearFor(mon), mon).slice(8)));
  }),
  R("\\b(?:in|into) '?(2[7-9])\\b(?=\\s*(?:$|[.,!;)]|(?:with|when|and|as|if|once|because|but|for)\\b))", (m, c) => (2000 + Number(m[1]) > c.Y ? `20${m[1]}-12-31` : null)),
  // An option they hold or want: "Jan 150 calls", "1/16 $140c".
  R(`\\b${MONTH}\\.? ?(?:(\\d{1,2})(?:st|nd|rd|th)?)?,?(?: ?'?(20[2-9]\\d|2\\d))?,? \\$?\\d{1,5}(?:\\.\\d+)? ?(?:c|p|calls?|puts?)\\b`, (m, c) => {
    const mon = monthOf(m[1]);
    const d = Number(m[2]) >= 1 && Number(m[2]) <= 31 ? Number(m[2]) : 20;
    return m[3] ? ymd(yearOf(m[3]), mon, d) : c.dayFor(mon, d);
  }),
  R("\\b(1[0-2]|0?[1-9])/(3[01]|[12]\\d|0?[1-9])(?:/(20\\d\\d|\\d\\d))?(?= (?:exp|\\$?\\d+(?:\\.\\d+)? ?(?:c|p|calls?|puts?)\\b|calls?\\b|puts?\\b))", (m, c) => {
    const [a, b] = [Number(m[1]), Number(m[2])];
    if (m[3]) return ymd(yearOf(m[3]), a - 1, b);
    // Some write the day first: "11/12 $195C" said on December 7.
    const swapped = b <= 12 && c.dayFor(b - 1, a);
    return c.dayFor(a - 1, b) || (swapped && daysUntil(swapped, c.said) <= 60 ? swapped : null);
  }),
  R('(?<![\\d-])(1[0-2]|0?[1-9])-(3[01]|[12]\\d|0?[1-9])-(20[2-9]\\d|2[6-9]|3\\d)(?![\\d-])', (m) => ymd(yearOf(m[3]), Number(m[1]) - 1, Number(m[2]))), // "by 2-14-27"
  R('\\bweek ahead\\b', (m, c) => c.thisFriday),
  R('\\b(?:tomm?orr?\\w{0,3}|tomr+\\w{0,3}|2morr?\\w{0,3}|tmrr?\\w{0,2}|tmw)\\b', (m, c) => addDays(c.said, c.dow === 5 ? 3 : c.dow === 6 ? 2 : 1)),
  R('\\b(?:eow|this week|(?:end|rest) of (?:the |this )?week)\\b', (m, c, before) => (looksBack(before) ? null : c.thisFriday)),
  R('\\b(by |on |for |before |until |next |this |com(?:e|ing) )?(mon|tue|tues|wednes|thu|thurs|fri)(?:day)?\\b', (m, c, before, after) => {
    if (/^(mon|tue|thu|fri)$/i.test(m[0])) return null;
    if (/\b(last|since|happy|good|was|were)\s*$/i.test(before)) return null;
    if (!m[1] && !/^\s*(close|open|calls|puts|we|will|gap|should|gonna|rip|pump|dump|green|red|\$?\d)/i.test(after)) return null;
    const d = { mon: 1, tue: 2, wed: 3, thu: 4, fri: 5 }[m[2].toLowerCase().slice(0, 3)];
    return addDays(c.said, (d - c.dow + 7) % 7 || 7);
  }),
  R('\\b(?:eom|this month|(?:end|rest) of (?:the |this )?month|month end)\\b', (m, c, before) => (looksBack(before) ? null : lastDay(c.Y, c.M))),
  R('\\b(?:eoq|this quarter)\\b', (m, c, before) => (looksBack(before) ? null : c.quarterEnd())),
  R('\\b(?:later )?this year\\b', (m, c, before) => (looksBack(before) || /\b(up|down)\b/i.test(before) ? null : `${c.Y}-12-31`)),
  // A bare day to come: "Jan 2nd".
  R(`\\b${MONTH}\\.? (3[01]|[12]\\d|0?[1-9])(?:st|nd|rd|th)\\b`, (m, c) => {
    const d = ymd(c.yearFor(monthOf(m[1])), monthOf(m[1]), Number(m[2]));
    return d > c.said && daysUntil(d, c.said) <= 200 ? d : null;
  }),
  // An option without its strike: "June calls".
  R(`\\b${MONTH} (?:(\\d{1,2})(?:st|nd|rd|th)? )?(?:calls|puts|expiry|expiration|opex)\\b`, (m, c, before) => {
    if (/^may$/i.test(m[1]) && !m[2] && !/\b(?:on|my|the|some|bought|buying|long|holding|for|grabbed|added)\s*$/i.test(before)) return null; // "this may calls for"
    return c.dayFor(monthOf(m[1]), Number(m[2]) || 20);
  }),
  // The turn of the year, said in December or the first days of January.
  R('\\b(?:(by|before|until)|after|in|into|during|for|come|early) (?:the )?(?:new ?years?|(?:1st|first) of (?:the )?(?:new )?year)\\b', (m, c) => (c.M === 11 ? ymd(c.Y + 1, 0, m[1] ? 4 : 31) : c.M === 0 && !m[1] ? ymd(c.Y, 0, 31) : null)),
  R('\\b(?:after|following|post|past) (?:the |these )?(?:holidays?|christmas|xmas)\\b', (m, c) => (c.M === 11 ? ymd(c.Y + 1, 0, 10) : null)),
  R('\\bsanta(?: claus)?(?:\'?s)? (?:rally|run|pump)\\b', (m, c) => (c.M >= 10 ? ymd(c.Y + 1, 0, 5) : null)),
];

const VAGUE = [
  R('\\b(?:the )?(?:next|coming) decade\\b|\\bcoming years\\b|\\bnext (?:few|several) years\\b|\\blong[- ]term\\b(?! (?:(?:share|bag ?)?holders?|debt|capital gains?|supports?|resistances?|levels?|channels?|(?:up|down)?trends?(?: ?lines?)?|tr[ae]j\\w+|structure|charts?|(?:moving )?averages?|bonds?|yields?|rates?|leases?)\\b)|\\blong[- ]run\\b|\\blong[- ]haul\\b|\\byears to come\\b|\\bfor (?:the next )?(?:several |many |\\d+ )?years\\b|\\bLEAPS\\b', () => 'long'),
  R('\\bshort[- ]term\\b', () => 'weeks'),
  R('\\bnear[- ]term\\b', () => 'near'),
];
// How long a view without an end date stays current.
const VAGUE_DAYS = { weeks: 30, near: 120, long: 400 };

// Most sentences name no time at all, so they are turned away cheaply.
const TIMEY = /20[2-9]\d|\b[23]\d'|'[23]\d\b|\bin(?:to)? 2[7-9]\b|\bye\b|\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|q[1-4]|h[12]|eo[wmyq]\b|tom|2mor|tmr|tmw|mon|tue|wed|thu|fri|earning|er\b|print|report|new year|spring|summer|fall|autumn|winter|christmas|xmas|holiday|santa|labor|leaps)|week|month|year|\byr|quarter|\bdays?\b|decade|term\b|long[- ](?:run|haul)|\d\/\d|\d-\d\d?-\d\d/i;

export const mentionsTime = (text) => TIMEY.test(text);

const EARNINGS = /\b(?:by|before|into|after|post|until|through|on|for|next) (?:the )?(?:next )?(?:earnings|(?<!for )er|print|report day)\b(?! (?:beat|miss|drop|pop|dip|jump|crash|rally|move|reaction|gap|sell|was|were))/gi;
const JUST_OUT = 75;
const REPORTED = /\b(?:beats?|missed|misses|crushed|reported|posted|closed|delivered)\b[^.;!?]*$/i;

// Reads the first time frame stated in `text`, which was written on `said`
// (YYYY-MM-DD). Options:
//   today     the horizon is counted from this day (default: the day it was
//             written). A time that has gone by since comes back as past: true.
//   social    also read trader shorthand (EOW, tmrw, 1/16 calls)
//   earnings  the next report date, so "after earnings" can be dated
// Returns { h, end, words, past? }, where end is null for "long term", or null.
export function whenOf(text, said, opts = {}) {
  const s = String(text || '').replace(/[\u2018\u2019]/g, "'").replace(/\s+/g, ' ');
  if (!s || !said || !TIMEY.test(s)) return null;
  const today = opts.today || said;
  const c = dayParts(said);
  const result = (end, words) => {
    const left = daysUntil(end, today);
    return { h: horizonOf(Math.max(0, left)), end, words, ...(left < 0 ? { past: true } : {}) };
  };
  const scan = (rules) => {
    for (const [re, fn] of rules) {
      for (const m of s.matchAll(re)) {
        const end = fn(m, c, s.slice(0, m.index), s.slice(m.index + m[0].length));
        if (!end) continue;
        const words = m[0].trim();
        if (!/^\d/.test(end)) return { h: end, end: null, words, ...(daysUntil(today, said) > VAGUE_DAYS[end] ? { past: true } : {}) };
        if (daysUntil(end, said) >= 0) return result(end, words);
      }
    }
    return null;
  };
  const got = scan(COMMON) || (opts.social ? scan(TRADER) : null);
  if (got) return got;
  if (opts.social && opts.earnings && opts.earnings >= said) {
    for (const m of s.matchAll(EARNINGS)) {
      const before = s.slice(0, m.index);
      // Said right after a report, "after earnings" means the one just out.
      if (/^(?:after|post|on|through)\b(?!.*next)/i.test(m[0]) && daysUntil(opts.earnings, said) > JUST_OUT) continue;
      if (!looksBack(before) && !REPORTED.test(before)) return result(opts.earnings, m[0]);
    }
  }
  // "Cheaper shares for the long term, but short it short term" is no time frame.
  return VAGUE.filter(([re]) => s.search(re) >= 0).length > 1 ? null : scan(VAGUE);
}

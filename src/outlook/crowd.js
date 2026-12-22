// What the crowd on StockTwits expects next, as opposed to how loud it is
// (the Buzz page covers that). Two sources:
//   posts  only the ones that say where the price goes AND by when, or name a
//          price. A plain Bullish tag, a question, a day trade, an option bot or
//          a shared article does not count.
//   polls  StockTwits' own polls, which draw thousands of votes and often ask
//          about "next week", "in December" or "the next 12 months".
import { whenOf, daysUntil, mentionsTime } from './horizons.js';
import { getJSON, BROWSER_UA } from '../util.js';
import { decode } from '../sources/news.js';
import { cleanCopy } from '../analysis/summary.js';

const API = 'https://api.stocktwits.com/api/2/streams';
const headers = { 'User-Agent': BROWSER_UA, Accept: 'application/json' };

// ---------- reading one post ----------
const CASHTAG = /\$([A-Za-z]{1,6}(?:\.[A-Za-z]{1,2})?)\b/g;

// "Going higher next week, similar to $CVNA" is not about Carvana.
const COMPARED = /\b(?:similar to|just like|same as|unlike|compared (?:to|with)|vs\.?|versus|reminds me of)\s*$/i;
const BESIDE = /\b(?:like|than|over|next to)\s*$/i;

// The part of a post that is about this ticker. Text after "$TSLA" is Tesla's
// until the next cashtag, a run of cashtags shares what follows, and text in
// front of the first one belongs to all of them. What follows a stock that is
// only compared to belongs to nobody.
export function partFor(body, ticker) {
  const s = decode(String(body || '')).replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/\s+/g, ' ').trim();
  const tags = [...s.matchAll(CASHTAG)];
  const names = new Set(tags.map((m) => m[1].toUpperCase()));
  if (!names.has(ticker)) return { text: names.size ? '' : s, symbols: names.size };
  if (names.size === 1) return { text: tags.every((m) => COMPARED.test(s.slice(0, m.index))) ? '' : s.replace(CASHTAG, ' ').replace(/\s+/g, ' ').trim(), symbols: 1 };
  const out = [];
  let run = [];
  tags.forEach((m, i) => {
    const before = s.slice(0, m.index);
    if (!COMPARED.test(before) && !(i && BESIDE.test(before))) run.push(m[1].toUpperCase());
    const text = s.slice(m.index + m[0].length, i + 1 < tags.length ? tags[i + 1].index : s.length);
    if (/^[\s,&/+|]*(?:and\s*)?$/i.test(text) && i + 1 < tags.length) return; // the run goes on
    if (run.includes(ticker)) out.push(text);
    run = [];
  });
  if (out.length) out.unshift(s.slice(0, tags[0].index));
  return { text: out.join(' ').replace(/\s+/g, ' ').trim(), symbols: names.size };
}

// Bots, adverts, option-flow feeds, shared articles and other people's calls.
const NOT_A_VIEW = /https?:\/\/(?!\S*stocktwits)|\b(?:link in bio|newsletter|subscribe|discord|telegram|whatsapp|join (?:us|my|our)|visit our|get alerts|flow alert|golden sweeps?|(?:call|put) buyers|contract selected|(?:buy|entry|target) zone|trade ideas?|off-exchange|contracts traded|open interest|at the (?:ask|bid|mid)\b|blocks? of \d|net (?:bullish|bearish)|(?:call|put) (?:selling|sweeps?)|put\/call ratio|options? (?:premium|flow|money)|call premium|directional premium|vwap|marketfairvalue|stocksent|analysts?|(?:buy|sell|hold|outperform|overweight|underweight|neutral) rating|price targets? (?:raised|cut|lowered|hiked)|(?:rais|cut|lower|maintain|reiterat|initiat|upgrad|downgrad|trimm)(?:s|es|ed|ing)?\b.{0,40}\b(?:target|rating|estimate)|jp ?morgans?|goldman|morgan stanley|wedbush|citigroup|jefferies|mizuho|piper sandler|barclays|evercore|oppenheimer|bernstein|cantor|needham|stifel|wells fargo|bank of america|bofa|b of a|raymond james|deutsche bank|rosenblatt|keybanc|kbw|keefe|rbc|ubs|hsbc|td cowen|cowen|truist|susquehanna|loop capital|guggenheim|baird|william blair|wolfe research|citi)\b/i;
const INTRADAY = /\b(?:today|this (?:morning|afternoon)|after lunch|power hour|noon|midday|by (?:the )?(?:close|open)|eod|end of (?:the )?day|pre-?market|after ?hours|0dte|overnight|tonight|\d{1,2}(?::\d\d)? ?(?:am|pm))\b/i;
const ASKING = /^(?:does|do (?:you|we|i)|is (?:this|it|there)|are (?:we|you|they)|can (?:we|i|you|someone|anyone)|what|when|where|who|why|how|anyone|which|should (?:i|we)|imagine|if (?:everyone|everybody|only|all of))\b|\?\s*$/i;
// What other people say, mostly quoted to laugh at them.
const HEARSAY = /\b(?:guys?|people|those|everyone|everybody|someone|somebody|bulls|bears|shorts|longs|they|clowns?|idiots?|folks)\b[^.,;!?]{0,25}\b(?:say(?:s|ing)?|said|call(?:s|ing) for|think(?:s|ing)?|thought|claim(?:s|ed|ing)?|scream(?:s|ing)?|yell(?:s|ing)?|wants?)\b/i;
// "Up to 130 before a major pullback" is a view both ways.
const TURNS = /\bbefore (?:a |the |another |its |any )?(?:next |big |major |massive |huge |real |deep )*(?:pull ?-?back|crash|drop|dump|correction|rug ?pull|collapse|sell-?off|fall)\b/i;
// Another company the post introduces: "Agility Robotics (AGLT) could 10x".
const INTRODUCED = /\b[A-Z][a-z]+ \(([A-Z]{2,5})\)/g;
const WISHING = /\bwould be (?:so |the |really |very |a |pretty )*(?:funn\w+|hilarious|nice|great|sweet|awesome|amazing|wild|crazy|cool|lovely|insane|epic|perfect)\b/i;
const HAPPENED = /\blast (?:time|week|month|year|summer|winter|cycle|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\w*\b|\byears? ago\b|\b(?:reached|hit|met|passed|smashed|achieved)\b[^.!?]{0,24}\btargets?\b|\b(?:i called|since my|told you|remember when|used to be)\b/i;

// A price they name as where it is going. The number is in group 1.
const N = '\\$? ?(\\d{1,2},\\d{3}|\\d{1,5}(?:\\.\\d{1,2})?)';
const UNITS = "(?!\\d|,\\d|\\.\\d|\\s?(?:%|x\\b|k\\b|m\\b|mm\\b|b\\b|bn\\b|mil|bil|tril|shares|contracts|days?\\b|weeks?\\b|months?\\b|years?\\b|yrs?\\b|hours?\\b|minutes?\\b|times\\b|am\\b|pm\\b|eps\\b|p\\/?e\\b|(?:c|p|calls?|puts?)\\b))";
const MON = '(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)';
const G = (src) => new RegExp(src, 'gi');
const TARGETS = [
  G(`\\b(?:price target|target price|targets?|tgt|pt)(?: \\d\\b)?(?: (?:price|is|of|to|at|for me|now|still))*(?: ?[:=@])? ?${N}${UNITS}`),
  G(`${N}\\+?(?:ish)?(?: is)?(?: (?:my|the|a|our|next|price|first|new))* (?:pt|price target|target|tgt)\\b(?! ?[:=@])`),
  G(`\\b(?:going|goes|go|head(?:ed|ing)?|back|run(?:ning)?|move|moving|drop(?:ping)?|fall(?:ing)?|crash(?:ing)?|dump(?:ing)?|tank(?:ing)?|down|up|rise|ris(?:es|ing)|climb(?:ing)?|rip(?:ping)?|fly(?:ing)?|soar(?:ing)?|squeeze|bounc(?:e|ing)|return(?:ing)?|recover(?:s|ing)?|rebound(?:s|ing)?|rall(?:y|ies|ying)|trades?|melt(?:s|ing)?(?: ?up)?|grind(?:s|ing)?|short(?: it)?|(?:send|pump|push|run|ride|squeeze)s? (?:it|this)(?: \\w+)?|takes? (?:it|this|us)|gets? (?:us |it |this )?|straight)(?: (?:up|down|back|over|straight|all the way|easily|right))* (?:to|towards?|till?) (?:the )?(?:low |mid |high )?${N}${UNITS}`),
  G(`\\b(?:go(?:es|ing)?|head(?:ed|ing)?|fall(?:s|ing)?|drop(?:s|ping)?|dip(?:s|ping)?|sink(?:s|ing)?|trad(?:es|ing))(?: (?:back|straight|way|well|to))* (?:sub|under|below|above|over|past) ${N}${UNITS}`),
  G(`\\blet'?s (?:see|hit|get|make it|go)(?: (?:back|up|down|to|at|for))* ${N}${UNITS}`),
  G(`\\b(?:eow|eom|eoy|(?:by |before )?(?:the )?end of (?:this |the |next )?(?:week|month|quarter|year))(?: (?:target|price|pt|at|of|is|to))* ?${N}${UNITS}`),
  G(`\\b(?:we|it|this|stock|shares|will|to|gonna|and|then|you|we'll|it'll|could|should|can|may|might)(?: (?:will|can|could|should|gonna|easily|probably|likely|soon|be|then|also|still|definitely|finally|again|very|quickly|fast))* (?:fall|drop|dip|sink|see|sees|seeing|hit|hits|hitting|reach|reaches|touch|touches|test|tests|retest|break|breaks|cross|crosses|push|pushes|be at|be back at|be around|be over|be above|be under|be below)(?: (?:the|above|over|past|under|below|back|to|at|around|about|low|mid|high))* ${N}${UNITS}`),
  G(`\\b(?:see you(?: back)? at|back at|run past|past|door to|retest(?:ing)?(?: the)?|fair value (?:of|is)|worth|bottom(?:s|ing)? (?:at|around|near)|top(?:s|ping)? (?:at|around|near)|next stop|hello) ${N}${UNITS}`),
  G(`${N}\\+?\\$?(?:'?s)?(?: usd| dollars| bucks| handle| plus| or (?:more|higher|better|less|lower))? (?:eow|eom|eoy|this (?:week|month|year)|(?:by |before )?(?:the )?end of (?:this |the |next )?(?:week|month|quarter|year|20)|by (?:the |this )?(?:next|year|month|week|${MON}|eow|eom|eoy|fri|mon|tue|wed|thu|christmas|new year|spring|summer|fall|q[1-4]|20)|before (?:the )?(?:next|year|eoy|earnings|new|${MON})|in 20[2-9]\\d|in (?:the )?(?:next |coming )?(?:\\d+|a|one|two|three|six|a few) (?:weeks?|months?|years?)|within (?:the )?(?:next |coming )?(?:\\d+|a|an|one|two|three|six|a few|few|a couple(?: of)?) (?:weeks?|months?|years?)|this coming (?:week|month|year)|next (?:week|month|year)|(?:by |after |before )?next earnings|incoming|inevitable|(?:coming )?soon|next(?=\\s*(?:$|[.!,])))`),
];
// "$600 in March" counts only for a month ahead, or it is a look back.
const IN_MONTH = G(`${N}\\+? in ${MON}`);
// Numbers that are not a destination, judged by the words right before them.
const TO_THERE = '(?: (?:at|a|the|in|around|near|of|above|over|below|under|it))*';
const WENT = 'was|were|fell|dropped|dipped|slid|sank|tanked|crashed|plunged|tumbled|pulled|came|went|got|bounced|rallied|ran|climbed|rose|jumped|popped|spiked|ripped|gapped|recovered|returned|rebounded|closed|opened';
const NOT_TARGET = new RegExp(`(?:support|resistance|avg|average|cost(?: basis)?|bought|buy(?:ing)?(?: (?:more|again|in|back))?|added|entered|entry|sold|stop(?:[- ]loss)?|strike|vwap|ceiling|floor|hold(?:s|ing)?|held|defend|clear|unless|until|till?|since|from|open(?:ing)?(?= at| around| near)|(?:${WENT})(?: (?:back|down|up|all the way|straight|right|to|sub|past|through))*)${TO_THERE} ?$`, 'i');
// The second half of a range: "375 to 400".
const RANGE = /\d ?(?:-|to|or|\u2013) ?\$? ?$/i;
// "If this hits 40 I will buy a puppy": what stands in the "if" part is a
// condition, not a call. That part ends where the outcome starts.
const OUTCOME = /[,;:]|\b(?:(?<!and )then|we|it|this|i|will|would|could|should|can|may|might|gonna|next (?:stop|target))\b/i;
const supposed = (before) => {
  const m = before.match(/.*\b(?:if|once|when(?:ever)?)\b(.*)$/i);
  return !!m && !OUTCOME.test(m[1].replace(/^\s*(?:we|it|this|that|they|the|price)\b/i, ''));
};

const UP = /\b(?:bullish|moon(?:ing|s|shot)?|rip(?:s|ping)?|rall(?:y|ies|ying)|squeez(?:e|es|ing)|melt(?:s|ing)?[- ]?up|break(?:ing|s)? ?out|breakout|fly(?:ing)?|soar(?:s|ing)?|pump(?:s|ing)?|explod(?:e|es|ing)|bounc(?:e|es|ing)(?: back)?|rebound|recover(?:s|y)?|skyrocket|doubl(?:e|es|ing)|tripl(?:e|es|ing)|multi-?bagger|(?:2|3|4|5|10)(?:x|-bagger| bagger)|green|new (?:highs?|ath)|all[- ]time highs?|ath|(?:go|going|goes|head(?:ed|ing)?|trend(?:ing)?|move|moving|much|way|a lot|significantly|back) (?:higher|up)|higher from here|(?:big|huge|massive|monster|great|good|amazing|incredible) (?:run|year|move|gains?|upside|winner|for|20[2-9]\d)|be (?:huge|massive|epic|insane|a winner|a monster|amazing|great)|winners?|(?:do|does|doing|perform) (?:extremely |very |really |so )?well|outperform(?:s|ing|ance)?|parabolic|to the moon|run(?:s|ning)? up|santa(?: claus)? rally|upward (?:momentum|move|trend|pressure)|undervalued|start (?:to )?run(?:ning)?|will run|gonna run)\b/i;
const DOWN = /\b(?:bearish|drop(?:s|ping)?|dump(?:s|ing)?|crash(?:es|ing)?|tank(?:s|ing)?|(?<!\b(?:this|the|next|last|by|in|early|late|until|since|before) )fall(?! of)|falls|falling|plung(?:e|es|ing)|sink(?:s|ing)?|bleed(?:s|ing)?|collaps(?:e|es|ing)|red|(?:go|going|goes|head(?:ed|ing)?|trend(?:ing)?|move|moving|much|way|a lot|significantly|back|smacked|get's smacked|knocked) (?:lower|down)|lower from here|sell-?off|sell the news|correction|(?<!healthy )pull-? ?back|smacked|dilut(?:e|es|ed|ion|ing)|(?:a lot |much |far )?worse|bankrupt(?:cy)?|(?:to|goes) (?:zero|0)|single digits|new lows?|lower lows?|back to (?:the )?lows|grinch|bear market|overvalued|cut in half|halve|rug ?pull|dead money|underperform)\b/i;
// An option they bought is a dated bet on a direction.
const LONG_OPTION = /\b(?:bought|buying|in (?:with|on|for)|load(?:ed|ing)|holding|grabbed|added|adding|got|picked up|rolled into|rolling (?:it )?into|long|my|calls? loaded|puts? loaded)\b[^.!?]{0,40}\b(calls?|puts?|leaps)\b|\b(calls?|puts?|leaps) (?:loaded|locked|are printing|bought)\b/i;
const NO = /\b(?:not|never?|no|won't|wont|will not|can't|cant|cannot|don't|dont|doesn't|isn't|ain't|aint|nowhere|without|stop|unable|struggl(?:es?|ing)|fail(?:s|ed|ing)? to)\b[^.,;!?]{0,22}$/i;
const COMMITTED = /\b(?:hold(?:ing)?|loading|loaded|adding|added|accumulating|not selling|in it for|buy and hold|diamond hands|averaging)\b/i;
const FORWARD = /\b(?:will|gonna|going|anticipat(?:e|es|ing)|incoming|imminent|inevitable|on the table|on deck|around the corner|about to|due|brewing|start(?:s|ing)?|begins?|following|after|should|could|can|may|might|expect(?:s|ing)?|see(?:s|ing)?|by|before|into|next|soon|until|ahead|coming|then|hope(?:fully)?|think|bet|calling|wait(?:ing)?|wants?|looking|enjoy|prepare|ready|target|pt|be|for)\b/i;

// "Shoots straight to $115" from $205 is a slip or a joke, not a call.
const RISES = /\b(?:shoot|rip|fly|soar|moon|squeez|rall|climb|run|pump|recover|rebound|bounc|ris[ei]|up\b)/i;
const FALLS = /\b(?:drop|fall|crash|dump|tank|down\b|dip|sink|plung|below|under|sub\b)/i;

const num = (s) => Number(String(s).replace(/,/g, ''));
const says = (re, s) => {
  const m = s.match(re);
  return !!m && !NO.test(s.slice(0, m.index)) && !supposed(s.slice(0, m.index));
};

// The first believable price destination in a sentence. { no: true } when the
// sentence denies one or names prices on both sides of today's.
function targetIn(s, price, { far, soon }) {
  if (!/\d/.test(s)) return null;
  let best = null;
  let above = false;
  let below = false;
  for (const re of soon ? [...TARGETS, IN_MONTH] : TARGETS) {
    // "Watch for a break above 212, target 233" is going to 233.
    const rank = TARGETS.indexOf(re) < 2 ? 0 : 1;
    for (const m of s.matchAll(re)) {
      const v = num(m[1]);
      const at = m.index + m[0].indexOf(m[1]);
      if (!v || !price || v < price * 0.2 || v > price * (far ? 12 : 4)) continue;
      if (v >= 2025 && v <= 2050 && !/\$ ?$/.test(s.slice(0, at))) continue; // a year
      if (NOT_TARGET.test(s.slice(Math.max(0, m.index - 28), m.index + (m[0].length - m[0].trimStart().length)))) continue;
      if (RANGE.test(s.slice(Math.max(0, at - 8), at)) || supposed(s.slice(0, at))) continue;
      if (/^\s?(?:-|\u2013|to )?\s?\$?\d*\s?(?:support|resistance)/i.test(s.slice(at + m[1].length))) continue;
      if (NO.test(s.slice(0, at))) return { no: true };
      if ((v > price * 1.01 ? FALLS : v < price * 0.99 ? RISES : NO).test(s.slice(Math.max(0, m.index - 14), at))) return { no: true };
      if (v > price) above = true;
      else below = true;
      if (!best || rank < best.rank || (rank === best.rank && at < best.at)) best = { v, at, rank };
    }
  }
  return above && below ? { no: true } : best;
}

// Reads one post. `price` is the stock's price when it was written. Returns
// { dir, target, h, end, words, say } or null when it is not a clear, forward
// view. `say` is the sentence it was read from.
export function readPost(body, { ticker, price, said, today = said, earnings = null, tag = null } = {}) {
  if (!/\d/.test(body || '') && !mentionsTime(body || '')) return null;
  const { text, symbols } = partFor(body, ticker);
  if (!text || symbols > 3 || text.length > 900 || NOT_A_VIEW.test(text)) return null;
  const opts = { today, social: true, earnings };
  const others = [...text.matchAll(INTRODUCED)].map((m) => m[1]).filter((x) => x !== ticker);
  const parts = text.split(/(?<=[.!?\u2026])\s+|\s*[\n\r]+\s*|(?<=\.{2,})\s*/).filter((x) => x.trim());
  let when = null;
  let target = null;
  let up = false;
  let down = false;
  let intraday = false;
  let together = false; // the price and the time come from one sentence
  let say = null;
  for (const p of parts) {
    if (ASKING.test(p.trim()) || HAPPENED.test(p) || WISHING.test(p) || HEARSAY.test(p)) continue;
    if (others.some((x) => new RegExp(`\\b${x}\\b`).test(p))) continue;
    const w = whenOf(p, said, opts);
    // Calls about today or tomorrow are day trading, not an outlook.
    const days = w && w.end ? daysUntil(w.end, said) : null;
    if (w ? days != null && days <= 1 : INTRADAY.test(p)) {
      intraday = true;
      continue;
    }
    const t = targetIn(p, price, { far: !!w && w.h === 'long', soon: days != null && days <= 200 });
    if (t && (t.no || (t.v > price && TURNS.test(p)))) continue;
    const words = { up: says(UP, p), down: says(DOWN, p) };
    const opt = w && !/\b(?:sold|sell(?:ing)?|covered|short(?:ing)?|wrote|writing)\b/i.test(p) ? p.match(LONG_OPTION) : null;
    if (opt) words[/^p/i.test(opt[1] || opt[2]) ? 'down' : 'up'] = true;
    let dir = 0;
    if (t) dir = t.v > price * 1.01 ? 1 : t.v < price * 0.99 ? -1 : 0;
    else if (w && (opt || FORWARD.test(p) || w.h === 'long')) dir = words.up === words.down ? 0 : words.up ? 1 : -1;
    // "Rug pull this week or straight to 125" is not a call.
    if (t && words.up !== words.down && words.up !== dir > 0 && /\bor\b/i.test(p)) continue;
    if (!dir && !t && w && w.h === 'long' && !words.up && !words.down && tag && COMMITTED.test(p)) dir = tag === 'Bullish' ? 1 : -1;
    if (!dir) {
      if (w && !when && !w.past) when = w;
      continue;
    }
    if (dir > 0) up = true;
    else down = true;
    say = say || p;
    // A price that comes with its own date says more than one without.
    if (t && (!target || (w && !together))) {
      [target, together] = [t.v, !!w];
      if (w) say = p;
    }
    if (w && (!when || !when.used)) when = { ...w, used: true };
  }
  if (up === down) return null; // nothing said, or both ways
  if (when && when.past) return null;
  if (!when && (!target || intraday)) return null;
  // "Back to 140 soon. Will be huge in 2030" does not say 140 in 2030.
  if (target && !together && when && when.h === 'long' && Math.abs(target / price - 1) < 0.2) target = null;
  // A tag that contradicts the reading means the post was sarcastic, misread or
  // hoping for a dip to buy.
  if (tag && (tag === 'Bullish') !== up) return null;
  return { dir: up ? 1 : -1, target, h: when ? when.h : null, end: when ? when.end : null, words: when ? when.words : null, say };
}

// How a post is shown: all of it, or for a long one the part that says it.
const SHOWN = 240;
const tidy = (s) => cleanCopy(String(s || '').replace(/(\d) ?[\u2013\u2014] ?(\$?\d)/g, '$1-$2')).replace(/\s+/g, ' ').trim();
export function quoteOf(body, say) {
  const s = tidy(decode(body));
  if (s.length <= SHOWN) return s;
  const plain = s.replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"');
  // The sentence had its cashtags taken out, so any may stand between its words.
  const words = tidy(say).split(' ').slice(0, 6).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const at = Math.max(0, plain.search(new RegExp(`(?:\\$[\\w.]+ )*${words.join('(?: \\$[\\w.]+)* ')}`)));
  const from = at + (say || '').length <= SHOWN ? 0 : at;
  const cut = s.slice(from, from + SHOWN);
  return `${from ? '... ' : ''}${from + SHOWN < s.length ? `${cut.replace(/\s+\S*$/, '')} ...` : cut}`;
}

// ---------- a ticker's stream ----------
// What is kept per stock, so the sample builds up over days:
//   spans  which posts were read, as [lowest, highest] post numbers, newest first
//   days   how many of them were written on each day
//   end    nothing older is worth reading
//   views  the ones that look ahead
const KEEP_DAYS = 21;
const MAX_KEEP = 90;
const inside = (spans, id) => spans.find(([lo, hi]) => id >= lo && id <= hi);
function addSpan(spans, lo, hi) {
  const apart = spans.filter((s) => s[1] < lo || s[0] > hi);
  const met = spans.filter((s) => !apart.includes(s));
  return [...apart, [Math.min(lo, ...met.map((s) => s[0])), Math.max(hi, ...met.map((s) => s[1]))]].sort((a, b) => b[1] - a[1]).slice(0, 8);
}

// Only about one post in thirty looks ahead. Until a stock has a fair number
// of them, or a lot has been read, it is worth going further back.
const WANT = 16;
const MOST = 450;
const readSoFar = (s) => Object.values(s.days).reduce((n, x) => n + x, 0);
export const canDig = (s) => !!(s && s.spans.length && (!s.end || s.spans.length > 1) && s.views.length < WANT && readSoFar(s) < MOST);

// Reads the newest `pages` and the most liked posts, then up to `extra` pages
// further back than any visit before. `pages: 0` only goes further back.
export async function fetchPosts(ticker, { price, today, earnings, known = null, pages = 3, extra = 0 } = {}) {
  const get = async (q) => (await getJSON(`${API}/symbol/${encodeURIComponent(ticker.replace('-', '.'))}.json${q}`, { headers }, 9000)).messages || [];
  const opts = { price, today, earnings };
  // Reads back from post `from`. What was read before is jumped over, or with
  // `jump` off ends the reading.
  const pull = async (n, from, { spans, end }, jump) => {
    const got = { raw: [], span: null, end: false, error: null };
    let lo = from;
    let hi = from;
    for (let i = 0; i < n; i++) {
      const old = lo && inside(spans, lo);
      if (old && !jump) break;
      if (old) lo = old[0];
      if (old && end && old === spans[spans.length - 1]) break;
      try {
        const msgs = await get(lo ? `?max=${lo}` : '');
        got.raw.push(...msgs);
        const last = msgs[msgs.length - 1];
        if (last) {
          hi = hi || msgs[0].id;
          lo = Math.min(lo || last.id, last.id);
        }
        got.end = msgs.length < 20 || daysUntil(today, String(last.created_at).slice(0, 10)) > KEEP_DAYS;
      } catch (e) {
        got.error = e;
      }
      if (got.end || got.error) break;
    }
    got.span = hi ? [lo, hi] : null;
    return got;
  };
  const none = { spans: [], end: false };
  let store = known;
  if (pages) {
    const got = await pull(pages, null, known || none, false);
    if (got.error && !got.raw.length) throw got.error;
    const liked = await get('?filter=top').catch(() => []);
    store = mergePosts(ticker, got.raw, { ...opts, ...got, known, liked });
    if (got.error) return store;
  }
  if (!extra || !canDig(store)) return store;
  const got = await pull(extra, store.spans[0][0], store, true);
  if (got.error && !got.raw.length && !pages) throw got.error;
  return mergePosts(ticker, got.raw, { ...opts, ...got, known: store });
}

export function mergePosts(ticker, raw, { price, today, earnings, known, liked = [], span = null, end = false }) {
  const old = known || { spans: [], days: {}, end: false, views: [] };
  const recent = (d) => daysUntil(today, d) <= KEEP_DAYS;
  const seen = new Set(old.views.map((v) => v.i));
  const views = old.views.filter((v) => recent(v.d));
  const days = Object.fromEntries(Object.entries(old.days).filter(([d]) => recent(d)));
  const once = new Set();
  const look = (m, count) => {
    if (!m || !m.id || once.has(m.id)) return;
    once.add(m.id);
    const said = String(m.created_at || '').slice(0, 10);
    if (!said || !recent(said)) return;
    if (count && !inside(old.spans, m.id)) days[said] = (days[said] || 0) + 1;
    if (seen.has(m.id)) return;
    const user = m.user || {};
    if (user.official || (user.classification || []).includes('official')) return;
    const at = Number(((m.prices || []).find((p) => p.symbol === ticker) || {}).price) || price;
    const tag = m.entities && m.entities.sentiment ? m.entities.sentiment.basic : null;
    const r = readPost(m.body, { ticker, price: at, said, today, earnings, tag });
    if (!r) return;
    views.push({ i: m.id, u: user.username, f: user.followers || 0, l: m.likes ? m.likes.total || 0 : 0, d: said, p: at || null, x: r.dir, g: r.target, h: r.h, e: r.end, w: r.words, b: quoteOf(m.body, r.say) });
  };
  raw.forEach((m) => look(m, true));
  liked.forEach((m) => look(m, false));
  views.sort((a, b) => b.i - a.i);
  const ids = raw.map((m) => m.id);
  const [lo, hi] = span || [Math.min(...ids), Math.max(...ids)];
  let spans = raw.length || span ? addSpan(old.spans, lo, hi) : old.spans;
  // Past the end there is only what is too old to count.
  if (end) spans = spans.filter((s) => s[1] >= lo);
  return { spans, days, end: end || old.end, views: views.slice(0, MAX_KEEP) };
}

const median = (a) => {
  if (!a.length) return null;
  const s = [...a].sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

// The crowd's side in a time frame needs a few voices and a clear majority.
export const MIN_POSTS = 4;
export const lean = (up, down) => {
  const n = up + down;
  if (n < MIN_POSTS) return null;
  const share = up / n;
  return share >= 0.65 ? 1 : share <= 0.35 ? -1 : 0;
};

// Posts with foul language are counted but never shown.
const FOUL = /\b(?:fuc?k\w*|f[u*]+ck\w*|sh[i*]t\w*|bullsh\w*|bitch\w*|cunt\w*|dick\w*|dildo\w*|bastard\w*|cock(?:suck\w*)?|pussy|asshole\w*|ass(?:es)?|whore\w*|slut\w*|fag\w*|retard(?!ant)\w*|nigg\w*|rap(?:e|ed|ist)|tits?|cum(?![- ]div)|porn\w*|nazi\w*|hitler|mentally (?:ill|disabled|challenged)|kill (?:yo)?urself|kys)\b/i;

// Kept posts, counted by time frame. One vote per person, their newest.
export function crowdView(store, { price, today, horizonOf }) {
  const out = { read: readSoFar(store), from: Object.keys(store.days).sort()[0] || null };
  const live = (store.views || [])
    .filter((v) => !v.e || v.e >= today)
    .map((v) => ({ ...v, h: v.e ? horizonOf(daysUntil(v.e, today)) : v.h }));
  for (const h of ['weeks', 'near', 'long', 'none']) {
    const users = new Set();
    const mine = live.filter((v) => (v.h || 'none') === h && !users.has(v.u) && users.add(v.u));
    const up = mine.filter((v) => v.x > 0).length;
    const down = mine.length - up;
    const goals = mine.map((v) => v.g).filter((g) => g && price && g > price * 0.2 && g < price * 12);
    const pick = mine.filter((v) => !FOUL.test(v.b)).sort((a, b) => (b.g ? 1 : 0) - (a.g ? 1 : 0) || Math.log10(b.f + 10) + b.l / 4 - (Math.log10(a.f + 10) + a.l / 4)).slice(0, 4);
    out[h] = {
      up,
      down,
      lean: lean(up, down),
      // The middle of two prices is nobody's view, so it takes three.
      target: goals.length >= 3 ? median(goals) : null,
      low: goals.length ? Math.min(...goals) : null,
      high: goals.length ? Math.max(...goals) : null,
      targets: goals.length,
      posts: pick.map((v) => ({ user: v.u, date: v.d, dir: v.x, target: v.g || null, words: v.w || null, end: v.e || null, text: v.b, link: `https://stocktwits.com/${encodeURIComponent(v.u)}/message/${v.i}` })),
    };
  }
  return out;
}

// ---------- StockTwits' own polls ----------
export function parsePolls(messages) {
  const out = [];
  for (const m of messages || []) {
    const p = m && m.entities && m.entities.discussable ? m.entities.discussable.poll : null;
    if (!p || !Array.isArray(p.choices) || !p.total_votes) continue;
    out.push({
      i: m.id,
      d: String(m.created_at || '').slice(0, 10),
      s: (m.symbols || []).map((x) => x.symbol),
      q: cleanCopy(decode(p.question)).split('\n')[0].replace(/\s+/g, ' ').trim(),
      n: p.total_votes,
      c: p.choices.map((c) => [cleanCopy(decode(c.title)).trim(), c.percent]).filter((c) => !/^show me/i.test(c[0])),
      x: String(p.expires_at || '').slice(0, 10),
    });
  }
  return out;
}

export const POLL_DAYS = 150;
export async function fetchPolls(known, today, pages = 3) {
  const list = new Map((known || []).map((p) => [p.i, p]));
  let max = null;
  for (let i = 0; i < (known && known.length ? 1 : pages); i++) {
    const j = await getJSON(`${API}/user/StocktwitsPolls.json${max ? `?max=${max}` : ''}`, { headers }, 9000);
    const msgs = j.messages || [];
    for (const p of parsePolls(msgs)) list.set(p.i, p); // vote counts move while a poll is open
    if (msgs.length < 20) break;
    max = msgs[msgs.length - 1].id;
  }
  return [...list.values()].filter((p) => daysUntil(today, p.d) <= POLL_DAYS).sort((a, b) => b.i - a.i);
}

// Polls that look ahead. Quizzes about the reader ("which type of investor are
// you") and polls whose question has been settled are left out.
const LOOKS_AHEAD = /\b(?:expect|think|next|will|return|most bullish|bullish on|long term|bottom(?:ed)?|hold it for|own one|going from here|buying|react|happens|by the end|before the end|good or bad|feeling about|reward)\b/i;
const SETTLED = /\b(?:after the close today|reports? earnings (?:today|wednesday|after)|this week|tonight|tomorrow|on wednesday|on friday|friday's|today)\b/i;
export function pollsFor(polls, ticker, today) {
  const out = [];
  for (const p of polls || []) {
    if (ticker ? !p.s.includes(ticker) : p.s.length && !p.s.includes('SPY')) continue;
    if (p.n < 300) continue;
    const w = whenOf(p.q, p.d, { today });
    if (w ? w.past : !LOOKS_AHEAD.test(p.q)) continue;
    // Without a date in it, a poll is about the days around it.
    const age = daysUntil(today, p.d);
    if (!w && (age > (pollLean(p.c) ? 30 : 10) || (SETTLED.test(p.q) && age > 2))) continue;
    // A "which of these" poll is about this stock only through its own answer.
    const mine = p.s.length > 2 && ticker ? p.c.find((c) => new RegExp(`\\$${ticker.replace('.', '\\.')}\\b`).test(c[0])) : null;
    if (p.s.length > 2 && ticker && !mine && !/\b(?:stocks? like|have|are)\b/i.test(p.q)) continue;
    out.push({ q: p.q, date: p.d, votes: p.n, choices: p.c, h: w ? w.h : null, end: w ? w.end : null, words: w ? w.words : null, pick: mine ? mine[0] : null, link: `https://stocktwits.com/StocktwitsPolls/message/${p.i}` });
  }
  return out;
}

// "Up more than 3%" and "Flat to up 3%" against the two down answers.
export function pollLean(choices) {
  const sum = (re) => choices.filter((c) => re.test(c[0])).reduce((s, c) => s + c[1], 0);
  const up = sum(/\b(?:up|more bullish|good|yes, the bottom|rall)/i);
  const down = sum(/\b(?:down|more bearish|bad|more downside|drop)/i);
  return up + down >= 60 ? { up, down } : null;
}

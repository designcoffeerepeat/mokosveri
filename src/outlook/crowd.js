// What the crowd on StockTwits expects next, as opposed to how loud it is
// (the Buzz page covers that). Two sources:
//   posts  only the ones that say where the price goes AND by when, or name a
//          price. A plain Bullish tag, a question, a day trade, an option bot or
//          a shared article does not count.
//   polls  StockTwits' own polls, which draw thousands of votes and often ask
//          about "next week", "in December" or "the next 12 months".
import { whenOf, daysUntil, mentionsTime } from './horizons.js';
import { goalIn, plain, supposed, NO, DOUBT } from './goal.js';
import { getJSON, BROWSER_UA } from '../util.js';
import { decode } from '../sources/news.js';
import { cleanCopy } from '../analysis/summary.js';

const API = 'https://api.stocktwits.com/api/2/streams';
const headers = { 'User-Agent': BROWSER_UA, Accept: 'application/json' };

// ---------- reading one post ----------
const CASHTAG = /\$([A-Za-z]{1,6}(?:\.[A-Za-z]{1,2})?)\b/g;

// "Going higher next week, similar to $CVNA" is not about Carvana.
const COMPARED = /\b(?:similar to|just like|same as|unlike|compared (?:to|with)|vs\.?|versus|reminds me of)\s*$/i;
const BESIDE = /\b(?:like|than|over|with|next to)\s*$/i;

// Tickers that are also words people shout.
const WORD = /^(?:ALL|ANY|ARE|BIG|CAN|DAY|EAT|FAST|FOR|FUN|GAIN|GOOD|HAS|HOPE|KEY|LIFE|LIVE|LOVE|LOW|MAIN|NEW|NICE|NOW|ONE|OPEN|OUT|PAY|PLAY|REAL|RUN|SAFE|SEE|TRUE|WELL|YOU)$/;

// "A $255 pt from $MS", "the $GS forecast": the bank as an analyst, not as a stock.
const BROKER = /^(?:GS|MS|JPM|BAC|C|WFC|UBS|DB|BCS|HSBC|JEF|EVR|PIPR|RJF|RY|TD|BMO|NMR)$/;
const FROM_BROKER = /\b(?:pt|targets?|ratings?|upgraded?|downgraded?|forecast|initiated|coverage|note|call|report|analysts?)(?: \$?\d[\d.,]*)? (?:from|by|at) $/i;
const BROKER_SAYS = /^(?:'s)? (?:\w+ )?(?:forecasts?|upgrade[sd]?|downgrade[sd]?|raise[sd]?|cuts?|initiate[sd]?|reiterate[sd]?|maintain(?:s|ed)?|analysts?|says|sees)\b/i;
// "Up thanks to $PLTR and $SNOW deals" is about neither.
const PASSING = /\b(?:[Tt]hanks to|[Dd]ue to|[Bb]ecause of|(?:deals?|partner\w*|contracts?) with)(?: \$[A-Z]{1,5},?(?: (?:and|amd|&))?)* $/;

// "Bernstein reiterated an Outperform on $VST with a 182 target": the target
// is the bank's, though the bank stands in front of the cashtag.
const PASSED_ON = /\b(?:analysts?|(?:reiterat|initiat|upgrad|downgrad)(?:e[sd]?|ing)|(?:rais|cut|lower|hik)(?:es?|ed|s|ing)? (?:its |their |the |his |her )?(?:price )?targets?)\b[^.!?]*$/i;

// The part of a post that is about this ticker. Text after "$TSLA" is Tesla's
// until the next cashtag, a run of cashtags shares what follows, and text in
// front of the first one belongs to all of them. What follows a stock that is
// only compared to belongs to nobody.
export function partFor(body, ticker) {
  let s = decode(String(body || '')).replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/~(?=\s?\$?\d)/g, '').replace(/\s+/g, ' ').trim();
  let names = new Set([...s.matchAll(CASHTAG)].map((m) => m[1].toUpperCase()));
  if (names.size > 1) {
    s = s.replace(CASHTAG, (x, name, at) => {
      const before = s.slice(0, at);
      return PASSING.test(before) || (BROKER.test(name) && (FROM_BROKER.test(before) || BROKER_SAYS.test(s.slice(at + x.length)))) ? name : x;
    });
    names = new Set([...s.matchAll(CASHTAG)].map((m) => m[1].toUpperCase()));
  }
  // "$AMD $NVDA AMD to 500, NVDA to 200": there the bare names tell them apart.
  if (names.size > 1) s = s.replace(/(?<![$\w.])[A-Z]{3,5}(?![a-z.]\w|\w)/g, (x) => (names.has(x) && !WORD.test(x) ? `$${x}` : x));
  const tags = [...s.matchAll(CASHTAG)];
  if (!names.has(ticker)) return { text: names.size ? '' : s, symbols: names.size, alone: false };
  if (names.size === 1) return { text: tags.every((m) => COMPARED.test(s.slice(0, m.index))) ? '' : s.replace(CASHTAG, ' ').replace(/\s+/g, ' ').trim(), symbols: 1, alone: true };
  const out = [];
  let run = [];
  let alone = true;
  tags.forEach((m, i) => {
    const before = s.slice(0, m.index);
    const name = m[1].toUpperCase();
    if (run.includes(name)) run = []; // named again to say something of its own
    if (!COMPARED.test(before) && !(i && BESIDE.test(before)) && !PASSED_ON.test(before)) run.push(name);
    const text = s.slice(m.index + m[0].length, i + 1 < tags.length ? tags[i + 1].index : s.length);
    if (/^[\s,&/+|]*(?:and\s*)?$/i.test(text) && i + 1 < tags.length) return; // the run goes on
    if (run.includes(ticker)) {
      out.push(text);
      alone = alone && run.length === 1;
    }
    run = [];
  });
  if (out.length) out.unshift(s.slice(0, tags[0].index));
  return { text: out.filter((x) => x.trim()).join(' | ').replace(/\s+/g, ' ').trim(), symbols: names.size, alone };
}

// Bots, adverts, option-flow feeds, shared articles and other people's calls.
const NOT_A_VIEW = /https?:\/\/(?!\S*stocktwits)|\b(?:market recap|link in bio|newsletter|subscribe|discord|telegram|whatsapp|join (?:us|my|our)|visit our|get alerts|flow alert|golden sweeps?|(?:call|put) buyers|contract selected|(?:buy|entry|target) zone|trade ideas?|off-exchange|contracts traded|open interest|(?:at|hit|hits|lifted) the (?:ask|bid|mid|offer)\b|(?:call|put) prints?|p\/l ratio|support \/ resistance levels|top pick (?:at|by|from)|trade successful|closed all (?:\w+ )?positions|blocks? of \d|net (?:bullish|bearish)|(?:call|put) (?:selling|sweeps?)|put\/call ratio|insiderfinance|ask buys?|bid sells?|in premium|options? (?:premium|flow|money)|call premium|directional premium|vwap|marketfairvalue|stocksent|analysts?|(?:street|consensus|average|avg|mean|median)(?:'s)? (?:\w+ |\$?\d+ )?(?:price )?targets?|(?:buy|sell|hold|outperform|overweight|underweight|neutral) rating|price targets? (?:raised|cut|lowered|hiked)|(?:rais|cut|lower|maintain|reiterat|initiat|upgrad|downgrad|trimm)(?:e|s|es|ed|ing)?\b.{0,40}\b(?:target|rating|estimate)|equal[- ]?weight|overweight|underweight|(?:market|sector|peer)[- ]?perform|(?:rais|cut|lower|hik|bump|trim)(?:s|es|ed|med)? (?:its |their |the )?(?:price )?pts?\b|(?:call|put) trades?|hit for \$[\d.]+ ?[km]|breakeven at (?:[a-z]{3} \d+ )?exp\w*|benzinga|jp ?morgans?|goldman|morgan stanley|wedbush|citigroup|jefferies|mizuho|piper sandler|barclays|evercore|oppenheimer|bernstein|cantor|needham|stifel|wells fargo|bank of america|bofa|b of a|raymond james|deutsche bank|rosenblatt|keybanc|kbw|keefe|rbc|ubs|hsbc|td cowen|cowen|truist|susquehanna|loop capital|guggenheim|baird|william blair|wolfe research|tigress|wainwright|canaccord|macquarie|nomura|scotiabank|btig|benchmark co\w*|da davidson|craig-hallum|citi)\b|\((?:nasdaq|nyse|amex|otc\w*) ?: ?[a-z.]+\)/i;
const INTRADAY = /\b(?:today|this (?:morning|afternoon|session)|(?:after|by|before) lunch|power hour|(?:next|within the|in an) hour|noon|midday|(?:by|before|into|til+|until|near|at) (?:the )?(?:close|open|bell)|eod|end of (?:the )?day|day'?s end|rest of the day|pre-?market|after ?hours|0dte|overnight|tonight|\d{1,2}(?::\d\d)? ?(?:am\b|pm\b|[ap]\.m))/i;
const ASKING = /^(?:does|do (?:you|we|i)|is (?:this|it|there)|are (?:we|you|they)|can (?:we|i|you|someone|anyone)|what|when|where|who|why|how|anyone|which|should (?:i|we)|can (?:this|it)|will (?:it|this|we|they|he|she|the|there|that)|imagine|could (?:this|it|we)|if (?:everyone|everybody|only|all of))\b|\?[\s!?.$]*$/i;
const WILL_IT = /^Will [A-Z]\w+ [a-z]/;
// What other people say, mostly quoted to laugh at them.
const HEARSAY = /\b(?:guys?|people|those|everyone|everybody|someone|somebody|investors|traders|buyers|bulls|bears|shorts|longs|they|clowns?|idiots?|folks)\b[^.,;!?]{0,25}\b(?:wait(?:s|ing)? for|say(?:s|ing)?|said|call(?:s|ing) for|think(?:s|ing)?|thought|claim(?:s|ed|ing)?|scream(?:s|ing)?|yell(?:s|ing)?|wants?)\b|\b(?:said|says|claimed|predicted)\b(?:[^.!?]|\.(?=\d)){0,60}\b(?:it|this|we|they|stock) would\b/i;
// "Up to 130 before a major pullback" is a view both ways.
const TURNS = /\bbefore (?:a |the |another |its |any )?(?:next |big |major |massive |huge |real |deep )*(?:pull ?-?back|crash|drop|dump|correction|rug ?pull|collapse|sell-?off|fall)\b/i;
// "Fills the gap at 23 before it breaks 31" is one too.
const FIRST = /(\d[\d.,]*)(?: (?:again|first|area|range))? before (?:it|we|this|going|heading|breaking|hitting)\b[^\d.;!?]{0,30}(\d[\d.,]*)/i;
const bothWays = (p, price) => {
  const [, a, b] = (p.match(FIRST) || []).map((x) => Number(String(x).replace(/,|\.$/g, '')));
  return a > 0 && b > 0 && a > price !== b > price;
};
// Another company the post introduces: "Agility Robotics (AGLT) could 10x".
const INTRODUCED = /\b[A-Z][a-z]+ \(([A-Z]{2,5})\)/g;
// What they would like is not what they think will happen.
const WISHING = /\bfingers crossed\b|\bwould be an?\b[^.!?]{0,20}\b(?:miracle|dream|blessing)\b|\bwould be (?:so |the |really |very |a |pretty )*(?:funn\w+|hilarious|nice|great|sweet|awesome|amazing|wild|crazy|cool|lovely|insane|epic|perfect)\b|\b(?:hop(?:e|ed|ing)|wish(?:ing)?|pray(?:s|er|ers|ing)?|please|pls|plz|(?:would|'d) love|all i want|dear santa|dare|(?:(?:i|we) (?:just |really )?need (?:it |this )?|just need (?:it|this) )to|i dream|magically|(?:wanna|want to|would like to|'d like to) see|i want (?:it|this|\$?[a-z]{2,5}|the (?:price|stock)) to (?:be|go|stay|drop|fall|dip|sit)|all (?:i'?m|i am) asking|(?:may|might) as well|just (?:go|drop|fall|get|hit|crash|dump|moon|run|rip|break|pop|give|let)\b[^.;!?]*\balready)\b|(?:^|[,.!?] )come on\b(?! down| up)/i;
const HAPPENED = /\bby now\b|\blast (?:time|week|month|year|summer|winter|cycle|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\w*\b|\byears? ago\b|\b(?:reached|hit|met|passed|smashed|achieved)\b[^.!?]{0,24}\btargets?\b|\b(?:i called|since my|told you|remember when|used to be|(?:i|we) (?:really |honestly )?thought|(?:thought|thinking|figured|assumed|guessed|believed) (?:it|this|that|we|they)(?:'d| would| was| were)|(?:i|we)(?:'ve| have)? (?:seen|saw)|closed (?:up|down|green|red|higher|lower)|took (?:an?|\d+|the|about|over|nearly) [^.!?]{0,20}\b(?:days?|weeks?|months?|years?))\b|\bclosed [+-]\d/i;

// "Stocks will bounce back next year" is about all of them.
const MARKET = /(?:^|[,;:|] ?|\b(?:that|because|think|shows|believe|and|but) )(?:the (?:whole |entire |overall |broader |stock )*markets?|markets|stocks|equities) (?:\w+ )?(?:will|would|could|should|is|are|loves?|tends?|can|may|might|going|gonna|has|have|goes)\b/i;
// "This only ends green if the Fed stops", "a quick drop to 400 would be a gift".
const WHAT_IF = /\bneeds? (?:a |another )?\d+ ?(?:%|percent|x)[^.!?]*\bto get\b|\bground to cover\b|\bonly\b[^.,;!?]*\bif\b|\b(?:an?|any|another)(?: [\w-]+){0,2} (?:pull ?-?back|drop|dip|fall|run|rally|spike|correction|return|move|push|break|(?:re)?test|touch)\b(?:[^.,;!?]|[.,](?=\d)){0,30}\bwould\b(?! (?:not|be no)\b)|\b(?:it|this|stock) (?:gets to|hits|reaches|touches|goes to) \$?\d[\d.,]*k? and i\b|\bcould [^.!?;]{3,70}\band (?:it |this )?(?:would |will |'d |'ll )?still (?:drop|fall|dump|tank|sell off|(?:trade|be|go|end|close|finish|open) (?:red|down|lower|flat))\b/i;
// "ZETA likely to 3x next year", in a post about another stock.
const ANOTHER = /^([A-Z]{3,5}) (?:is|will|likely|looks|going|gonna|could|should|can|may|might|has|to|a|20[2-9]\d)\b/;
const OVER_AT = /[a-z] (?:over at|(?:check out|look(?:ing)? at|(?:switch|rotat)\w+ (?:in)?to|opp\w*ty (?:over )?(?:at|in|with))) \$?([A-Z]{3,5})\b(?![ ,.!]+[A-Z]{2})/;
const NOT_A_NAME = /^(?:THIS|THAT|THEY|NEXT|JUST|IMO|IMHO|EOY|EOW|EOM|EOD|ATHS?|EPS|CEO|CFO|FDA|FED|SEC|DOJ|FTC|LOL|LMAO|BTW|FOMO|USA|GDP|CPI|PPI|MACD|RSI|ETFS?|IPO|YOLO|BUY|SELL|HOLD|HODL|MOON|BULLS?|BEARS?|LONG|SHORT|CALLS|PUTS|STOCK|PRICE|SANTA|TRUMP|ELON|WHAT|SUCH|QUITE|LIKE|MAKE|TAKE|HAVE|WAIT|ITS|NOT|GET|HIT|EARLY|LATE|MID|END|YEAR|SINCE|UNTIL|INTO|FROM|HUGE|JAN|FEB|MAR(?:CH)?|APR(?:IL)?|MAY|JUNE?|JULY?|AUG|SEPT?|OCT|NOV|DEC)$/;

const UP = /\b(?:bullish|moon(?:ing|s|shot)?|rip(?:s|ping)?|rall(?:y|ies|ying)|squeez(?:e|es|ing)(?! (?:their|its|our|margins?|nim|profits?|consumers?|customers?|down\w*|lower))|melt(?:s|ing)?[- ]?up|break(?:ing|s)? ?out|breakout|fly(?:ing)?|soar(?:s|ing)?|pump(?:s|ing)?|explod(?:e|es|ing)|bounc(?:e|es|ing)(?: back)?|rebound|recover(?:s|y)?|skyrocket|doubl(?:e|es|ing)(?![ -](?:digit|bottom|top|check|dip|edged))|tripl(?:e|es|ing)|multi-?bagger|(?<![\d.])(?:2|3|4|5|10)(?:x|-bagger| bagger)(?! (?:growth|revenue|sales|earnings|orders|leverag))|(?<!\bsell (?:any|every|the|each|all|on) )green(?! light)|new (?:highs?|ath)|all[- ]time highs?|ath|(?:go|going|goes|head(?:ed|ing)?|trend(?:ing)?|move|moving|much|way|a lot|significantly|back) (?:higher|up)(?! (?:premium|rates?|costs?|volume|risk|yields?|taxes|interest|expenses|capex|debt))|higher from here|(?:big|huge|massive|monster|great|good|amazing|incredible) (?:run|year|move|gains?|upside|winner|for|20[2-9]\d)|be (?:huge|massive|epic|insane|a winner|a monster|amazing|great)|winners?|(?:do|does|doing|perform) (?:extremely |very |really |so )?well|outperform(?:s|ing|ance)?|parabolic|to the moon|run(?:s|ning)? up|santa(?: claus)? rally|upward (?:momentum|move|trend|pressure)|undervalued|start (?:to )?run(?:ning)?|will run|gonna run)\b/i;
const DOWN = /\b(?:bearish|drop(?:s|ping)?|dump(?:s|ing)?|crash(?:es|ing)?|tank(?:s|ing)?|(?<!\b(?:this|the|next|last|by|in|early|late|until|since|before) )fall(?! of)|falls|falling(?! wedge)|plung(?:e|es|ing)|sink(?:s|ing)?|bleed(?:s|ing)?|collaps(?:e|es|ing)|red|(?:go|going|goes|head(?:ed|ing)?|trend(?:ing)?|move|moving|much|way|a lot|significantly|back|smacked|get's smacked|knocked) (?:lower|down)|lower from here|sell-?off|sell the news|correction|(?<!healthy )pull-? ?back|smacked|dilut(?:e|es|ed|ion|ing)|(?:a lot |much |far )?worse|bankrupt(?:cy)?|death spiral|get(?:ting)? killed|squeez(?:e|es|ing) (?:down\w*|lower)|(?:to|goes) (?:zero|0)|single[- ]digit(?:s|(?: share)? prices?)|new lows?|lower lows?|back to (?:the )?lows|grinch|bear market|overvalued|cut in half|halve|rug ?pull|dead money|worthless|underperform)\b/i;
// An option they bought is a dated bet on a direction.
const LONG_OPTION = /\b(?:bought|buying|opened|in (?:with|on|for)|load(?:ed|ing)|holding|grabbed|added|adding|got|picked up|rolled into|rolling (?:it )?into|long|my|calls? loaded|puts? loaded)\b(?:[^.!?]|\.(?=[\dx])){0,40}(?:\b(calls?|puts?|leaps)|(?<=\d ?)([cp]))\b(?!\/)|\b(calls?|puts?|leaps) (?:loaded|locked|are printing|bought)\b/i;
const NOT_LONG = /\b(?:sold|sell(?:ing)?|covered|short(?:ing)?|wrote|writing|had(?! to)|worthless|left on)\b/i;
const COMMITTED = /\b(?:hold(?:ing)?|loading|loaded|adding|added|accumulating|not selling|in it for|buy and hold|diamond hands|averaging)\b/i;
const FORWARD = /\b(?:will|gonna|going|anticipat(?:e|es|ing)|incoming|imminent|inevitable|on the table|on deck|around the corner|about to|due|brewing|start(?:s|ing)?|begins?|following|after|should|could|can|may|might|expect(?:s|ing)?|see(?:s|ing)?|by|before|into|next|soon|until|ahead|coming|then|hope(?:fully)?|think|bet|calling|wait(?:ing)?|wants?|looking|enjoy|prepare|ready|target|pt|be|for)\b/i;

const says = (re, s) => {
  const m = s.match(re);
  const before = m ? plain(s.slice(0, m.index)) : '';
  return !!m && !NO.test(before) && !DOUBT.test(before) && !supposed(before) && !/\bthe \$?\d[\d.,]*s? $/i.test(before); // "the 118 plunge" is over
};

// A view without a price has to be short and plain, with its direction close to
// its date. In long sentences the two are mostly about different things.
// "Capacity goes up 30% in 2027", "watching for a breakout this week", "SPY
// falling back to the lows": the direction is not this stock's, or not yet a view.
const [UPS, DOWNS] = [UP, DOWN].map((re) => new RegExp(re.source, 'gi'));
const NOT_ITS = /\b(?:premiums?|capacity|revenues?|sales|demand|production|output|investments?|spending|capex|orders|deliveries|shipments|backlog|margins?|profits?|costs?|subscribers|(?:checking|watching|waiting) (?:for|on|to see)|(?:spy|spx|qqq|iwm|ndx|nasdaq|s&p|dow|btc|bitcoin)|they(?: will|'ll| would|'d)? be (?:doing|making|producing|selling|shipping))\b[^.,;!?]{0,40}$|\bmarkets?(?! (?:makers?|cap|leader)\b)(?: (?!(?:it|this|we|i|and|so|then)\b)[\w'-]+){0,3} $/i;
function plainly(p, w, dir) {
  const at = p.toLowerCase().indexOf(w.words.toLowerCase());
  const apart = p.length <= 110 ? 40 : p.length <= 170 ? 15 : -1;
  return at < 0 || [...p.matchAll(dir > 0 ? UPS : DOWNS)].some((m) => m.index - at - w.words.length <= apart && at - m.index - m[0].length <= apart && !NOT_ITS.test(p.slice(0, m.index)));
}

// Longer quotes are somebody else's words: "..." of four words or more.
const unquoted = (s) => {
  const bits = s.split('"');
  if (bits.length < 3 || bits.length % 2 === 0) return s;
  const own = bits.map((x, i) => (i % 2 && x.trim().split(/\s+/).length > 3 ? ' ' : x)).join(' ').replace(/\s+/g, ' ').trim();
  return own.length > 12 ? own : s;
};
// A Shared Headline Looks Like This.
const isHeadline = (s) => {
  const words = s.split(/\s+/).filter((w) => /^[A-Za-z]{4}/.test(w));
  return words.length > 6 && words.filter((w) => /^[A-Z][a-z]/.test(w)).length / words.length > 0.8;
};

// A sentence may name two dates. The one right beside the price is its own, and
// one at the far end of a long sentence is not.
const BESIDE_IT = 50;
const TOO_FAR = 110;
function dateFor(p, spot, first, said, opts) {
  const after = p.slice(spot.end, spot.end + BESIDE_IT).replace(p.length > spot.end + BESIDE_IT ? /\S+$/ : /$^/, '');
  const before = p.slice(Math.max(0, spot.at - BESIDE_IT), spot.at).replace(spot.at > BESIDE_IT ? /^\S+/ : /$^/, '');
  const found = [whenOf(after, said, opts), whenOf(before, said, opts)];
  const gaps = [found[0] && after.indexOf(found[0].words), found[1] && before.length - before.lastIndexOf(found[1].words) - found[1].words.length];
  if (!found[0] && !found[1]) {
    const at = p.toLowerCase().indexOf(first.words.toLowerCase());
    return Math.max(at - spot.end, spot.at - at - first.words.length) > TOO_FAR ? null : first;
  }
  return !found[1] || (found[0] && gaps[0] <= gaps[1]) ? found[0] : found[1];
}

// Reads one post. `price` is the stock's price when it was written. Returns
// { dir, target, h, end, words, say } or null when it is not a clear, forward
// view. `say` is the sentence it was read from.
export function readPost(body, { ticker, price, said, today = said, earnings = null, tag = null } = {}) {
  if (!/\d/.test(body || '') && !mentionsTime(body || '')) return null;
  const { text: whole, symbols, alone } = partFor(body, ticker);
  if (!whole || symbols > (alone ? 6 : 3) || whole.length > 900 || NOT_A_VIEW.test(whole) || isHeadline(whole)) return null;
  const text = unquoted(whole);
  const opts = { today, social: true, earnings };
  const others = [...text.matchAll(INTRODUCED)].map((m) => m[1]).filter((x) => x !== ticker);
  const parts = text.split(/(?<=[.!?\u2026])\s+|\s*[\n\r]+\s*|(?<=\.{2,})\s*/).filter((x) => x.trim());
  // "1100 first target. Before Christmas." is one sentence.
  for (let i = parts.length - 1; i > 0; i--) {
    const w = parts[i].length < 30 && whenOf(parts[i], said, opts);
    if (w && parts[i].replace(/[^\w' -]/g, '').trim().length === w.words.length) parts.splice(i - 1, 2, `${parts[i - 1].replace(/[.!\s]+$/, '')} ${parts[i]}`);
  }
  let when = null;
  let target = null;
  let up = false;
  let down = false;
  let intraday = false;
  let together = false; // the price and the time come from one sentence
  let say = null;
  for (const [i, p] of parts.entries()) {
    if (/^\W*(?:please|pls|plz|so i can)\b/i.test(parts[i + 1] || '')) continue;
    if (ASKING.test(p.trim()) || WILL_IT.test(p.trim()) || HAPPENED.test(p) || WISHING.test(p) || HEARSAY.test(p) || WHAT_IF.test(p)) continue;
    if (others.some((x) => new RegExp(`\\b${x}\\b`).test(p))) continue;
    const subject = (p.match(ANOTHER) || [])[1];
    if (subject && subject !== ticker && !WORD.test(subject) && !NOT_A_NAME.test(subject)) continue;
    const other = (p.match(OVER_AT) || [])[1];
    if (other && other !== ticker && !NOT_A_NAME.test(other)) continue;
    let w = whenOf(p, said, opts);
    const away = () => (w && w.end ? daysUntil(w.end, said) : null);
    const t = goalIn(p, price, { when: w, days: away(), alone });
    if (t && t.v && w) w = dateFor(p, t, w, said, opts);
    // Calls about today or tomorrow are day trading, not an outlook.
    if (w ? away() != null && away() <= 1 : INTRADAY.test(p)) {
      intraday = true;
      continue;
    }
    if (t ? t.no || (t.v > price && TURNS.test(p)) || bothWays(p, price) : MARKET.test(p)) continue;
    // "If it holds over the next three days, that is a breakout": the time
    // belongs to the condition.
    if (!t && w && supposed(plain(p.slice(0, p.indexOf(w.words))))) continue;
    const words = { up: says(UP, p), down: says(DOWN, p) };
    const opt = w && !NOT_LONG.test(p) ? p.match(LONG_OPTION) : null;
    if (opt) words[/^p/i.test(opt[1] || opt[2] || opt[3]) ? 'down' : 'up'] = true;
    let dir = 0;
    if (t) dir = t.v > price * 1.01 ? 1 : t.v < price * 0.99 ? -1 : 0;
    else if (w && (opt || FORWARD.test(p) || w.h === 'long')) dir = words.up === words.down ? 0 : words.up ? 1 : -1;
    if (dir && !t && !opt && !plainly(p, w, dir)) dir = 0;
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
  // "New products come out in 2027. This is going over 400" puts no date on 400,
  // and "back to 140 soon. Will be huge in 2030" does not say 140 in 2030.
  if (target && !together && when && !when.used) when = null;
  if (when && when.past) return null;
  if (!when && (!target || intraday || Math.abs(target / price - 1) < 0.02)) return null;
  if (target && !together && when && when.h === 'long' && Math.abs(target / price - 1) < 0.2) target = null;
  // A tag that contradicts the reading means the post was sarcastic, misread or
  // hoping for a dip to buy.
  if (tag && (tag === 'Bullish') !== up) return null;
  return { dir: up ? 1 : -1, target, h: when ? when.h : null, end: when ? when.end : null, words: when ? when.words : null, say: say.replace(/ ?\| ?/g, ' ') };
}

// How a post is shown: all of it, or for a long one the part that says it.
const SHOWN = 240;
const tidy = (s) => cleanCopy(String(s || '').replace(/(\d) ?[\u2013\u2014] ?(\$?\d)/g, '$1-$2')).replace(/\s+/g, ' ').trim();
export function quoteOf(body, say) {
  const s = tidy(decode(body));
  if (s.length <= SHOWN) return s;
  const plain = s.replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"');
  // The sentence had its cashtags taken out, so any may stand between its words.
  const words = tidy(say).split(' ').slice(0, 6).map((w) => (/^[$\d]/.test(w) ? '~?' : '') + w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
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
    // A price it has reached since says nothing about what comes next.
    .filter((v) => !v.g || !price || (v.x > 0 ? v.g > price : v.g < price))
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

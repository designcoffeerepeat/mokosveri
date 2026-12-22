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

// A closing credit is a name with at most a title around it: "Ed Yardeni",
// "says CNBC's Josh Brown". "Michael Burry Isn't Listening" is not one.
const TITLES = /\b(?:says?|said|warns?|per|by|according to|via|billionaire|investor|analyst|strategist|economist)\b|\b\S+'s(?=\s)/gi;
const isCredit = (s) => s.split(' ').length <= 5 && peopleIn(s).length > 0 && !/[a-z]/i.test(s.replace(ANYONE, '').replace(TITLES, ''));

// Splits a headline into sentences without breaking "U.S.", "vs." and the like.
// A closing credit ("..., Ed Yardeni") stays with the sentence it belongs to.
export function sentences(text) {
  const out = [];
  for (const raw of plain(text)
    .replace(/\b(U\.S|U\.K|vs|St|Inc|Corp|Co|Bros|Ltd|Mr|Ms|Dr|Jr|Sr|No|W\.R|J\.P)\./g, '$1\u0001')
    .split(/(?<=[.!?]["']?)\s+|\s*\u2014\s*|\s+\u2013\s+|\s+--\s+|\s*;\s+/)) {
    const s = raw.replace(/\u0001/g, '.').trim();
    if (!s) continue;
    if (out.length && isCredit(s)) out[out.length - 1] += `, says ${s}`;
    else out.push(s);
  }
  return out;
}
// Lists of companies share one verb: "sold Nvidia, Broadcom and @@". Their commas
// and "and" become a plus, so the clauses below keep them together. A word that
// starts something new (a verb, a pronoun, a person) ends the list.
const OPENS = /^(?:he|she|it|they|his|her|its|their|this|that|these|those|here's|why|how|what|who|which|where|when|but|so|then|now|not|no|don't|as|is|are|was|were|be|has|have|had|will|would|could|should|may|might|can|must|does|do|did|re-?shorts?|\w+(?:ing|ed)|(?:sell|buy|short|dump|exit|trim|cut|add|open|boost|raise|lift|hike|increase|load|say|see|warn|call|like|love|prefer|pick|keep|hold|own|renew|return|predict|expect|bet|take|double|unload|urge|tell|name|get|lose|drop|fall|slide|rise|soar|surge|jump|tumble|face|recommend|think|defend|double|slash|ditch|offload|invest|snap|scoop|pile|build|grow|make|want|need|go|come|give|send|put|look|turn|stay|remain|sour|avoid|doubt|reveal|explain|issue|sound|weigh|post|gain|sink|plunge|crash|rally|climb|hit|top|beat|miss|report|stop|start|begin|let|mean|bring|push|pull|move|help|hurt)(?:s|es)?|sold|bought|built|rose|fell|sank|lost|won|held|kept|took|gave|made|went|came|said|saw|told|got|put|grew|rallies|goes|does|says)\b/i;
const startsWithPerson = (s) => s.search(ANYONE) === 0;
const CONN = /(,? (?:and|&|or) |, )/;
export function joinList(s) {
  const p = s.split(CONN); // text at even places, the connectors at odd ones
  const at = p.findIndex((x, i) => i % 2 === 0 && x.includes('@@'));
  if (at < 0 || p.length < 3) return s;
  const opens = (x) => OPENS.test(x) || startsWithPerson(x);
  const item = (x) => x.split(' ').length <= 3 && !opens(x);
  const after = (p[at].match(/^@@(?:'s)?(?: (?:stocks?|shares|stakes?)\b)?,?\s*(.*)$/i) || [])[1];
  if (after != null && !opens(after)) {
    for (let i = at - 1; i > 0; i -= 2) {
      p[i] = ' + ';
      if (!item(p[i - 1])) break;
    }
  }
  if (/@@(?:'s)?(?: (?:stocks?|shares))?$/i.test(p[at])) {
    for (let i = at + 1; i < p.length && !opens(p[i + 1]); i += 2) {
      p[i] = ' + ';
      if (!item(p[i + 1])) break;
    }
  }
  return p.join('');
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

// "May trim", "weighed selling", "tells investors to sell": not done, or not
// their own trade.
const NOT_DONE = /\b(?:may|might|could|would|should|will|can|must|to|if|whether|almost|nearly|rather|says?|said|(?:consider|weigh|mull|debat|ey|regret|avoid)(?:e?s|ed|ing)?)\s+(?:(?:\S+ly|just|also|soon|even|not|have|be|start|stop|it's)\s+)?$/i;
const DONE_ANYWAY = /\b(?:continu\w*|start\w*|beg[aiu]n\w*) to\s+$/i;
// "On buying Anthropic debt" is a topic, and "sold it earlier in the boom" is old news.
const TOPIC = /\b(?<!\b(?:keeps?|kept) )(?:on|about|of|against|from|for|without|over)\s+$/i;
const LONG_DONE = /\b(?:earlier (?:in|this)|years? ago|last year|previously|back in (?:19|20)\d\d)\b/i;
const traded = (re, c) => {
  const m = c.match(re);
  if (!m || NEGATED.test(lead(c, m)) || LONG_DONE.test(c)) return false;
  const before = c.slice(0, m.index);
  if (TOPIC.test(before) && /^\w+ing\b/i.test(m[0])) return false;
  return !NOT_DONE.test(before) || DONE_ANYWAY.test(before);
};

// Trades and holdings: something already done, as of the article's date.
// "left" is for headlines that only say they got out, which can also mean the
// end of a bet against it.
const TRADES = [
  ['short', rx(`\\b(?:short(?:s|ing|ed)?|re-?short(?:s|ing|ed)?|(?:betting|bets?) against|puts (?:on|against)|bearish bets? (?:on|against))\\b${NEARBY}`)],
  ['sold', rx(`\\b(?:sold|sells?(?! off| out)|selling|unload(?:s|ed|ing)|dump(?:s|ed|ing)(?! on)|trim(?:s|med|ming)|slash(?:es|ed) (?:his|her|its|their)|ditch(?:es|ed|ing)?|offload(?:s|ed|ing)|liquidat(?:es|ed|ing)|bail(?:s|ed) on|(?:reduc|cut)\\S* (?:his|her|its|their|the)?\\s?(?:stake|position|holding)s? in)\\b${NEARBY}`)],
  ['sold', rx(`\\b(?:sells|cuts?|trims?|trimmed|reduces?|reduced|slashes|slashed) (?:(?!@@)\\S+ ){0,3}?@@(?:'s)? (?:stock|shares|stake|position|holdings?|\\d+%)|@@(?: \\S+){0,5}?: (?:\\S+ ){1,4}?sells (?:\\S+ ){0,4}?these\\b`)],
  ['left', rx(`\\bexit(?:s|ed|ing)?\\b${NEARBY}|@@(?: stock| shares| stake)? exit\\b`)],
  ['bought', rx(`\\b(?:bought|buys|buying(?! opportunity)|purchased|add(?:s|ed|ing)(?: to)?|opened|opens|built|builds|boost(?:s|ed) (?:(?:his|her|its|their) )?|increas(?:es|ed) (?:(?:his|her|its|their) )?|pil(?:es|ed|ing) into|load(?:s|ed|ing) up on|snap(?:s|ped) up|scoop(?:s|ed) up|(?:doubles|doubled) down on|takes?(?: a)?(?: new)? (?:stake|position) in|(?:went|goes|going|turns?|turned|flips? to|flipped to|switch(?:es|ed) to) long|returns to|buys into|invests in|invested in|(?:betting|bets?) on)\\b${NEARBY}`)],
  ['bought', rx(`\\b(?:lifts?|boosts?|boosted|raises?|raised|grew|grows|hikes?) (?:(?:his|her|its|their) )?@@(?:'s)? (?:stake|position|holdings?|bet|\\d+%)`)],
  ['owns', rx(`\\bmakes? @@ (?:his|her|its|their)(?: \\S+){0,2}? (?:biggest|largest|top)\\b|\\b(?:owns|(?:I|we|still) own|holds?|held|keeps|kept|(?:biggest|largest|top) (?:holding|bet|position)s?(?: \\S+){0,2}? (?:is|was|in|on))\\b${NEARBY}|@@[:,]?(?: \\S+){0,3}? among(?: \\S+){0,4}? (?:picks|holdings|bets)\\b`)],
];

// Trades told across a whole sentence. "Trade Tracker" is CNBC's note on what
// its regulars bought and sold.
const WHOLE_TRADES = [
  ['short', rx('@@.*\\b(?:bets? against|betting against|shorts|shorting|shorted) it\\b')],
  ['owns', rx('\\b(?:has|holds|keeps|with|put) (?:\\S+ )?\\d+(?:\\.\\d+)?% of (?:(?!@@)\\S+ ){1,8}?in (?:(?!@@)\\S+ ){0,6}?@@')],
  ['bought', rx('trade tracker:(?: [^\\s,;:]+){1,9}? (?:buy|add)s?\\b(?: \\S+){0,5}? @@')],
  ['sold', rx('trade tracker:(?: [^\\s,;:]+){1,9}? (?:sell|trim|exit)s?\\b(?: \\S+){0,5}? @@')],
];

// A view that it goes up, or down. Written for how headlines word them.
const UP = [
  rx(`\\b(?:bullish(?: call)? on|upbeat on|optimistic (?:on|about)|likes|loves|favou?rs|recommends|too (?:negative|bearish|pessimistic) on|(?:more |big |huge )?upside (?:in|for|ahead for)|buying opportunity (?:in|for)|(?:sees?|spots?|finds?)(?: \\S+){0,2}? opportunit(?:y|ies) (?:in|for|with)|(?:says?|just said|calls?|would|to|:) (?:to )?buy|start buying|(?:wants? to|would|he'd|she'd|I'd) (?:\\S+ )?own|(?:I|we|he|she)(?: \\S+)? (?:like|love)s?|stick(?:s|ing)? with|defends|case for|warm(?:s|ed|ing)? (?:up )?to(?: the idea of)?|(?:level|place|time|price|spot|entry) to (?:buy|start|own|add|get into|scoop up|pick up|snap up|load up on))\\b${NEARBY}`),
  rx(`\\bprefers(?:\\s(?!@@|over\\b|than\\b|to\\b)[^\\s,;:]+){0,4}?\\s+@@`),
  rx(`@@${BEYOND}due for a(?: \\S+){0,2}? (?:breakout|rally|bounce|rebound|comeback|recovery|run|pop|surge)\\b`),
  rx(`@@${BEYOND}(?:could|will|may|might|can)(?: \\S+)? be worth(?: \\S+){0,3}? \\$\\d[\\d.,]* trillion\\b`),
  rx(`\\brat(?:es|ed|ing)(?: \\S+){0,2}? @@(?: stock| shares)?(?: as| at)?(?: an?)? (?:outperform|buy|strong buy|overweight)\\b`),
  rx(`@@(?: \\S+){0,3}? (?:gets?|got|wins?)(?: \\S+){0,2}? (?:backing|endorsement|nod|blessing|thumbs up|vote of confidence) from\\b`),
  rx(`(?:rais|hik|lift|boost|upp)(?:e?s|ed|ing) (?:\\S+ ){0,3}?@@(?:'s)?(?: stock| shares)?(?: price)? target`),
  rx(`@@(?:'s)?(?: stock| shares)?(?: price)? target (?:raised|hiked|lifted|boosted|increased|to rise)`),
  rx(`@@${BEYOND}(?:will|could|can|may|might|to|set to|likely|poised to|expected to|ready to)(?: \\S+){0,3}? (?:soar|surge|rally|outperform|double|triple|climb|rise|jump|rebound|recover|break out|skyrocket|gain|beat|win|bounce)\\b`),
  rx(`@@${BEYOND}(?:a buy|a strong buy|a bargain|a steal|cheap|undervalued|too cheap|oversold|the best there is|a winner|too low|start buying|start a position|decent level|buy the dip|buying opportunity|more upside|biggest potential|huge upside|underappreciated|worth buying|granny shot|opportunity of|much higher|come back stronger)\\b`),
  rx(`@@(?: \\S+){0,4}? (?:top|best|favou?rite|no\\. 1|number one)(?: \\S+){0,3}? (?:pick|idea|stock|bet)`),
  rx(`(?:top|best|favou?rite)(?: \\S+){0,3}? (?:pick|idea|stock|bet)s?(?: \\S+){0,3}? @@`),
  rx(`(?:sees?|predicts?|forecasts?|expects?)(?: \\S+){0,4}? (?:\\d+% (?:upside|gain|rally|growth|jump)|rally ahead|(?:bull|strong|robust) (?:run|rally|market))(?: \\S+){0,4}? @@`),
  rx(`sees?(?: \\S+){0,3}? (?:buying opportunity|more upside)(?: \\S+){0,2}? @@`),
  rx(`@@(?: \\S+){0,6}? sees(?: \\S+){0,3}? \\d+% (?:upside|growth|gains?)`),
];
const DOWN = [
  rx(`\\b(?:bearish(?: call)? on|sours? on|(?:warns?|warned|warning) (?:about|on|against|for|investors (?:about|on))|sounds? the alarm (?:on|about)|new risks? (?:for|to)|trouble (?:for|ahead for)|avoid(?:s|ing)?|stay(?:s|ing)? away from|(?:says?(?: to| it's time to)?|just said|(?:tell|urge|advise|warn)s?(?: \\S+){0,2}? to|time to|:) (?:sell|dump)|get out of|too (?:bullish|optimistic|positive) on|doubts|skeptical (?:of|on|about)|concerned about|worried about|worries about|case against)\\b${NEARBY}`),
  rx(`(?:cut|lower|slash|trim|reduc)(?:e?s|ed|ing|ting)? (?:\\S+ ){0,3}?@@(?:'s)?(?: stock| shares)?(?: price)? target`),
  rx(`@@(?:'s)?(?: stock| shares)?(?: price)? target (?:cut|lowered|slashed|trimmed|reduced)`),
  rx(`@@${BEYOND}(?:will|could|can|may|might|to|set to|poised to|expected to)(?: \\S+){0,3}? (?:fall|drop|crash|plunge|collapse|sink|fail|go bankrupt|go to zero|decline|tumble|slide|halve|be cut in half|shrink|disappoint)\\b`),
  rx(`@@${BEYOND}(?:a sell|overvalued|too high|too expensive|a bubble(?: stock)?|bubble stock|priced for perfection|uninvestable|worth selling|(?:hard|tough|difficult|impossible) to own|broken|dead money|in trouble|in for a fall|a long way to go|a value trap|headwinds|brutal year|bankrupt(?:cy)?|sounds the alarm|laughable(?: valuation)?|(?:\\S+ )?retest)\\b`),
  rx(`\\bretest(?: \\S+){0,2}? @@`),
  rx(`\\b(?:close to|considering|thinking (?:about|of)|wants? to|plans? to|ready to|looking to) short(?:ing)?\\b${NEARBY}`),
  rx(`\\brat(?:es|ed|ing)(?: \\S+){0,2}? @@(?: stock| shares)?(?: as| at)?(?: an?)? (?:underperform|sell|underweight)\\b`),
  rx(`@@${BEYOND}due for a(?: \\S+){0,2}? (?:pullback|correction|drop|fall|crash|reset|reckoning|breather)\\b`),
  rx(`(?:sees?|predicts?|forecasts?|expects?|warns of)(?: \\S+){0,4}? (?:\\d+% (?:drop|decline|downside|fall)|(?:bear|brutal|tough) (?:market|year))(?: \\S+){0,4}? @@`),
];
// Phrases that hold across a whole sentence, past a comma or an "as".
const UP_WHOLE = rx(`(?:(?:buying opportunity|sees?(?: \\S+){0,3}? opportunity) (?:as|in|for|after|with)(?: (?!as\\b|after\\b|while\\b|versus\\b|vs\\b)\\S+){0,3}? @@|\\b(?:such|still|is|clear|strong) a (?:strong )?buy(?: \\S+){0,2}?,? says (?:\\S+ ){1,3}of @@|@@(?: \\S+){0,8}? (?:biggest potential|room to (?:climb|run|grow|rise|rally))\\b|best (?:stocks|ideas|picks)(?: \\S+){0,3}?:(?: \\S+){0,8}? @@)`);
const FENCE = [
  rx(`\\b(?:not interested in|on the sidelines (?:on|with)|neutral on|cautious on|be patient (?:on|with)|wait(?:ing)? on)\\b${NEARBY}`),
  rx(`@@(?: \\S+){0,14}? (?:on the sidelines|not interested|hold rating|be patient|wait and see)\\b`),
];

// The person's own sentences about the company: the ones that name them, and
// the ones right after with "he" or "she". Other sentences are recaps or
// someone else's numbers. When the sentence before was about this company
// alone, "it's too high" is about the company as well.
const HE = /\b(?:he|she|he's|she's|he'd|she'd|he'll|she'll|his|her|i|i'm|i'd|i've)\b/i;
const LONG_AGO = /\bonce (?:said|called|told|recommended|loved|liked|warned|predicted|bet)\b/i;
function ownSentences(parts, personId, nameRe) {
  const out = [];
  let speaker = null;
  let about = false;
  for (const s of parts) {
    const named = peopleIn(s);
    const own = nameRe.test(s) || (!named.length && speaker === personId && HE.test(s));
    if (named.length) speaker = named.length === 1 ? named[0] : null;
    if (own && !/\?["']?$/.test(s) && !LONG_AGO.test(s)) {
      const two = /\bvs\.? /i.test(s);
      if (s.includes('@@')) out.push(two ? s.replace(/\bboth\b/i, '@@') : s);
      else if (about) {
        const t = s
          .replace(/\bit(?:'s| is)\b/i, '@@ is')
          .replace(/\bit\b(?!')/i, '@@')
          .replace(/\b((?:still|remains?|stays?|turns?|turned) (?:bullish|bearish))\b(?! (?:on|about)\b)/i, '$1 on @@')
          .replace(/\b((?:kept|keeps|still|is) (?:buying|selling|adding))\b(?=[.,;!]|$| (?:and|but|as|while)\b)/i, '$1 @@');
        if (t.includes('@@')) out.push(t);
      }
    }
    about = s.includes('@@') && !s.includes(' + ') && !/\bvs\.? /i.test(s);
  }
  return out;
}

// A price they name: "raises Nvidia price target to $250", "cuts target to
// $342", and "is going to $1,000", which only says up or down next to today's
// price.
const MONEY = '\\$(\\d{1,3}(?:,\\d{3})+|\\d+(?:\\.\\d+)?)(?![\\d,]*(?:\\.\\d+)?\\s?(?:k|m|b|t|bn|million|billion|trillion)\\b)';
const TARGET_NUM = rx(`\\btarget (?:to|of|at|is) (?:about |around )?${MONEY.replace('\\$', '\\$?')}\\b`);
const STATED = [
  rx(`@@(?:'s)?(?: [^\\s,;:]+){0,4}? (?:going|headed|heading|will|could|can|may|might|to)(?: [^\\s,;:]+){0,4}? (?:to|hit|hits|reach|top|touch) ${MONEY}`),
  rx(`\\b(?:sees?|predicts?|expects?|forecasts?|values?)(?: [^\\s,;:]+){0,2}? @@(?:'s)?(?: stock| shares)? (?:at|hitting|reaching|topping|going to|climbing to|falling to|dropping to) ${MONEY}`),
];
const amount = (m) => (m ? Number(m[1].replace(/,/g, '')) : null);
// "Has a $400 price target on Apple", but not "after Citi's $105 target".
const TARGET_AFTER = rx(`${MONEY} (?:stock )?(?:price )?target\\b`);
function goalIn(s, nameRe) {
  const m = s.match(TARGET_AFTER);
  const whose = m && (s.slice(0, m.index).match(/(\S+(?: \S+)?)'s (?:new |latest )?$/) || [])[1];
  return amount(s.match(TARGET_NUM)) || (m && (!whose || whose.includes('@@') || nameRe.test(whose)) ? amount(m) : null);
}

// Reads one headline for one person and one company (already tokenized to @@).
// `said` is the day it ran, `today` the day the time frame counts from, and
// `price` what the stock costs now.
// Returns null when the headline does not tie the two together.
export function readHeadline(raw, token, personId, said, { today = said, price = null } = {}) {
  const p = byId.get(personId);
  // Quote marks are dropped for reading (the page shows the headline as is),
  // and two phrases that would read as a short bet are set right.
  const text = token
    .replace(/(^|[\s(])["']+(?=\S)/g, '$1')
    .replace(/["']+(?=[\s.,;:!?)]|$)/g, '')
    .replace(/\b(?:the )?big short(?:'s)?\b/gi, 'BigShort')
    .replace(/\bwarn(?:s|ing) (?:for |to |against )?(?:\S+ )?(?:who (?:is|are) )?(?:betting against|shorting|selling)\b/gi, 'bullish on')
    .replace(/\b(?:don't|do not|never|stop|not|nobody should|no one should)(?: \S+)? (?:bet(?:ting)? against|short(?:ing)?|sell(?:ing)?)\b/gi, 'bullish on')
    .replace(/\b(?:not|isn't|hasn't|won't|doesn't|wouldn't) (?:buy(?:ing)?|bought|own(?:ing)?)\b([^.;:!?]*? yet)\b/gi, 'on the sidelines on$1')
    .replace(/\b(?:don't|do not|never|won't|will not|wouldn't|would not|not|isn't|stop) buy(?:ing)?\b/gi, 'avoid')
    .replace(/\blikes? (?:only )?(?:part|parts|some|aspects|one thing|something) (?:of|about)\b/gi, 'mentions')
    .replace(/\b(?:is |are )?not coming back\b/gi, 'is in for a fall')
    // "Picks Micron over SK Hynix" says nothing about the second one.
    .replace(/\b((?:picks?|prefers?|likes?|favou?rs?|chooses?|rather own)\b[^,;:.]*?) over /gi, '$1 than ');
  if (!p || !text.includes('@@') || HYPOTHETICAL.test(text)) return null;
  const nameRe = NAME_RE.find(([id]) => id === personId)[1];
  const nameSrc = [p.name, ...(LAST[personId] ? [LAST[personId]] : [])].map(esc).join('|');
  if (TARGET_OF(`(?:${nameSrc})`).test(text)) return null;
  const mine = ownSentences(sentences(text).map(joinList), personId, nameRe);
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
      if (!act && !isTarget) act = (TRADES.find(([, re]) => traded(re, c)) || [null])[0];
      up = up || says(UP, c);
      down = down || says(DOWN, c);
    }
    up = up || UP_WHOLE.test(s);
    fence = fence || FENCE.some((re) => re.test(s));
    act = act || (WHOLE_TRADES.find(([, re]) => re.test(s)) || [null])[0];
    // "cuts target to $342" after the company was named as the subject.
    if (isTarget && !up && !down && nameRe.test(s)) {
      if (/\b(?:rais|hik|lift|boost)(?:e?s|ed|ing) (?:\S+ ){0,2}?(?:price )?target\b/i.test(s)) up = true;
      else if (/\b(?:cut|lower|slash|trim)(?:s|ed|ing|ting)? (?:\S+ ){0,2}?(?:price )?target\b|\btarget cut\b/i.test(s)) down = true;
    }
  }
  // Named in a different sentence and nothing said about the stock: skip it.
  if (!act && !up && !down && !fence && !mine.some((s) => nameRe.test(s))) return null;
  let dir = up && !down ? 1 : down && !up ? -1 : fence && !up && !down ? 0 : null;
  const goal = mine.map((s) => goalIn(s, nameRe)).find(Boolean) || null;
  const level = goal || mine.flatMap((s) => clauses(s).map((c) => STATED.map((re) => amount(c.match(re))).find(Boolean))).find(Boolean) || null;
  // A target is up or down next to today's price, whichever way it was moved.
  // A price the stock has reached since is no longer a call.
  if (level && price > 0 && !(up && down)) {
    const side = level > price * 1.02 ? 1 : level < price * 0.98 ? -1 : 0;
    if (goal || dir == null) dir = side;
    else if (dir && side !== dir) return null;
  }
  const target = dir ? level : goal;
  // A trade is a past action. Only a stated view gets a time frame.
  const when = act && dir == null ? null : whenOf(mine.filter((s) => s.includes('@@')).join('. ').replace(/@@/g, 'it'), said, { today }) || (goal && dir != null ? { h: 'long', end: null, words: 'price target' } : null);
  return { who: personId, kind: dir != null ? 'said' : act ? 'did' : 'said', dir, act, target, h: when ? when.h : null, end: when ? when.end : null, words: when ? when.words : null, ...(when && when.past ? { past: true } : {}) };
}

const DAY = 864e5;
export const VIEW_MAX_DAYS = 150;
// A call that names no time frame, and a trade, go stale sooner than "in 2027".
const UNDATED_DAYS = 60;
const TRADE_DAYS = 90;
// Whether a reading still says something about the future.
const current = (r, ageDays) => !r.past && (r.kind === 'did' ? ageDays <= TRADE_DAYS : r.h ? true : ageDays <= UNDATED_DAYS);

// Every usable headline about one company. `items` are {title, link, pub, time}.
export function peopleViews(ticker, name, items, now = Date.now(), { price = null } = {}) {
  const today = new Date(now).toISOString().slice(0, 10);
  return collect(relevant(ticker, name, items, now), nameMatcher(ticker, name), { today, now, price });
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

function collect(items, matcher, { today, now, price }) {
  const out = [];
  for (const it of items) {
    const age = now - Date.parse(it.time);
    const token = tokenize(it.title, matcher);
    if (!token.includes('@@')) continue;
    const who = peopleIn(it.title);
    const said = it.time.slice(0, 10) > today ? today : it.time.slice(0, 10);
    for (const id of who) {
      const r = readHeadline(it.title, token, id, said, { today, price });
      if (r && current(r, age / DAY)) out.push({ ...r, name: byId.get(id).name, known: byId.get(id).known, title: cleanCopy(it.title), pub: cleanCopy(it.pub || ''), link: it.link, date: it.time.slice(0, 10) });
    }
  }
  return fold(out);
}

// Outlets repeat one story for days: the same person with the same call is
// kept once, newest first, with a count of the other reports.
const deed = (r) => (r.act === 'left' ? 'sold' : r.act);
function fold(list) {
  const out = [];
  for (const r of list) {
    const same = out.find((o) => o.who === r.who && o.dir === r.dir && deed(o) === deed(r) && o.h === r.h && o.kind === r.kind && Math.abs(Date.parse(o.date) - Date.parse(r.date)) <= 21 * DAY);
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

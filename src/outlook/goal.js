// Finds the price a sentence says a stock is going to: "back to 140", "500 by
// March", "a 50 dollar stock in 2027". People word this in endless ways, so
// every number that could be a price is judged by what stands right before and
// right after it, instead of by a list of whole phrases.
const any = (list) => `(?:${list.trim().split(/\s*\|\s*/).join('|')})`;

// What makes a number something other than a price: percents, counts, spans,
// options, averages, and letters stuck to it ("15th", "5G", "52-week").
const UNIT = '(?!\\d|[.,:]\\d|(?!(?:k|s|ish|usd|dollars?|bucks?)\\b)[a-z]|(?:\\.x+)?(?:\\s?(?:-|\\u2013|to|or)\\s?\\$?\\d[\\d.,]*)?\\+?[\\s-]?(?:%|(?:up|down)\\b(?! (?:the|from|or|and|to)\\b)|x\\b|m\\b|mm\\b|b\\b|bn\\b|mil|bil|tril|m(?:io|rd|ln|n)\\b|bln\\b|percent|cents?\\b|shares?\\b|contracts|lots\\b|days?\\b|(?:dai|week|month|hour)ly\\b|weeks?\\b|months?\\b|years?\\b|yrs?\\b|hours?\\b|hrs?\\b|min(?:ute)?s?\\b|times\\b|points?\\b|pts\\b|am\\b|pm\\b|[ap]\\.m|o.?clock|eps\\b|p\\/?e\\b|bps?\\b|basis|[qk]\\b(?<=-[qk])|bagger|fold\\b|(?:mw|gw|[kmg]wh|mph|lbs?|oz|miles?|feet|ft|acres|people|employees|customers|users|subs(?:cribers)?|stores|locations|units|vehicles|cars|trucks|orders|deals|patients|sites|states|countries|cities|planes|jets|barrels|reasons|things|ways|games|followers|votes|degrees)\\b|[desw]?ma\\b|(?:c|p|calls?|puts?|strikes?)\\b))';
const PRICE = new RegExp(`(?<![\\w.,/&'#%+\\-\\u2013]|\\d:)(\\$ ?)?(\\d{1,3}(?:,\\d{3})+|\\d{1,5}|(?=\\.\\d))(\\.\\d{1,2})?(k\\b)?${UNIT}`, 'gi');

// ---------- right before the number ----------
const MOVE = any(`
  go(?:es|ing)? | break(?:s|ing)? ?out | head(?:s|ed|ing)? | back | run(?:s|ning)? | mov(?:e|es|ing) | drop(?:s|ping)? | fall(?:s|ing)? |
  crash(?:es|ing)? | dump(?:s|ing)? | tank(?:s|ing)? | down | up | ris(?:e|es|ing) | climb(?:s|ing)? | rip(?:s|ping)? |
  fly(?:ing)? | flies | soar(?:s|ing)? | squeez(?:e|es|ing) | bounc(?:e|es|ing) | return(?:s|ing)? | recover(?:s|ing|y)? |
  rebound(?:s|ing)? | rall(?:y|ies|ying) | trad(?:e|es|ing) | melt(?:s|ing)? | grind(?:s|ing)? | short(?:s|ing)? |
  slid(?:e|es|ing) | sink(?:s|ing)? | div(?:e|es|ing) | dip(?:s|ping)? | pull ?-?back | correct(?:s|ing|ion)? |
  blast(?:s|ing)? | rocket(?:s|ing)? | launch(?:es|ing)? | shoot(?:s|ing)? | moon(?:s|ing)? | pop(?:s|ping)? |
  jump(?:s|ing)? | creep(?:s|ing)? | crawl(?:s|ing)? | drift(?:s|ing)? | gap(?:s|ping)? | skyrocket(?:s|ing)? |
  plung(?:e|es|ing) | tumbl(?:e|es|ing) | spik(?:e|es|ing) | surg(?:e|es|ing) | straight | gets? | way | path | road |
  door | ticket | bound |
  (?:send|sent|pump|push|run|ride|squeeze|short|bring|take|drive|drag|pull|knock|dump|walk|get|drop|move)(?:s|ing)? (?:it|this|us|her|him|(?:the )?(?:price|stock))(?: \\w+)?`);
// Words that may stand between a verb and its price. One word each, so that a
// long run of them can only be read one way.
const FILL = `(?: ${any(`
  up | down | back | over | straight | all | the | way | easily | easy | right | again | quickly | quick | fast | slowly |
  here | there | soon | even | well | just | higher | lower | eventually | finally | probably | likely | maybe | definitely |
  at | least | as | far | somewhere | in | around | about | roughly | like | a | an | its | to | low | mid | high | new |
  ath'?s? | highs? | lows? | near | of | between | that | next`)})*`;
const OVER = 'sub|under|below|above|over|past|beyond|through|north of|south of';
const SOMEONE = "(?:we|it|this|stock|shares|price|will|to|gonna|and|then|you|she|he|we'll|it'll|could|should|can|may|might|let'?s|gotta|must)";
const SURELY = `(?: ${any(`
  will | can | could | should | gonna | going to | well | easily | probably | likely | soon | be | then | also | still |
  definitely | finally | again | very | quickly | fast | just | really | actually | absolutely | certainly | surely |
  eventually | possibly | potentially | maybe | prob | prolly | def | about to | ready to | bound to | have to | need to |
  back`)})*`;
const REACH = any(`
  fall | drop | dip | sink | see | sees | seeing | hit | hits | hitting | reach | reaches | reaching | touch | touches |
  test | tests | retest | retests | break | breaks | cross | crosses | push | pushes | tag | tags | kiss | clear | clears |
  pass | passes | claim | reclaim | reclaims | fill | fills | surpass | exceed | attack | climb | rise`);
const GOES = new RegExp(`\\b(?:${[
  `${MOVE}${FILL} (?:to|towards?|til|till|into)${FILL}`,
  `(?:go(?:es|ing)?|head(?:ed|ing)?|fall(?:s|ing)?|drop(?:s|ping)?|dip(?:s|ping)?|sink(?:s|ing)?|trad(?:es|ing)|run(?:s|ning)?|break(?:s|ing)?|mov(?:es?|ing)|climb(?:s|ing)?|crash(?:es|ing)?)(?: (?:back|straight|way|well|to))* (?:${OVER})${FILL}`,
  `let'?s (?:see|hit|get|make it|go|do|break|touch|test)${FILL}`,
  `${SOMEONE}${SURELY} (?:${REACH}|be(?: back)? (?:at|around|near|worth|trading|${OVER}))(?: (?:${OVER}))?${FILL}`,
  `(?:see you|see ya|back|(?<!double |triple |like an? |like the )(?:bottom(?:s|ing)?|top(?:s|ping)?)(?: out)?|settles?|see it|see this|end up)(?: guys| all| there)?(?: back)? (?:at|around|near|${OVER})${FILL}`,
  `(?:past|door to|retest(?:ing)?|fair value(?: is| of| at| around| near)*|worth|next stop(?: is)?[:,]?|hello|aiming (?:for|at)|shooting for|expect(?:ing)?|eyeing|calling(?: for)?|predicting|i (?:can |could )?see|my guess(?: is)?)${FILL}`,
  `(?:bullish|bearish) (?:until|till|til|to)${FILL}`,
  `point(?:s|ing) (?:to|towards?)${FILL}`,
  `(?:then|next|on)(?: it'?s| we go)? (?:onto|on to|to)${FILL}`,
  `(?:foundation|set ?up|setting up|primed|ready|poised|on track|on course|gearing up|in line|destined|move|push(?:ing)?|run|breakout) for${FILL}`,
  `(?:fill(?:s|ing)? (?:(?:the|that|this|a) )?gap|gap ?fill)(?: down| up)?(?: (?:at|to|for|around|near))?${FILL}`,
].join('|')}) ?$`, 'i');
const TARGET = /\b(?:price target|target price|targets?|tgt|pt)(?: ?#?\d\b)?(?: (?:price|is|of|to|at|for me|now|still|remains|stays|the|will be|would be))*(?: ?[:=@-])? ?$/i;
// "Will be 150" is a price only when nothing it could count follows.
const MAYBE = new RegExp(`\\b${SOMEONE}${SURELY} (?:be|do)${FILL} ?$`, 'i');
const A_STOCK = /\b(?:is|be|becomes?|as|like|makes? (?:this|it|the stock))(?: (?:just|really|still|only|at best|basically|now|more like|easily|probably|definitely|clearly|honestly|literally|actually|at least))* an? ?$/i;
const DATE_BEFORE = /~ ?(?:(?:target|price|pt|at|of|is|to|we're|it's|i see|i say) ?)*[:=]? ?$/i;

// ---------- right after the number ----------
const TAIL = "\\+?(?: ?ish)?\\$?(?:'?s\\b)?(?: ?(?:-|\\u2013|to|or|/|and) ?\\$?\\d[\\d,.]*\\+?)?(?: ?(?:usd|dollars?|bucks?)\\b)?(?: (?:handle|plus|area|range|mark|levels?|a share|per share|minimum|at least|easy|easily|again|or (?:more|higher|better|less|lower)))*";
const SOON = new RegExp(`^${TAIL}[ ,]*(?:(?:is|are|will be|very|so|real|really|pretty|too|way) )*(?:incoming|inevitable|imminent|inbound|coming(?! out)|(?:\\w+ )?soon(?:er)?\\b|next(?=\\W*(?:$|[.!,]))|here we (?:come|go)|on deck|in sight|loading|programmed|guaranteed|will come|on the way|on its way|in the cards|on the table|within reach|in no time)`, 'i');
const IS_TARGET = new RegExp(`^${TAIL}(?: is)?(?: (?:my|the|a|our|next|price|first|new|final))* (?:pt|price target|target|tgt|tp)\\b(?! ?[:=@])|^${TAIL}\\s*(?:\u{1F3AF}|\u{1F9F2})`, 'i');
const STOCK = /^ ?(?:\$|dollars?|bucks?|usd)? ?(?:stock|share|company|ticker|name)\b/i;
const DATE_AFTER = new RegExp(`^${TAIL}[ ,]*(?:(?:is|by|in|before|the|probably|possibly|maybe|most likely|sometime|achievable|possible|doable|coming) )*~`, 'i');
// Nothing the number could be a count of.
const LONE = new RegExp(`^${TAIL}(?:\\s*$|\\s*[^\\w\\s$%#@/]|\\s+(?:by|in|for|before|after|next|this|then|soon|is|will|would|on|within|if|when|with|but|because|as|once|and|or|so|here|we|it|to|the|fast|quick(?:ly)?|real|per|around|during|into|comes?|first|possible|likely|maybe|probably|imo|lol|nfa|at)\\b)`, 'i');
const AGO = new RegExp(`^${TAIL}[ ,]*(?:a|an|one|two|three|last|\\d+|(?:a )?(?:few|couple)(?: of)?) ?(?:day|week|month|year)s? (?:back|ago|earlier)\\b`, 'i');
const LEVEL = /^\s?(?:-|\u2013|to )?\s?\$?\d*\s?(?:support|resistance)/i;

// ---------- numbers that are not where it is going ----------
const WENT = 'was|were|traded|topped|peaked|bottomed|fell|dropped|dipped|slid|sank|tanked|crashed|plunged|tumbled|pulled|came|went|got|bounced|rallied|ran|climbed|rose|jumped|popped|spiked|ripped|gapped|recovered|returned|rebounded|closed|opened';
const NOT_GOAL = new RegExp(`\\b(?:support|resistance|break-?even|(?<!new )\\b(?:lows?|highs?|peak) of|avg|average|cost(?: basis)?|bought|buy(?:s|ing)?(?: (?:more|again|in|back))?|sales|purchases|bounc(?:e|es|ing) off|trad(?:es|ing)|sit(?:s|ting)|hover(?:s|ing)|priced|currently|added|entered|entry|(?:last|prior|previous) close|closed(?: (?:the|a|that|its|previous|prior|last|down(?:side)?|up(?:side)?))*(?: gaps?(?: to| at)?)?|sold|stop(?:[- ]loss)?|strike|trigger|vwap|ceiling|floor|hold(?:s|ing)?|held|defend|clear|unless|until|till?|since|from|open(?:ing)?(?= at| around| near)|(?:${WENT})(?: (?:back|down|up|off|all the way|straight|right|to|sub|past|through|as (?:low|high) as))*)(?: (?:is|was|at|a|the|in|around|near|of|above|over|below|under|it|for|between|from|about))* ?$`, 'i');
// "Entry 17 Apr at 164": a deal already done, with its date.
const DONE_ON = /\b(?:entry|entered|added|bought|sold|avg|average|cost(?: basis)?|closed?|opened)(?: (?:on|from|in|was|is))* ?~+(?: (?:at|was|is|for|near|around))? ?$/i;
// "Try to break 300", "was about to dive into the 200s": an attempt, not a call.
const EFFORT = /\b(?:was|were) (?:just |really |all |so |still )*(?:about|going|gonna|supposed|ready|set|expected|headed)(?: to)? ?$|\b(?:try|tries|trying|tried|attempt(?:s|ed|ing)?|struggl(?:e|es|ed|ing))(?: (?:to|and|at))? ?$/i;
// "A break above 2.90 should confirm it" is a condition, "a break above 3 soon"
// is not.
const A_BREAK = /\b(?:an?|any|the|this|that|clean|clear|decisive|strong|daily|weekly|monthly) \|(?:break|move|push)\b/i;
const THEN = new RegExp(`^${TAIL}(?: (?:and|on|with) \\w+)?(?: \\w+)? ?(?:should|would|will|could|can|may|might|confirms?|opens?|targets?|sends?|triggers?|puts?|gets?|brings?|leads?|signals?|means?|needed)\\b`, 'i');
// "Fell after the print, dropping to 280" is one story, and it is over.
const STORY = new RegExp(`\\b(?:${WENT}|moved|lost|gained)\\b[^.;!?]*, ?\\|(?!heading|going)\\w+ing\\b`, 'i');
// "Over 10.75 would confirm a reversal": what it takes, not where it goes.
const CONFIRMS = new RegExp(`^${TAIL} (?:would |should |will |could |can |may |might )?(?:confirm|signal|trigger|validate|invalidate|mean)s?\\b`, 'i');
// "Back over 209 and 213 is next": the first price is what it takes.
const THEN_NEXT = new RegExp(`^${TAIL},? ?(?:and|then|gets us|opens)(?: then)? \\$?\\d[\\d.,]*(?: (?:is|are|comes|becomes))? (?:next|in play|possible|likely)\\b`, 'i');
// "Back to 30, and even that isn't guaranteed".
const TAKEN_BACK = new RegExp(`^${TAIL},? (?:and|but) (?:even )?(?:that|this|it)(?: is not| isn't| won't| will not| may not)\\b`, 'i');
// "Shares were down 1.84% to 2.67" reports a move.
const REPORTED = /\b(?:was|were|is|are|shares|stock|closed|ended|finished|traded|trading) (?:\w+ ){0,2}(?:up|down|higher|lower|off) (?:about |over |nearly |more than )?[\d.]+% (?:to|at) $/i;
// "The 60s", "2.X": a price from there up to the next round one.
const SPAN = /^(?:\.x+|'?s)\b/i;
const spanOf = (v, mark) => (mark[0] === '.' ? 1 : v >= 100 && v % 100 === 0 ? 100 : v % 10 === 0 ? 10 : 1);
// The second half of a range: "375 to 400".
const RANGE = /\d ?(?:to|or) ?\$? ?$|\bbetween \$?[\d.,]+ and \$? ?$/i;
// Something else that has a number: "EPS will be 12", "oil to 100".
const MEASURE = new RegExp(`\\b(?:eps|earn(?:s|ings?)?|revenues?|sales|ebitda|fcf|cash flow|book value|dividends?|margins?|multiples?|pe|p/e|rsi|iv|oil|crude|gold|silver|btc|bitcoin|eth|ethereum|spy|spx|s&p|qqq|nasdaq|dow|vix|dxy|yields?|rates?|cpi|inflation|market ?cap)(?: ${any('is | are | was | will | be | of | at | to | in | go | goes | going | hits? | hitting | gets? | getting | above | below | over | under | near | around | back | up | down | prices? | slid(?:e|es|ing) | fall(?:s|ing)? | drop(?:s|ping)? | ris(?:e|es|ing) | towards? | reach(?:es|ing)? | could | should | can | may | might | gonna | the | about | = | : | per | share | trading')})* ?$`, 'i');
// The strike of an option: "covered calls for Dec 31st $6".
const STRIKE = /\b(?:calls?|puts?|leaps|spreads?|covered)\b[^.,;!?]{0,22}$/i;
// Counts, and moves by an amount, that only a date nearby makes look like a price.
const COUNT = /\b(?:top|only|another|first|last|next|past|every|all|these|those|my|have|has|got|own|owns|holding|load(?:ed|ing)?|grabbed|picked up|pick up|buy(?:ing)?|bought|sell(?:ing)?|sold|add(?:ed|ing)?|paid|pay|spen[dt]|invest(?:ed|ing)?|risk(?:ed|ing)?|(?:talk(?:ed|ing|s)?|said|saying|called) (?:about|of)|said|up|down|by|made|make|making|lost|lose|gain(?:ed)?|day|week|phase|version|page|number|at|@|now|currently|still|today|yesterday|least|than)(?: (?:about|around|almost|nearly|roughly|like|over|only|just|another|at least))* ?\$? ?$|\bmy (?:\$?\d[\d.,]*'?s?(?:,| and| &) ?)+\$?$/i;

// "If this hits 40 I will buy a puppy": what stands in the "if" part is a
// condition, not a call. That part ends where the outcome starts.
const OUTCOME = /[,;:]|\b(?:(?<!and )then|we|it|this|i|will|would|could|should|can|may|might|gonna|next (?:stop|target))\b/i;
// "Needs to hold 267 and clear 300", "hold 32 or we go to 29", "otherwise 109".
const NEEDS = /.*\b(?:needs?|needing|must|ha(?:s|ve)|gotta|got) (?:to |an? )?(?:clean |clear |strong |daily |weekly )?(?:hold|clear|reclaim|defend|stay|close|break|get (?:back )?(?:over|above))\b(.*)$/i;
const OR_ELSE = /\b(?:hold|holds|held|stays?|defend|above|support)\b[^.;!?]*\bor (?:we|it|this|else|the|they)\b[^.;!?]*$|\botherwise\b[^.;!?]*$/i;
export const supposed = (before) => {
  if (OR_ELSE.test(before)) return true;
  const m = before.match(/.*\b(?:if|in (?:the )?case|every ?time|each time|once(?! (?:again|more|in))|when(?:ever)?)\b(.*)$/i) || before.match(NEEDS);
  return !!m && !OUTCOME.test(m[1].replace(/^(?:\s*(?:we|it|i|you|this|that|they|there|the|price)\b)+(?: (?:can|could))?/i, ''));
};

export const NO = /\b(?:not|never?|no|zero (?:new|more|chance|reason)|won't|wont|will not|can't|cant|cannot|don't|dont|doesn't|didn't|didnt|hasn't|haven't|wasn't|wouldn't|couldn't|isn't|ain't|aint|nowhere|without|(?<!next )stop|unable|barring|unless|struggl(?:es?|ing)|fail(?:s|ed|ing)? to|so much for|forget)\b[^.,;!?]{0,22}$/i;
export const DOUBT = /\b(?:(?:(?:do|does|did|is|are|would|could|ca)n't|dont|doesnt|cant|not|never) (?:\w+ )?(?:think|believe|see|expect|imagine|consider|seem|look|appear)(?:s|ing)?|no way|no chance|doubt(?:ful)?|unlikely|wishful|delusional|0(?:\.\d+)?%)[^.,;!?]{0,40}$/i;
// Words that sound like a denial and are not one.
const NOT_A_NO = /\b(?:(?:not|don't|dont|wouldn't|won't|wont) be (?:surprised|shocked)(?: if)?|no (?:doubt|question|brainer|problem|wonder)|not only|couldn'?t be (?:more|any)|(?:won't|wont|wouldn't) (?:rule out|bet against)|can'?t wait|don'?t sleep on|(?:nothing|nobody|no one) (?:will |can |could )?stops?|(?:won't|wont|can't|cant|don't|dont) stop(?! (?:until|til)))\b/gi;
export const plain = (s) => s.replace(NOT_A_NO, 'surely');
// "Not selling until 300" does name a price it is going to.
const UNTIL = /(?:(?:\b(?:not|never|dont|wont|nobody|no one)|n't)(?: \w+){0,2} (?:sell|selling|stop|stopping|quit|quitting|leaving|let go|letting go|take profits?|taking profits?)|\bhold|\bholding|\bdiamond hands)\b[^.,;!?]{0,30}\b(?:until|till|til|before|under|below)\b[^.,;!?]{0,25}$/i;
// "Shoots straight to $115" from $205 is a slip or a joke, not a call.
const RISES = /\b(?:shoot|rip|fly|soar|moon|squeez|rall|climb|run|pump|recover|rebound|bounc|ris[ei]|up\b)/i;
const FALLS = /\b(?:drop|fall|slid|crash|dump|tank|down\b|dip|sink|plung|below|under|sub\b)/i;
// "Break over 155 close" from $161 is a level to hold.
const OVER_IT = /\b(?:above|north of|over(?! (?:to|at|here|there)\b))\b/i;
// "We are back to 150" is where it stands, unless a "soon" or a date follows.
const STANDS = /(?:\b(?:are|is|was|were|been|am)|'(?:s|re))(?: (?:now|already|finally|still|just|all the way))* $/i;
// "Down 15 bucks in 3 days", "up 10 next week" say how much, and "averages are
// in the mid 140s" where things are.
const AMOUNT = /\b(?:up|down|lost|gain(?:s|ed)?|by an?other|down another|up another) \$? ?$/i;
const AT_NOW = /\b(?:is|are|was|were|sits?|sitting) (?:(?:in|at|around|near|the|low|mid|high) )+\$? ?$/i;
// "9 about to cross the 20": averages go by their number of days.
const AVERAGES = new Set([5, 8, 9, 10, 20, 21, 34, 50, 100, 150, 200]);
// The far end of a range: "12-13", "375 to 400".
const FAR_END = /^\+?s? ?(?:-|\u2013|to|or|\/) ?\$?(\d[\d,]*(?:\.\d+)?)/i;
// Everything up to where the last clause starts.
const EARLIER = /.*(?:[,;:|]|\b(?:we|it|this|then|and|but|so|i)\b)/i;

// ---------- dates ----------
// Days, dates and years are blanked out, so that "by January 30" is not a price
// of 30, and so that a price beside a date can be told by the blank.
const MON = '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const DAY = '(?:3[01]|[12]\\d|0?[1-9])';
const TO_DAY = ` ?(?:-|\\u2013|to|through|thru) ?${DAY}(?:st|nd|rd|th)?\\b(?!\\$|[.,]?\\d)`; // "Dec 15 to 21"
const DATES = new RegExp(`\\b${MON}\\.? ${DAY}(?:st|nd|rd|th)?(?:${TO_DAY})?(?:,? ?20\\d\\d)?\\b(?! ?(?:c|p|calls?|puts?)\\b)|\\b(?:1[0-2]|0?[1-9])/${DAY}(?:/\\d{2,4})?\\b|\\b\\d{1,2}(?:st|nd|rd|th)\\b|(?<!\\$ ?|[\\d.,])20[2-4]\\d\\b(?![.,]\\d)|'\\d\\d\\b`, 'gi');
const ENDS_IN_DAY = new RegExp(`${MON}\\.? ${DAY}(?:st|nd|rd|th)?$`, 'i');
const AND_ON = new RegExp(`^${TO_DAY}`, 'i');
function blankDates(sentence, when) {
  let i = when && when.words ? sentence.toLowerCase().indexOf(when.words.toLowerCase()) : -1;
  let end = i + (i < 0 ? 0 : when.words.length);
  if (i >= 0 && ENDS_IN_DAY.test(when.words)) end += (sentence.slice(end).match(AND_ON) || [''])[0].length;
  // "The 5-10 year plan": the date was read from its second number on.
  if (i > 0 && /^\d/.test(when.words)) i -= sentence.slice(0, i).match(/(?:\d+ ?(?:-|to|or|\u2013) ?)?$/i)[0].length;
  const plain = sentence.replace(/~/g, ' ');
  const s = i < 0 ? plain : plain.slice(0, i) + '~'.repeat(end - i) + plain.slice(end);
  return s.replace(DATES, (m) => '~'.repeat(m.length));
}
// The nearest date is close by and in the same breath.
const APART = /[;:]|\b(?:but|thus|(?:and|so) (?:we|it|i|they|you|he|she|this|us))\b/i;
const nearDate = (s, from, to) => {
  const next = s.indexOf('~', to);
  const last = s.lastIndexOf('~', from - 1);
  return [next < 0 ? null : s.slice(to, next), last < 0 ? null : s.slice(last + 1, from)].some((gap) => gap != null && gap.length <= 45 && !APART.test(gap));
};

// `when` is the time frame the sentence states, if any, and `days` how far away
// it is. `alone` tells that the text is about this stock only. Returns { v } for
// the price it is going to, { no: true } when the sentence denies one or names
// prices on both sides of today's, or null. `at` and `end` are where it stands.
export function goalIn(sentence, price, { when = null, days = null, alone = true } = {}) {
  if (!price || !/\d/.test(sentence)) return null;
  const s = blankDates(sentence, when);
  const far = !!when && when.h === 'long';
  // "$600 in March" is a call for a month soon to come. For one long gone or far
  // off it is more likely a look back.
  // The number beside an option's date is its strike.
  const dated = !!when && !(/^in [a-z]+\.?$/i.test(when.words || '') && (days == null || days > 200)) && !/\b(?:calls?|puts?|leaps|expir\w+|opex)$/i.test(when.words || '');
  let best = null; // rank 0 for the word "target", 1 for a date beside it, 2 for a verb that leads to it, 3 for a date nearby
  let above = false;
  let below = false;
  for (const m of s.matchAll(PRICE)) {
    const v = Number(m[2].replace(/,/g, '') + (m[3] || '')) * (m[4] ? 1000 : 1);
    const ratio = v / price;
    if (!v || ratio < (alone ? 0.1 : 0.4) || ratio > (alone ? (far ? 25 : 5) : 3)) continue;
    if (v >= 2025 && v <= 2050 && !m[1]) continue; // a year
    const end = m.index + m[0].length;
    const before = plain(s.slice(0, m.index)).slice(-120);
    const after = s.slice(end, end + 90);
    // "63/64" is a price give or take, "24/7" and "20/40 spread" are not.
    const pair = after.match(/^\/\$?(\d+(?:\.\d+)?)/);
    if (pair && !(Math.abs(Number(pair[1]) / v - 1) < 0.3 && Number(pair[1]) !== v)) continue;
    if (RANGE.test(before) || LEVEL.test(after) || AGO.test(after) || MEASURE.test(before) || supposed(before) || REPORTED.test(before) || TAKEN_BACK.test(after)) continue;
    // "Back to 60's" from 63 is where it is.
    const span = after.match(SPAN);
    if (span && price >= v && price < v + spanOf(v, span[0]) && /\bback (?:to|in|into|at)(?: the)? ?$/i.test(before)) continue;

    const held = UNTIL.test(before);
    const goes = held ? null : before.match(GOES);
    const lead = goes ? before.slice(0, goes.index) : before;
    // "Was back to 150" and "bought back at 150" are over.
    if (held ? ratio < 1.05 : NOT_GOAL.test(lead) || DONE_ON.test(lead) || EFFORT.test(lead) || (goes && ((A_BREAK.test(`${lead}|${goes[0]}`) && THEN.test(after)) || THEN_NEXT.test(after))) || CONFIRMS.test(after)) continue;
    const soon = SOON.test(after);
    const lone = LONE.test(after);
    const beside = dated && !STRIKE.test(before) && (DATE_BEFORE.test(before) || DATE_AFTER.test(after));
    if (goes && !soon && !beside && (STORY.test(`${lead}|${goes[0]}`) || (/\bback\b/i.test(goes[0]) && lead.split(/[^\d.]+/).includes(m[2] + (m[3] || ''))))) continue;
    let rank = null;
    if (TARGET.test(before) || IS_TARGET.test(after)) rank = 0;
    else if (held || goes || soon || (A_STOCK.test(before) && STOCK.test(after)) || (lone && MAYBE.test(before))) rank = beside ? 1 : 2;
    else if (dated && ratio > 0.25 && ratio < (far ? 6 : 3)) {
      if (beside) rank = 1;
      // Only a date ties it to the future, so a price like today's says nothing.
      else if (lone && !STRIKE.test(before) && !COUNT.test(before) && nearDate(s, m.index, end) && Math.abs(ratio - 1) >= 0.02) rank = 3;
    }
    if (rank == null) continue;
    if (rank > 0 && AMOUNT.test(before)) continue;
    if (rank === 3 && AT_NOW.test(before)) continue;
    if (rank === 2 && goes && !soon && /^(?:back|down|up)\b/i.test(goes[0]) && STANDS.test(lead)) continue;
    if (/\bthe \$?$/i.test(before) && AVERAGES.has(v) && Math.abs(ratio - 1) > 0.3 && !m[1]) continue;
    const far_end = after.match(FAR_END);
    if (far_end && (Number(far_end[1].replace(/,/g, '')) - price) * (v - price) < 0) return { no: true };

    const clause = goes ? lead.replace(EARLIER, '') : '';
    if (!held && (NO.test(before) || NO.test(clause) || DOUBT.test(before))) return { no: true };
    if (goes && rank > 0 && ratio < 0.99 && OVER_IT.test(goes[0])) continue;
    if (goes && rank > 0 && (ratio > 1.01 ? FALLS : ratio < 0.99 ? RISES : NO).test(clause.slice(-14) + goes[0])) return { no: true };
    if (best && rank > best.rank) continue;
    if (!best || rank < best.rank) {
      best = { v, rank, at: m.index, end };
      above = below = false;
    }
    if (v > price) above = true;
    else below = true;
  }
  return above && below ? { no: true } : best;
}

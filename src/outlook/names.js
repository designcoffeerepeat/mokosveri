// How a company is written in headlines, posts and bet titles, and how its
// legal name is written in 13F filings. Matching is strict on purpose: a missed
// headline is a blank on the page, a wrong one puts words in someone's mouth.

// Everyday names the legal name does not give away. A leading "~" marks a name
// that is also a plain word ("Target", "Snap") or a bank that is quoted about
// other stocks ("Goldman Sachs"), so it only counts right before "stock",
// "shares" or "earnings", or right after a verb like "bought".
const NAMES = {
  AAL: ['American Airlines'], AAPL: ['Apple'], ABNB: ['Airbnb'], AFRM: ['~Affirm'], AMAT: ['Applied Materials'], AMD: ['Advanced Micro Devices', 'Advanced Micro'],
  AMZN: ['Amazon'], ANET: ['Arista'], ANF: ['Abercrombie'], ANT: ['Anthropic'], APP: ['AppLovin'], ARM: ['Arm Holdings', '~Arm'], ASTS: ['AST SpaceMobile'], AVGO: ['Broadcom'], AXP: ['American Express', '~Amex'],
  BA: ['Boeing'], BAC: ['~Bank of America', '~BofA'], BE: ['Bloom Energy'], BLK: ['~BlackRock'], BMY: ['Bristol Myers', 'Bristol-Myers'], 'BRK.B': ['Berkshire Hathaway', 'Berkshire'], 'BRK.A': ['Berkshire Hathaway', 'Berkshire'],
  BCS: ['~Barclays'], C: ['~Citigroup', '~Citi'], CAT: ['Caterpillar'], CEG: ['Constellation Energy'], CMCSA: ['Comcast'], CMG: ['Chipotle'], COIN: ['Coinbase'], COP: ['ConocoPhillips'], COST: ['Costco'], CRM: ['Salesforce'], CRWV: ['CoreWeave'], CRWD: ['CrowdStrike'], CSCO: ['Cisco'], CVX: ['Chevron'],
  DAL: ['Delta Air Lines', 'Delta Airlines', '~Delta'], DB: ['~Deutsche Bank'], DE: ['Deere'], DELL: ['Dell'], DIS: ['Disney'], DJT: ['Trump Media'], EBAY: ['eBay'], EVR: ['~Evercore'],
  F: ['Ford Motor', '~Ford'], FDX: ['FedEx'], GAP: ['~Gap', 'Gap Inc'], GE: ['GE Aerospace'], GM: ['General Motors'], GME: ['GameStop'], GOOG: ['Alphabet', 'Google'], GOOGL: ['Alphabet', 'Google'], GS: ['~Goldman Sachs', '~Goldman'],
  HD: ['Home Depot'], HHH: ['Howard Hughes'], HIMS: ['Hims & Hers', 'Hims'], HOOD: ['Robinhood'], HSBC: ['~HSBC'], IBM: ['IBM'], INTC: ['Intel'], IONQ: ['IonQ'], JEF: ['~Jefferies'], JNJ: ['Johnson & Johnson', 'J&J'], JPM: ['~JPMorgan Chase', '~JPMorgan'],
  KO: ['Coca-Cola', '~Coke'], LCID: ['Lucid'], LLY: ['Eli Lilly', '~Lilly'], LMT: ['Lockheed Martin', 'Lockheed'], LOW: ["Lowe's"], LRCX: ['Lam Research'], LULU: ['Lululemon'],
  MA: ['Mastercard'], MARA: ['MARA Holdings', 'Marathon Digital'], MCD: ["McDonald's"], META: ['Meta Platforms', 'Meta', 'Facebook'], MRK: ['Merck'], MRVL: ['Marvell'], MS: ['~Morgan Stanley'], MSFT: ['Microsoft'], MSTR: ['MicroStrategy', "Saylor's Strategy", '~Strategy'], MU: ['Micron'],
  NBIS: ['Nebius'], NET: ['Cloudflare'], NFLX: ['Netflix'], NKE: ['Nike'], NOW: ['ServiceNow'], NVDA: ['Nvidia'], ON: ['ON Semiconductor', 'onsemi'], ONON: ['On Holding'], ORCL: ['Oracle'], OXY: ['Occidental'],
  PANW: ['Palo Alto Networks', 'Palo Alto'], PATH: ['UiPath'], PEP: ['PepsiCo', 'Pepsi'], PFE: ['Pfizer'], PG: ['Procter & Gamble', 'P&G'], PIPR: ['~Piper Sandler'], PLTR: ['Palantir'], PYPL: ['PayPal'], QCOM: ['Qualcomm'],
  RCL: ['Royal Caribbean'], RDDT: ['~Reddit'], RH: ['~RH'], RJF: ['~Raymond James'], RIVN: ['Rivian'], RKLB: ['Rocket Lab'], RTX: ['RTX', 'Raytheon'], SBUX: ['Starbucks'], SF: ['~Stifel'], SHOO: ['Steve Madden', 'Steven Madden'], SWK: ['Stanley Black & Decker', 'Stanley Black and Decker'], SCHW: ['~Charles Schwab', '~Schwab'], SMCI: ['Super Micro', 'Supermicro'], SNAP: ['~Snap', '~Snapchat'], SNOW: ['Snowflake'], SOFI: ['SoFi'], SPCX: ['SpaceX'], SPOT: ['Spotify'], STX: ['Seagate'],
  T: ['AT&T'], TGT: ['~Target', 'Target Corp'], TMUS: ['T-Mobile'], TOST: ['~Toast'], TSLA: ['Tesla'], TSM: ['Taiwan Semiconductor', 'TSMC'], TTD: ['Trade Desk'], UBS: ['~UBS'], U: ['Unity Software', '~Unity'], UAL: ['United Airlines'], UBER: ['Uber'], UNH: ['UnitedHealth'], UPS: ['United Parcel', '~UPS'],
  V: ['~Visa'], VST: ['Vistra'], VZ: ['Verizon'], W: ['Wayfair'], WBD: ['Warner Bros. Discovery', 'Warner Bros'], WDC: ['Western Digital'], WFC: ['~Wells Fargo'], WMT: ['Walmart'], XOM: ['Exxon Mobil', 'ExxonMobil', 'Exxon'], XYZ: ['~Block', 'Block Inc'],
};
const SUFFIX = /[\s,]+(?:incorporated|inc|corporation|corp|company|companies|co|limited|ltd|plc|n\.?v|s\.?a|s\.?e|a\.?g|l\.?p|llc|holdings?|group|trust|class [a-c]|common stock|adr|ads|& co|\(the\)|the)\.?$/i;
// First words too common to stand for a company on their own.
const PLAIN = new Set('advanced allied alpha american applied arch associated atlantic atlas bank best beyond blue bright capital carnival central choice citizens coastal comfort community concentra core corner credit crown delta digital diversified dollar dominion eagle eastern energy enterprise equity essential evergreen executive extra federal fidelity financial first five floor focus fortune four franklin freedom frontier general global golden grand great green guardian harbor health heritage hercules highland home horizon host independence independent innovative integrated inter interactive international investors iron key kinder landmark legacy liberty life light lincoln live local magnolia main marine market marathon martin master medical merchants metropolitan mid modern monster morgan national natural new next nexus noble north northern nova ocean open option orange orion pacific palmer paramount park patriot peoples performance phoenix pilgrim pinnacle pioneer planet plains power premier prime principal progress progressive prosperity public pure quality quantum radiant range rapid red regal regency regional reliance republic resources rock rocket royal safe select sensata signet silver simply sky smith solar south southern southwest spectrum spirit sprouts standard star state steel sterling stone strategic summit sun super synergy target technology texas third titan total tower trade tractor trans tri trinity triumph twin two union united universal upstart valley value vector verge victory virgin vision vista vital warner waste water west western white wide wild williams world xenon york zion'.split(' '));
// Names of the people followed here, so "Stanley Druckenmiller" is never read
// as Stanley Black & Decker or "Steve Cohen" as Cohen & Steers.
for (const n of 'baron bass black brad brown carl cohen daniel david george gerber griffin howard jeffrey jeremy jones joshua kenneth kevin kyle marks michael nathan nelson paul peter philippe raymond ross stanley steve steven thiel tudor wilson wood woods'.split(' ')) PLAIN.add(n);

// Tickers that are ordinary capitalised words in headlines ("AI stock").
const WORDY = new Set(['AI', 'EV', 'IT', 'ON', 'OR', 'SO', 'GO', 'US', 'UK', 'TV', 'PC', 'HR', 'PM', 'AM', 'ALL', 'ANY', 'ARE', 'NOW', 'ONE', 'NEW', 'BIG', 'TOP', 'CEO', 'IPO', 'ETF', 'GDP', 'DD', 'CAN', 'HAS', 'LOW', 'BEST', 'NEXT', 'GOOD', 'REAL', 'CASH']);

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// The company part of a legal name: "Micron Technology, Inc." to "Micron Technology".
export function bareName(name) {
  let s = String(name || '').replace(/^the\s+/i, '').replace(/\.com\b/i, '').trim();
  for (let i = 0; i < 4; i++) {
    const t = s.replace(SUFFIX, '').trim();
    if (t === s || t.length < 2) break;
    s = t;
  }
  return s.replace(/[,.\s]+$/, '');
}

// Right after one of these, a plain word is the company: "bought Target".
const TRADED = '(?:[Bb]ought|[Bb]uys|[Bb]uying|[Ss]old|[Ss]ells|[Ss]elling|[Dd]umped|[Dd]umps|[Tt]rimmed|[Tt]rims|[Ee]xited|[Ee]xits|[Aa]dded|[Aa]dds|[Oo]wns|[Ss]horts|[Ss]horting|[Ll]ikes|[Ll]oves|[Rr]ecommends)';

// A matcher for one company. `loose` names match anywhere, `strict` ones only
// next to a word like "stock".
export function nameMatcher(ticker, name) {
  const loose = [];
  const strict = [];
  for (const n of NAMES[ticker] || []) (n[0] === '~' ? strict : loose).push(n.replace(/^~/, ''));
  if (!NAMES[ticker]) {
    const bare = bareName(name);
    const words = bare.split(/\s+/);
    if (words.length > 1) loose.push(bare);
    const first = words[0] || '';
    if (words.length === 1 && first.length > 2) (PLAIN.has(first.toLowerCase()) || first.length < 5 ? strict : loose).push(first);
    else if (first.length >= 5 && !PLAIN.has(first.toLowerCase()) && /^[A-Z]/.test(first)) loose.push(first);
  }
  const T = esc(ticker).replace('\\.', '[.-]');
  const parts = [];
  // Possessives stay outside the match, so "Nvidia's" reads as the token plus 's.
  const alt = (list) => list.sort((a, b) => b.length - a.length).map(esc).join('|');
  if (loose.length) parts.push(new RegExp(`(?<![A-Za-z0-9])(?:${alt(loose)})(?![A-Za-z0-9])(?! of omaha)`, 'gi'));
  if (strict.length) parts.push(new RegExp(`(?<![A-Za-z0-9])(?:${alt(strict)})(?=(?:'s)? (?:stock|shares|earnings)\\b)`, 'gi'), new RegExp(`(?<=\\b${TRADED} )(?:${alt(strict)})(?![A-Za-z0-9]| [Oo]f\\b| [Tt]rade)`, 'g'));
  const symbol = [`\\((?:(?:NYSE|NASDAQ|Nasdaq|NasdaqGS|AMEX)\\s*:\\s*)?${T}\\)`, `\\b(?:NYSE|NASDAQ|Nasdaq)\\s*:\\s*${T}\\b`, `\\$${T}\\b`];
  if (ticker.length >= 2 && !WORDY.has(ticker)) symbol.push(`(?<![A-Za-z0-9$.])${T}(?= (?:stock|shares|Stock|Shares|STOCK)\\b)`);
  if ((ticker.length >= 4 && !WORDY.has(ticker)) || ['AMD', 'IBM', 'TSM'].includes(ticker)) symbol.push(`(?<![A-Za-z0-9$.])${T}(?![A-Za-z0-9])`);
  parts.push(new RegExp(symbol.join('|'), 'g'));
  // Plain lower case names for a quick first look (see namedIn).
  parts.hints = [...loose, ...strict].map((n) => n.toLowerCase());
  parts.ticker = ticker;
  return parts;
}

// Whether a text names the company. The patterns are slow, so most texts are
// turned away by a plain search first.
export function namedIn(text, matcher) {
  const s = String(text || '').replace(/[\u2018\u2019]/g, "'");
  const low = s.toLowerCase();
  if (!matcher.hints.some((n) => low.includes(n)) && !low.includes(matcher.ticker.toLowerCase().split('.')[0])) return false;
  return matcher.some((re) => ((re.lastIndex = 0), re.test(s)));
}

// Replaces every mention of the company with the token @@, so one set of
// patterns can read a headline for any company. "Nvidia (NVDA)" becomes one @@.
export function tokenize(text, matcher) {
  let s = String(text || '').replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/\s+/g, ' ');
  for (const re of matcher) s = s.replace(re, '@@');
  return s.replace(/@@(?:,? ?@@)+/g, '@@');
}

// ---------- 13F issuer names ----------
// Filings use the SEC's own short forms ("BK OF AMERICA CORP", "CAPITAL ONE
// FINL CORP") and put some family names first ("LILLY ELI & CO"). Both sides are
// spelled out, legal endings dropped and the words sorted, and only an exact
// match counts.
const SHORT = {
  ADVANCD: 'ADVANCED', AIRLS: 'AIRLINES', AMER: 'AMERICAN', AMERN: 'AMERICAN', BIOTECHNOLOGIES: 'BIOTECH', BIOTECHNOLOGY: 'BIOTECH', BK: 'BANK', BKG: 'BANKING', BLDG: 'BUILDING', BROS: 'BROTHERS',
  CAP: 'CAPITAL', CHEM: 'CHEMICAL', COMMUNICATION: 'COMMUNICATIONS', COMMUNICATNS: 'COMMUNICATIONS', COMMUNS: 'COMMUNICATIONS', CONS: 'CONSOLIDATED', CTL: 'CENTRAL', CTR: 'CENTER', CTRS: 'CENTERS', DEV: 'DEVELOPMENT', DEVICE: 'DEVICES', DISTR: 'DISTRIBUTION',
  ELEC: 'ELECTRIC', ELECTR: 'ELECTRIC', ENTMT: 'ENTERTAINMENT', ENTMNT: 'ENTERTAINMENT', EQTY: 'EQUITY', EXPL: 'EXPLORATION', FINL: 'FINANCIAL', FINANCL: 'FINANCIAL', GEN: 'GENERAL', GLB: 'GLOBAL', GLBL: 'GLOBAL', GRP: 'GROUP', HLTH: 'HEALTH', HLTHCARE: 'HEALTHCARE', HOSP: 'HOSPITAL',
  INDL: 'INDUSTRIAL', INDS: 'INDUSTRIES', INFO: 'INFORMATION', INS: 'INSURANCE', INSTR: 'INSTRUMENT', INSTRS: 'INSTRUMENTS', INTL: 'INTERNATIONAL', INTERNATL: 'INTERNATIONAL', INVT: 'INVESTMENT', INVTS: 'INVESTMENTS', LABORATORIES: 'LABS', LABORATORY: 'LABS', LAB: 'LABS', LN: 'LINE',
  MATL: 'MATERIAL', MATLS: 'MATERIALS', MED: 'MEDICAL', MFG: 'MANUFACTURING', MFRS: 'MANUFACTURERS', MGMT: 'MANAGEMENT', MKT: 'MARKET', MKTS: 'MARKETS', MTR: 'MOTOR', MTRS: 'MOTORS', MACHS: 'MACHINES', NATL: 'NATIONAL', NETWORK: 'NETWORKS', NTWKS: 'NETWORKS',
  PAC: 'PACIFIC', PETE: 'PETROLEUM', PETRO: 'PETROLEUM', PHARMA: 'PHARMACEUTICALS', PHARMACEUTICAL: 'PHARMACEUTICALS', PHARMS: 'PHARMACEUTICALS', PPTY: 'PROPERTY', PPTYS: 'PROPERTIES', PROD: 'PRODUCTS', PRODS: 'PRODUCTS', PWR: 'POWER', RES: 'RESOURCES', RESH: 'RESEARCH', RLTY: 'REALTY', RY: 'RAILWAY',
  SEMICONDUCTORS: 'SEMICONDUCTOR', SEMI: 'SEMICONDUCTOR', SOLUTION: 'SOLUTIONS', SOLUTNS: 'SOLUTIONS', SPL: 'SPECIAL', STL: 'STEEL', STR: 'STORES', SVC: 'SERVICE', SVCS: 'SERVICES', SYS: 'SYSTEMS', TECHNOLOGIES: 'TECH', TECHNOLOGY: 'TECH', TECHNLGS: 'TECH', TECHS: 'TECH', TECHNOLOGYS: 'TECH', TR: 'TRUST', TRANSN: 'TRANSPORTATION', UTD: 'UNITED', UTIL: 'UTILITIES', WHSL: 'WHOLESALE', WTR: 'WATER', WLDWDE: 'WORLDWIDE',
};
const LEGAL = new Set(['INC', 'INCORPORATED', 'CORP', 'CORPORATION', 'CO', 'COMPANY', 'COMPANIES', 'COS', 'LTD', 'LIMITED', 'PLC', 'LLC', 'LP', 'NV', 'SA', 'SE', 'AG', 'AB', 'HOLDINGS', 'HOLDING', 'HLDGS', 'HLDG', 'HLDS', 'GROUP', 'THE', 'NEW', 'DEL', 'DE', 'MD', 'NJ', 'NY', 'PA', 'COM', 'CL', 'A', 'B', 'C', 'CLASS', 'ADR', 'ADS', 'SPONSORED', 'SPON', 'ORD', 'SHS', 'CAP', 'STK', 'TRUST', 'REIT', 'AND', '&']);
const LEGAL_END = new Set(['CAPITAL']);

export function issuerKey(name) {
  let s = String(name || '').toUpperCase().replace(/\/[A-Z ]{2,}\/?/g, ' ').replace(/\.COM\b/g, ' COM').replace(/&/g, ' ').replace(/['.]/g, '').replace(/[^A-Z0-9]+/g, ' ').trim();
  // Single letters are joined back ("A T & T", "J P MORGAN").
  s = s.replace(/\b([A-Z]) (?=[A-Z]\b)/g, '$1');
  const words = s.split(' ').map((w) => SHORT[w] || w);
  const kept = words.filter((w, i) => i === 0 || !LEGAL.has(w));
  while (kept.length > 2 && LEGAL_END.has(kept[kept.length - 1])) kept.pop();
  return kept.sort().join(' ');
}

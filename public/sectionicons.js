// Puts an icon to the left of every section title and gives each section a
// thicker, colored top edge, so sections are easy to tell apart at a glance.
// It watches #app like sectionnav.js does, so pages do not call it themselves.
// Styles: sectionicons.css.
//
// New section? Add a line to RULES (first match on the title wins).
// test/sectionicons.mjs fails until every fixed section title has one.
//
// Tones are blue, violet, cyan, magenta and slate only. Green, red and yellow
// mean buy, sell and wait on this site, so sections never use them. Slate is
// for reference sections such as "How it works".

const P = {
  chart: '<path d="M4 4v16h16M8 14l3.5-4 3 2.5L20 6"/>',
  candles: '<path d="M7 3v4M7 15v5M17 4v5M17 17v3"/><rect x="4.5" y="7" width="5" height="8" rx="1"/><rect x="14.5" y="9" width="5" height="8" rx="1"/>',
  bars: '<path d="M5 20v-6M12 20V5M19 20V10"/>',
  gauge: '<path d="M3 18a9 9 0 0 1 18 0M12 18l4.5-6.5"/>',
  fork: '<path d="M3 12h6l10-7M9 12l10 7M9 12h11"/>',
  news: '<rect x="3.5" y="5" width="17" height="14" rx="2"/><path d="M7 9h5v4H7zM15 9h2.5M15 13h2.5M7 16h10.5"/>',
  chat: '<path d="M4 5h16v11H10l-4 4v-4H4z"/>',
  person: '<circle cx="12" cy="8" r="4"/><path d="M4.5 20c1-4 4-5.5 7.5-5.5s6.5 1.5 7.5 5.5"/>',
  people: '<circle cx="9" cy="8.5" r="3.5"/><path d="M2.5 19.5c.7-3.6 3.2-5 6.5-5s5.8 1.4 6.5 5M16 5.3a3.5 3.5 0 0 1 0 6.4M18 15c2 .7 3.1 2.2 3.5 4.5"/>',
  capitol: '<path d="M3.5 9.5L12 4l8.5 5.5zM6 10v7M10 10v7M14 10v7M18 10v7M3.5 20h17"/>',
  building: '<path d="M5 21V4h9v17M14 9h5v12M3 21h18M8 8h3M8 12h3M8 16h3"/>',
  list: '<path d="M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01"/>',
  layers: '<path d="M12 4l9 4.5-9 4.5-9-4.5zM3 13l9 4.5 9-4.5"/>',
  pie: '<path d="M12 3.5V12h8.5A8.5 8.5 0 1 1 12 3.5zM15.5 4.2a8.5 8.5 0 0 1 4.3 4.3h-4.3z"/>',
  hash: '<path d="M9 4L7 20M17 4l-2 16M4 9h16.5M3.5 15H20"/>',
  bulb: '<path d="M9 17h6M10 20.5h4M9 17c0-2.5-3-3.8-3-7.5a6 6 0 0 1 12 0c0 3.7-3 5-3 7.5"/>',
  lens: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5L21 21"/>',
  ladder: '<path d="M7 3v18M17 3v18M7 7.5h10M7 12h10M7 16.5h10"/>',
  target: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4"/><path d="M12 12h.01"/>',
  calendar: '<rect x="4" y="5" width="16" height="15" rx="2.5"/><path d="M4 10h16M9 3v4M15 3v4"/>',
  hourglass: '<path d="M6 3.5h12M6 20.5h12M7.5 3.5c0 5 9 6 9 17M16.5 3.5c0 5-9 6-9 17"/>',
  bolt: '<path d="M13 3L5 13.5h6L10.5 21 19 10h-6.5z"/>',
  rocket: '<path d="M5 19l3-6c1.5-5 5.5-8.5 11-9-.5 5.5-4 9.5-9 11zM8 13l3 3M14.5 9.5h.01"/>',
  calc: '<rect x="5" y="3" width="14" height="18" rx="2.5"/><path d="M8.5 7.5h7M8.5 12h.01M12 12h.01M15.5 12h.01M8.5 16h.01M12 16h.01M15.5 16h.01"/>',
  shield: '<path d="M12 3l7.5 3v5.5c0 4.5-3 7.7-7.5 9.5-4.5-1.8-7.5-5-7.5-9.5V6z"/>',
  receipt: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2zM9.5 8h5M9.5 12h5"/>',
  trophy: '<path d="M8 4h8v5a4 4 0 0 1-8 0zM8 6H5a3 3 0 0 0 3 4M16 6h3a3 3 0 0 1-3 4M12 13v4M8 20h8"/>',
  coins: '<circle cx="9" cy="9" r="5.5"/><path d="M14.5 9.5a5.5 5.5 0 1 1-5 5.5M9 6.5v5"/>',
  globe: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c5 5 5 12 0 17M12 3.5c-5 5-5 12 0 17"/>',
  radar: '<circle cx="12" cy="12" r="8.5"/><path d="M12 12l5.5-5.5M12 7.5a4.5 4.5 0 1 0 4.5 4.5"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7v5.5l3.5 2"/>',
  bag: '<rect x="3.5" y="7.5" width="17" height="12" rx="2.5"/><path d="M9 7.5V5.5A1.5 1.5 0 0 1 10.5 4h3A1.5 1.5 0 0 1 15 5.5v2M3.5 12.5h17"/>',
  star: '<path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z"/>',
  key: '<circle cx="8" cy="14.5" r="4.5"/><path d="M11.5 11.5L20 3.5M16 7.5l3 3"/>',
  mail: '<rect x="3.5" y="5.5" width="17" height="13" rx="2.5"/><path d="M4 7l8 6 8-6"/>',
  ticket: '<path d="M5 3.5h10l4 4V20.5H5zM8.5 10h7M8.5 13.5h7M8.5 17h4"/>',
  data: '<ellipse cx="12" cy="6" rx="7.5" ry="2.8"/><path d="M4.5 6v12c0 1.5 3.4 2.8 7.5 2.8s7.5-1.3 7.5-2.8V6M4.5 12c0 1.5 3.4 2.8 7.5 2.8s7.5-1.3 7.5-2.8"/>',
  info: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5M12 8h.01"/>',
  minus: '<circle cx="12" cy="12" r="8.5"/><path d="M8.5 12h7"/>',
};

// [title pattern, icon, tone]. Neighbors on a page should get different tones.
export const RULES = [
  // Options page
  [/^market regime board/, 'gauge', 'violet'],
  [/^long-term options check/, 'hourglass', 'cyan'],
  [/^top strikes/, 'target', 'magenta'],
  [/^profit and loss calculator/, 'calc', 'blue'],
  [/covered call/, 'shield', 'violet'],
  // Home
  [/^breakout watchlist/, 'bag', 'violet'],
  [/^breakout watch/, 'rocket', 'violet'],
  [/^what is moving the market/, 'news', 'blue'],
  [/^what the market is buzzing/, 'people', 'magenta'],
  [/^insider buying/, 'person', 'cyan'],
  [/^congress trades/, 'capitol', 'violet'],
  [/^congress scorecard/, 'capitol', 'violet'],
  [/^most talked about/, 'chat', 'magenta'],
  // Ticker page
  [/^price chart/, 'candles', 'blue'],
  [/^chart (read|and technicals)/, 'chart', 'cyan'],
  [/^what could happen next/, 'fork', 'violet'],
  [/^key numbers/, 'hash', 'violet'],
  [/^ai lenses/, 'lens', 'magenta'],
  [/^options chain/, 'ladder', 'cyan'],
  [/^long-term models/, 'hourglass', 'violet'],
  [/^(company|fund) profile/, 'building', 'violet'],
  [/^latest news/, 'news', 'blue'],
  [/^what is driving the score/, 'bars', 'magenta'],
  [/^taxes and best account/, 'receipt', 'cyan'],
  [/^insider trades/, 'person', 'cyan'],
  [/^analyst actions/, 'bulb', 'blue'],
  [/^social chatter/, 'chat', 'magenta'],
  [/^top holdings/, 'pie', 'blue'],
  [/^(all )?holdings/, 'layers', 'violet'],
  // Outlook, AI strategies, radar, winners
  [/^the whole market/, 'globe', 'blue'],
  [/^stocks on your signal pages/, 'list', 'violet'],
  [/^what \$100,000 became/, 'chart', 'blue'],
  [/^picked by more than one/, 'layers', 'magenta'],
  [/^near term/, 'bolt', 'cyan'],
  [/^medium term/, 'calendar', 'violet'],
  [/^long term/, 'hourglass', 'blue'],
  [/^top picks/, 'star', 'violet'],
  [/^next on the radar/, 'radar', 'cyan'],
  [/^had the signals/, 'rocket', 'magenta'],
  [/^recently fell off/, 'clock', 'magenta'],
  // Year-ahead outlook
  [/^consensus$|^consensus /, 'people', 'blue'],
  [/^shortlist/, 'star', 'violet'],
  [/^where they disagree/, 'fork', 'magenta'],
  [/^what to ignore/, 'minus', 'slate'],
  [/^scoreboard/, 'trophy', 'cyan'],
  [/^sources/, 'data', 'slate'],
  // Events, sentiment, dividends
  [/^next high impact events/, 'bolt', 'magenta'],
  [/^earnings calendar/, 'calendar', 'blue'],
  [/^all events/, 'list', 'violet'],
  [/^components/, 'bars', 'blue'],
  [/^forecasters/, 'fork', 'violet'],
  [/^famous investors/, 'people', 'cyan'],
  [/^dividend income calculator/, 'calc', 'blue'],
  [/^what r\/dividends/, 'chat', 'magenta'],
  [/^research notes/, 'lens', 'cyan'],
  [/^best performers/, 'trophy', 'violet'],
  [/^all .*aristocrats/, 'list', 'cyan'],
  [/^dividend etfs/, 'coins', 'magenta'],
  // Paper trading, watchlists, account
  [/^order ticket/, 'ticket', 'blue'],
  [/^analysis/, 'lens', 'magenta'],
  [/^open orders/, 'clock', 'cyan'],
  [/^performance/, 'chart', 'blue'],
  [/^simulator watchlist/, 'star', 'cyan'],
  [/^were the lights right/, 'target', 'magenta'],
  [/^activity/, 'list', 'blue'],
  [/^past analyses/, 'lens', 'violet'],
  [/^past accounts/, 'clock', 'slate'],
  [/^what if i had invested/, 'coins', 'violet'],
  [/^change password/, 'key', 'blue'],
  [/^members/, 'people', 'violet'],
  [/^invites/, 'mail', 'cyan'],
  // Pro desk
  [/^green right now/, 'radar', 'blue'],
  [/^why /, 'bulb', 'violet'],
  [/^smart money/, 'building', 'blue'],
  [/^fundamentals/, 'hash', 'violet'],
  // YOLO page
  [/^did the green ones work/, 'target', 'blue'],
  // Reference sections
  [/^data sources|^where the dates/, 'data', 'slate'],
  [/^not included/, 'minus', 'slate'],
  [/^how /, 'info', 'slate'],
];

export function styleFor(title) {
  const t = String(title).replace(/\s+/g, ' ').trim().toLowerCase();
  const r = RULES.find(([re]) => re.test(t));
  return r ? { icon: r[1], tone: r[2], known: true } : { icon: 'layers', tone: 'slate', known: false };
}

export const iconSvg = (name) =>
  `<svg class="sic" viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${P[name]}</svg>`;

// Section titles, and the box whose top edge gets the color. A plain
// h2.section is its own title bar, joined to the card right below it.
// Keep this list in step with the title rule in sectionicons.css.
const HEADS = 'h2.section, .rg-title, .ox-pl-h > h3, .ccx-head > h3, .bo-head > h2, .pp-head h2, .lw-method > h2, .wi-head h2, .desk h2';
const BOX = '.rg, .ox-pl, .ccx, .sec-box, .pp-card, .lw-method, .wi-card, .dk-board, .dk-panel';

export function decorate(root) {
  root.querySelectorAll(HEADS).forEach((h) => {
    if (h.querySelector(':scope > .sic') || h.closest('.err')) return;
    const copy = h.cloneNode(true);
    copy.querySelectorAll('small, .hlink').forEach((n) => n.remove());
    if (!copy.textContent.trim()) return;
    const { icon, tone } = styleFor(copy.textContent);
    const box = h.matches('h2.section') ? h : h.closest(BOX) || h;
    h.insertAdjacentHTML('afterbegin', iconSvg(icon));
    h.dataset.tone = tone;
    box.dataset.tone = tone;
    box.classList.add('sec-top');
  });
}

const app = typeof document !== 'undefined' && (document.getElementById('app') || document.querySelector('main'));
if (app) {
  // Runs before the browser paints, so titles never flash without an icon.
  new MutationObserver(() => decorate(app)).observe(app, { childList: true, subtree: true });
  decorate(app);
}

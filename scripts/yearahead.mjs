// Checks a Year-ahead edition (public/year-ahead/YEAR.json). No AI, no network.
//   node scripts/yearahead.mjs public/year-ahead/2027.json
//   node scripts/yearahead.mjs FILE --texts DIR --quotes FILE
// The second form is run when an edition is made or refreshed: DIR holds the
// saved source texts (source-id.txt) and the quotes file maps each claim to the
// words it was read from. Neither goes in this repo, which is public. The
// edition keeps only our own wording, the link, and fingerprints of both.
import { createHash } from 'node:crypto';
import { readFileSync, existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { statsOf, agreementOf, midOf, METRICS } from '../public/yearahead.js';

export const sha = (s) => createHash('sha256').update(s).digest('hex');
export const flat = (s) => String(s).replace(/[\u200b-\u200f\u2060\ufeff\u00ad]/g, '').replace(/\s+/g, ' ').trim();
export const numbers = (s) => (String(s).match(/\d[\d,]*(\.\d+)?/g) || []).map((x) => +x.replace(/,/g, ''));
const PROSE = ['plain', 'thesis', 'bearCase', 'why', 'ourAngle'];
const NAMES = /S&P 500|Nasdaq 100|10-year|20\d\d/g;
const HORIZON_OK = { 'spx-target': ['year-end'], 'spx-eps-growth': ['full-year'], 'spx-eps': ['full-year'] };
const day = (s) => /^20\d\d-\d\d-\d\d$/.test(s || '');

export function check(d, { texts = {}, quotes = {} } = {}) {
  const e = [];
  const need = (ok, msg) => ok || e.push(msg);
  const arr = (k) => (Array.isArray(d[k]) ? d[k] : (e.push(`${k} is missing`), []));
  const [desks, sources, claims] = ['desks', 'sources', 'claims'].map(arr);
  const ids = (list, what) => {
    const m = new Map(list.map((x) => [x.id, x]));
    need(m.size === list.length, `two ${what} share an id`);
    return m;
  };
  const D = ids(desks, 'desks');
  const S = ids(sources, 'sources');
  const C = ids(claims, 'claims');
  const dead = new Set(claims.map((c) => c.supersedes).filter(Boolean));
  need(['draft', 'published'].includes(d.status), 'status must be draft or published');
  need(day(d.cutoff) && d.cutoff === `${d.year - 1}-12-31`, 'the cutoff is the last day of the year before');
  need(d.startLevel && d.startLevel.value > 0 && day(d.startLevel.date) && S.has(d.startLevel.sourceId), 'start level is incomplete');

  for (const s of sources) {
    need('ABC'.includes(s.grade) && /^https:\/\//.test(s.url || '') && s.title && s.publisher && day(s.publishedAt), `${s.id}: incomplete source`);
    const t = texts[s.id];
    if (t != null) need(sha(flat(t)) === s.textSha256, `${s.id}: the saved text has changed`);
  }
  for (const c of claims) {
    const s = S.get(c.sourceId);
    need(D.has(c.deskId), `${c.id}: unknown desk`);
    if (!s) { e.push(`${c.id}: no source`); continue; }
    need(s.grade !== 'C', `${c.id}: a grade C source cannot back a claim`);
    need(day(c.madeAt) && c.madeAt <= d.cutoff, `${c.id}: made after the cutoff`);
    need(c.says && /^[a-f0-9]{64}$/.test(c.quoteSha256 || ''), `${c.id}: no wording or fingerprint`);
    need(c.value != null || c.low != null || c.stance, `${c.id}: says nothing`);
    need(!c.supersedes || (C.has(c.supersedes) && C.get(c.supersedes).deskId === c.deskId && C.get(c.supersedes).madeAt <= c.madeAt), `${c.id}: replaces the wrong claim`);
    const q = quotes[c.id];
    for (const n of [c.value, c.low, c.high]) if (n != null) {
      need(numbers(c.says).includes(n), `${c.id}: ${n} is not in our wording`);
      // European sources write 8.200 for 8,200.
      if (q) need(numbers(q).includes(n) || numbers(q.replace(/(\d)\.(\d{3})\b/g, '$1,$2').replace(/(\d),(\d\d)\b(?!\d)/g, '$1.$2')).includes(n), `${c.id}: ${n} is not in its quote`);
    }
    if (q) {
      need(sha(flat(q)) === c.quoteSha256, `${c.id}: the quote has changed`);
      if (texts[c.sourceId] != null) need(flat(texts[c.sourceId]).includes(flat(q)), `${c.id}: the quote is not in the source`);
    }
    if (Object.keys(quotes).length) need(q, `${c.id}: no quote on file`);
  }
  const live = (id, where) => {
    const c = C.get(id);
    if (!c) e.push(`${where}: unknown claim ${id}`);
    else if (dead.has(id)) e.push(`${where}: ${id} was replaced by a newer one`);
    return c;
  };
  for (const m of arr('consensus')) {
    const cs = m.claimIds.map((i) => live(i, m.metric)).filter(Boolean);
    need(METRICS[m.metric], `${m.metric}: unknown metric`);
    for (const c of cs) need(c.metric === m.metric && (HORIZON_OK[m.metric] || ['year-end', 'full-year']).includes(c.horizon.kind) && midOf(c) != null, `${c.id}: not comparable`);
    need(new Set(cs.map((c) => c.deskId)).size === cs.length, `${m.metric}: a desk is counted twice`);
    // Every current figure counts, so none can be left out quietly.
    for (const c of claims) if (c.metric === m.metric && !dead.has(c.id)) need(m.claimIds.includes(c.id), `${c.id}: left out of the consensus`);
    need(JSON.stringify(m.stats) === JSON.stringify(statsOf(cs)), `${m.metric}: the middle or range does not match the claims`);
    need(m.agreement === agreementOf(m.metric, cs), `${m.metric}: wrong agreement word`);
  }
  for (const x of arr('dispersion')) for (const s of x.sides) s.claimIds.forEach((i) => live(i, x.id));
  for (const x of arr('noise')) {
    x.claimIds.forEach((i) => live(i, x.id));
    need(['crowded', 'one-sided', 'vague', 'no-catalyst'].includes(x.reason), `${x.id}: unknown reason`);
  }
  const ideas = arr('ideas');
  need(ideas.length <= 5, 'more than five ideas');
  for (const x of ideas) {
    const firms = (list) => new Set(list.map((i) => live(i, x.id)).filter(Boolean).map((c) => (D.get(c.deskId) || {}).firm));
    const f = firms(x.supportClaimIds);
    need(f.size >= 3, `${x.id}: fewer than three firms behind it`);
    need(x.evidence.supportingFirms === f.size, `${x.id}: wrong firm count`);
    need(firms(x.againstClaimIds).size >= 1, `${x.id}: nobody argues against it`);
    const [yes, no] = [x.supportClaimIds, x.againstClaimIds].map((l) => new Set(l.map((i) => (C.get(i) || {}).deskId)));
    need(![...yes].some((i) => no.has(i)), `${x.id}: a desk is on both sides`);
    need(x.crowding.sameViewDesks === yes.size && x.crowding.desksWithAView === yes.size + no.size, `${x.id}: wrong crowd count`);
    need(yes.size * 3 <= (yes.size + no.size) * 2 && !x.crowding.mostCrowdedTrade, `${x.id}: too crowded`);
    need(day(x.catalyst.from) && day(x.catalyst.to) && x.catalyst.from <= x.catalyst.to && x.catalyst.event, `${x.id}: no dated catalyst`);
    need(x.instruments.length && x.wrongIf.value > 0 && ['above', 'below'].includes(x.wrongIf.rule), `${x.id}: no ticker or no level that proves it wrong`);
  }
  for (const c of arr('calls')) need(C.has(c.from) || ideas.some((i) => i.id === c.from), `${c.id}: from nowhere`);
  (function walk(o, k) {
    if (typeof o === 'string') {
      if (o.includes('\u2014')) e.push(`em dash in "${o.slice(0, 50)}"`);
      if (!PROSE.includes(k)) return;
      for (const [, i] of o.matchAll(/\{\{(.*?)\}\}/g)) live(i, 'text');
      if (/\d/.test(o.replace(/\{\{.*?\}\}/g, '').replace(NAMES, ''))) e.push(`typed number in "${o.slice(0, 70)}"`);
    } else if (o && typeof o === 'object') for (const [a, b] of Object.entries(o)) if (a !== 'glossary') walk(b, Array.isArray(o) ? k : a);
  })(d, '');
  if (d.status === 'published') {
    for (const c of claims) need(c.check && c.check.quoteFound && c.check.secondRead, `${c.id}: not checked, cannot publish`);
    need(d.review && d.review.by && day(d.review.at) && day(d.publishedAt), 'no review, cannot publish');
  }
  return e;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [file, ...rest] = process.argv.slice(2);
  const opt = (k) => (rest.includes(k) ? rest[rest.indexOf(k) + 1] : null);
  const d = JSON.parse(readFileSync(file, 'utf8'));
  const dir = opt('--texts');
  const texts = {};
  if (dir) for (const s of d.sources) if (existsSync(`${dir}/${s.id}.txt`)) texts[s.id] = readFileSync(`${dir}/${s.id}.txt`, 'utf8');
  const quotes = opt('--quotes') ? JSON.parse(readFileSync(opt('--quotes'), 'utf8')) : {};
  const e = check(d, { texts, quotes });
  console.log(e.length ? e.join('\n') : `ok: ${d.claims.length} claims, ${Object.keys(texts).length} source texts and ${Object.keys(quotes).length} quotes compared`);
  process.exit(e.length ? 1 : 0);
}

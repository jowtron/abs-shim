import type { Env } from '../types';
import { getSetting, setSetting } from '../db/settings';
import { EPISODE_AUDIO_UA } from './podcast-shapes';

// LibriVox's catalogue in D1, so that books can be found by genre, author and
// reader: archive.org, where the audio is, knows no readers and only loose
// tags. No audio here. Filled and kept up by the cron. docs/LIBRIVOX.md.

const FEED = 'https://librivox.org/api/feed/audiobooks/?format=json&extended=1';
const DAY = 86_400_000;

// ── Genres ──
// LibriVox has some 140, many holding a handful of books or saying the same
// twice. These are what people choose from; the numbers are LibriVox's.
// Left out on purpose: 9 (Erotica) and 36 (the heading "*Non-fiction").
export const GENRES: { name: string; genres: { id: string; name: string; of: number[] }[] }[] = [
  { name: 'Fiction', genres: [
    { id: 'adventure', name: 'Action and adventure', of: [3] },
    { id: 'classics', name: 'Greek and Latin classics', of: [4, 146] },
    { id: 'crime', name: 'Crime and mystery', of: [5, 22] },
    { id: 'family', name: 'Family life and sagas', of: [12, 28] },
    { id: 'fantasy', name: 'Fantasy', of: [13, 55] },
    { id: 'general', name: 'General and literary fiction', of: [15, 20, 52, 53, 54] },
    { id: 'historical', name: 'Historical fiction', of: [18] },
    { id: 'horror', name: 'Horror and ghost stories', of: [16, 17] },
    { id: 'humour', name: 'Humour and satire', of: [19, 29, 89] },
    { id: 'myths', name: 'Myths, legends and fairy tales', of: [11, 39] },
    { id: 'nature-stories', name: 'Nature and travel stories', of: [10, 21] },
    { id: 'plays', name: 'Plays and dramatic readings', of: [7, 24, 57, 58, 59, 60, 61] },
    { id: 'poetry', name: 'Poetry', of: [25, 43, 62, 63, 64, 65, 66, 67, 68, 69, 70, 71] },
    { id: 'religious-fiction', name: 'Religious fiction', of: [26, 72] },
    { id: 'romance', name: 'Romance', of: [27] },
    { id: 'scifi', name: 'Science fiction', of: [30] },
    { id: 'sea', name: 'Sea stories', of: [23] },
    { id: 'short', name: 'Short stories', of: [31, 75, 76] },
    { id: 'thrillers', name: 'Thrillers and spies', of: [33] },
    { id: 'war', name: 'War stories', of: [34] },
    { id: 'westerns', name: 'Westerns', of: [35] },
    { id: 'other-fiction', name: 'Other fiction', of: [6, 8, 14, 32] },
  ] },
  { name: 'For children', genres: [
    { id: 'children', name: 'All children’s books', of: [1, 2, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50, 51, 144, 145] },
    { id: 'children-adventure', name: 'Adventures', of: [37] },
    { id: 'children-animals', name: 'Animals and nature', of: [38] },
    { id: 'children-tales', name: 'Fairy tales', of: [39] },
    { id: 'children-family', name: 'Family and school', of: [40, 45] },
    { id: 'children-facts', name: 'True stories and facts', of: [2, 47, 48, 49, 50, 51, 144, 145] },
  ] },
  { name: 'Non-fiction', genres: [
    { id: 'arts', name: 'Art, music and performing', of: [78, 95, 97] },
    { id: 'bible', name: 'The Bible', of: [56, 74, 79, 139, 140, 141, 142] },
    { id: 'biography', name: 'Biography and memoirs', of: [80, 111] },
    { id: 'essays', name: 'Essays, letters and criticism', of: [84, 91, 92, 120, 121, 122, 147] },
    { id: 'history', name: 'History', of: [87, 113, 114, 115, 116, 117, 123, 124, 125, 126, 127] },
    { id: 'home', name: 'Home, food and garden', of: [82, 85, 88, 118, 119] },
    { id: 'language', name: 'Language and education', of: [83, 101, 110, 112] },
    { id: 'philosophy', name: 'Philosophy', of: [98] },
    { id: 'politics', name: 'Politics, law and society', of: [81, 90, 99, 105] },
    { id: 'psychology', name: 'Psychology and self-help', of: [86, 100, 104] },
    { id: 'religion', name: 'Religion', of: [102, 128, 129, 130, 131, 143] },
    { id: 'science', name: 'Science and nature', of: [77, 93, 94, 96, 103, 107, 132, 133, 134, 135, 137] },
    { id: 'sport', name: 'Sport and games', of: [106, 136] },
    { id: 'travel', name: 'Travel and exploration', of: [108, 138] },
    { id: 'true-crime', name: 'True crime', of: [109] },
    { id: 'military', name: 'War and military', of: [73] },
  ] },
];
const genreNumbers = new Map(GENRES.flatMap((s) => s.genres.map((g) => [g.id, g.of] as const)));

// ── Reading what LibriVox sends ──
/** Lower case, no accents, every other sign a space, one before each word. */
export const fold = (s: string): string => {
  const w = s.normalize('NFD').replace(/\p{M}+/gu, '').toLowerCase().replace(/['’]/g, '').split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  return w.length ? ' ' + w.join(' ') : '';
};
const ARTICLES = ['the', 'a', 'an', 'le', 'la', 'les', 'der', 'die', 'das', 'el', 'los', 'las', 'il', 'de', 'het', 'een'];
// LibriVox files "The Count of Monte Cristo" without its article; the address
// of its page still has it.
export function wholeTitle(title: string, page: string): string {
  const slug = /librivox\.org\/([^/]+)/.exec(page)?.[1]?.split('-') ?? [];
  const words = fold(title).trim().split(' '), article = slug[0] ?? '';
  return ARTICLES.includes(article) && words[0] !== article && slug[1] === words[0] && (words.length < 2 || slug[2] === words[1])
    ? `${article[0]!.toUpperCase()}${article.slice(1)} ${title}` : title;
}

type FeedBook = {
  id: string; title: string; language?: string; totaltimesecs?: number; url_iarchive?: string; url_librivox?: string;
  authors?: { id: string; first_name?: string; last_name?: string }[]; genres?: { id: string }[];
  sections?: { readers?: { reader_id: string; display_name?: string }[] }[];
};
type Person = [kind: 'author' | 'reader', id: number, name: string, hay: string];
const text = (v: unknown): string => String(v ?? '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/\s+/g, ' ').trim();

export function readBooks(books: FeedBook[]) {
  const titles: (string | number)[][] = [], people = new Map<string, Person>(), links: [string, number, string][] = [], genres: [number, string][] = [];
  const done = new Set<string>();
  for (const b of books) {
    const identifier = /\/details\/([A-Za-z0-9][A-Za-z0-9._-]{0,150})\/?$/.exec(b.url_iarchive ?? '')?.[1];
    if (!identifier || done.has(identifier) || !(Number(b.totaltimesecs) > 0)) continue;   // still being recorded, or never uploaded
    done.add(identifier);
    const names = (kind: 'author' | 'reader', list: [unknown, string][]) => {
      const mine = new Map<number, string>();
      for (const [id, name] of list) if (Number(id) > 0 && name) mine.set(Number(id), name);
      for (const [id, name] of mine) { people.set(kind + id, [kind, id, name, fold(name)]); links.push([kind, id, identifier]); }
      return [...mine.values()];
    };
    const authors = names('author', (b.authors ?? []).map((a) => [a.id, text(`${a.first_name ?? ''} ${a.last_name ?? ''}`)]));
    const readers = names('reader', (b.sections ?? []).flatMap((s) => s.readers ?? []).map((r) => [r.reader_id, text(r.display_name)]));
    for (const g of new Set((b.genres ?? []).map((x) => Number(x.id)))) if (g > 0) genres.push([g, identifier]);
    const title = text(b.title) || 'Untitled', author = authors.join(', ');
    titles.push([identifier, Number(b.id), wholeTitle(title, b.url_librivox ?? ''), title, author, readers.length <= 3 ? readers.join(', ') : '', readers.length, text(b.language), Math.round(Number(b.totaltimesecs)), fold(`${title} ${author}`)]);
  }
  return { titles, people: [...people.values()], links, genres };
}

// Whole lists travel as one JSON value: D1 takes 100 values per statement.
async function store(env: Env, books: FeedBook[], now: number): Promise<number> {
  const r = readBooks(books);
  if (!r.titles.length) return 0;
  const run = (sql: string, ...v: unknown[]) => env.DB.prepare(sql).bind(...v);
  const ids = JSON.stringify(r.titles.map((t) => t[0]));
  const col = (n: number) => Array.from({ length: n }, (_, i) => `value ->> ${i}`).join(', ');
  await env.DB.batch([
    run(`INSERT INTO librivox_titles (identifier, number, title, sort_title, author, reader, readers, language, seconds, hay, seen_at)
      SELECT ${col(10)}, ? FROM json_each(?) WHERE true
      ON CONFLICT(identifier) DO UPDATE SET number = excluded.number, title = excluded.title, sort_title = excluded.sort_title, author = excluded.author, reader = excluded.reader,
        readers = excluded.readers, language = excluded.language, seconds = excluded.seconds, hay = excluded.hay, seen_at = excluded.seen_at`, now, JSON.stringify(r.titles)),
    run('DELETE FROM librivox_title_people WHERE identifier IN (SELECT value FROM json_each(?))', ids),
    run('DELETE FROM librivox_title_genres WHERE identifier IN (SELECT value FROM json_each(?))', ids),
    run(`INSERT INTO librivox_people (kind, id, name, hay) SELECT ${col(4)} FROM json_each(?) WHERE true
      ON CONFLICT(kind, id) DO UPDATE SET name = excluded.name, hay = excluded.hay WHERE name <> excluded.name`, JSON.stringify(r.people)),
    run(`INSERT OR IGNORE INTO librivox_title_people (kind, person_id, identifier) SELECT ${col(3)} FROM json_each(?)`, JSON.stringify(r.links)),
    run(`INSERT OR IGNORE INTO librivox_title_genres (genre_id, identifier) SELECT ${col(2)} FROM json_each(?)`, JSON.stringify(r.genres)),
  ]);
  return r.titles.length;
}

// ── Keeping it up (cron) ──
// Once a month the whole feed, page by page over as many ticks as it takes
// (the first time about an hour); then archive.org's counts of downloads,
// which order everything; once a day what is new. Until the first round is
// through, `ready` is false and search asks archive.org as it used to.
const STATE = 'librivox_catalogue', SUMMARY = 'librivox_browse';
type State = { phase: 'walk' | 'popular' | 'count' | 'rest'; at: number; began: number; newAt: number; walkedAt: number; readyAt: number; busyUntil: number };
const PAGE = 200, POPULAR_PAGES = 10;   // archive.org pages no further than 10,000

async function ask(url: string, noneIs404 = false): Promise<any> {
  const r = await fetch(url, { headers: { 'User-Agent': EPISODE_AUDIO_UA }, signal: AbortSignal.timeout(60_000) });
  if (noneIs404 && r.status === 404) { await r.body?.cancel(); return {}; }
  if (!r.ok) { await r.body?.cancel(); throw new Error(`${new URL(url).hostname} answered ${r.status}`); }
  return JSON.parse(await r.text());
}

export async function runLibrivoxCatalogueTick(env: Env, now = Date.now(), budgetMs = 60_000): Promise<string[]> {
  const saved = await getSetting(env, STATE);
  const s: State = saved ? JSON.parse(saved) as State : { phase: 'walk', at: 0, began: now, newAt: 0, walkedAt: 0, readyAt: 0, busyUntil: 0 };
  if (s.busyUntil > now) return [];
  if (s.phase === 'rest') {
    if (now - s.walkedAt > 30 * DAY) Object.assign(s, { phase: 'walk', at: 0, began: now });
    else if (now - s.newAt < DAY) return [];
  }
  const save = () => setSetting(env, STATE, JSON.stringify(s));
  s.busyUntil = now + 5 * 60_000;
  await save();
  const log: string[] = [], started = Date.now();
  try {
    do {
      if (s.phase === 'rest') {
        // Two days back: a missed day costs nothing.
        const d = await ask(`${FEED}&limit=500&since=${Math.floor((Math.max(s.newAt, now - 30 * DAY) - 2 * DAY) / 1000)}`, true);
        const n = await store(env, d.books ?? [], now);
        s.newAt = now;
        log.push(`${n} new or changed`);
        if (!n) break;
        s.phase = 'count';
      } else if (s.phase === 'walk') {
        const d = await ask(`${FEED}&limit=${PAGE}&offset=${s.at}`, true), books = (d.books ?? []) as FeedBook[];
        if (books.length) { await store(env, books, now); s.at += PAGE; log.push(`to ${s.at}`); }
        else {
          // Taken off LibriVox. A feed that ends early must not empty the catalogue.
          const gone = await env.DB.prepare('SELECT SUM(seen_at < ?) AS gone, COUNT(*) AS n FROM librivox_titles').bind(s.began).first<{ gone: number; n: number }>();
          if (!gone?.n) throw new Error('the feed is empty');
          if (gone.gone && gone.gone < gone.n / 20) await env.DB.batch([
            ...['librivox_title_people', 'librivox_title_genres'].map((t) => env.DB.prepare(`DELETE FROM ${t} WHERE identifier IN (SELECT identifier FROM librivox_titles WHERE seen_at < ?)`).bind(s.began)),
            env.DB.prepare('DELETE FROM librivox_titles WHERE seen_at < ?').bind(s.began)]);
          Object.assign(s, { phase: 'popular', at: 1, walkedAt: now, newAt: now });
          log.push(`whole feed read, ${gone.n} titles, ${gone.gone} gone`);
        }
      } else if (s.phase === 'popular') {
        const u = `https://archive.org/advancedsearch.php?q=collection%3Alibrivoxaudio&fl%5B%5D=identifier&fl%5B%5D=downloads&sort%5B%5D=downloads+desc&rows=1000&page=${s.at}&output=json`;
        const docs = ((await ask(u)).response?.docs ?? []) as { identifier: string; downloads?: number }[];
        await env.DB.prepare(`UPDATE librivox_titles SET popularity = v.n FROM (SELECT value ->> 0 AS id, value ->> 1 AS n FROM json_each(?)) AS v WHERE identifier = v.id AND popularity <> v.n`)
          .bind(JSON.stringify(docs.map((d) => [d.identifier, Number(d.downloads) || 0]))).run();
        log.push(`downloads ${s.at}`);
        if (docs.length < 1000 || s.at >= POPULAR_PAGES) s.phase = 'count'; else s.at++;
      } else {
        await count(env);
        s.readyAt = now; s.phase = 'rest';
        log.push('counted');
        break;
      }
      await save();
    } while (Date.now() - started < budgetMs);
  } catch (e) { log.push(`stopped: ${(e as Error).message}`); }
  s.busyUntil = log.at(-1)?.startsWith('stopped') ? now + 10 * 60_000 : 0;   // leave it alone for a while
  await save();
  return log;
}

async function count(env: Env): Promise<void> {
  await env.DB.batch([
    env.DB.prepare(`UPDATE librivox_people SET titles = v.n, popularity = v.p FROM
      (SELECT x.kind, x.person_id, COUNT(*) AS n, SUM(t.popularity) AS p FROM librivox_title_people x JOIN librivox_titles t ON t.identifier = x.identifier GROUP BY 1, 2) AS v
      WHERE v.kind = librivox_people.kind AND v.person_id = librivox_people.id AND (titles <> v.n OR librivox_people.popularity <> v.p)`),
    env.DB.prepare('DELETE FROM librivox_people WHERE NOT EXISTS (SELECT 1 FROM librivox_title_people x WHERE x.kind = librivox_people.kind AND x.person_id = librivox_people.id)'),
  ]);
  const sets = await env.DB.batch<{ n: number }>([...genreNumbers.values()].map((of) => env.DB.prepare(`SELECT COUNT(DISTINCT identifier) AS n FROM librivox_title_genres WHERE genre_id IN (${of.join()})`)));
  const n = new Map([...genreNumbers.keys()].map((id, i) => [id, sets[i]!.results[0]?.n ?? 0]));
  const languages = (await env.DB.prepare(`SELECT language AS name, COUNT(*) AS titles FROM librivox_titles WHERE language <> '' GROUP BY 1 ORDER BY 2 DESC`).all<{ name: string; titles: number }>()).results;
  const total = await env.DB.prepare('SELECT COUNT(*) AS n FROM librivox_titles').first<{ n: number }>();
  await setSetting(env, SUMMARY, JSON.stringify({
    ready: true, titles: total?.n ?? 0,
    sections: GENRES.map((s) => ({ name: s.name, genres: s.genres.map((g) => ({ id: g.id, name: g.name, titles: n.get(g.id)! })).filter((g) => g.titles) })).filter((s) => s.genres.length),
    languages,
  }));
}

// ── Asking ──
export type LibrivoxResult = { identifier: string; title: string; author: string; reader: string; language: string; duration: number; cover: string };
export type LibrivoxPerson = { id: string; name: string; titles: number };
export const coverOf = (identifier: string): string => `https://archive.org/services/img/${encodeURIComponent(identifier)}`;

export async function browseSummary(env: Env): Promise<unknown> {
  const v = await getSetting(env, SUMMARY);
  return v ? JSON.parse(v) : { ready: false, titles: 0, sections: [], languages: [] };
}
export const catalogueReady = async (env: Env): Promise<boolean> => (await getSetting(env, SUMMARY)) !== null;

const SMALL = new Set(['the', 'of', 'and', 'a', 'an', 'to', 'in', 'by', 'or']);
/** What to look for, each as the beginning of a word; [] when there is nothing. */
export function needles(q: string): string[] {
  const all = fold(q.slice(0, 200)).split(' ').filter(Boolean).slice(0, 10), real = all.filter((w) => !SMALL.has(w));
  return (real.length ? real : all).map((w) => ' ' + w);
}

export type BookQuestion = { q?: string; genre?: string; author?: string; reader?: string; language?: string; sort?: string; page?: number; limit?: number };
/** null: a genre or person that isn't one. */
export async function librivoxTitles(env: Env, ask: BookQuestion): Promise<{ results: LibrivoxResult[]; more: boolean } | null> {
  const where: string[] = [], v: unknown[] = [];
  if (ask.q) {
    const words = needles(ask.q);
    if (!words.length) return { results: [], more: false };
    for (const w of words) { where.push('instr(hay, ?) > 0'); v.push(w); }
  }
  if (ask.genre) {
    const of = genreNumbers.get(ask.genre);
    if (!of) return null;
    where.push(`identifier IN (SELECT identifier FROM librivox_title_genres WHERE genre_id IN (${of.join()}))`);
  }
  for (const kind of ['author', 'reader'] as const) {
    const id = ask[kind];
    if (!id) continue;
    if (!/^\d{1,9}$/.test(id)) return null;
    where.push(`identifier IN (SELECT identifier FROM librivox_title_people WHERE kind = '${kind}' AND person_id = ?)`);
    v.push(Number(id));
  }
  if (ask.language) { where.push('language = ?'); v.push(ask.language); }
  const order = ask.sort === 'newest' ? 'number DESC' : ask.sort === 'title' ? 'sort_title COLLATE NOCASE, number' : 'popularity DESC, number DESC';
  const limit = Math.min(Math.max(ask.limit ?? 40, 1), 100), page = Math.min(Math.max(ask.page ?? 0, 0), 1000);
  const r = await env.DB.prepare(`SELECT identifier, title, author, reader, readers, language, seconds FROM librivox_titles ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY ${order} LIMIT ? OFFSET ?`)
    .bind(...v, limit + 1, page * limit).all<{ identifier: string; title: string; author: string; reader: string; readers: number; language: string; seconds: number }>();
  return {
    results: r.results.slice(0, limit).map((t) => ({ identifier: t.identifier, title: t.title, author: t.author, reader: t.reader || (t.readers ? `${t.readers} readers` : ''), language: t.language, duration: t.seconds, cover: coverOf(t.identifier) })),
    more: r.results.length > limit,
  };
}

export async function librivoxPeople(env: Env, kind: 'author' | 'reader', ask: { q?: string; sort?: string; page?: number; limit?: number }): Promise<{ results: LibrivoxPerson[]; more: boolean }> {
  const words = ask.q ? needles(ask.q) : [];
  if (ask.q && !words.length) return { results: [], more: false };
  const limit = Math.min(Math.max(ask.limit ?? 60, 1), 100), page = Math.min(Math.max(ask.page ?? 0, 0), 1000);
  const r = await env.DB.prepare(
    // Nobody looks for "Various" among the authors, unless by name.
    `SELECT id, name, titles FROM librivox_people WHERE kind = ? AND titles > 0 ${words.length ? words.map(() => 'AND instr(hay, ?) > 0').join(' ') : `AND name NOT IN ('Various', 'Unknown', 'Anonymous')`}
      ORDER BY ${ask.sort === 'name' ? 'hay' : ask.sort === 'titles' ? 'titles DESC, hay' : 'popularity DESC, hay'} LIMIT ? OFFSET ?`,
  ).bind(kind, ...words, limit + 1, page * limit).all<{ id: number; name: string; titles: number }>();
  return { results: r.results.slice(0, limit).map((p) => ({ id: String(p.id), name: p.name, titles: p.titles })), more: r.results.length > limit };
}

/** Who wrote and who read a recording, for "More by" on its page. A crowd of readers is left out. */
export async function peopleOf(env: Env, identifier: string): Promise<{ authors: LibrivoxPerson[]; readers: LibrivoxPerson[] }> {
  const r = await env.DB.prepare(`SELECT p.kind, p.id, p.name, p.titles FROM librivox_title_people x JOIN librivox_people p ON p.kind = x.kind AND p.id = x.person_id WHERE x.identifier = ? ORDER BY p.popularity DESC`)
    .bind(identifier).all<{ kind: string; id: number; name: string; titles: number }>();
  const of = (kind: string) => { const l = r.results.filter((p) => p.kind === kind).map((p) => ({ id: String(p.id), name: p.name, titles: p.titles })); return l.length <= 3 ? l : []; };
  return { authors: of('author'), readers: of('reader') };
}

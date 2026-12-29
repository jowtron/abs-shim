import { Hono } from 'hono';
import type { Env } from '../types';
import { requireAuth, requireCanAdd, type AuthVars } from '../auth/middleware';
import { keepLibrivox, LibrivoxError, openLibrivox, searchArchive } from '../lib/librivox';
import { browseSummary, catalogueReady, librivoxPeople, librivoxTitles } from '../lib/librivox-catalogue';

// /api/librivox (docs/LIBRIVOX.md). Anyone may search, open and listen;
// putting a book in the household's library is "may add books".
export const librivoxRoutes = new Hono<{ Bindings: Env; Variables: AuthVars }>();
librivoxRoutes.use('*', requireAuth);
librivoxRoutes.onError((e, c) => {
  if (e instanceof LibrivoxError) return c.json({ error: e.message }, e.status);
  throw e;
});

// Titles by title or author, and the authors and readers of that name.
librivoxRoutes.get('/search', async (c) => {
  const q = (c.req.query('q') ?? '').slice(0, 200);
  if (await catalogueReady(c.env)) {
    const [titles, authors, readers] = await Promise.all([
      librivoxTitles(c.env, { q: q || ' ' }), librivoxPeople(c.env, 'author', { q: q || ' ', limit: 6 }), librivoxPeople(c.env, 'reader', { q: q || ' ', limit: 6 })]);
    if (titles!.results.length || authors.results.length || readers.results.length) return c.json({ results: titles!.results, more: titles!.more, authors: authors.results, readers: readers.results });
  }
  return c.json({ results: await searchArchive(q), more: false, authors: [], readers: [] });
});

// What there is to choose from; `ready: false` until the catalogue is there.
librivoxRoutes.get('/browse', async (c) => c.json(await browseSummary(c.env) as object));
const number = (v: string | undefined): number => Math.trunc(Number(v)) || 0;
librivoxRoutes.get('/titles', async (c) => {
  const { q, genre, author, reader, language, sort, page, limit } = c.req.query();
  const r = await librivoxTitles(c.env, { q: q ?? '', genre: genre ?? '', author: author ?? '', reader: reader ?? '', language: language ?? '', sort: sort ?? '', page: number(page), limit: number(limit) || 40 });
  if (!r) throw new LibrivoxError(404, 'LibriVox has nothing by that name');
  return c.json(r);
});
for (const kind of ['author', 'reader'] as const) librivoxRoutes.get(`/${kind}s`, async (c) => {
  const { q, sort, page } = c.req.query();
  return c.json(await librivoxPeople(c.env, kind, { q: q ?? '', sort: sort ?? '', page: number(page) }));
});

const body = async (c: { req: { json: () => Promise<unknown> } }) => await c.req.json().catch(() => ({})) as Record<string, unknown>;
librivoxRoutes.post('/open', async (c) => c.json({ id: await openLibrivox(c.env, c.get('tenantId'), String((await body(c))['identifier'] ?? '')) }));

librivoxRoutes.put('/:itemId/keep', requireCanAdd, async (c) =>
  c.json({ kept: true, libraryId: await keepLibrivox(c.env, c.get('tenantId'), c.req.param('itemId'), String((await body(c))['libraryId'] ?? '')) }));
librivoxRoutes.delete('/:itemId/keep', requireCanAdd, async (c) => {
  await keepLibrivox(c.env, c.get('tenantId'), c.req.param('itemId'), null);
  return c.json({ kept: false });
});

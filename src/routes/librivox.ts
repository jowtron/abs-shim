import { Hono } from 'hono';
import type { Env } from '../types';
import { requireAuth, requireCanAdd, type AuthVars } from '../auth/middleware';
import { keepLibrivox, LibrivoxError, openLibrivox, searchLibrivox } from '../lib/librivox';

// /api/librivox (docs/LIBRIVOX.md). Anyone may search, open and listen;
// putting a book in the household's library is "may add books".
export const librivoxRoutes = new Hono<{ Bindings: Env; Variables: AuthVars }>();
librivoxRoutes.use('*', requireAuth);
librivoxRoutes.onError((e, c) => {
  if (e instanceof LibrivoxError) return c.json({ error: e.message }, e.status);
  throw e;
});

librivoxRoutes.get('/search', async (c) => c.json({ results: await searchLibrivox((c.req.query('q') ?? '').slice(0, 200)) }));

const body = async (c: { req: { json: () => Promise<unknown> } }) => await c.req.json().catch(() => ({})) as Record<string, unknown>;
librivoxRoutes.post('/open', async (c) => c.json({ id: await openLibrivox(c.env, c.get('tenantId'), String((await body(c))['identifier'] ?? '')) }));

librivoxRoutes.put('/:itemId/keep', requireCanAdd, async (c) =>
  c.json({ kept: true, libraryId: await keepLibrivox(c.env, c.get('tenantId'), c.req.param('itemId'), String((await body(c))['libraryId'] ?? '')) }));
librivoxRoutes.delete('/:itemId/keep', requireCanAdd, async (c) => {
  await keepLibrivox(c.env, c.get('tenantId'), c.req.param('itemId'), null);
  return c.json({ kept: false });
});

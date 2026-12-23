import { Hono } from 'hono';
import type { Env } from '../types';
import { canAddBooks, requireAuth, type AuthVars } from '../auth/middleware';
import { SERVER_VERSION } from '../lib/server-settings';
import { wharfConfigured } from '../lib/wharf';

// GET /api/capabilities — what a PLAYER can do here, for the native Pholia
// iPhone app. A contract with that app: add fields, never rename one.
//
// Player capabilities only. Nothing about acquiring books (AudioBookBay,
// debrid, storage, uploads) may ever be added: the app must not know those
// exist. The web UIs' own probe is GET /api/admin/abb/settings.
export const capabilitiesRoutes = new Hono<{ Bindings: Env; Variables: AuthVars }>();

capabilitiesRoutes.get('/', requireAuth, async (c) => {
  // The check behind requireCanAdd, which guards both routes these two
  // booleans describe: POST …/analysis/run and PATCH /api/items/:id/media.
  const canAdd = await canAddBooks(c);
  return c.json({
    server: 'rhapsode',
    version: SERVER_VERSION,
    podcasts: {
      follows: true,
      preview: true,
      // The run route answers 503 without the wharf-router binding.
      listenWithoutAds: canAdd && wharfConfigured(c.env),
      editShowSettings: canAdd,
      smartPlaylists: true,
      // recent-episodes?played=1, and numEpisodesIncomplete on a list of shows.
      playedEpisodes: true,
    },
    notifications: { apns: false },
  });
});

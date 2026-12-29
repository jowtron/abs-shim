import { Hono, type Context } from 'hono';
import { cors } from 'hono/cors';
import { logger } from 'hono/logger';
import { redactUrlSecrets } from './lib/redact';
import type { Env } from './types';
import { hashPassword } from './auth/password';
import { issueAccessToken, issueRefreshToken } from './auth/tokens';
import { requireAuth, type AuthVars } from './auth/middleware';
import {
  countUsers, insertUser, toAbsUser, touchLastSeen,
  ROOT_PERMISSIONS,
} from './db/users';
import { insertRefreshToken } from './db/refresh';
import { sessionCookie, clearSessionCookie } from './auth/cookie';
import { serverSettings, SERVER_VERSION } from './lib/server-settings';
import { libraryRoutes } from './routes/library';
import { itemRoutes } from './routes/items';
import { authorRoutes } from './routes/authors';
import { adminRoutes } from './routes/admin';
import { abbRoutes } from './routes/abb';
import { passkeyRoutes } from './routes/passkeys';
import { audibleRoutes } from './routes/audible';
import { audibleNodeRoutes } from './routes/audible-node';
import { serveStaged, audibleDeliveryPump, audiblePushPump } from './lib/audible-delivery';
import { podcastRoutes, podcastSearchRoutes } from './routes/podcasts';
import { playlistRoutes } from './routes/playlists';
import { pushRoutes } from './routes/push';
import { analysisRoutes } from './routes/analysis';
import { librivoxRoutes } from './routes/librivox';
import { isLibrivox, pruneLibrivox, streamLibrivox } from './lib/librivox';
import { runLibrivoxCatalogueTick } from './lib/librivox-catalogue';
import { capabilitiesRoutes } from './routes/capabilities';
import { cleanPushLog } from './lib/push';
import { runPodcastTick } from './lib/podcasts';
import { runCatalogTick } from './lib/abb-catalog';
import { signupRoutes } from './routes/signup';
import { passwordResetRoutes } from './routes/password-reset';
import { findLoginAccount } from './auth/login';
import { accountRoutes } from './routes/account';
import { listProgressForMe, getProgress, upsertProgress, progressToAbs, type PlayedRules } from './db/progress';
import { itemFinishRemaining } from './db/podcasts';
import { listSessionsByUser } from './db/sessions';
import { userListeningStats, userYearStats } from './db/stats';
import { headFromRow, streamAudio } from './storage/resolve';
import { streamEpisode } from './lib/episode-stream';
import { getFolderById, getFolderByIdUnscoped, getMp4SessionTarget, getStreamingTarget } from './db/library';
import { runMp4Tick, serveMp4View } from './lib/mp4-views';
import { guiPage } from './lib/gui-html';
import { LANDING_HTML } from './lib/landing-html';
import { OPS_HTML } from './lib/ops-html';
import { opsRoutes } from './routes/ops';
import { nodeHealthRoutes } from './routes/node-health';
import { checkSilentNodes } from './lib/node-health';
import { requireOpsAccess } from './ops/access';
import { verifyProxyUrl } from './storage/proxy-url';
import { getAdapter } from './storage/factory';
import type { LibraryFolderRow } from './db/library';
import { WebDAVAdapter } from './storage/webdav';

// Durable Object classes must be re-exported from the Worker entrypoint.
export { SignupRateLimitDO } from './do/signup-limiter';
export { ArchiveExtractDO } from './do/archive-extract';
// Not a public route: only a Worker bound to it by name can call it.
export { MusicBridge } from './music-bridge';

const app = new Hono<{ Bindings: Env; Variables: AuthVars }>();

// Every request line is logged, but never a token or signature in its query
// (src/lib/redact.ts redactUrlSecrets).
app.use('*', logger((msg, ...rest) => console.log(redactUrlSecrets(msg), ...rest)));
app.use('*', cors({
  origin: (origin) => origin ?? '*',
  // No `credentials: true`: reflecting arbitrary origins WITH credentials
  // would let any web page ride the accessToken cookie. API clients all use
  // Bearer / ?token=, which needs no credentialed CORS.
  // Range is not CORS-safelisted — without it in allowHeaders, Safari blocks
  // every cross-origin fetch() that sets a Range header (Pholia's download /
  // auto-cache paths) at preflight, even though native <audio> loads work.
  // X-Playback-Session-Id / If-Range: iOS adds them to media requests, and
  // a Service Worker that re-issues such a request with fetch() gets a
  // preflight carrying them (Pholia's partial-cache bridge, 2026-09-03).
  allowHeaders: ['Authorization', 'Content-Type', 'Range', 'If-Range', 'Accept', 'X-Playback-Session-Id'],
  exposeHeaders: ['Content-Range', 'Accept-Ranges'],
}));

// ─── Liveness / status ────────────────────────────────────────────────────────

app.get('/status', async (c) => {
  const isInit = (await countUsers(c.env)) > 0;
  return c.json({
    app: 'audiobookshelf',
    serverVersion: SERVER_VERSION,
    isInit,
    language: 'en-us',
    authMethods: ['local'],
    authFormData: { authLoginCustomMessage: '' },
    ConfigPath: '/config',
    MetadataPath: '/metadata',
    // Shim extra: where "Forgot password?" lives. Pholia links to it after a
    // failed sign-in; strict clients ignore unknown keys.
    passwordReset: '/reset',
  });
});

app.get('/healthcheck', (c) => c.text('OK'));
app.get('/ping', (c) => c.json({ success: true }));

// The bundled ABS web UI handles `/`, `/login`, etc. via env.ASSETS — see the
// notFound handler at the bottom of this file. We deliberately don't define a
// GET / route here so Hono falls through.

// Socket.io: route WebSocket upgrades into the Durable Object so the worker
// can keep handling messages after the upgrade response. Non-upgrade requests
// (the polling fallback) get a stubbed engine.io OPEN packet.
app.all('/socket.io/*', async (c) => {
  if (c.req.header('Upgrade') === 'websocket') {
    const id = c.env.SESSION.idFromName('global-socket-bus');
    const stub = c.env.SESSION.get(id);
    return stub.fetch(c.req.raw);
  }
  // Polling-mode handshake response. We don't actually support polling — but
  // we hand back a session id so the client picks the websocket upgrade path.
  const sid = crypto.randomUUID().replace(/-/g, '').slice(0, 16);
  const open = '0' + JSON.stringify({
    sid, upgrades: ['websocket'],
    pingInterval: 25000, pingTimeout: 20000, maxPayload: 1_000_000,
  });
  return c.text(open, 200, { 'Content-Type': 'text/plain' });
});

// ABS exposes covers under `/metadata/items/<id>/cover.jpg` and clients build
// URLs from the `coverPath` field they get back in item responses. Forward to
// the real handler.
app.get('/metadata/items/:id/cover.jpg', async (c) => {
  return c.redirect(`/api/items/${c.req.param('id')}/cover${c.req.query('token') ? '?token=' + c.req.query('token') : ''}`, 302);
});

// ABS web UI's player streams via `/public/session/:id/track/:trackIndex` —
// no auth required (anyone with the session id gets the file). Look up the
// session, find its item's audio file, and 302 via the storage adapter. An
// episode session has one track, 1, streamed as the signed-in file route does.
app.get('/public/session/:id/track/:trackIndex', async (c) => {
  // Public, authorized by knowledge of the unguessable session UUID. We still
  // carry the session's tenant through to the audio + folder lookups so a
  // session can never stream another tenant's content (integrity check — both
  // rows are tenant-stamped post-0004).
  const session = await c.env.DB.prepare(
    `SELECT s.library_item_id, s.episode_id, li.folder_id, li.tenant_id
       FROM listening_sessions s
       JOIN library_items li ON li.id = s.library_item_id
      WHERE s.id = ?`,
  ).bind(c.req.param('id')).first<{ library_item_id: string; episode_id: string | null; folder_id: string; tenant_id: string }>();
  if (!session?.library_item_id) return c.json({ error: 'Session not found' }, 404);
  const idx = Number(c.req.param('trackIndex'));
  if (session.episode_id) {
    const target = idx === 1
      ? await getStreamingTarget(c.env, session.library_item_id, session.episode_id, session.tenant_id)
      : null;
    if (!target?.episode) return c.json({ error: 'Track not found' }, 404);
    return headFromRow(target.audio, c.req.raw)
      ?? streamEpisode(c.env, c.executionCtx, { ...target, episode: target.episode }, c.req.raw);
  }
  const audio = await c.env.DB.prepare(
    `SELECT * FROM audio_files WHERE library_item_id = ? AND index_no = ? AND tenant_id = ?`,
  ).bind(session.library_item_id, idx, session.tenant_id).first<import('./db/library').AudioFileRow>();
  if (!audio) return c.json({ error: 'Track not found' }, 404);
  const folder = await getFolderById(c.env, session.folder_id, session.tenant_id);
  if (!folder) return c.json({ error: 'Folder not found' }, 404);
  if (isLibrivox(folder)) return streamLibrivox(c.env, c.executionCtx, folder, audio, c.req.raw);
  return streamAudio(c.env, folder, audio, c.req.raw);
});

// The same track as MP4 (docs/OPUS_MP4.md), for a book whose files are Ogg Opus.
app.get('/public/session/:id/track/:trackIndex/mp4/:view', async (c) => {
  const target = await getMp4SessionTarget(c.env, c.req.param('id'), Number(c.req.param('trackIndex')));
  if (!target) return c.json({ error: 'No such view' }, 404);
  return serveMp4View(c.env, c.executionCtx, c.req.raw, target.audio, target.folder, c.req.param('view'));
});

// ─── Auth ────────────────────────────────────────────────────────────────────

// First-run admin creation. Only succeeds while the users table is empty.
app.post('/init', async (c) => {
  if ((await countUsers(c.env)) > 0) {
    return c.json({ error: 'Already initialised' }, 400);
  }
  const body = await c.req.json().catch(() => null) as { newRoot?: { username?: string; password?: string } } | null;
  const username = body?.newRoot?.username?.trim();
  const password = body?.newRoot?.password;
  if (!username || !password) {
    return c.json({ error: 'newRoot.username and newRoot.password required' }, 400);
  }
  const passwordHash = await hashPassword(password);
  const id = crypto.randomUUID();
  await insertUser(c.env, {
    id,
    username,
    email: null,
    type: 'root',
    password_hash: passwordHash,
    google_sub: null,
    is_active: 1,
    is_locked: 0,
    signup_status: 'active',
    permissions: JSON.stringify(ROOT_PERMISSIONS),
    libraries_accessible: '[]',
    item_tags_selected: '[]',
    created_at: Date.now(),
    last_seen: null,
  });

  // Bootstrap a default tenant owned by this root user, and make them a member,
  // so requireAuth's tenant resolution succeeds. Mirrors migration 0004's
  // backfill for the fresh-install path.
  const now = Date.now();
  const tenantId = `tnt_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
  await c.env.DB.batch([
    c.env.DB.prepare(
      'INSERT INTO tenants (id, name, owner_user_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
    ).bind(tenantId, 'Default', id, now, now),
    c.env.DB.prepare(
      'INSERT INTO tenant_members (tenant_id, user_id, role, is_default, created_at) VALUES (?, ?, ?, 1, ?)',
    ).bind(tenantId, id, 'owner', now),
  ]);
  return c.text('OK');
});

app.post('/login', async (c) => {
  const body = await c.req.json().catch(() => null) as { username?: string; password?: string } | null;
  if (!body?.username || !body?.password) {
    return c.json({ error: 'username and password required' }, 400);
  }

  // `username` may also be the account's email address (src/auth/login.ts).
  const match = await findLoginAccount(c.env, String(body.username), String(body.password));
  if (!match.ok) {
    return match.ambiguous
      ? c.json({ error: 'More than one account uses this email address. Sign in with your username.' }, 409)
      : c.json({ error: 'Invalid credentials' }, 401);
  }
  const row = match.user;
  // Account-state gates run AFTER password verification so a pending/locked
  // message is only ever shown to someone who already proved the password —
  // i.e. it can't be used to enumerate which usernames exist.
  if (row.is_locked === 1) {
    return c.json({ error: 'This account is locked.' }, 403);
  }
  if (row.is_active !== 1) {
    if (row.signup_status === 'pending') {
      return c.json({ error: 'Your account is awaiting approval.' }, 403);
    }
    return c.json({ error: 'This account is inactive.' }, 403);
  }

  const access = await issueAccessToken(c.env, row);
  const refresh = await issueRefreshToken();
  await insertRefreshToken(c.env, {
    id: crypto.randomUUID(),
    userId: row.id,
    tokenHash: refresh.hash,
    expiresAt: refresh.expiresAt,
    deviceInfo: { userAgent: c.req.header('user-agent') ?? '' },
  });
  await touchLastSeen(c.env, row.id);

  // Set the access token as a cookie too, so the bundled web UI can issue
  // requests that don't set the Authorization header (e.g. <img>, <audio>).
  c.header('Set-Cookie', sessionCookie(access.token, c.req.url), { append: true });

  const progressRows = await listProgressForMe(c.env, row.id);
  const mediaProgress = await Promise.all(progressRows.map((p) => progressToAbs(c.env, p)));

  return c.json({
    user: {
      ...toAbsUser(row, mediaProgress),
      token: access.token,         // legacy slot — ABS clients still read it
      accessToken: access.token,
      refreshToken: refresh.raw,
    },
    userDefaultLibraryId: null,
    serverSettings: serverSettings(),
    ereaderDevices: [] as unknown[],
    Source: 'cloudflare-shim',
  });
});

// Logout. The bundled Nuxt UI POSTs `/logout` then routes to /login on
// success. Without this route the request fell through to the SPA asset
// handler (HTML 200) and — critically — never cleared the `accessToken`
// cookie, so the cookie kept re-authenticating the user and sign-out
// silently did nothing. Expire the cookie and hand back the JSON shape the
// client expects (`redirect_url` null → it does its own /login redirect).
app.post('/logout', (c) => {
  c.header('Set-Cookie', clearSessionCookie(c.req.url), { append: true });
  return c.json({ redirect_url: null });
});

// Token re-validation heartbeat. ABS clients call this on app focus.
// We refresh the `accessToken` cookie here too so the same-origin admin UI
// (which auths via cookie, not localStorage) stays signed in for as long as
// the user is interacting with the player.
app.post('/api/authorize', requireAuth, async (c) => {
  const row = c.get('user');
  const access = await issueAccessToken(c.env, row);
  c.header('Set-Cookie', sessionCookie(access.token, c.req.url), { append: true });
  const progressRows = await listProgressForMe(c.env, row.id);
  const mediaProgress = await Promise.all(progressRows.map((p) => progressToAbs(c.env, p)));
  return c.json({
    user: {
      ...toAbsUser(row, mediaProgress),
      token: access.token,
      accessToken: access.token,
      refreshToken: null,
    },
    userDefaultLibraryId: null,
    serverSettings: serverSettings(),
    ereaderDevices: [] as unknown[],
    Source: 'cloudflare-shim',
  });
});

app.get('/api/me', requireAuth, async (c) => {
  const row = c.get('user');
  const progressRows = await listProgressForMe(c.env, row.id);
  const mediaProgress = await Promise.all(progressRows.map((p) => progressToAbs(c.env, p)));
  return c.json(toAbsUser(row, mediaProgress));
});

// Per-item progress: read + write. Pholia and the official UI hit these every
// few seconds while playing.
// `/:episodeId` is ABS's podcast form: one progress row per episode.
const patchProgress = async (c: Context<{ Bindings: Env; Variables: AuthVars }>) => {
  const userRow = c.get('user');
  const body = await c.req.json().catch(() => ({})) as Record<string, unknown>;
  const patch: Parameters<typeof upsertProgress>[1]['patch'] = {};
  if (typeof body['duration'] === 'number') patch.duration = body['duration'];
  if (typeof body['progress'] === 'number') patch.progress = body['progress'];
  if (typeof body['currentTime'] === 'number') patch.currentTime = body['currentTime'];
  if (typeof body['isFinished'] === 'boolean') patch.isFinished = body['isFinished'];
  if (typeof body['hideFromContinueListening'] === 'boolean') patch.hideFromContinueListening = body['hideFromContinueListening'];
  const itemId = c.req.param('itemId')!;
  const episodeId = c.req.param('episodeId') ?? null;
  const row = await upsertProgress(c.env, { userId: userRow.id, itemId, episodeId, patch, played: playedRules(c.env, itemId, userRow.id, { heardAt: body['lastUpdate'] }) });
  return c.json(await progressToAbs(c.env, row));
};
// Batch progress update. ShelfPlayer fires this in addition to per-session
// sync — it bulk-uploads pending progress entries that may have been written
// while offline. Body is an array of progress objects; we upsert each.
// Registered before `/:itemId/:episodeId`, which also matches this path and
// answered it with a 500 from 2026-10-06 to 2026-12-24.
app.patch('/api/me/progress/batch/update', requireAuth, async (c) => {
  const userRow = c.get('user');
  const body = await c.req.json().catch(() => []) as Array<Record<string, unknown>>;
  if (!Array.isArray(body)) return c.json({ error: 'Body must be array' }, 400);

  for (const entry of body) {
    const itemId = String(entry['libraryItemId'] ?? '');
    if (!itemId) continue;
    const patch: Parameters<typeof upsertProgress>[1]['patch'] = {};
    if (typeof entry['duration'] === 'number') patch.duration = entry['duration'];
    if (typeof entry['progress'] === 'number') patch.progress = entry['progress'];
    if (typeof entry['currentTime'] === 'number') patch.currentTime = entry['currentTime'];
    if (typeof entry['isFinished'] === 'boolean') patch.isFinished = entry['isFinished'];
    if (typeof entry['hideFromContinueListening'] === 'boolean') patch.hideFromContinueListening = entry['hideFromContinueListening'];
    const episodeId = typeof entry['episodeId'] === 'string' && entry['episodeId'] ? entry['episodeId'] : null;
    await upsertProgress(c.env, { userId: userRow.id, itemId, episodeId, patch, played: playedRules(c.env, itemId, userRow.id, { heardAt: entry['lastUpdate'] }) });
  }
  return c.body(null, 200);
});

app.patch('/api/me/progress/:itemId', requireAuth, patchProgress);
app.patch('/api/me/progress/:itemId/:episodeId', requireAuth, patchProgress);

// The played mark of an episode or a book follows the rules in
// src/db/progress.ts ("Played, and played again"): a position inside its "played" window marks it
// played whatever the client said, as ABS applies its
// markAsFinishedTimeRemaining to every update, and a replay un-marks it.
// `playStartedAt` is a session sync's own session start.
function playedRules(env: Env, itemId: string, userId: string, when: { playStartedAt?: number; heardAt?: unknown }): PlayedRules {
  return {
    finishRemaining: () => itemFinishRemaining(env, itemId, userId),
    playStartedAt: when.playStartedAt ?? null,
    heardAt: typeof when.heardAt === 'number' ? when.heardAt : null,
  };
}

const readProgress = async (c: Context<{ Bindings: Env; Variables: AuthVars }>) => {
  const userRow = c.get('user');
  const row = await getProgress(c.env, userRow.id, c.req.param('itemId')!, c.req.param('episodeId') ?? null);
  if (!row) return c.json({ error: 'Not found' }, 404);
  return c.json(await progressToAbs(c.env, row));
};
app.get('/api/me/progress/:itemId', requireAuth, readProgress);
app.get('/api/me/progress/:itemId/:episodeId', requireAuth, readProgress);

// In-flight session sync. ABS clients POST currentTime + timeListened every
// few seconds while playing. We mirror it into the session row + bump the
// per-item progress so the position survives reload. Body is `{currentTime,
// timeListened, duration?}` — real ABS spells it timeListened (Pholia,
// ShelfPlayer); the old timeListening spelling is still accepted. It's the
// delta since the client's last sync, so it accumulates on the row.
function listenedDelta(body: Record<string, unknown>): number {
  const v = typeof body['timeListened'] === 'number' ? body['timeListened'] : body['timeListening'];
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0;
}

app.post('/api/session/:id/sync', requireAuth, async (c) => {
  const userRow = c.get('user');
  const sid = c.req.param('id');
  const session = await c.env.DB.prepare(
    'SELECT * FROM listening_sessions WHERE id = ? AND user_id = ?',
  ).bind(sid, userRow.id).first<{ library_item_id: string | null; episode_id: string | null; duration_seconds: number; date_started: number }>();
  if (!session) return c.json({ error: 'Session not found' }, 404);

  const body = await c.req.json().catch(() => ({})) as Record<string, unknown>;
  const currentTime = typeof body['currentTime'] === 'number' ? body['currentTime'] : 0;
  const timeListened = listenedDelta(body);
  const now = Date.now();

  await c.env.DB.prepare(
    `UPDATE listening_sessions
       SET current_time_seconds = ?, time_listening_seconds = time_listening_seconds + ?, updated_at = ?
       WHERE id = ?`,
  ).bind(currentTime, timeListened, now, sid).run();

  // Mirror into media_progress so the next /login or /api/me reflects position.
  // An episode's length is the client's when it sends one, as in ABS
  // (`syncData.duration || session.duration`): the player knows the file it
  // is playing, and an ad-inserting host serves every listener a different
  // length (CLAUDE.md "Dynamic ad insertion"), so the "played" window must
  // be measured against that file, not the one this Worker probed. A book
  // keeps the session's (the track sum), as it always has.
  const clientDuration = typeof body['duration'] === 'number' && body['duration'] > 0 ? body['duration'] : 0;
  const duration = session.episode_id
    ? clientDuration || session.duration_seconds
    : session.duration_seconds > 0 ? session.duration_seconds : clientDuration;
  if (session.library_item_id && duration > 0) {
    // It is marked played inside its "played" window and
    // un-marked by a replay (src/db/progress.ts, "Played, and played
    // again"); this session's start tells a replay from a listen that was
    // marked played while it was still going. Books too since 2026-12-24.
    await upsertProgress(c.env, {
      userId: userRow.id,
      itemId: session.library_item_id,
      episodeId: session.episode_id,
      patch: {
        currentTime,
        duration,
        progress: Math.min(currentTime / duration, 1),
      },
      played: playedRules(c.env, session.library_item_id, userRow.id, { playStartedAt: session.date_started }),
    });
  }
  return c.body(null, 200);
});

// Close a session (player stopped). Records the final time + closed_at.
app.post('/api/session/:id/close', requireAuth, async (c) => {
  const userRow = c.get('user');
  const sid = c.req.param('id');
  const body = await c.req.json().catch(() => ({})) as Record<string, unknown>;
  const currentTime = typeof body['currentTime'] === 'number' ? body['currentTime'] : null;
  const timeListened = listenedDelta(body);
  const now = Date.now();

  await c.env.DB.prepare(
    `UPDATE listening_sessions
       SET current_time_seconds = COALESCE(?, current_time_seconds),
           time_listening_seconds = time_listening_seconds + ?,
           closed_at = ?, updated_at = ?
       WHERE id = ? AND user_id = ?`,
  ).bind(currentTime, timeListened, now, now, sid, userRow.id).run();
  return c.body(null, 200);
});

// Listening stats (Absorb's Stats tab, Pholia's stats page) and the year in
// review. Dates are in the client's zone when it passes ?tz=<IANA name>,
// otherwise UTC — a Worker has no "server local time" to stamp them with.
app.get('/api/me/listening-stats', requireAuth, async (c) => {
  const tz = c.req.query('tz') || 'UTC';
  return c.json(await userListeningStats(c.env, c.get('userId'), tz));
});

app.get('/api/me/stats/year/:year', requireAuth, async (c) => {
  const year = Number(c.req.param('year'));
  if (!Number.isInteger(year) || year < 2000 || year > 2100) return c.json({ error: 'Invalid year' }, 400);
  const tz = c.req.query('tz') || 'UTC';
  return c.json(await userYearStats(c.env, c.get('userId'), year, tz));
});

// Per-item session history. ShelfPlayer fetches this on book detail open;
// returning paged-empty satisfies the parser when there's no history yet.
app.get('/api/me/item/listening-sessions/:itemId', requireAuth, async (c) => {
  const itemsPerPage = Math.max(1, Number(c.req.query('itemsPerPage') ?? '20'));
  const page = Math.max(0, Number(c.req.query('page') ?? '0'));
  return c.json({
    total: 0,
    numPages: 0,
    page,
    itemsPerPage,
    sessions: [] as unknown[],
  });
});

// History of listening sessions, paged.
app.get('/api/me/listening-sessions', requireAuth, async (c) => {
  const userRow = c.get('user');
  const itemsPerPage = Math.max(1, Number(c.req.query('itemsPerPage') ?? '10'));
  const page = Math.max(0, Number(c.req.query('page') ?? '0'));
  const { rows, total } = await listSessionsByUser(c.env, userRow.id, {
    limit: itemsPerPage,
    offset: page * itemsPerPage,
  });
  return c.json({
    total,
    numPages: Math.max(1, Math.ceil(total / itemsPerPage)),
    page,
    itemsPerPage,
    sessions: rows.map((r) => ({
      id: r.id,
      userId: r.user_id,
      libraryItemId: r.library_item_id,
      displayTitle: r.display_title,
      displayAuthor: r.display_author,
      duration: r.duration_seconds,
      playMethod: r.play_method,
      mediaPlayer: r.media_player,
      deviceInfo: JSON.parse(r.device_info || '{}'),
      serverVersion: r.server_version,
      dateStarted: r.date_started,
      currentTime: r.current_time_seconds,
      timeListening: r.time_listening_seconds,
      startTime: r.start_time_seconds,
      closedAt: r.closed_at,
      updatedAt: r.updated_at,
    })),
  });
});

// ─── Library / items ─────────────────────────────────────────────────────────

app.route('/api/libraries', libraryRoutes);
app.route('/api/items', itemRoutes);
app.route('/api/podcasts', podcastRoutes);
app.route('/api/playlists', playlistRoutes);
app.route('/api/push', pushRoutes);
app.route('/api/analysis', analysisRoutes);
app.route('/api/capabilities', capabilitiesRoutes);
app.route('/api/search', podcastSearchRoutes);
app.route('/api/librivox', librivoxRoutes);
app.route('/api/authors', authorRoutes);
app.route('/api/auth/passkey', passkeyRoutes);
app.route('/api/admin/abb', abbRoutes);
app.route('/api/admin/audible', audibleRoutes);
app.route('/api/audible-node', audibleNodeRoutes);
app.route('/api/admin', adminRoutes);

// Public self-serve signup (approval-gated). The API lives under /api/signup;
// the form page is served at /signup. See src/routes/signup.ts.
app.route('/api/signup', signupRoutes);
app.get('/signup', (c) => guiPage('signup', c.env.TURNSTILE_SITE_KEY));
app.get('/signup/', (c) => guiPage('signup', c.env.TURNSTILE_SITE_KEY));

// Passwords (migration 0029, src/lib/password-reset.ts): the public
// "Forgot password?" API and page, and the signed-in user's own email and
// password (/api/me/account, plus ABS's PATCH /api/me/password).
app.route('/api/password-reset', passwordResetRoutes);
app.route('/api/me', accountRoutes);
app.get('/reset', (c) => guiPage('reset', c.env.TURNSTILE_SITE_KEY));
app.get('/reset/', (c) => guiPage('reset', c.env.TURNSTILE_SITE_KEY));

// wharf nodes' hourly pCloud-token reports (ops/pcloud-health/), keyed by
// the NODE_HEALTH_KEY secret rather than a user. See src/lib/node-health.ts.
app.route('/api/node-health', nodeHealthRoutes);

// Internal ops dashboard — gated by Cloudflare Access (NOT user auth). Both the
// page and its API live under the Access application; requireOpsAccess verifies
// the signed Cf-Access-Jwt-Assertion as defense-in-depth. See src/ops/access.ts.
app.route('/api/ops', opsRoutes);
app.get('/ops', requireOpsAccess, (c) => c.html(OPS_HTML));
app.get('/ops/', requireOpsAccess, (c) => c.html(OPS_HTML));

// Rhapsode's own page: a small shell (src/lib/gui-html.ts), everything else
// static files in web/gui. Registered
// before the SPA notFound fallback so the Nuxt index.html doesn't hijack it.
app.get('/admin', () => guiPage('app'));
app.get('/admin/', () => guiPage('app'));
// Friendly user-facing alias for the same management page. /admin stays as an
// alias; the signup "Sign in" link points here.
app.get('/account', () => guiPage('app'));
app.get('/account/', () => guiPage('app'));

// Proxy stream route — for adapters that can't 302 (WebDAV today, possibly
// other backends later). The URL is HMAC-signed by the adapter's resolveUrl;
// signature + expiry are verified here, then the adapter fetches bytes from
// its backend and streams them through. Range header is preserved end-to-end.
// Resized AudioBookBay catalogue covers (migration 0008). Public: the id is
// a catalogue row number and the content is a cover thumbnail, nothing
// tenant-specific. Cached at the edge and immutable in the browser.
app.get('/public/abb-cover/:file', async (c) => {
  const m = /^(\d+)\.webp$/.exec(c.req.param('file'));
  if (!m) return c.json({ error: 'Not found' }, 404);
  const cache = caches.default;
  const key = new Request(c.req.url, { method: 'GET' });
  const hit = await cache.match(key);
  if (hit) return hit;
  const obj = await c.env.COVERS.get(`abbcovers/${m[1]}.webp`);
  if (!obj) return c.json({ error: 'Not found' }, 404);
  const res = new Response(obj.body, {
    headers: { 'Content-Type': 'image/webp', 'Cache-Control': 'public, max-age=31536000, immutable', 'Access-Control-Allow-Origin': '*' },
  });
  c.executionCtx.waitUntil(cache.put(key, res.clone()));
  return res;
});

// A staged Audible m4b, for pCloud to pull into a library (signed, 24 h;
// src/lib/audible-delivery.ts).
app.on(['GET', 'HEAD'], '/public/audible-staged/:id', (c) => serveStaged(c.env, c.req.raw, c.req.param('id')));

app.get('/public/proxy/:folderId/*', async (c) => {
  const folderId = c.req.param('folderId');
  // Hono's wildcard captures the rest of the path; pull it out manually so
  // we keep the original encoding the signer used.
  const pathPart = c.req.url.split(`/public/proxy/${folderId}/`)[1] ?? '';
  const [encodedRel] = pathPart.split('?');
  const relPath = decodeURIComponent(encodedRel ?? '');
  const exp = c.req.query('exp') ?? '';
  const sig = c.req.query('sig') ?? '';

  const ok = await verifyProxyUrl({ env: c.env, folderId, relPath, exp, sig });
  if (!ok) return c.json({ error: 'Invalid or expired signature' }, 403);

  // Authorization here is the HMAC signature (minted by the adapter for this
  // exact folder), not a user tenant — so the folder lookup is unscoped.
  const folder = await getFolderByIdUnscoped(c.env, folderId);
  if (!folder) return c.json({ error: 'Folder not found' }, 404);

  const adapter = await getAdapter(c.env, folder as unknown as Parameters<typeof getAdapter>[1], c.req.url);
  if (!(adapter instanceof WebDAVAdapter)) {
    // Other proxy-using providers will land here in future. For now reject.
    return c.json({ error: 'Provider does not use the proxy route' }, 400);
  }
  return adapter.fetchFromBackend(relPath, c.req.raw);
});

// ShelfPlayer's per-session sync. Body is a SINGLE session object (not an
// array — that's the bulk variant `local-all` below). ShelfPlayer fires this
// after every play/pause; maxAttempts:1 on its side means a 404 immediately
// marks the connection offline. Same forward-only guard as local-all.
app.post('/api/session/local', requireAuth, async (c) => {
  const userRow = c.get('user');
  const s = await c.req.json().catch(() => null) as Record<string, unknown> | null;
  const itemId = typeof s?.['libraryItemId'] === 'string' ? s['libraryItemId'] as string : null;
  if (!itemId) return c.json({ success: false, error: 'libraryItemId required' }, 400);
  const itemExists = await c.env.DB.prepare('SELECT id FROM library_items WHERE id = ?')
    .bind(itemId).first<{ id: string }>();
  if (!itemExists) return c.json({ success: true, applied: 0 });
  const currentTime = typeof s?.['currentTime'] === 'number' ? s['currentTime'] as number : null;
  if (currentTime == null) return c.json({ success: true, applied: 0 });
  const episodeId = typeof s?.['episodeId'] === 'string' && s['episodeId'] ? s['episodeId'] as string : null;
  const existing = await getProgress(c.env, userRow.id, itemId, episodeId);
  if (existing && existing.current_time_seconds > currentTime) {
    return c.json({ success: true, applied: 0, skipped: 'forward-only' });
  }
  const duration = typeof s?.['duration'] === 'number' ? s['duration'] as number : null;
  const patch: { currentTime: number; duration?: number; progress?: number } = { currentTime };
  if (duration && duration > 0) {
    patch.duration = duration;
    patch.progress = currentTime / duration;
  }
  await upsertProgress(c.env, { userId: userRow.id, itemId, episodeId, patch });
  return c.json({ success: true, applied: 1 });
});

// Bulk-upload offline-recorded sessions. Plappa accumulates listening
// sessions while offline and POSTs the entire array here on reconnect. We
// upsert progress for sessions whose libraryItemId we know about; unknown
// item ids are ignored (Plappa carries history from previous servers and
// will keep retrying forever if we 4xx). Body: array of session objects
// with libraryItemId, currentTime, timeListening, startedAt, updatedAt.
app.post('/api/session/local-all', requireAuth, async (c) => {
  const userRow = c.get('user');
  const body = await c.req.json().catch(() => null);
  const sessions = Array.isArray(body) ? body : [];
  let applied = 0;
  for (const s of sessions) {
    const itemId = typeof s?.libraryItemId === 'string' ? s.libraryItemId : null;
    if (!itemId) continue;
    const itemExists = await c.env.DB.prepare('SELECT id FROM library_items WHERE id = ?')
      .bind(itemId).first<{ id: string }>();
    if (!itemExists) continue;
    const currentTime = typeof s?.currentTime === 'number' ? s.currentTime : null;
    if (currentTime == null) continue;
    // Forward-only: skip if existing server progress is past this session's
    // currentTime. Plappa carries a backlog of stale local sessions and
    // re-stamps them with `updatedAt = now` on bulk upload, so a timestamp-
    // based guard doesn't help. Real-time progress goes via /api/session/
    // :id/sync; the local-all endpoint exists purely to backfill offline gaps,
    // and a bulk import that goes _backwards_ is almost always stale data.
    const episodeId = typeof s?.episodeId === 'string' && s.episodeId ? s.episodeId as string : null;
    const existing = await getProgress(c.env, userRow.id, itemId, episodeId);
    if (existing && existing.current_time_seconds > currentTime) continue;
    const duration = typeof s?.duration === 'number' ? s.duration : null;
    const patch: { currentTime: number; duration?: number; progress?: number } = { currentTime };
    if (duration && duration > 0) {
      patch.duration = duration;
      patch.progress = currentTime / duration;
    }
    await upsertProgress(c.env, { userId: userRow.id, itemId, episodeId, patch });
    applied++;
  }
  return c.json({ success: true, applied, ignored: sessions.length - applied });
});


// ─── Misc shapes clients fetch on bootstrap ──────────────────────────────────

app.get('/api/tags', requireAuth, (c) => c.json([]));

// Background-tasks stub. The bundled Nuxt UI polls this on every page load
// for a "currently running scan" badge. Stock ABS returns { tasks: [], queue:
// [] }; empty arrays are enough to silence the 404 and keep the badge hidden.
app.get('/api/tasks', requireAuth, (c) => c.json({ tasks: [], queue: [] }));

app.get('/api/stats/year/:year', requireAuth, (c) => c.json({
  totalDuration: 0,
  totalItemsFinished: 0,
  totalListeningSessions: 0,
  totalListeningTime: 0,
  itemsFinishedThisYear: [],
  mostListenedAuthor: null,
  topAuthors: [],
  topGenres: [],
  topNarrators: [],
  numBooksAddedThisYear: 0,
  numBooksListenedThisYear: 0,
}));

app.get('/api/notifications', requireAuth, (c) => c.json({
  data: { events: [] },
  settings: {
    id: 'notification-settings',
    appriseType: 'api',
    appriseApiUrl: null,
    notifications: [],
    maxFailedAttempts: 5,
    maxNotificationQueue: 20,
    notificationDelay: 1000,
  },
}));

// Anything the Worker hasn't routed (i.e. paths that aren't `/api/*`, `/login`,
// `/init`, `/status`, etc.) is delegated to the bundled ABS web client.
//
// Exception: API paths (/api/*) that we don't handle MUST return real JSON
// 404s, not the SPA index.html. Strict-Codable clients (ShelfPlayer) treat
// the HTML 200 fallback as a successful response with garbage body, parsing
// fails, and the whole connection gets marked offline. Be honest with API
// clients; let only browser navigations reach the SPA.
// Uncaught exceptions (a pCloud helper throwing on a transient API error,
// say) used to become Hono's bare text 500, and the admin/Pholia UIs could
// only show "HTTP 500". Give API clients the message; keep the stack in the
// Worker logs.
app.onError((err, c) => {
  const path = new URL(c.req.url).pathname;
  console.error(`[unhandled] ${c.req.method} ${path}: ${err.stack ?? err.message}`);
  if (path.startsWith('/api/') || path.startsWith('/auth/')) {
    return c.json({ error: err.message || 'Internal error', path }, 500);
  }
  return c.text('Internal Server Error', 500);
});

app.notFound((c) => {
  const path = new URL(c.req.url).pathname;
  if (path.startsWith('/api/') || path.startsWith('/auth/')) {
    return c.json({ error: 'Not Found', path }, 404);
  }
  return c.env.ASSETS.fetch(c.req.raw);
});

// ─── Durable Object: socket.io shim ──────────────────────────────────────────

// Stubbed socket.io endpoint. We accept WS upgrades, emit the engine.io OPEN
// + socket.io NAMESPACE OPEN handshake packets, then ping each connection
// every 25s via DO alarms (engine.io v4 has the *server* drive pings).
//
// The DO is hibernation-mode: it sleeps between events, so this costs almost
// nothing on the free tier even with persistent sockets.
const PING_INTERVAL_MS = 25_000;

export class ListeningSessionDO {
  constructor(private state: DurableObjectState, private env: Env) {}

  async fetch(req: Request): Promise<Response> {
    if (req.headers.get('Upgrade') !== 'websocket') {
      return new Response('expected websocket', { status: 426 });
    }
    const pair = new WebSocketPair();
    const [client, server] = [pair[0], pair[1]] as [WebSocket, WebSocket];
    this.state.acceptWebSocket(server);

    const sid = crypto.randomUUID().replace(/-/g, '').slice(0, 16);
    server.send('0' + JSON.stringify({
      sid, upgrades: [],
      pingInterval: PING_INTERVAL_MS, pingTimeout: 20000, maxPayload: 1_000_000,
    }));
    server.send('40' + JSON.stringify({ sid: 'sh-' + sid }));

    // Make sure an alarm is scheduled so we'll send pings.
    if ((await this.state.storage.getAlarm()) == null) {
      await this.state.storage.setAlarm(Date.now() + PING_INTERVAL_MS);
    }
    return new Response(null, { status: 101, webSocket: client });
  }

  async alarm(): Promise<void> {
    const sockets = this.state.getWebSockets();
    if (sockets.length === 0) return; // nothing to ping; let alarm idle
    for (const ws of sockets) {
      try { ws.send('2'); } catch { /* socket gone, hibernation will GC */ }
    }
    await this.state.storage.setAlarm(Date.now() + PING_INTERVAL_MS);
  }

  async webSocketMessage(_ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    const text = typeof message === 'string' ? message : '';
    // engine.io '3' = client pong (response to our ping). Nothing to do.
    // Older clients sometimes still send '2' (ping); ignore — the alarm drives ours.
    // socket.io events ('40', '41', '42…') would need real handling; ignored for now.
    if (text === '3' || text === '2') return;
  }

  async webSocketClose(ws: WebSocket, code: number, reason: string): Promise<void> {
    try { ws.close(code, reason); } catch { /* already closed */ }
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    try { ws.close(1011, 'error'); } catch { /* already closed */ }
  }
}

// Renamed Rhapsode on 2026-10-14, at rhapsode.jderrick.app. The old hostname
// keeps answering everything an APP asks, forever: saved logins in Pholia,
// ShelfPlayer and other ABS apps, the wharf nodes' SHIM_URL, pcloud-health
// reports. A redirect would break those, because fetch drops Authorization on
// a cross-origin redirect, a CORS preflight can't follow one, and a POST
// turned into a GET loses its body. Only a browser opening a PAGE there
// (Sec-Fetch-Mode: navigate, which no app sends) is sent to the new name,
// with the path, query and (kept by the browser) a /reset link's #fragment.
// Not /ops: its Cloudflare Access application covers the old hostname only.
const OLD_HOST = 'abs-shim.jderrick.app';
const NEW_ORIGIN = 'https://rhapsode.jderrick.app';
const NOT_PAGES = /^(\/audiobookshelf)?\/(api|public|ops|auth|socket\.io|feed)(\/|$)/;

function oldHostRedirect(req: Request, u: URL): Response | null {
  if (u.hostname !== OLD_HOST) return null;
  if (req.method !== 'GET' && req.method !== 'HEAD') return null;
  if (req.headers.get('sec-fetch-mode') !== 'navigate') return null;
  if (NOT_PAGES.test(u.pathname)) return null;
  return Response.redirect(NEW_ORIGIN + u.pathname + u.search, 301);
}

// The bundled Nuxt build hardcodes `/audiobookshelf/` as its router base, so
// the web UI requests both static assets AND API routes under that prefix.
// Strip the prefix at the outer fetch boundary so Hono's route matcher and
// the assets fallback see plain paths.
export default {
  fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> | Response {
    const u = new URL(req.url);
    const moved = oldHostRedirect(req, u);
    if (moved) return moved;
    // Marketing/landing page at the true site root. Checked BEFORE the
    // `/audiobookshelf` prefix-strip below, so the bundled Nuxt SPA (which is
    // hard-bound to the `/audiobookshelf/` base) keeps owning that path while
    // `/` is the branded landing page the portfolio scrapes.
    if (u.pathname === '/' && (req.method === 'GET' || req.method === 'HEAD')) {
      return new Response(LANDING_HTML, {
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'public, max-age=300',
          'Content-Security-Policy': "default-src 'none'; style-src 'self'; img-src 'self' data:; manifest-src 'self'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'",
          'X-Content-Type-Options': 'nosniff',
        },
      });
    }
    let mutated = false;
    // Plappa concatenates `serverUrl + /api/...`; if the user pasted a URL
    // with a trailing slash it produces `//api/...`. Workerd auto-redirects
    // these with a 307, which iOS NSURLSession technically preserves — but
    // it's flaky for POSTs with bodies. Collapse leading `/` runs ourselves
    // so requests reach Hono cleanly the first time.
    if (u.pathname.startsWith('//')) {
      u.pathname = u.pathname.replace(/^\/+/, '/');
      mutated = true;
    }
    if (u.pathname === '/audiobookshelf' || u.pathname.startsWith('/audiobookshelf/')) {
      u.pathname = u.pathname.slice('/audiobookshelf'.length) || '/';
      mutated = true;
    }
    if (mutated) req = new Request(u.toString(), req);
    return app.fetch(req, env, ctx);
  },

  // Cron (wrangler.toml [triggers]): one AudioBookBay catalogue tick. The
  // tick is ~50 sequential page fetches, i.e. a minute or two of wall
  // time, which is why it lives on the cron and not behind a request.
  async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(
      runCatalogTick(env)
        .then((r) => { if (r.ran) console.log('[abb-catalog] ' + r.log.join(' | ')); })
        .catch((e: Error) => console.error('[abb-catalog] tick failed: ' + e.message)),
    );
    // Podcast feeds due a check, then the archive queue (src/lib/podcasts.ts).
    ctx.waitUntil(
      runPodcastTick(env)
        .then((log) => { if (log.length) console.log('[podcasts] ' + log.join(' | ')); })
        .catch((e: Error) => console.error('[podcasts] tick failed: ' + e.message)),
    );
    // Audible titles staged by the node, into each library's own storage:
    // pCloud pulls, and S3/WebDAV pushes, which run for up to ~10 minutes of
    // this invocation's 15 and so start alongside everything else here.
    ctx.waitUntil(
      audibleDeliveryPump(env)
        .then((log) => { if (log.length) console.log('[audible] ' + log.join(' | ')); })
        .catch((e: Error) => console.error('[audible] pump failed: ' + e.message)),
    );
    ctx.waitUntil(
      audiblePushPump(env)
        .then((log) => { if (log.length) console.log('[audible] push: ' + log.join(' | ')); })
        .catch((e: Error) => console.error('[audible] push failed: ' + e.message)),
    );
    // The MP4 index of one Opus book, or the daily clear-out of old ones
    // (src/lib/mp4-views.ts): up to 8 minutes of reading, one at a time.
    ctx.waitUntil(
      runMp4Tick(env)
        .then((log) => { for (const line of log) console.log('[mp4] ' + line); })
        .catch((e: Error) => console.error('[mp4] tick failed: ' + e.message)),
    );
    ctx.waitUntil(
      pruneLibrivox(env)
        .then((log) => { if (log.length) console.log('[librivox] ' + log.join(' | ')); })
        .catch((e: Error) => console.error('[librivox] prune failed: ' + e.message)),
    );
    ctx.waitUntil(
      runLibrivoxCatalogueTick(env)
        .then((log) => { if (log.length) console.log('[librivox] catalogue: ' + log.join(' | ')); })
        .catch((e: Error) => console.error('[librivox] catalogue failed: ' + e.message)),
    );
    // A node that stopped reporting on rclone's pCloud token is as quiet as
    // a revoked one.
    ctx.waitUntil(checkSilentNodes(env).catch((e: Error) => console.error('[node-health] ' + e.message)));
    // Push log rows older than 30 days (an indexed range delete; usually nothing).
    ctx.waitUntil(cleanPushLog(env).catch((e: Error) => console.error('[push] log cleanup: ' + e.message)));
  },
};

// TorBox REST client, shaped to look like Real-Debrid to the grab routes
// (src/lib/debrid.ts). Added 2026-11-26 when Joseph's Real-Debrid account
// lapsed and he had TorBox instead.
//
// API facts (from TorBox's Postman collection as wrapped by stremthru's Go
// client, store/torbox/torrent.go, read 2026-11-26):
//   Bearer API key; every answer is {success, error, detail, data}.
//   POST /v1/api/torrents/createtorrent   form: magnet, seed (3 = never), allow_zip
//                                          → data {torrent_id, hash, name}
//   GET  /v1/api/torrents/mylist          query: bypass_cache, id? → Torrent | Torrent[]
//   POST /v1/api/torrents/controltorrent  JSON {torrent_id, operation: 'delete'}
//   GET  /v1/api/torrents/requestdl       query: token, torrent_id, file_id, zip_link
//                                          → data: the download URL (string)
//   GET  /v1/api/user/me                  → data {plan, premium_expires_at, is_subscribed, …}
//
// Differences from Real-Debrid the adapter hides:
//   * TorBox downloads the WHOLE torrent and hands out a link per file; there
//     is no file selection. The UIs add "one torrent per chosen file" (RD
//     packs a multi-file selection into a rar), so a per-file add here is the
//     same TorBox torrent tracked under a synthetic id "<torrent>:<file>".
//   * TorBox file ids start at 0 and RD's at 1; ids are shifted by one
//     outward so a UI's `if (fileId)` can never drop the first file.
//   * A file's `name` carries the torrent's root folder ("Book/Part 1.mp3");
//     RD paths start below it ("/Part 1.mp3"), and abbPlanDest expects that.

import type { RdTorrentInfo, RdUnrestricted } from './realdebrid';

const TB_BASE = 'https://api.torbox.app';
const RETRY_WAITS_MS = [2000, 5000, 10_000, 20_000];

type TbFile = { id: number; name: string; short_name?: string; size: number };
type TbTorrent = {
  id: number; hash: string; name: string; size: number; download_state: string; progress: number;
  seeds?: number; download_speed?: number; download_finished?: boolean; download_present?: boolean;
  files?: TbFile[] | null;
};

async function tb<T>(token: string, method: string, path: string, opts: { query?: Record<string, string>; form?: Record<string, string>; json?: unknown } = {}): Promise<T> {
  const url = new URL(TB_BASE + path);
  for (const [k, v] of Object.entries(opts.query ?? {})) url.searchParams.set(k, v);
  const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
  let body: BodyInit | undefined;
  if (opts.form) { headers['Content-Type'] = 'application/x-www-form-urlencoded'; body = new URLSearchParams(opts.form); }
  else if (opts.json !== undefined) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(opts.json); }
  for (let attempt = 0; ; attempt++) {
    const init: RequestInit = { method, headers };
    if (body !== undefined) init.body = body;
    const resp = await fetch(url.toString(), init);
    const data = await resp.json().catch(() => ({})) as { success?: boolean; error?: string | null; detail?: string; data?: T };
    if (resp.ok && data.success !== false) return data.data as T;
    const wait = RETRY_WAITS_MS[attempt];
    if (wait != null && (resp.status === 429 || resp.status === 502 || resp.status === 503)) {
      const ra = Number(resp.headers.get('Retry-After'));
      await new Promise((res) => setTimeout(res, Number.isFinite(ra) && ra > 0 ? Math.min(ra * 1000, 30_000) : wait));
      continue;
    }
    // Never the URL: requestdl carries the API key in its query.
    const err = new Error(`TorBox ${resp.status}: ${data.detail || data.error || resp.statusText}`) as Error & { retryable?: boolean };
    if (resp.status === 429) err.retryable = true;
    throw err;
  }
}

export const TB_FAILED: Record<string, string> = {
  error: 'TorBox reported an error on this torrent',
};

function parseId(id: string): { torrent: number; file: number | null } {
  const [t, f] = id.split(':');
  const torrent = Number(t);
  if (!Number.isInteger(torrent)) throw new Error('Not a TorBox torrent id');
  return { torrent, file: f != null && f !== '' ? Number(f) : null };
}

const hashOf = (magnet: string): string => (/btih:([0-9a-fA-F]{40})/.exec(magnet)?.[1] ?? '').toLowerCase();

function status(t: TbTorrent): string {
  if (t.download_finished && t.download_present) return 'downloaded';
  const s = (t.download_state ?? '').toLowerCase();
  if (s.startsWith('error') || s.includes('failed')) return 'error';
  if (s === 'metadl' || s === 'checkingresumedata') return 'magnet_conversion';
  if (s.startsWith('stalled')) return 'downloading';
  if (s === 'paused' || s === 'queued') return 'queued';
  return 'downloading';
}

const AUDIO_RE = /\.(m4b|m4a|aac|mp3|flac|ogg|opus|webm|wma|wav)$/i;

function relPath(t: TbTorrent, f: TbFile): string {
  const parts = f.name.split('/');
  if (parts.length > 1) parts.shift();
  return '/' + parts.join('/');
}

function shape(t: TbTorrent, id: string): RdTorrentInfo {
  const { file } = parseId(id);
  const p = Number(t.progress) || 0;
  return {
    id, filename: t.name, original_filename: t.name, hash: (t.hash ?? '').toLowerCase(), bytes: t.size ?? 0,
    status: status(t), progress: Math.round(p <= 1 ? p * 100 : p),
    seeders: t.seeds ?? 0, speed: t.download_speed ?? 0,
    files: (t.files ?? []).map((f) => ({
      id: f.id + 1, path: relPath(t, f), bytes: f.size,
      selected: file != null ? (f.id + 1 === file ? 1 : 0) : (AUDIO_RE.test(f.name) ? 1 : 0),
    })),
  };
}

async function getTorrent(token: string, torrent: number): Promise<TbTorrent> {
  const d = await tb<TbTorrent | TbTorrent[]>(token, 'GET', '/v1/api/torrents/mylist', { query: { id: String(torrent), bypass_cache: 'true' } });
  const t = Array.isArray(d) ? d[0] : d;
  if (!t) throw new Error('TorBox 404: torrent not found');
  return t;
}

async function listAll(token: string): Promise<TbTorrent[]> {
  return (await tb<TbTorrent[] | null>(token, 'GET', '/v1/api/torrents/mylist', { query: { bypass_cache: 'true' } })) ?? [];
}

export const tbList = async (token: string): Promise<RdTorrentInfo[]> => (await listAll(token)).map((t) => shape(t, String(t.id)));

export const tbInfo = async (token: string, id: string): Promise<RdTorrentInfo> => shape(await getTorrent(token, parseId(id).torrent), id);

// Adding a magnet TorBox already holds reuses that torrent: the per-file
// adds of one release would otherwise each ask for it again.
export async function tbAddMagnet(token: string, magnet: string): Promise<{ id: string }> {
  const hash = hashOf(magnet);
  if (hash) {
    const have = (await listAll(token)).find((t) => (t.hash ?? '').toLowerCase() === hash);
    if (have) return { id: String(have.id) };
  }
  const d = await tb<{ torrent_id: number }>(token, 'POST', '/v1/api/torrents/createtorrent', { form: { magnet, seed: '3', allow_zip: 'false' } });
  return { id: String(d.torrent_id) };
}

export async function tbWaitForFiles(token: string, id: string, maxPolls = 10): Promise<RdTorrentInfo> {
  let info = await tbInfo(token, id);
  for (let i = 0; i < maxPolls && !(info.files?.length) && !TB_FAILED[info.status]; i++) {
    await new Promise((r) => setTimeout(r, 1000));
    info = await tbInfo(token, id);
  }
  return info;
}

export const tbSelect = (id: string, fileId: number): string => `${parseId(id).torrent}:${fileId}`;

export async function tbDelete(token: string, id: string): Promise<void> {
  await tb<unknown>(token, 'POST', '/v1/api/torrents/controltorrent', { json: { torrent_id: parseId(id).torrent, operation: 'delete' } });
}

// One link per selected file of a finished torrent.
export async function tbDownloads(token: string, info: RdTorrentInfo): Promise<RdUnrestricted[]> {
  const torrent = parseId(info.id).torrent;
  const out: RdUnrestricted[] = [];
  for (const f of (info.files ?? []).filter((x) => x.selected === 1)) {
    const link = await tb<string>(token, 'GET', '/v1/api/torrents/requestdl', {
      query: { token, torrent_id: String(torrent), file_id: String(f.id - 1), zip_link: 'false' },
    });
    out.push({ download: link, filename: f.path.split('/').pop() || f.path, filesize: f.bytes });
  }
  return out;
}

export async function tbUser(token: string): Promise<{ plan: number; premiumUntil: string | null; subscribed: boolean }> {
  const u = await tb<{ plan?: number; premium_expires_at?: string | null; is_subscribed?: boolean }>(token, 'GET', '/v1/api/user/me');
  return { plan: Number(u.plan ?? 0), premiumUntil: u.premium_expires_at ?? null, subscribed: !!u.is_subscribed };
}

export const torrentPart = (id: string): string => id.split(':')[0] ?? id;

// What the music Worker (rhapsode-music, a Worker of its own) may ask this one.
//
// A named entrypoint has no address: only a Worker of this account whose
// wrangler.toml binds `service = "abs-shim", entrypoint = "MusicBridge"` can
// call it, and it has no fetch(). Read only: nothing here writes. It hands
// over who an account is, the storage of MUSIC libraries, and, for the radio
// recordings a household keeps in its own storage, any of its storage that can
// be written to (the two questions with "Writable" in their names, and only
// they). Never a password hash or a signing key.
// The music Worker's design: DESIGN.md 4.3 and 4.4 in its repository.
import { WorkerEntrypoint } from 'cloudflare:workers';
import type { Env } from './types';
import { verifyAccessToken } from './auth/tokens';
import { findUserById, type UserRow } from './db/users';
import { getActiveMembership, type TenantRole } from './db/tenants';
import { getMusicFolderRow, getWritableFolderRow, listMusicFolderRows, listWritableFolderRows, type LibraryFolderRow } from './db/library';
import { storageLabelText } from './lib/storage-label';
import type { OAuthProfileRow } from './storage/factory';

export type BridgeAccount = { userId: string; username: string; tenantId: string; role: TenantRole; active: boolean; stamp: number };
export type BridgeFolder = { folderId: string; libraryId: string; libraryName: string; provider: string; label: string };
export type BridgeWritableFolder = BridgeFolder & { kind: string };   // the library's media_type
export type BridgeFolderConfig = { provider: string; config: Record<string, unknown>; accessToken?: string; apiHost?: string };

const usable = (u: UserRow): boolean => u.is_active === 1 && u.is_locked !== 1;

export class MusicBridge extends WorkerEntrypoint<Env> {
  // The same tests as requireAuth (src/auth/middleware.ts): signature and
  // expiry, account usable, not signed out everywhere, still in a library.
  async verifyToken(token: string): Promise<BridgeAccount | null> {
    const claims = await verifyAccessToken(this.env, String(token));
    if (!claims) return null;
    const a = await this.getAccount(claims.userId);
    return a?.active && (claims.gen ?? 0) === a.stamp ? a : null;
  }

  // null: no such account, or it belongs to no library any more. `stamp` is
  // the time of its last sign-out-everywhere, 0 for never.
  async getAccount(userId: string): Promise<BridgeAccount | null> {
    const u = await findUserById(this.env, String(userId));
    const m = u && await getActiveMembership(this.env, u.id);
    if (!u || !m) return null;
    return { userId: u.id, username: u.username, tenantId: m.tenantId, role: m.role, active: usable(u), stamp: u.tokens_valid_after ?? 0 };
  }

  async canAdmin(userId: string, tenantId: string): Promise<boolean> {
    const a = await this.getAccount(userId);
    return !!a && a.active && a.tenantId === tenantId && a.role === 'owner';
  }

  // Whether this person runs the whole instance, as requireInstanceOwner has
  // it: for the few things over there that are theirs alone.
  async isInstanceOwner(userId: string): Promise<boolean> {
    const u = await findUserById(this.env, String(userId));
    return !!u && usable(u) && (u.type === 'root' || u.type === 'admin');
  }

  // Without credentials: what a page may show.
  async listMusicFolders(tenantId: string): Promise<BridgeFolder[]> {
    return (await listMusicFolderRows(this.env, String(tenantId))).map((f) => ({
      folderId: f.id, libraryId: f.library_id, libraryName: f.library_name, provider: f.provider, label: storageLabelText(f),
    }));
  }

  // With credentials. null: not a music folder of this tenant, or a pCloud
  // folder whose connection was removed.
  async getFolderConfig(folderId: string, tenantId: string): Promise<BridgeFolderConfig | null> {
    return folderConfig(this.env, await getMusicFolderRow(this.env, String(folderId), String(tenantId)));
  }

  // Where a recording can be kept, the one to take first where the household
  // hasn't chosen. Audiobook and podcast libraries' storage too.
  async listWritableFolders(tenantId: string): Promise<BridgeWritableFolder[]> {
    return (await listWritableFolderRows(this.env, String(tenantId))).map((f) => ({
      folderId: f.id, libraryId: f.library_id, libraryName: f.library_name, provider: f.provider, label: storageLabelText(f), kind: f.media_type,
    }));
  }

  // null: not one of the above any more.
  async getWritableFolderConfig(folderId: string, tenantId: string): Promise<BridgeFolderConfig | null> {
    return folderConfig(this.env, await getWritableFolderRow(this.env, String(folderId), String(tenantId)));
  }
}

// Not a method: RPC reaches every method, and this one trusts its row.
async function folderConfig(env: Env, f: LibraryFolderRow | null): Promise<BridgeFolderConfig | null> {
  if (!f) return null;
  const config = JSON.parse(f.config_json || '{}') as Record<string, unknown>;
  const provider = f.provider ?? '';
  if (provider !== 'pcloud_oauth') return { provider, config };
  const p = f.profile_id ? await env.DB.prepare('SELECT * FROM oauth_profiles WHERE id = ? AND tenant_id = ?')
    .bind(f.profile_id, f.tenant_id).first<OAuthProfileRow>() : null;
  return p && { provider, config, accessToken: p.access_token, apiHost: p.api_host ?? 'api.pcloud.com' };
}

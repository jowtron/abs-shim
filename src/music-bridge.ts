// What the music Worker (rhapsode-music, a Worker of its own) may ask this one.
//
// A named entrypoint has no address: only a Worker of this account whose
// wrangler.toml binds `service = "abs-shim", entrypoint = "MusicBridge"` can
// call it, and it has no fetch(). Read only: nothing here writes. It hands
// over who an account is and the storage of MUSIC libraries, never a password
// hash, a signing key or the storage of an audiobook or podcast library.
// The music Worker's design: DESIGN.md 4.3 and 4.4 in its repository.
import { WorkerEntrypoint } from 'cloudflare:workers';
import type { Env } from './types';
import { verifyAccessToken } from './auth/tokens';
import { findUserById, type UserRow } from './db/users';
import { getActiveMembership, type TenantRole } from './db/tenants';
import { getMusicFolderRow, listMusicFolderRows } from './db/library';
import { storageLabelText } from './lib/storage-label';
import type { OAuthProfileRow } from './storage/factory';

export type BridgeAccount = { userId: string; username: string; tenantId: string; role: TenantRole; active: boolean; stamp: number };
export type BridgeFolder = { folderId: string; libraryId: string; libraryName: string; provider: string; label: string };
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

  // Without credentials: what a page may show.
  async listMusicFolders(tenantId: string): Promise<BridgeFolder[]> {
    return (await listMusicFolderRows(this.env, String(tenantId))).map((f) => ({
      folderId: f.id, libraryId: f.library_id, libraryName: f.library_name, provider: f.provider, label: storageLabelText(f),
    }));
  }

  // With credentials. null: not a music folder of this tenant, or a pCloud
  // folder whose connection was removed.
  async getFolderConfig(folderId: string, tenantId: string): Promise<BridgeFolderConfig | null> {
    const f = await getMusicFolderRow(this.env, String(folderId), String(tenantId));
    if (!f) return null;
    const config = JSON.parse(f.config_json || '{}') as Record<string, unknown>;
    if (f.provider !== 'pcloud_oauth') return { provider: f.provider, config };
    const p = f.profile_id ? await this.env.DB.prepare('SELECT * FROM oauth_profiles WHERE id = ? AND tenant_id = ?')
      .bind(f.profile_id, f.tenant_id).first<OAuthProfileRow>() : null;
    return p && { provider: f.provider, config, accessToken: p.access_token, apiHost: p.api_host ?? 'api.pcloud.com' };
  }
}

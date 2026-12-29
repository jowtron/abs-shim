import type { Env } from '../types';
import { getTenantSetting } from '../db/settings';
import { isInstanceOwnerTenant } from './audible-delivery';

// Whether a household may use AudioBookBay and the torrent services
// (docs/ABB.md, "Who may use it"). The instance owner's own household always;
// any other only once the instance owner has switched it on in /admin → All
// accounts. The same rule as audibleAllowed.
//
// Everything that searches the listings, talks to a torrent service or borrows
// a listing's cover for a household asks this first. Hiding a button is never
// enough.
export const ABB_ALLOWED_KEY = 'abb_allowed';

export async function acquireAllowed(env: Env, tenantId: string): Promise<boolean> {
  if (await isInstanceOwnerTenant(env, tenantId)) return true;
  return (await getTenantSetting(env, tenantId, ABB_ALLOWED_KEY)) === '1';
}

// A show's cover as a tiny data: URL, for wharf's Jobs page (`icon` beside
// `label` in runAsync; the router strips it before the node sees it).
//
// Only Apple's image CDN, which resizes by name: ".../600x600bb.jpg" is also
// there as 64x64bb. Any other cover is whatever size the publisher chose, so
// it gives no icon and wharf shows its own badge.
//
// Decoration: every way this can go wrong answers undefined, in at most
// ICON_TIMEOUT_MS, and the job is submitted without it.
export const ICON_MAX_BYTES = 8 * 1024;
const ICON_TIMEOUT_MS = 2500;

export function appleIconUrl(cover: string | null | undefined): string | null {
  if (!cover) return null;
  let u: URL;
  try { u = new URL(cover); } catch { return null; }
  if (u.protocol !== 'https:' || !u.hostname.endsWith('.mzstatic.com')) return null;
  const path = u.pathname.replace(/\/\d+x\d+[a-z]*(?:-\d+)?\.(?:jpe?g|png|webp)$/i, '/64x64bb.jpg');
  return path === u.pathname && !path.endsWith('/64x64bb.jpg') ? null : `https://${u.hostname}${path}`;
}

// By its first bytes: the router checks the picture, not what a header says.
export function imageType(b: Uint8Array): string | null {
  const at = (i: number, ...want: number[]) => want.every((x, k) => b[i + k] === x);
  if (at(0, 0xff, 0xd8, 0xff)) return 'image/jpeg';
  if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'image/png';
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return 'image/webp';
  return null;
}

export async function showIcon(cover: string | null | undefined): Promise<string | undefined> {
  const url = appleIconUrl(cover);
  if (!url) return undefined;
  try {
    // The signal covers the body too, not only the headers.
    const res = await fetch(url, { signal: AbortSignal.timeout(ICON_TIMEOUT_MS), redirect: 'manual' });
    if (!res.ok || Number(res.headers.get('Content-Length') ?? 0) > ICON_MAX_BYTES) {
      await res.body?.cancel();
      return undefined;
    }
    const bytes = new Uint8Array(await res.arrayBuffer());
    const type = imageType(bytes);
    if (!type || bytes.length > ICON_MAX_BYTES) return undefined;
    return `data:${type};base64,${btoa(String.fromCharCode(...bytes))}`;
  } catch {
    return undefined;
  }
}

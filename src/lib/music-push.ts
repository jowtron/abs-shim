// Tells the music Worker that an account changed (locked, unlocked, removed
// from its library, signed out everywhere), so that person's music apps stop
// or start at once instead of within the five minutes it caches an account.
//
// Only ever a courtesy. A lock or a password reset must come out the same
// with a music Worker that is slow, broken, half deployed or not there at
// all, so this is never awaited, never throws and is told nothing but an id:
// the music Worker asks MusicBridge what changed. The binding is optional
// (RHAPSODE_MUSIC in wrangler.toml).
import type { Env } from '../types';

type Later = { waitUntil(p: Promise<unknown>): void };

export function tellMusicWorker(env: Env, ctx: Later, userId: string): void {
  if (!env.RHAPSODE_MUSIC) return;
  try {
    const music = env.RHAPSODE_MUSIC;
    ctx.waitUntil((async () => { await music.accountChanged(userId); })().catch((e: unknown) => {
      console.warn(`[music] account change not passed on: ${e instanceof Error ? e.message : String(e)}`);
    }));
  } catch (e) {
    console.warn(`[music] account change not passed on: ${e instanceof Error ? e.message : String(e)}`);
  }
}

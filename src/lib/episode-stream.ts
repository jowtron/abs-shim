import type { Env } from '../types';
import type { StreamingTarget } from '../db/library';
import { episodeAudioRow } from '../db/library';
import { audioContentType, streamAudio, streamRemoteAudio } from '../storage/resolve';
import { audioHostUpdate } from './audio-host';
import { adoptAnalysisForSize } from './episode-analysis';
import { holdEligible, holdingStream, serveHeld, verifyHoldParam } from './episode-holds';

// One podcast episode's audio, wherever it is: archived → the library's own
// storage, like a book; held (src/lib/episode-holds.ts) → R2; otherwise the
// publisher's CDN, proxied. Used by the signed-in file route
// (/api/items/:id/file/:fileId) and by /public/session/:id/track/1, so both
// serve the same bytes for the same episode.
//
// Episodes skip the moov and byte caches: those exist for pCloud's slow first
// byte on books people come back to for weeks, and an R2 copy of every
// episode anyone plays would only grow.
export async function streamEpisode(
  env: Env,
  ctx: ExecutionContext,
  target: StreamingTarget & { episode: NonNullable<StreamingTarget['episode']> },
  req: Request,
  // The `hold` query value of an analysis job's download. Only the signed-in
  // route passes it; the public one must never make a held copy.
  holdParam?: string,
): Promise<Response> {
  const { episode, folder } = target;
  if (target.audio.rel_path) return streamAudio(env, folder, target.audio, req);

  // A held copy: the exact bytes an analysis was made of, served to every
  // client until it expires.
  let audio = target.audio;
  if (target.hold) {
    const held = await serveHeld(env, ctx, target.hold, audioContentType(audio), req);
    if (held) return held;
    // Its object is gone (the row went with it): the publisher again.
    audio = episodeAudioRow(episode);
  }
  // The analysis job of a listen run, downloading the file it analyses:
  // the same bytes go into R2, and become the hold once all are there.
  if (holdParam && req.method === 'GET' && !req.headers.get('Range') && holdEligible(episode)
    && await verifyHoldParam(env, episode.id, holdParam)) {
    return holdingStream(env, ctx, episode, audio, audioContentType(audio));
  }
  return streamRemoteAudio(audio, req, (size) => {
    // A size that CHANGES means the publisher now serves a different
    // file (ad-inserting hosts restitch it as campaigns change), so
    // its length and embedded chapters are looked up again, and an
    // analysis of that stitch, if one was made before, applies again
    // (none: it's served unanalysed until the pump re-runs it).
    ctx.waitUntil(env.DB.prepare(
      `UPDATE podcast_episodes SET chapters_checked_at = CASE WHEN size_bytes > 0 THEN NULL ELSE chapters_checked_at END,
         size_bytes = ? WHERE id = ? AND NOT EXISTS (SELECT 1 FROM episode_holds WHERE episode_id = ?)`,
    ).bind(size, episode.id, episode.id).run()
      .then(() => adoptAnalysisForSize(env, episode.id, size))
      .then(() => undefined, () => undefined));
  }, (finalUrl) => {
    // Which host served it (src/lib/audio-host.ts): written only when
    // it changed, so most Range requests write nothing.
    const st = audioHostUpdate(env, episode, finalUrl);
    if (st) ctx.waitUntil(st.run().then(() => undefined, () => undefined));
  });
}

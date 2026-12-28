// The last scan of each book library (migration 0042), so that the report is
// still there after the page that asked for it is closed, and a second person
// can see that a scan is on. Nothing here may stop a scan: every write that
// fails is only logged.
import type { Env } from '../types';
import type { ScanReport } from '../scanner/scan';

// A scan lives inside one request. One that has said nothing for this long
// was cut off, and its page never got a report.
const LOST_AFTER_MS = 15 * 60_000;
const MAX_ROWS = 200;

type Row = { started_at: number; finished_at: number | null; report_json: string | null; report_at: number | null; error: string | null };

export async function scanStarted(env: Env, libraryId: string, tenantId: string, at: number): Promise<void> {
  await quietly(env.DB.prepare(
    `INSERT INTO library_scans (library_id, tenant_id, started_at) VALUES (?, ?, ?)
     ON CONFLICT(library_id) DO UPDATE SET started_at = excluded.started_at, finished_at = NULL, error = NULL`,
  ).bind(libraryId, tenantId, at));
}

export async function scanFinished(env: Env, libraryId: string, startedAt: number, report: ScanReport | null, error?: string): Promise<void> {
  const now = Date.now();
  // `started_at = ?`: two scans of one library may overlap; the later one's row stands.
  await quietly(report
    ? env.DB.prepare('UPDATE library_scans SET finished_at = ?, report_json = ?, report_at = ?, error = NULL WHERE library_id = ? AND started_at = ?')
      .bind(now, JSON.stringify(trimmed(report)), now, libraryId, startedAt)
    : env.DB.prepare('UPDATE library_scans SET finished_at = ?, error = ? WHERE library_id = ? AND started_at = ?')
      .bind(now, tidyStorageError(error ?? 'The scan failed'), libraryId, startedAt));
}

export async function lastScan(env: Env, libraryId: string) {
  const r = await env.DB.prepare('SELECT started_at, finished_at, report_json, report_at, error FROM library_scans WHERE library_id = ?').bind(libraryId).first<Row>();
  if (!r) return null;
  return {
    startedAt: r.started_at,
    finishedAt: r.finished_at,
    running: r.finished_at === null && Date.now() - r.started_at < LOST_AFTER_MS,
    error: r.error,
    report: r.report_json ? JSON.parse(r.report_json) as unknown : null,
    reportAt: r.report_at,
  };
}

function trimmed(report: ScanReport): unknown {
  return {
    added: report.added, skipped: report.skipped, durationMs: report.durationMs,
    folders: report.folders,
    errorCount: report.errors.length,
    errors: report.errors.slice(0, MAX_ROWS).map((e) => ({ ...e, reason: tidyStorageError(e.reason) })),
  };
}

// S3 answers an error with XML that names the access key id and repeats the
// signed request. Keep its code and message, drop the rest.
export function tidyStorageError(message: string): string {
  const code = /<Code>([^<]*)<\/Code>/.exec(message)?.[1], text = /<Message>([^<]*)<\/Message>/.exec(message)?.[1];
  const before = message.split('<')[0]!.trim().replace(/[\s:]+$/, '');
  const said = [code, text].filter(Boolean).join(': ');
  return (said ? `${before} (${said})` : before || 'The storage gave no reason').slice(0, 400);
}

async function quietly(s: D1PreparedStatement): Promise<void> {
  try { await s.run(); } catch (e) { console.warn('[last-scan] not kept:', (e as Error).message); }
}

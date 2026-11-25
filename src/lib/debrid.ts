// The torrent service a tenant's ABB grabs go through: Real-Debrid or TorBox
// (2026-11-26). The /api/admin/abb/torrents routes answer in Real-Debrid's
// shape whichever is used, so /admin and Pholia drive both the same way;
// `name` is what the UIs print.

import {
  rdAddMagnet, rdDelete, rdInfo, rdList, rdSelectFiles, rdUnrestrict, rdWaitForFiles, RD_FAILED,
  type RdTorrentInfo, type RdUnrestricted,
} from './realdebrid';
import { tbAddMagnet, tbDelete, tbDownloads, tbInfo, tbList, tbSelect, tbWaitForFiles, TB_FAILED } from './torbox';

export type DebridKind = 'realdebrid' | 'torbox';

export interface Debrid {
  kind: DebridKind;
  name: string;
  failed: Record<string, string>;
  addMagnet(magnet: string): Promise<{ id: string }>;
  waitForFiles(id: string): Promise<RdTorrentInfo>;
  // Choose one file; answers the id to track that file under.
  select(id: string, fileId: number): Promise<string>;
  info(id: string): Promise<RdTorrentInfo>;
  list(): Promise<RdTorrentInfo[]>;
  remove(id: string): Promise<void>;
  downloads(info: RdTorrentInfo): Promise<RdUnrestricted[]>;
  // Whether a per-file add leaves a torrent the inspect step should delete.
  // TorBox keeps its one torrent: the adds that follow reuse it.
  inspectDeletes: boolean;
}

export const DEBRID_NAMES: Record<DebridKind, string> = { realdebrid: 'Real-Debrid', torbox: 'TorBox' };

export function makeDebrid(kind: DebridKind, token: string): Debrid {
  if (kind === 'torbox') {
    return {
      kind, name: DEBRID_NAMES.torbox, failed: TB_FAILED, inspectDeletes: false,
      addMagnet: (m) => tbAddMagnet(token, m),
      waitForFiles: (id) => tbWaitForFiles(token, id),
      select: async (id, fileId) => tbSelect(id, fileId),
      info: (id) => tbInfo(token, id),
      list: () => tbList(token),
      remove: (id) => tbDelete(token, id),
      downloads: (info) => tbDownloads(token, info),
    };
  }
  return {
    kind, name: DEBRID_NAMES.realdebrid, failed: RD_FAILED, inspectDeletes: true,
    addMagnet: (m) => rdAddMagnet(token, m),
    waitForFiles: (id) => rdWaitForFiles(token, id),
    select: async (id, fileId) => { await rdSelectFiles(token, id, String(fileId)); return id; },
    info: (id) => rdInfo(token, id),
    list: () => rdList(token),
    remove: (id) => rdDelete(token, id),
    downloads: async (info) => {
      const out: RdUnrestricted[] = [];
      for (const link of info.links ?? []) out.push(await rdUnrestrict(token, link));
      return out;
    },
  };
}

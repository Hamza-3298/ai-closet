export interface TombstoneEntry {
  id: string;
  deletedAt: string;
}

export interface SyncMergeResult<T extends { id: string; updatedAt: string }> {
  merged: T[];
  toPush: T[];
  pendingDeleteIdsToFlush: string[];
}

function toMs(iso?: string): number {
  if (!iso) return 0;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : 0;
}

export function mergeWithTombstones<T extends { id: string; updatedAt: string }>(
  localItems: T[],
  remoteItems: T[],
  remoteDeleted: TombstoneEntry[] = [],
  pendingDeletes: Record<string, string> = {}
): SyncMergeResult<T> {
  const remoteDeletedMap = new Map<string, number>();
  for (const t of remoteDeleted) {
    remoteDeletedMap.set(t.id, toMs(t.deletedAt));
  }

  const mergedMap = new Map<string, T>();
  for (const remote of remoteItems) {
    const pendingDelIso = pendingDeletes[remote.id];
    if (pendingDelIso && toMs(pendingDelIso) >= toMs(remote.updatedAt)) {
      continue;
    }
    mergedMap.set(remote.id, remote);
  }

  const toPush: T[] = [];
  for (const local of localItems) {
    const localMs = toMs(local.updatedAt);
    const pendingDelIso = pendingDeletes[local.id];
    if (pendingDelIso && toMs(pendingDelIso) >= localMs) {
      continue;
    }
    const remoteDelMs = remoteDeletedMap.get(local.id);
    if (remoteDelMs !== undefined && remoteDelMs >= localMs) {
      continue;
    }

    const existing = mergedMap.get(local.id);
    if (!existing || localMs > toMs(existing.updatedAt)) {
      mergedMap.set(local.id, local);
      toPush.push(local);
    }
  }

  const pendingDeleteIdsToFlush = Object.keys(pendingDeletes).filter((id) => !mergedMap.has(id));

  return {
    merged: Array.from(mergedMap.values()),
    toPush,
    pendingDeleteIdsToFlush,
  };
}

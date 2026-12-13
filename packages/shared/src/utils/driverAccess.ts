export interface OpenDriverStop {
  tripId: string;
  orderId: string;
  userId: string;
  driverId: string;
  tripStatus: string;
  stopStatus: string;
}

/**
 * True while this driver still has a pending stop for the user
 * on a planned or in-progress trip, ignoring orders that are being closed.
 */
export function userStillNeedsDriver(
  userId: string,
  driverId: string,
  stops: readonly OpenDriverStop[],
  closingOrderKeys: readonly string[] = [],
): boolean {
  const closed = new Set(closingOrderKeys);
  return stops.some((stop) => (
    stop.userId === userId
    && stop.driverId === driverId
    && (stop.tripStatus === 'PLANNED' || stop.tripStatus === 'IN_PROGRESS')
    && stop.stopStatus === 'PENDING'
    && !closed.has(`${stop.tripId}:${stop.orderId}`)
  ));
}

/** Add or remove one driver id without reordering the ids that stay. */
export function nextActiveDriverIds(current: readonly string[], driverId: string, keep: boolean): string[] {
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const id of current) {
    if (!id || seen.has(id)) continue;
    if (!keep && id === driverId) continue;
    seen.add(id);
    ids.push(id);
  }
  if (keep && driverId && !seen.has(driverId)) ids.push(driverId);
  return ids;
}

/**
 * "publishing" is set when a publish starts and replaced by "published" or
 * "failed" when it ends. If the server dies or restarts mid-publish, nothing
 * replaces it, and the product used to stay "publishing" for good: the
 * publish button stayed disabled and the Products menu offered no action
 * (#11).
 *
 * A "publishing" status older than this is treated as interrupted: the UI
 * offers "Retry" again and the server accepts a new publish. A normal publish
 * (create or update, images and inventory included) takes well under this.
 */
export const PUBLISH_STALE_AFTER_MS = 10 * 60 * 1000;

type PublishState = { publishStatus?: string | null; updatedAt?: Date | string | null };

/** A publish is really running now: "publishing" and recent. */
export function isPublishInProgress(p: PublishState, now: number = Date.now()): boolean {
  if (p.publishStatus !== "publishing") return false;
  const at = p.updatedAt ? new Date(p.updatedAt).getTime() : NaN;
  // No usable timestamp: don't block forever, treat as interrupted
  if (isNaN(at)) return false;
  return now - at < PUBLISH_STALE_AFTER_MS;
}

/** "publishing" that is too old to still be running: offer a retry. */
export function isPublishInterrupted(p: PublishState, now: number = Date.now()): boolean {
  return p.publishStatus === "publishing" && !isPublishInProgress(p, now);
}

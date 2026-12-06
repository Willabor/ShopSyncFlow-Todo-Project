/**
 * One fixed file that counts API requests per provider + model + Pacific day,
 * for EVERY run of the rewrite batch, whatever its output file. Before this,
 * the count lived in <out>.summary.json, so a second out file on the same day
 * started at 0 and could spend the daily budget twice.
 *
 *   - Keyed "provider/model" -> { "YYYY-MM-DD": requests }. No key material.
 *   - Updated BEFORE each request is sent (write to a temp file, then rename),
 *     so a killed run has still counted what it sent.
 *   - A lock file (<ledger>.lock, created exclusively) allows one run at a
 *     time. A second run refuses. A lock left by a killed run must be removed
 *     by hand after checking that no run is active; the message says so.
 *
 * In a throwaway container the ledger must be on a mounted host path,
 * otherwise it starts empty every run.
 */
import * as fs from "fs";

export type LedgerData = Record<string, Record<string, number>>;

export class LedgerLocked extends Error {}

export function openLedger(path: string, scope: string, day: string) {
  const lockPath = `${path}.lock`;
  let fd: number;
  try {
    fd = fs.openSync(lockPath, "wx");
  } catch (e: any) {
    if (e?.code !== "EEXIST") throw e;
    let holder = "";
    try { holder = fs.readFileSync(lockPath, "utf8").trim(); } catch { /* unreadable: say nothing */ }
    throw new LedgerLocked(
      `Another run holds the ledger lock ${lockPath}${holder ? ` (${holder})` : ""}. ` +
      `Only one run at a time may spend the budget. If no run is active (a killed run leaves the lock), delete ${lockPath} and start again.`,
    );
  }
  fs.writeSync(fd, `pid ${process.pid}, since ${new Date().toISOString()}\n`);
  fs.closeSync(fd);

  let data: LedgerData = {};
  try {
    if (fs.existsSync(path)) data = JSON.parse(fs.readFileSync(path, "utf8"));
  } catch (e: any) {
    fs.unlinkSync(lockPath);
    throw new Error(`Ledger ${path} is not valid JSON; not touching it (${e?.message ?? e})`);
  }
  const usedBefore = data[scope]?.[day] ?? 0;

  const save = () => {
    const tmp = `${path}.tmp-${process.pid}`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + "\n");
    fs.renameSync(tmp, path);
  };
  let released = false;

  return {
    usedBefore,
    /** count one request for scope/day; call BEFORE the request is sent */
    add() {
      data[scope] = data[scope] ?? {};
      data[scope][day] = (data[scope][day] ?? 0) + 1;
      save();
    },
    usedToday: () => data[scope]?.[day] ?? 0,
    byDay: () => ({ ...(data[scope] ?? {}) }),
    release() {
      if (released) return;
      released = true;
      try { fs.unlinkSync(lockPath); } catch { /* already gone */ }
    },
  };
}

/** The app keeps at least this many of the model's daily requests (Gemini --rpd). */
export const APP_RESERVE_PER_DAY = 50;

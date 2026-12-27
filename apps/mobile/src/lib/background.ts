import { AppState, InteractionManager } from "react-native";

import {
  enrichLinks,
  selectEnrichTargets,
  type EnrichOptions,
} from "./extract";
import {
  hasNewShares,
  inboxEntryToShareInput,
  readInbox,
  restoreSentMark,
  takeSentMark,
} from "./inbox";
import { noteItemDeleted, rememberFeed, syncVault } from "./sync";
import { changesStored, type AddResult, type ShareInput, type VaultItem } from "./store";

/**
 * Quiet work while the app is open. (What happens to a share while it is closed
 * is native: plugins/share-target.)
 *
 * Goals: fill missing previews + keep the outbox uploaded without the user
 * feeling network/CPU cost — no toast spam, no subtitle "fetching N…", no
 * hammering on every AppState flicker, no timers once there is nothing to wait
 * for.
 *
 * Priority per wake: new shares → light sync → enrich only never-fetched
 * links (newest first, hard-capped). Week-old "refresh" re-fetches are not
 * done automatically (those belong on Diagnostics / manual retry).
 *
 * When the user leaves, whatever is half done is finished and kept (a share
 * read, a link on its way up); nothing new is started.
 */

const WAKE_COOLDOWN_MS = 60_000;
/** Pending (never enriched) links per automatic wake. */
const BG_ENRICH_LIMIT = 5;
const BG_CONCURRENCY = 1;
/** User just saved a link — a bit more parallel, still capped. */
const USER_ENRICH_LIMIT = 8;
const USER_CONCURRENCY = 2;
/**
 * The server takes up to a minute to read, summarize and file a new save. While
 * one is waiting for that, look back this long after each round, then give up:
 * it comes with a later sync.
 */
const LOOK_BACK_MS = [8_000, 20_000, 45_000];
const BEING_FILED_MS = 10 * 60_000;
/** Batch store writes so the grid doesn't re-render + persist per URL. */
const PATCH_FLUSH_MS = 350;

export type BackgroundHandlers = {
  getItems: () => VaultItem[];
  add: (input: ShareInput) => AddResult | null;
  /** Returns items deleted here mid-upload; see reconcile. */
  applySync: (base: VaultItem[], synced: VaultItem[]) => VaultItem[];
  updateMany: (patches: Array<{ id: string; patch: Partial<VaultItem> }>) => void;
};

export type BackgroundReason = "wake" | "user" | "look-back";

let generation = 0;
let inFlight: Promise<void> | null = null;
let lastWakeAt = 0;
let queuedWake = false;
let looksBack = 0;
let lookBackTimer: ReturnType<typeof setTimeout> | null = null;

function stopLookingBack(): void {
  if (lookBackTimer) clearTimeout(lookBackTimer);
  lookBackTimer = null;
}

/** The app went out of sight: start nothing more. */
export function pauseBackgroundWork(): void {
  generation += 1;
  queuedWake = false;
  stopLookingBack();
}

function isBeingFiled(item: VaultItem): boolean {
  return (
    !!item.serverId &&
    !item.summary &&
    item.serverStatus !== "failed" &&
    Date.now() - Date.parse(item.lastSeenAt) < BEING_FILED_MS
  );
}

/** Come back for the summary and category of a save the server is working on. */
function lookBackLater(handlers: BackgroundHandlers): void {
  stopLookingBack();
  if (looksBack >= LOOK_BACK_MS.length || !handlers.getItems().some(isBeingFiled)) return;
  lookBackTimer = setTimeout(() => {
    lookBackTimer = null;
    void requestBackgroundWork("look-back", handlers);
  }, LOOK_BACK_MS[looksBack]);
  looksBack += 1;
}

function afterInteractions(): Promise<void> {
  return new Promise((resolve) => {
    InteractionManager.runAfterInteractions(() => resolve());
  });
}

function yieldToUi(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/**
 * Run one quiet background cycle. Concurrent calls coalesce; wake reasons
 * are cooldown-gated so flipping apps doesn't restart network work, unless
 * something was shared in between or is being filed on the server: that has to
 * be there when the user comes back.
 */
export function requestBackgroundWork(
  reason: BackgroundReason,
  handlers: BackgroundHandlers
): Promise<void> {
  const filing = handlers.getItems().some(isBeingFiled);
  if (reason === "wake") {
    const age = Date.now() - lastWakeAt;
    if (age < WAKE_COOLDOWN_MS && !filing && !hasNewShares()) {
      if (inFlight) return inFlight;
      return Promise.resolve();
    }
  }

  if (reason !== "look-back") looksBack = 0;
  if (inFlight) {
    if (reason === "wake") queuedWake = true;
    if (reason === "user") {
      // user-initiated work waits for the current cycle, then runs
      return inFlight.then(() => requestBackgroundWork("user", handlers));
    }
    return inFlight;
  }

  const gen = ++generation;
  const isCancelled = () =>
    gen !== generation || AppState.currentState !== "active";
  // a link saved by hand still goes up if the user leaves right after
  const mayStart = () => reason === "user" || !isCancelled();
  stopLookingBack();

  inFlight = (async () => {
    try {
      if (reason === "wake") lastWakeAt = Date.now();
      await afterInteractions();
      if (!mayStart()) return;

      // 1) New shares — silent (native toast already fired). Each leaves the
      // inbox only once its save is on disk.
      const inbox = await readInbox();
      if (inbox.entries.length > 0) {
        for (const entry of inbox.entries) {
          handlers.add(inboxEntryToShareInput(entry));
        }
        if (await changesStored()) inbox.done();
        await yieldToUi();
      }

      // 2) Light sync — uploads/deletes always; pull only if cooldown expired,
      // a share went straight to the server, or one is being filed there
      if (mayStart()) {
        const sent = takeSentMark();
        let settled = !sent;
        try {
          const base = handlers.getItems();
          const res = await syncVault(base, {
            forcePull: reason !== "wake" || sent || filing,
            hasLeft: isCancelled,
          });
          if ("skipped" in res) {
            settled = true;
          } else {
            if (res.next !== base) {
              const orphans = handlers.applySync(base, res.next);
              for (const item of orphans) await noteItemDeleted(item);
            }
            if (await changesStored()) {
              await rememberFeed(res.seen);
              settled ||= res.fresh;
            }
            await yieldToUi();
          }
        } finally {
          if (!settled) restoreSentMark();
        }
      }

      // 3) Enrich only gaps — never blast the whole vault on open
      if (!isCancelled()) {
        await enrichPending(handlers, {
          limit: reason === "user" ? USER_ENRICH_LIMIT : BG_ENRICH_LIMIT,
          concurrency: reason === "user" ? USER_CONCURRENCY : BG_CONCURRENCY,
          isCancelled,
        });
      }
      if (!isCancelled()) lookBackLater(handlers);
    } finally {
      inFlight = null;
      if (queuedWake && AppState.currentState === "active") {
        queuedWake = false;
        // still respects the cooldown, unless there are new shares
        void requestBackgroundWork("wake", handlers);
      }
    }
  })();

  return inFlight;
}

async function enrichPending(
  handlers: BackgroundHandlers,
  opts: { limit: number; concurrency: number; isCancelled: () => boolean }
): Promise<void> {
  const targets = selectEnrichTargets(handlers.getItems(), {
    mode: "pending",
    limit: opts.limit,
  });
  if (targets.length === 0) return;

  let pending: Array<{ id: string; patch: Partial<VaultItem> }> = [];
  let flushTimer: ReturnType<typeof setTimeout> | null = null;

  const flush = () => {
    if (flushTimer) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
    if (pending.length === 0) return;
    const batch = pending;
    pending = [];
    handlers.updateMany(batch);
  };

  const enqueue = (update: { id: string; patch: Partial<VaultItem> }) => {
    pending.push(update);
    if (!flushTimer) {
      flushTimer = setTimeout(flush, PATCH_FLUSH_MS);
    }
  };

  const enrichOpts: EnrichOptions = {
    concurrency: opts.concurrency,
    isCancelled: opts.isCancelled,
    quiet: true,
  };

  try {
    await enrichLinks(targets, enqueue, enrichOpts);
  } finally {
    flush();
  }
}

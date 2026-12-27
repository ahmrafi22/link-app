import { AppState, InteractionManager } from "react-native";

import {
  enrichLinks,
  selectEnrichTargets,
  type EnrichOptions,
} from "./extract";
import {
  drainInbox,
  hasNewShares,
  inboxEntryToShareInput,
  restoreSentMark,
  takeSentMark,
} from "./inbox";
import { noteItemDeleted, syncVault } from "./sync";
import type { AddResult, ShareInput, VaultItem } from "./store";

/**
 * Quiet background work for the mobile client.
 *
 * Goals: fill missing previews + keep the outbox uploaded without the user
 * feeling network/CPU cost — no toast spam, no subtitle "fetching N…", no
 * hammering on every AppState flicker, stop as soon as the app backgrounds.
 *
 * Priority per wake: inbox drain → light sync → enrich only never-fetched
 * links (newest first, hard-capped). Week-old "refresh" re-fetches are not
 * done automatically (those belong on Diagnostics / manual retry).
 */

const WAKE_COOLDOWN_MS = 60_000;
/** Pending (never enriched) links per automatic wake. */
const BG_ENRICH_LIMIT = 5;
const BG_CONCURRENCY = 1;
/** User just saved a link — a bit more parallel, still capped. */
const USER_ENRICH_LIMIT = 8;
const USER_CONCURRENCY = 2;
/** Batch store writes so the grid doesn't re-render + persist per URL. */
const PATCH_FLUSH_MS = 350;

export type BackgroundHandlers = {
  getItems: () => VaultItem[];
  add: (input: ShareInput) => AddResult | null;
  /** Returns items deleted here mid-upload; see reconcile. */
  applySync: (base: VaultItem[], synced: VaultItem[]) => VaultItem[];
  updateMany: (patches: Array<{ id: string; patch: Partial<VaultItem> }>) => void;
};

export type BackgroundReason = "wake" | "user";

let generation = 0;
let inFlight: Promise<void> | null = null;
let lastWakeAt = 0;
let queuedWake = false;

/** Cancel any in-flight enrich workers (app went to background). */
export function pauseBackgroundWork(): void {
  generation += 1;
  queuedWake = false;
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
 * something was shared in between: that has to be there when the user comes back.
 */
export function requestBackgroundWork(
  reason: BackgroundReason,
  handlers: BackgroundHandlers
): Promise<void> {
  if (reason === "wake") {
    const age = Date.now() - lastWakeAt;
    if (age < WAKE_COOLDOWN_MS && !hasNewShares()) {
      if (inFlight) return inFlight;
      return Promise.resolve();
    }
  }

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

  inFlight = (async () => {
    try {
      if (reason === "wake") lastWakeAt = Date.now();
      await afterInteractions();
      if (isCancelled()) return;

      // 1) Drain share-target inbox — silent (native toast already fired)
      const entries = await drainInbox();
      if (isCancelled()) return;
      if (entries.length > 0) {
        for (const entry of entries) {
          handlers.add(inboxEntryToShareInput(entry));
        }
        await yieldToUi();
      }

      // 2) Light sync — uploads/deletes always; pull only if cooldown expired
      // or a share went straight to the server
      if (!isCancelled()) {
        const sent = takeSentMark();
        let settled = !sent;
        try {
          const base = handlers.getItems();
          const res = await syncVault(base, {
            forcePull: reason === "user" || sent,
          });
          if ("skipped" in res) {
            settled = true;
          } else if (!isCancelled()) {
            const orphans = handlers.applySync(base, res.next);
            settled ||= res.fresh;
            for (const item of orphans) await noteItemDeleted(item);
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

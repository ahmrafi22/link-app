import { File, Paths } from "expo-file-system";
import { Platform } from "react-native";

/**
 * Bridge to the native silent share target (plugins/with-android-share-target.js).
 * ReceiverActivity appends one JSON line per share to files/linkvault/inbox.jsonl;
 * the app drains (reads + deletes) that file when it is opened or foregrounded,
 * so sharing never has to open the app.
 */
export type InboxEntry = {
  text: string;
  subject: string;
  title: string;
  receivedAt: number;
};

const shareFile = (name: string) => new File(Paths.document, "linkvault", name);
/** Left by the receiver when a share went straight to the server. */
const SENT = "sent";

/** Is there a share this app hasn't seen: in the inbox, or on the server only? */
export function hasNewShares(): boolean {
  if (Platform.OS !== "android") return false;
  try {
    return shareFile("inbox.jsonl").exists || shareFile(SENT).exists;
  } catch {
    return false;
  }
}

/** True if a share went straight to the server since the last call. */
export function takeSentMark(): boolean {
  if (Platform.OS !== "android") return false;
  try {
    const mark = shareFile(SENT);
    if (!mark.exists) return false;
    mark.delete();
    return true;
  } catch {
    return false;
  }
}

/** Put the mark back: the pull it asked for didn't work out. */
export function restoreSentMark(): void {
  try {
    shareFile(SENT).write("1");
  } catch {
    // the next regular pull brings the share in
  }
}

export async function drainInbox(): Promise<InboxEntry[]> {
  if (Platform.OS !== "android") return [];
  let file: File;
  try {
    file = shareFile("inbox.jsonl");
  } catch {
    return [];
  }
  if (!file.exists) return [];

  let raw = "";
  try {
    raw = await file.text();
  } catch {
    return [];
  }
  try {
    file.delete();
  } catch {
    // if the delete fails we would double-import next time; keep going anyway
  }

  const entries: InboxEntry[] = [];
  for (const line of raw.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const e = JSON.parse(trimmed) as Partial<InboxEntry>;
      entries.push({
        text: typeof e.text === "string" ? e.text : "",
        subject: typeof e.subject === "string" ? e.subject : "",
        title: typeof e.title === "string" ? e.title : "",
        receivedAt:
          typeof e.receivedAt === "number" && e.receivedAt > 0 && e.receivedAt <= Date.now()
            ? e.receivedAt
            : Date.now(),
      });
    } catch {
      // skip malformed lines
    }
  }
  return entries;
}

/** Flatten an entry into the ShareInput shape the vault parser understands. */
export function inboxEntryToShareInput(e: InboxEntry): {
  webUrl: string | null;
  text: string | null;
  title: string | null;
  sharedAt: string;
} {
  const blob = [e.title, e.subject, e.text]
    .map((s) => s.trim())
    .filter(Boolean)
    .join("\n");
  return {
    webUrl: null,
    text: blob || null,
    // keep the title for display; the URL is extracted from the text blob
    title: e.title.trim() || null,
    sharedAt: new Date(e.receivedAt).toISOString(),
  };
}

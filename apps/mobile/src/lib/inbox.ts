import { Directory, File, Paths } from "expo-file-system";
import { Platform } from "react-native";

/**
 * Bridge to the native silent share target (plugins/share-target/*.kt), which
 * writes one file per share to files/linkvault/inbox/. Its upload job takes
 * them from there when it can reach the server; the app takes whatever is left
 * when it is opened or foregrounded, so sharing never has to open the app.
 */
export type InboxEntry = {
  text: string;
  subject: string;
  title: string;
  receivedAt: number;
};

const shareFile = (name: string) => new File(Paths.document, "linkvault", name);
const OLD_INBOX = "inbox.jsonl";
/** Left by the upload job when a share is on the server and not here. */
const SENT = "sent";

function waitingFiles(): File[] {
  const files: File[] = [];
  try {
    const old = shareFile(OLD_INBOX);
    if (old.exists) files.push(old);
    const inbox = new Directory(Paths.document, "linkvault", "inbox");
    if (inbox.exists) {
      for (const entry of inbox.list()) {
        // anything else is a share still being written
        if (entry instanceof File && entry.name.endsWith(".json")) files.push(entry);
      }
    }
  } catch {
    // unreadable right now: next time
  }
  return files;
}

/** Is there a share this app hasn't seen: in the inbox, or on the server only? */
export function hasNewShares(): boolean {
  if (Platform.OS !== "android") return false;
  try {
    return shareFile(SENT).exists || waitingFiles().length > 0;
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

/** What the receiver wrote for one share, or null if it makes no sense. */
function parseEntry(raw: string): InboxEntry | null {
  try {
    const e = JSON.parse(raw) as Partial<InboxEntry>;
    return {
      text: typeof e.text === "string" ? e.text : "",
      subject: typeof e.subject === "string" ? e.subject : "",
      title: typeof e.title === "string" ? e.title : "",
      receivedAt:
        typeof e.receivedAt === "number" && e.receivedAt > 0 && e.receivedAt <= Date.now()
          ? e.receivedAt
          : Date.now(),
    };
  } catch {
    return null;
  }
}

/**
 * The shares waiting on this phone, oldest first. They stay on disk until
 * `done`, which is for the caller to call once the saves are stored: reading
 * them again after a crash does no harm, losing them does.
 */
export async function readInbox(): Promise<{ entries: InboxEntry[]; done: () => void }> {
  const read: File[] = [];
  const entries: InboxEntry[] = [];
  const done = () => {
    for (const file of read) {
      try {
        // the upload job may have been quicker
        if (file.exists) file.delete();
      } catch {
        // read again next time, and recognized as the same share
      }
    }
  };
  if (Platform.OS !== "android") return { entries, done };

  for (const file of waitingFiles()) {
    let raw: string;
    try {
      raw = await file.text();
    } catch {
      continue; // just uploaded: the sent mark says so
    }
    // up to v0.6.3 all shares were lines of one file
    const lines = file.name === OLD_INBOX ? raw.split("\n").filter((l) => l.trim()) : [raw];
    entries.push(...lines.map(parseEntry).filter((e) => e !== null));
    read.push(file);
  }
  entries.sort((a, b) => a.receivedAt - b.receivedAt);
  return { entries, done };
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

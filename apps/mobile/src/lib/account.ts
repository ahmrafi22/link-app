import { Directory, File, Paths } from "expo-file-system";

/**
 * Who is signed in on this phone. One small file, because two processes need
 * it: the app, and the share job (plugins/share-target/ShareJobs.kt), which
 * uploads with this token while the app is closed.
 *
 * Without an account the app only shows the welcome screen. Every account has a
 * library of its own on the phone. Which one is open is settled once, when the
 * app starts. Signing in or out writes the file and restarts the app
 * (lib/sign-in.ts), so nothing that is still running for one person can end up
 * with another.
 */
export type Person = {
  id: string;
  name: string | null;
  email: string | null;
  photo: string | null;
};
/** Without a token the server has forgotten this phone: it has to sign in again. */
export type Account = Person & { token: string | null };

const file = () => new File(Paths.document, "linkvault", "account.json");

function readAccount(): Account | null {
  try {
    if (!file().exists) return null;
    const a = JSON.parse(file().textSync()) as Partial<Account>;
    if (typeof a.id !== "string" || !/^[\w-]+$/.test(a.id)) return null;
    return {
      id: a.id,
      name: a.name ?? null,
      email: a.email ?? null,
      photo: a.photo ?? null,
      token: a.token || null,
    };
  } catch {
    return null; // on web there are no files
  }
}

const account = readAccount();

export const getAccount = (): Readonly<Account> | null => account;

/** Folder of the open library's saves. "vault" holds those from before accounts. */
export const libraryFolder = account ? `vault-${account.id}` : "vault";

/** Name of something stored about the open library, apart from everyone else's. */
export const own = (key: string): string => (account ? `${key}@${account.id}` : key);

/** Takes effect with the next start. Throws if the phone refuses to store it. */
export function keepAccount(next: Account): void {
  const dir = new Directory(Paths.document, "linkvault");
  if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
  file().write(JSON.stringify(next));
}

/** Takes effect with the next start. Their saves stay in their library. */
export function forgetAccount(): void {
  if (file().exists) file().delete();
}

/** The server doesn't know this token any more. The library stays open. */
export function dropToken(token: string): void {
  if (!account || account.token !== token) return;
  account.token = null;
  try {
    keepAccount(account);
  } catch {
    // asks the server once more on the next start, and gets the same answer
  }
}

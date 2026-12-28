import {
  GoogleSignin,
  isErrorWithCode,
  isSuccessResponse,
  statusCodes,
} from "@react-native-google-signin/google-signin";
import { reloadAppAsync } from "expo";
import Constants from "expo-constants";

import { forgetAccount, keepAccount } from "./account";
import { closeSession, getApiConfig, openSession } from "./api";
import { changesStored } from "./store";

/** The "web" client of the Firebase project: who Google's ID token is meant for. */
const WEB_CLIENT_ID: string | undefined = Constants.expoConfig?.extra?.google?.webClientId;

/** What Google's own error codes come down to for the user. */
function explain(error: unknown): string {
  const code = isErrorWithCode(error) ? error.code : null;
  if (code === statusCodes.PLAY_SERVICES_NOT_AVAILABLE) {
    return "Signing in needs Google Play services, which this phone doesn’t have.";
  }
  if (code === "7") return "No connection. Try again when you’re online.";
  // this build's SHA-1 isn't in the Firebase project
  if (code === "10") return "Google doesn’t know this version of the app yet (error 10).";
  return `Google sign-in didn’t work. Try again${code ? ` (error ${code})` : ""}.`;
}

/**
 * Sign in, and restart the app with that account's library. Resolves with what
 * to tell the user if that didn't happen; null means they changed their mind.
 */
export async function signInWithGoogle(): Promise<string | null> {
  let idToken: string | null;
  try {
    GoogleSignin.configure({ webClientId: WEB_CLIENT_ID });
    await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
    // forget the last choice, or Google won't ask which account
    await GoogleSignin.signOut();
    const answer = await GoogleSignin.signIn();
    if (!isSuccessResponse(answer)) return null;
    idToken = answer.data.idToken;
  } catch (error) {
    return explain(error);
  }
  if (!idToken) return "Google sign-in didn’t work. Try again.";

  const session = await openSession(idToken);
  if (!session.ok) {
    if (session.error === "sign_in_refused") return "This Google account can’t sign in.";
    return session.error === "network error" || session.error === "timed out"
      ? "Couldn’t reach Moonstash. Try again when you’re online."
      : "Signing in isn’t working right now. Try again later.";
  }
  try {
    await changesStored();
    keepAccount({ ...session.user, token: session.token });
  } catch {
    return "This phone couldn’t store your account. Is its storage full?";
  }
  await reloadAppAsync("signed in");
  return null;
}

/** Sign out, and restart the app without an account. */
export async function signOutOfGoogle(): Promise<void> {
  await changesStored();
  const config = getApiConfig();
  forgetAccount();
  // offline, the server keeps a token that nobody has any more
  if (config) await closeSession(config);
  try {
    GoogleSignin.configure({ webClientId: WEB_CLIENT_ID });
    await GoogleSignin.signOut();
  } catch {
    // only means that Google may suggest the same account next time
  }
  await reloadAppAsync("signed out");
}

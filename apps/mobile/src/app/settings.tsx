import Ionicons, { type IoniconsIconName } from "@react-native-vector-icons/ionicons";
import Constants from "expo-constants";
import { router } from "expo-router";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Image, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { IconButton } from "@/components/cards";
import { GoogleButton } from "@/components/google-button";
import { ActionSheet } from "@/components/sheet";
import { getAccount } from "@/lib/account";
import { getApiConfig } from "@/lib/api";
import { reconcile } from "@/lib/reconcile";
import { signOutOfGoogle } from "@/lib/sign-in";
import { changesStored, loadItems, saveItems, sortItems, type VaultItem } from "@/lib/store";
import { noteItemDeleted, rememberFeed, syncVault } from "@/lib/sync";
import { fonts, useTheme, type ThemeColors } from "@/lib/theme";

const saves = (n: number) => `${n} ${n === 1 ? "save" : "saves"}`;

export default function SettingsScreen() {
  const c = useTheme();
  const styles = useMemo(() => StyleSheet.create(createStyles(c)), [c]);

  // an account the server has forgotten this phone for has to sign in again
  const [signedIn, setSignedIn] = useState(() => getApiConfig() !== null);
  const [busy, setBusy] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const [counts, setCounts] = useState<{ total: number; waiting: number } | null>(null);

  const count = useCallback((items: VaultItem[]) => {
    setCounts({ total: items.length, waiting: items.filter((i) => !i.serverId).length });
  }, []);

  useEffect(() => {
    void loadItems().then(count);
  }, [count]);

  const flashResult = useCallback((text: string) => {
    setResult(text);
    setTimeout(() => setResult(null), 4000);
  }, []);

  const onSyncNow = useCallback(async () => {
    setBusy(true);
    try {
      const base = await loadItems();
      const res = await syncVault(base, { forcePull: true, wholeFeed: true });
      if ("skipped" in res) return;
      // the background sync may have changed the list while this one ran
      const { items, orphans } = reconcile(base, res.next, await loadItems());
      await saveItems(sortItems(items));
      for (const item of orphans) await noteItemDeleted(item);
      if (await changesStored()) await rememberFeed(res.seen);
      count(await loadItems());
      const parts: string[] = [];
      if (res.uploaded) parts.push(`↑${res.uploaded} uploaded`);
      if (res.pulled) parts.push(`↓${res.pulled} downloaded`);
      if (res.deleted) parts.push(`${res.deleted} deleted`);
      if (res.failed) parts.push("couldn't reach the server for everything, will retry");
      flashResult(parts.length > 0 ? parts.join(" · ") : "Everything already in sync");
    } finally {
      setSignedIn(getApiConfig() !== null);
      setBusy(false);
    }
  }, [count, flashResult]);

  const onSignOut = useCallback(async () => {
    setBusy(true);
    await signOutOfGoogle();
  }, []);

  const status: { icon: IoniconsIconName; title: string; body: string } | null =
    counts === null
      ? null
      : !signedIn
        ? {
            icon: "log-in-outline",
            title: "Sign in again",
            body: "This phone was signed out. Your saves are still here, and sync once you’re back in.",
          }
        : counts.waiting > 0
          ? {
              icon: "cloud-upload-outline",
              title: `${saves(counts.waiting)} waiting to upload`,
              body: "They upload by themselves the next time you’re online.",
            }
          : {
              icon: "cloud-done-outline",
              title: "All backed up",
              body: `${saves(counts.total)} on this phone and in your account.`,
            };

  return (
    <SafeAreaView style={styles.safe} edges={["top", "left", "right", "bottom"]}>
      <View style={styles.header}>
        <IconButton icon="chevron-back" label="Back" color={c.text} onPress={() => router.back()} />
        <Text style={styles.title}>Settings</Text>
      </View>

      <ScrollView style={styles.flex} contentContainerStyle={styles.body}>
        <Who styles={styles} />

        {status && (
          <View style={styles.status}>
            <Ionicons name={status.icon} size={26} color={c.accent} />
            <View style={styles.flex}>
              <Text style={styles.statusTitle}>{status.title}</Text>
              <Text style={styles.hint}>{status.body}</Text>
            </View>
          </View>
        )}

        {signedIn ? (
          <Pressable
            style={({ pressed }) => [styles.btn, styles.primaryBtn, (pressed || busy) && styles.faded]}
            onPress={() => void onSyncNow()}
            disabled={busy}
            accessibilityRole="button"
          >
            <Text style={styles.primaryBtnText}>{busy ? "Working…" : "Sync now"}</Text>
          </Pressable>
        ) : (
          <GoogleButton />
        )}

        {result && <Text style={styles.result}>{result}</Text>}

        <View style={styles.rows}>
          <Row
            icon="pulse-outline"
            label="Diagnostics"
            trailing="chevron-forward"
            onPress={() => router.push("/diagnostics")}
            styles={styles}
            c={c}
          />
          <Row
            icon="log-out-outline"
            label="Sign out"
            onPress={() => setLeaving(true)}
            styles={styles}
            c={c}
          />
        </View>

        <Text style={styles.footer}>
          Everything is saved on this phone first. Stars stay on this phone.{"\n"}
          Moonstash {Constants.expoConfig?.version ?? ""}
        </Text>
      </ScrollView>

      <ActionSheet
        title={leaving ? "Sign out" : null}
        note={
          counts?.waiting
            ? `${saves(counts.waiting)} not uploaded yet will wait on this phone until you sign in again.`
            : "Your saves stay in your account."
        }
        onClose={() => setLeaving(false)}
        actions={[
          { icon: "log-out-outline", label: "Sign out", destructive: true, onPress: () => void onSignOut() },
        ]}
      />
    </SafeAreaView>
  );
}

/** The signed-in person, as Google knows them. */
function Who({ styles }: { styles: ReturnType<typeof createStyles> }) {
  const person = getAccount();
  if (!person) return null;
  const name = person.name ?? person.email ?? "Signed in";
  return (
    <View style={styles.person}>
      {person.photo ? (
        <Image source={{ uri: person.photo }} style={styles.photo} />
      ) : (
        <View style={[styles.photo, styles.initial]}>
          <Text style={styles.initialText}>{name.slice(0, 1).toUpperCase()}</Text>
        </View>
      )}
      <View style={styles.flex}>
        <Text style={styles.statusTitle} numberOfLines={1}>
          {name}
        </Text>
        {person.email && person.email !== name && (
          <Text style={styles.hint} numberOfLines={1}>
            {person.email}
          </Text>
        )}
      </View>
    </View>
  );
}

function Row({
  icon,
  label,
  trailing,
  onPress,
  styles,
  c,
}: {
  icon: IoniconsIconName;
  label: string;
  trailing?: IoniconsIconName;
  onPress: () => void;
  styles: ReturnType<typeof createStyles>;
  c: ThemeColors;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      style={({ pressed }) => [styles.row, pressed && styles.faded]}
    >
      <Ionicons name={icon} size={20} color={c.dim} />
      <Text style={styles.rowLabel}>{label}</Text>
      {trailing && <Ionicons name={trailing} size={17} color={c.dim} />}
    </Pressable>
  );
}

function createStyles(c: ThemeColors) {
  return StyleSheet.create({
    flex: { flex: 1 },
    safe: { flex: 1, backgroundColor: c.bg },
    header: {
      paddingHorizontal: 10,
      paddingTop: 6,
      paddingBottom: 8,
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
    },
    title: {
      fontFamily: fonts.display,
      fontSize: 28,
      lineHeight: 36,
      letterSpacing: -0.8,
      color: c.text,
      flex: 1,
    },
    body: { paddingHorizontal: 20, paddingTop: 10, paddingBottom: 32, gap: 16 },
    person: { flexDirection: "row", alignItems: "center", gap: 14 },
    photo: { width: 56, height: 56, borderRadius: 28, backgroundColor: c.accentSoft },
    initial: { alignItems: "center", justifyContent: "center" },
    initialText: { fontFamily: fonts.heading, fontSize: 24, color: c.accent },
    status: { flexDirection: "row", alignItems: "center", gap: 16 },
    statusTitle: {
      fontFamily: fonts.heading,
      fontSize: 19,
      lineHeight: 25,
      letterSpacing: -0.3,
      color: c.text,
    },
    hint: { fontSize: 14, color: c.dim, lineHeight: 20 },
    rows: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.line },
    row: {
      flexDirection: "row",
      alignItems: "center",
      gap: 14,
      minHeight: 54,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: c.line,
    },
    rowLabel: { flex: 1, fontSize: 16, color: c.text },
    btn: {
      height: 48,
      borderRadius: 24,
      paddingHorizontal: 20,
      backgroundColor: c.surfaceAlt,
      alignItems: "center",
      justifyContent: "center",
    },
    primaryBtn: { backgroundColor: c.accentFill },
    primaryBtnText: { color: "#FFFFFF", fontWeight: "700", fontSize: 15 },
    faded: { opacity: 0.6 },
    result: { fontSize: 14, lineHeight: 20, color: c.text },
    footer: { fontSize: 13, lineHeight: 20, color: c.dim },
  });
}

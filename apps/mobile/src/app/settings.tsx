import Ionicons, { type IoniconsIconName } from "@react-native-vector-icons/ionicons";
import Constants from "expo-constants";
import { router } from "expo-router";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { IconButton } from "@/components/cards";
import { clearApiConfig, getApiConfig, saveApiConfig, testConnection } from "@/lib/api";
import { reconcile } from "@/lib/reconcile";
import { changesStored, loadItems, saveItems, sortItems } from "@/lib/store";
import { noteItemDeleted, rememberFeed, syncVault } from "@/lib/sync";
import { fonts, useTheme, type ThemeColors } from "@/lib/theme";

export default function SettingsScreen() {
  const c = useTheme();
  const styles = useMemo(() => StyleSheet.create(createStyles(c)), [c]);

  const [apiBase, setApiBase] = useState("");
  const [appSecret, setAppSecret] = useState("");
  const [hadConfig, setHadConfig] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [counts, setCounts] = useState<{ total: number; waiting: number } | null>(null);

  const refreshCounts = useCallback(async () => {
    const items = await loadItems();
    setCounts({ total: items.length, waiting: items.filter((i) => !i.serverId).length });
  }, []);

  useEffect(() => {
    void (async () => {
      await refreshCounts();
      const config = await getApiConfig();
      if (config) {
        setApiBase(config.apiBase);
        setAppSecret(config.appSecret);
        setHadConfig(true);
      } else {
        setHadConfig(false);
      }
    })();
  }, [refreshCounts]);

  const flashResult = useCallback((text: string) => {
    setResult(text);
    setTimeout(() => setResult(null), 4000);
  }, []);

  const onSave = useCallback(async () => {
    const base = apiBase.trim();
    const secret = appSecret.trim();
    if (!base || !secret) {
      flashResult("Both the URL and the secret are needed");
      return;
    }
    setBusy(true);
    try {
      await saveApiConfig({ apiBase: base, appSecret: secret });
      const health = await testConnection({ apiBase: base, appSecret: secret });
      if ("ok" in health && health.ok) {
        setHadConfig(true);
        setFormOpen(false);
        flashResult(
          `Saved — server reachable · db: ${health.supabase}${
            health.auth === "missing" ? " · ⚠ server has no APP_SECRET set" : ""
          }`
        );
      } else {
        const err = health as { ok: false; error: string };
        setHadConfig(true);
        flashResult(`Saved, but test failed: ${err.error}`);
      }
    } finally {
      setBusy(false);
    }
  }, [apiBase, appSecret, flashResult]);

  const onDisconnect = useCallback(async () => {
    await clearApiConfig();
    setApiBase("");
    setAppSecret("");
    setHadConfig(false);
    flashResult("Disconnected — items stay on this phone");
  }, [flashResult]);

  const onSyncNow = useCallback(async () => {
    setBusy(true);
    try {
      const base = await loadItems();
      const res = await syncVault(base, { forcePull: true, wholeFeed: true });
      if ("skipped" in res && res.skipped) {
        flashResult("No server configured yet");
        return;
      }
      if (!("next" in res)) return;
      // the background sync may have changed the list while this one ran
      const { items, orphans } = reconcile(base, res.next, await loadItems());
      await saveItems(sortItems(items));
      for (const item of orphans) await noteItemDeleted(item);
      if (await changesStored()) await rememberFeed(res.seen);
      await refreshCounts();
      const parts: string[] = [];
      if (res.uploaded) parts.push(`↑${res.uploaded} uploaded`);
      if (res.pulled) parts.push(`↓${res.pulled} downloaded`);
      if (res.deleted) parts.push(`${res.deleted} deleted`);
      if (res.failed) parts.push("couldn't reach the server for everything, will retry");
      flashResult(parts.length > 0 ? parts.join(" · ") : "Everything already in sync");
    } finally {
      setBusy(false);
    }
  }, [flashResult, refreshCounts]);

  const status: { icon: IoniconsIconName; title: string; body: string } | null =
    hadConfig === null || counts === null
      ? null
      : !hadConfig
        ? {
            icon: "phone-portrait-outline",
            title: "Only on this phone",
            body: "Connect your server to back up your saves and get summaries.",
          }
        : counts.waiting > 0
          ? {
              icon: "cloud-upload-outline",
              title: `${counts.waiting} ${counts.waiting === 1 ? "save" : "saves"} waiting to upload`,
              body: "They upload by themselves the next time the server answers.",
            }
          : {
              icon: "cloud-done-outline",
              title: "All backed up",
              body: `${counts.total} ${counts.total === 1 ? "save" : "saves"} on this phone and your server.`,
            };
  // once connected, the address and secret are out of the way until asked for
  const showForm = hadConfig === false || formOpen;

  return (
    <SafeAreaView style={styles.safe} edges={["top", "left", "right", "bottom"]}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <View style={styles.header}>
          <IconButton icon="chevron-back" label="Back" color={c.text} onPress={() => router.back()} />
          <Text style={styles.title}>Settings</Text>
        </View>

        <ScrollView
          style={styles.flex}
          contentContainerStyle={styles.body}
          keyboardShouldPersistTaps="handled"
        >
          {status && (
            <View style={styles.status}>
              <Ionicons name={status.icon} size={26} color={c.accent} />
              <View style={styles.flex}>
                <Text style={styles.statusTitle}>{status.title}</Text>
                <Text style={styles.hint}>{status.body}</Text>
              </View>
            </View>
          )}

          {hadConfig && (
            <Pressable
              style={({ pressed }) => [styles.btn, styles.primaryBtn, (pressed || busy) && styles.faded]}
              onPress={() => void onSyncNow()}
              disabled={busy}
              accessibilityRole="button"
            >
              <Text style={styles.primaryBtnText}>{busy ? "Working…" : "Sync now"}</Text>
            </Pressable>
          )}

          {result && <Text style={styles.result}>{result}</Text>}

          <View style={styles.rows}>
            {hadConfig && (
              <Row
                icon="cloud-outline"
                label="Server connection"
                trailing={formOpen ? "chevron-up" : "chevron-down"}
                onPress={() => setFormOpen((v) => !v)}
                styles={styles}
                c={c}
              />
            )}
            {showForm && (
              <View style={styles.form}>
                <Text style={styles.label}>Server address</Text>
                <TextInput
                  style={styles.input}
                  value={apiBase}
                  onChangeText={setApiBase}
                  placeholder="https://your-app.vercel.app"
                  placeholderTextColor={c.dim}
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType="url"
                />
                <Text style={styles.label}>Secret (APP_SECRET)</Text>
                <TextInput
                  style={[styles.input, styles.secret]}
                  value={appSecret}
                  onChangeText={setAppSecret}
                  placeholder="The secret from your server"
                  placeholderTextColor={c.dim}
                  autoCapitalize="none"
                  autoCorrect={false}
                  spellCheck={false}
                />
                <Text style={styles.hint}>Both are kept in this phone’s secure storage.</Text>
                <View style={styles.btnRow}>
                  <Pressable
                    style={({ pressed }) => [
                      styles.btn,
                      hadConfig ? null : styles.primaryBtn,
                      (pressed || busy) && styles.faded,
                    ]}
                    onPress={() => void onSave()}
                    disabled={busy}
                    accessibilityRole="button"
                  >
                    <Text style={hadConfig ? styles.btnText : styles.primaryBtnText}>
                      {busy ? "Checking…" : "Save and test"}
                    </Text>
                  </Pressable>
                  {hadConfig && (
                    <Pressable
                      style={({ pressed }) => [styles.btn, (pressed || busy) && styles.faded]}
                      onPress={() => void onDisconnect()}
                      disabled={busy}
                      accessibilityRole="button"
                    >
                      <Text style={styles.dangerBtnText}>Disconnect</Text>
                    </Pressable>
                  )}
                </View>
              </View>
            )}
            <Row
              icon="pulse-outline"
              label="Diagnostics"
              trailing="chevron-forward"
              onPress={() => router.push("/diagnostics")}
              styles={styles}
              c={c}
            />
          </View>

          <Text style={styles.footer}>
            Everything is saved on this phone first. Stars stay on this phone.{"\n"}
            Link Vault {Constants.expoConfig?.version ?? ""}
          </Text>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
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
  trailing: IoniconsIconName;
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
      <Ionicons name={trailing} size={17} color={c.dim} />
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
    form: {
      paddingVertical: 14,
      gap: 8,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: c.line,
    },
    label: { fontSize: 14, fontWeight: "600", color: c.text, marginTop: 4 },
    input: {
      backgroundColor: c.surfaceAlt,
      borderRadius: 14,
      paddingHorizontal: 14,
      paddingVertical: 12,
      fontSize: 15,
      color: c.text,
    },
    secret: { fontSize: 13 },
    btnRow: { flexDirection: "row", flexWrap: "wrap", gap: 10, marginTop: 6 },
    btn: {
      height: 48,
      borderRadius: 24,
      paddingHorizontal: 20,
      backgroundColor: c.surfaceAlt,
      alignItems: "center",
      justifyContent: "center",
    },
    btnText: { color: c.text, fontWeight: "600", fontSize: 15 },
    primaryBtn: { backgroundColor: c.accentFill },
    primaryBtnText: { color: "#FFFFFF", fontWeight: "700", fontSize: 15 },
    dangerBtnText: { color: c.danger, fontWeight: "600", fontSize: 15 },
    faded: { opacity: 0.6 },
    result: { fontSize: 14, lineHeight: 20, color: c.text },
    footer: { fontSize: 13, lineHeight: 20, color: c.dim },
  });
}

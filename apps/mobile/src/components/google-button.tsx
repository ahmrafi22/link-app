import { useState } from "react";
import { ActivityIndicator, Image, Pressable, StyleSheet, Text, View, useColorScheme } from "react-native";

import { signInWithGoogle } from "@/lib/sign-in";
import { useTheme } from "@/lib/theme";

const G = require("@/assets/images/google.png");

/**
 * The one way to sign in. Colors, logo and wording are Google's to decide
 * (developers.google.com/identity/branding-guidelines), so none come from the
 * theme. When it works, the app restarts; when it doesn't, it says why.
 */
export function GoogleButton() {
  const c = useTheme();
  const look = useColorScheme() === "dark" ? dark : light;
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const onPress = async () => {
    setBusy(true);
    setProblem(null);
    setProblem(await signInWithGoogle());
    setBusy(false);
  };

  return (
    <View style={styles.wrap}>
      <Pressable
        onPress={() => void onPress()}
        disabled={busy}
        accessibilityRole="button"
        accessibilityState={{ busy }}
        style={({ pressed }) => [styles.button, look.button, pressed && styles.pressed]}
      >
        {busy ? (
          <ActivityIndicator size="small" color={look.label.color} />
        ) : (
          <Image source={G} style={styles.logo} />
        )}
        <Text style={[styles.label, look.label]}>
          {busy ? "Signing in…" : "Continue with Google"}
        </Text>
      </Pressable>
      {problem && (
        <Text style={[styles.problem, { color: c.danger }]} accessibilityRole="alert">
          {problem}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 12 },
  button: {
    height: 54,
    borderRadius: 27,
    borderWidth: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 12,
  },
  pressed: { opacity: 0.7 },
  logo: { width: 20, height: 20 },
  label: { fontSize: 16, fontWeight: "600" },
  problem: { fontSize: 14, lineHeight: 20, textAlign: "center" },
});

const light = StyleSheet.create({
  button: { backgroundColor: "#FFFFFF", borderColor: "#747775" },
  label: { color: "#1F1F1F" },
});

const dark = StyleSheet.create({
  button: { backgroundColor: "#131314", borderColor: "#8E918F" },
  label: { color: "#E3E3E3" },
});

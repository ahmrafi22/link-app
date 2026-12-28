import { BricolageGrotesque_600SemiBold } from "@expo-google-fonts/bricolage-grotesque/600SemiBold";
import { BricolageGrotesque_800ExtraBold } from "@expo-google-fonts/bricolage-grotesque/800ExtraBold";
import { useFonts } from "expo-font";
import { Stack, ThemeProvider } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { StyleSheet, Text, View, useColorScheme } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";

import { getAccount } from "@/lib/account";
import { theme } from "@/lib/theme";

// Settled when the app starts: signing in or out restarts it (lib/account.ts)
const signedIn = getAccount() !== null;

// Do NOT call SplashScreen.preventAutoHideAsync() here: expo-router hides the
// splash itself once the root navigation is ready, but an explicit prevent
// without a matching hideAsync() keeps the splash up forever.

export default function RootLayout() {
  const colorScheme = useColorScheme();
  const c = colorScheme === "dark" ? theme.dark : theme.light;
  // Phones have these embedded by the expo-font plugin; this covers web and dev
  // clients built before it. Never gate rendering on it — a failed font load
  // must fall back to the system face, not to a blank app.
  useFonts({ BricolageGrotesque_600SemiBold, BricolageGrotesque_800ExtraBold });
  return (
    <ThemeProvider
      value={{
        dark: colorScheme === "dark",
        colors: {
          primary: c.accent,
          background: c.bg,
          card: c.surface,
          text: c.text,
          border: c.border,
          notification: c.accent,
        },
        fonts: {
          regular: { fontFamily: "System", fontWeight: "400" },
          medium: { fontFamily: "System", fontWeight: "500" },
          bold: { fontFamily: "System", fontWeight: "700" },
          heavy: { fontFamily: "System", fontWeight: "900" },
        },
      }}
    >
      <GestureHandlerRootView style={styles.root}>
        <StatusBar style={colorScheme === "dark" ? "light" : "dark"} />
        <Stack
          screenOptions={{
            headerShown: false,
            contentStyle: { backgroundColor: c.bg },
            // smooth curved screen transitions instead of hard cuts
            animation: "fade_from_bottom",
            animationDuration: 260,
          }}
        >
          {/* every screen goes in here: one that isn't listed opens without an account */}
          <Stack.Protected guard={signedIn}>
            <Stack.Screen name="index" />
            <Stack.Screen name="folder/[name]" />
            <Stack.Screen name="item/[id]" />
            <Stack.Screen name="settings" />
            <Stack.Screen name="diagnostics" />
          </Stack.Protected>
          <Stack.Protected guard={!signedIn}>
            <Stack.Screen name="welcome" />
          </Stack.Protected>
        </Stack>
      </GestureHandlerRootView>
    </ThemeProvider>
  );
}

// Rendered instead of the app when any screen throws, so a crash is visible
// as text rather than a frozen splash screen.
export function ErrorBoundary({ error }: { error: Error }) {
  return (
    <View style={styles.container}>
      <Text style={styles.title}>Something went wrong</Text>
      <Text style={styles.message}>{error.message}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: theme.light.bg },
  container: {
    flex: 1,
    backgroundColor: theme.light.bg,
    alignItems: "center",
    justifyContent: "center",
    padding: 24,
    gap: 12,
  },
  title: { fontSize: 18, fontWeight: "700", color: theme.light.text },
  message: { fontSize: 13, color: theme.light.dim, textAlign: "center" },
});

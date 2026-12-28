import { useEffect, useMemo, useState } from "react";
import { Image, ScrollView, StyleSheet, Text, View, useColorScheme } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { GoogleButton } from "@/components/google-button";
import { loadItems } from "@/lib/store";
import { fonts, useTheme, type ThemeColors } from "@/lib/theme";

const LOGO = require("@/assets/images/logo.png");
const AMBIENT = {
  light: require("@/assets/images/ambient-light.png"),
  dark: require("@/assets/images/ambient-dark.png"),
};

/** The only screen without an account. Signing in restarts the app, past it. */
export default function WelcomeScreen() {
  const c = useTheme();
  const styles = useMemo(() => createStyles(c), [c]);
  const scheme = useColorScheme() === "dark" ? "dark" : "light";
  // saves from before there were accounts
  const [here, setHere] = useState(0);
  useEffect(() => {
    void loadItems().then((items) => setHere(items.length));
  }, []);

  return (
    <SafeAreaView style={styles.safe}>
      <Image source={AMBIENT[scheme]} style={styles.ambient} resizeMode="stretch" />
      <ScrollView contentContainerStyle={styles.page} showsVerticalScrollIndicator={false}>
        <View style={styles.intro}>
          <Image source={LOGO} style={styles.logo} />
          <Text style={styles.title} accessibilityRole="header">
            Moonstash
          </Text>
          <Text style={styles.body}>
            Save links from any app. Each one gets a summary and a place in a library that’s only
            yours.
          </Text>
        </View>
        <GoogleButton />
        <Text style={styles.note}>
          {here > 0
            ? `The ${here === 1 ? "save" : `${here} saves`} on this phone will move into your account.`
            : "Sign in to start your library."}
        </Text>
      </ScrollView>
    </SafeAreaView>
  );
}

function createStyles(c: ThemeColors) {
  return StyleSheet.create({
    safe: { flex: 1, backgroundColor: c.bg },
    ambient: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0, width: "100%", height: "100%" },
    page: {
      flexGrow: 1,
      width: "100%",
      maxWidth: 480,
      alignSelf: "center",
      paddingHorizontal: 28,
      paddingTop: 40,
      paddingBottom: 28,
    },
    intro: { flexGrow: 1, justifyContent: "center", paddingBottom: 40 },
    logo: { width: 96, height: 96, borderRadius: 26, marginBottom: 28 },
    title: {
      fontFamily: fonts.display,
      fontSize: 46,
      lineHeight: 54,
      letterSpacing: -1.6,
      color: c.text,
      marginBottom: 12,
    },
    body: { fontSize: 18, lineHeight: 27, color: c.dim },
    note: { marginTop: 16, fontSize: 14, lineHeight: 20, color: c.dim, textAlign: "center" },
  });
}

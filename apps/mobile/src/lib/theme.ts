import type { IoniconsIconName } from "@react-native-vector-icons/ionicons";
import { useColorScheme } from "react-native";

export type ThemeColors = {
  bg: string;
  surface: string;
  surfaceAlt: string;
  border: string;
  /** Divider between rows; stronger than border, which only edges surfaces. */
  line: string;
  text: string;
  dim: string;
  accent: string;
  accentSoft: string;
  /** Accent as a button fill: always dark enough for white text. */
  accentFill: string;
  danger: string;
  /** Face of a save that has no picture. One neutral for every platform. */
  cover: string;
  /** Inside of a folder, behind its photos. */
  folderBack: string;
  /** Frosted pane tint: enough to carry text over any photo blurred behind it. */
  glass: string;
  /** Lighter glass for controls that sit on the plain background. */
  glassSoft: string;
  /** Raised part of a glass control: the chosen segment. */
  glassRaised: string;
  /** Lit edge of a glass pane. */
  glassEdge: string;
};

export const theme: { light: ThemeColors; dark: ThemeColors } = {
  light: {
    bg: "#F3F1EC",
    surface: "#FFFFFF",
    surfaceAlt: "#EAE7E0",
    border: "rgba(0,0,0,0.07)",
    line: "rgba(0,0,0,0.16)",
    text: "#1A1A1E",
    dim: "#62626C",
    accent: "#5048DC",
    accentSoft: "rgba(91,84,232,0.12)",
    accentFill: "#5048DC",
    danger: "#D64545",
    cover: "#E1DFEB",
    folderBack: "#CFCCDF",
    glass: "rgba(250,249,255,0.76)",
    glassSoft: "rgba(255,255,255,0.55)",
    glassRaised: "#FFFFFF",
    glassEdge: "rgba(255,255,255,0.95)",
  },
  dark: {
    bg: "#0A0A0C",
    surface: "#17171B",
    surfaceAlt: "#232329",
    border: "rgba(255,255,255,0.06)",
    line: "rgba(255,255,255,0.16)",
    text: "#F5F5F7",
    dim: "#94949C",
    accent: "#9A8DFF",
    accentSoft: "rgba(124,108,247,0.16)",
    accentFill: "#6153E6",
    danger: "#FF5A5A",
    cover: "#23222E",
    folderBack: "#2C2A3B",
    glass: "rgba(28,27,38,0.68)",
    glassSoft: "rgba(255,255,255,0.08)",
    glassRaised: "rgba(255,255,255,0.16)",
    glassEdge: "rgba(255,255,255,0.20)",
  },
};

export function useTheme(): ThemeColors {
  const scheme = useColorScheme();
  return scheme === "dark" ? theme.dark : theme.light;
}

/**
 * Display type. The family names equal the font file names, so the copy that
 * the expo-font plugin embeds at build time and the one useFonts loads at
 * runtime (web, dev) resolve to the same thing. Never pair these with a
 * fontWeight: Android would synthesize a second bold on top.
 */
export const fonts = {
  display: "BricolageGrotesque_800ExtraBold",
  heading: "BricolageGrotesque_600SemiBold",
} as const;

/** Gold used for a starred save, on photos and on plain backgrounds alike. */
export const STAR = "#F5B83D";

/**
 * Cover color + mark per platform. Every color carries white text at 4.5:1
 * or better, because saves without a picture get their title set on it.
 */
const PLATFORM_TILE: Record<string, { bg: string; icon: IoniconsIconName; label: string }> = {
  x: { bg: "#2B2B33", icon: "logo-x", label: "X" },
  twitter: { bg: "#2B2B33", icon: "logo-x", label: "X" },
  youtube: { bg: "#BC2F2A", icon: "logo-youtube", label: "YouTube" },
  instagram: { bg: "#B0306A", icon: "logo-instagram", label: "Instagram" },
  facebook: { bg: "#2F5FA8", icon: "logo-facebook", label: "Facebook" },
  reddit: { bg: "#B8451B", icon: "logo-reddit", label: "Reddit" },
  tiktok: { bg: "#1D6A6A", icon: "logo-tiktok", label: "TikTok" },
  threads: { bg: "#4A4A55", icon: "logo-threads", label: "Threads" },
  pinterest: { bg: "#A02C3C", icon: "logo-pinterest", label: "Pinterest" },
  linkedin: { bg: "#1F5F96", icon: "logo-linkedin", label: "LinkedIn" },
  github: { bg: "#3A3F58", icon: "logo-github", label: "GitHub" },
  link: { bg: "#4C44C9", icon: "globe-outline", label: "Website" },
  note: { bg: "#7C5A17", icon: "document-text", label: "Note" },
};

export function platformTile(platform: string | null, kind: "link" | "text") {
  if (kind === "text") return PLATFORM_TILE.note;
  return PLATFORM_TILE[platform ?? ""] ?? PLATFORM_TILE.link;
}

/** True for platforms with their own cover color, false for ordinary sites. */
export function isKnownPlatform(platform: string | null): boolean {
  return !!platform && platform !== "link" && platform !== "note" && platform in PLATFORM_TILE;
}

const SHELF_COLORS = [
  "#4A44C9",
  "#1F6B4F",
  "#A33A24",
  "#12657A",
  "#7A2E78",
  "#8A5A12",
  "#24508F",
  "#9B2D4A",
  "#56661C",
  "#4A4F68",
];

/**
 * A color per category name. The name picks the color, so a category keeps it;
 * a clash moves on to the next free one, so neighbours never look the same
 * until there are more categories than colors.
 */
export function categoryColors(names: string[]): Map<string, string> {
  const out = new Map<string, string>();
  const taken = new Set<number>();
  for (const name of [...new Set(names)].sort()) {
    let h = 0;
    for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
    let slot = h % SHELF_COLORS.length;
    if (taken.size >= SHELF_COLORS.length) taken.clear();
    while (taken.has(slot)) slot = (slot + 1) % SHELF_COLORS.length;
    taken.add(slot);
    out.set(name, SHELF_COLORS[slot]);
  }
  return out;
}

/** Color of every folder that isn't a category. */
export function shelfColor(key: string): string {
  if (key === "starred") return "#8C6110";
  if (key === "cat:_none") return "#4A4A55";
  return platformTile(key, key === "note" ? "text" : "link").bg;
}

/** The same color, deeper: the inside of a pocket, behind its photos. */
export function deepen(hex: string, amount = 0.38): string {
  const n = parseInt(hex.slice(1), 16);
  const f = (v: number) => Math.round(v * (1 - amount));
  return `rgb(${f((n >> 16) & 255)},${f((n >> 8) & 255)},${f(n & 255)})`;
}

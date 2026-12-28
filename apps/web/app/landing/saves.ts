import type { IconName } from "./icons";

/** The made-up library the demos on this page are filled with. */
export type Save = { cover: string; title: string; from: IconName; source: string; when: string };

const save = (cover: string, title: string, from: IconName, source: string, when: string): Save => ({
  cover: `/covers/${cover}.svg`,
  title,
  from,
  source,
  when,
});

export const SAVES = {
  ramen: save("ramen", "Crispy miso ramen in 20 minutes", "youtube", "YouTube", "2h ago"),
  plants: save("plants", "Small balcony, big garden", "instagram", "Instagram", "yesterday"),
  pasta: save("pasta", "One-pan lemon spaghetti", "tiktok", "TikTok", "just now"),
  coast: save("coast", "12 days on the coast path", "reddit", "Reddit", "2d ago"),
  type: save("type", "How type scales actually work", "x", "X", "3d ago"),
  desk: save("desk", "Walnut desk, warm light", "pinterest", "Pinterest", "4d ago"),
  code: save("code", "Tiny charts, 3 kB, no setup", "github", "GitHub", "5d ago"),
  lighthouse: save("lighthouse", "A short history of lighthouses", "website", "Website", "1w ago"),
  camera: save("camera", "Film cameras worth buying used", "threads", "Threads", "1w ago"),
  bread: save("bread", "Sourdough starter, day by day", "facebook", "Facebook", "2w ago"),
  cabin: save("cabin", "A-frame cabins you can rent", "instagram", "Instagram", "3w ago"),
  watch: save("watch", "Cutting onboarding to 5 minutes", "linkedin", "LinkedIn", "4w ago"),
} as const;

const { ramen, plants, pasta, coast, type, desk, code, lighthouse, camera, bread, cabin, watch } = SAVES;

/** Newest first, as in the app. */
export type Folder = { name: string; count: number; icon?: IconName; saves: Save[] };

export const CATEGORIES: Folder[] = [
  { name: "Cooking", count: 24, saves: [ramen, bread] },
  { name: "Design", count: 12, saves: [type, desk, camera] },
  { name: "Home", count: 17, saves: [plants, desk] },
  { name: "Reading", count: 19, saves: [lighthouse] },
  { name: "Tech", count: 22, saves: [code, watch] },
  { name: "Travel", count: 31, saves: [coast, cabin, lighthouse] },
];

export const PLATFORMS: Folder[] = [
  { name: "GitHub", count: 14, icon: "github", saves: [code] },
  { name: "Instagram", count: 38, icon: "instagram", saves: [plants, cabin, bread] },
  { name: "TikTok", count: 21, icon: "tiktok", saves: [pasta, ramen] },
  { name: "YouTube", count: 29, icon: "youtube", saves: [ramen, camera, coast] },
];

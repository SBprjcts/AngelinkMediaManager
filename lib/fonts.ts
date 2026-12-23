// Fonts for text on videos, grouped the way Instagram and TikTok show them.
// Instagram's and TikTok's own font files belong to those companies, so their styles use
// close free lookalikes under the same names. TikTok Sans is the real (open-source) font.
export type FontDef = {
  key: string;
  label: string;
  family: string; // CSS font-family
  weight: number;
  glow?: boolean; // neon styles
  upper?: boolean;
};

export const FONT_GROUPS: { group: string; fonts: FontDef[] }[] = [
  {
    group: "TikTok",
    fonts: [
      { key: "tt-classic", label: "Classic", family: "Montserrat", weight: 700 },
      { key: "tt-typewriter", label: "Typewriter", family: "Source Code Pro", weight: 700 },
      { key: "tt-handwriting", label: "Handwriting", family: "Yesteryear", weight: 400 },
      { key: "tt-neon", label: "Neon", family: "Abel", weight: 400, glow: true, upper: true },
      { key: "tt-serif", label: "Serif", family: "Georgia, 'Times New Roman', serif", weight: 700 },
      { key: "tt-captions", label: "Captions (TikTok Sans)", family: "TikTok Sans", weight: 700 },
    ],
  },
  {
    group: "Instagram",
    fonts: [
      { key: "ig-classic", label: "Classic", family: "Poppins", weight: 600 },
      { key: "ig-modern", label: "Modern", family: "Oswald", weight: 500, upper: true },
      { key: "ig-neon", label: "Neon", family: "Pacifico", weight: 400, glow: true },
      { key: "ig-typewriter", label: "Typewriter", family: "Courier Prime", weight: 700 },
      { key: "ig-strong", label: "Strong", family: "Anton", weight: 400, upper: true },
      { key: "ig-handwriting", label: "Handwriting", family: "Caveat", weight: 700 },
    ],
  },
  {
    group: "Angelink",
    fonts: [
      { key: "al-quicksand", label: "Angelink Sans", family: "Quicksand Variable", weight: 700 },
      { key: "al-baloo", label: "Angelink Display", family: "Baloo 2", weight: 800 },
      { key: "al-bubbles", label: "Y2K Bubbles", family: "Rubik Bubbles", weight: 400 },
      { key: "al-chewy", label: "Y2K Chewy", family: "Chewy", weight: 400 },
      { key: "al-retro", label: "Retro Lines", family: "Monoton", weight: 400 },
      { key: "al-script", label: "Pretty Script", family: "Great Vibes", weight: 400 },
      { key: "al-editorial", label: "Editorial", family: "Playfair Display", weight: 700 },
    ],
  },
];

export const ALL_FONTS = FONT_GROUPS.flatMap((g) => g.fonts.map((f) => ({ ...f, group: g.group })));
export const FONT_KEYS = ALL_FONTS.map((f) => f.key);
export const DEFAULT_FONT = "tt-classic";
export const fontByKey = (k: string) => ALL_FONTS.find((f) => f.key === k) || ALL_FONTS[0];
export const cssFamily = (f: FontDef) => (f.family.includes(",") ? f.family : `"${f.family}"`);

// For the AI: one line per font.
export const fontListForAI = () =>
  FONT_GROUPS.map((g) => `${g.group}: ${g.fonts.map((f) => `${f.key} (${f.label})`).join(", ")}`).join("\n");

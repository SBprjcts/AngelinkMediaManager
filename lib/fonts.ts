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
  look?: string; // how it looks, so the AI can match fonts it sees in videos
};

export const FONT_GROUPS: { group: string; fonts: FontDef[] }[] = [
  {
    group: "TikTok",
    fonts: [
      { key: "tt-classic", label: "Classic", family: "Montserrat", weight: 700, look: "TikTok's default 'Classic': bold, clean geometric sans (Proxima Nova look), often white with a coloured rounded box behind" },
      { key: "tt-typewriter", label: "Typewriter", family: "Source Code Pro", weight: 700, look: "TikTok 'Typewriter': monospaced, typewriter look" },
      { key: "tt-handwriting", label: "Handwriting", family: "Yesteryear", weight: 400, look: "TikTok 'Handwriting': flowing connected cursive" },
      { key: "tt-neon", label: "Neon", family: "Abel", weight: 400, glow: true, upper: true, look: "TikTok 'Neon': thin capitals with a coloured glow" },
      { key: "tt-serif", label: "Serif", family: "Georgia, 'Times New Roman', serif", weight: 700, look: "TikTok 'Serif': bold serif (Times-like)" },
      { key: "tt-captions", label: "Captions (TikTok Sans)", family: "TikTok Sans", weight: 700, look: "TikTok Sans: TikTok's own rounded sans used for auto-captions" },
    ],
  },
  {
    group: "Instagram",
    fonts: [
      { key: "ig-classic", label: "Classic", family: "Poppins", weight: 600, look: "Instagram 'Classic': medium-weight modern sans (Helvetica/Poppins look)" },
      { key: "ig-modern", label: "Modern", family: "Oswald", weight: 500, upper: true, look: "Instagram 'Modern': tall condensed sans in capitals with wide spacing" },
      { key: "ig-neon", label: "Neon", family: "Pacifico", weight: 400, glow: true, look: "Instagram 'Neon': glowing brush script" },
      { key: "ig-typewriter", label: "Typewriter", family: "Courier Prime", weight: 700, look: "Instagram 'Typewriter': bold monospace (Courier look)" },
      { key: "ig-strong", label: "Strong", family: "Anton", weight: 400, upper: true, look: "Instagram 'Strong': very heavy condensed capitals (Impact/Anton look), often italic-feeling" },
      { key: "ig-handwriting", label: "Handwriting", family: "Caveat", weight: 700, look: "Instagram 'Handwriting'/'Literature' casual handwriting (marker pen look)" },
    ],
  },
  {
    group: "Angelink",
    fonts: [
      { key: "al-quicksand", label: "Angelink Sans", family: "Quicksand Variable", weight: 700, look: "rounded friendly sans (Angelink website font)" },
      { key: "al-baloo", label: "Angelink Display", family: "Baloo 2", weight: 800, look: "chunky rounded display sans, bubbly but readable" },
      { key: "al-bubbles", label: "Y2K Bubbles", family: "Rubik Bubbles", weight: 400, look: "puffy bubble letters, Y2K" },
      { key: "al-chewy", label: "Y2K Chewy", family: "Chewy", weight: 400, look: "soft chewy cartoon letters, Y2K" },
      { key: "al-retro", label: "Retro Lines", family: "Monoton", weight: 400, look: "thin multi-line retro neon outline capitals" },
      { key: "al-script", label: "Pretty Script", family: "Great Vibes", weight: 400, look: "elegant thin calligraphy script" },
      { key: "al-editorial", label: "Editorial", family: "Playfair Display", weight: 700, look: "high-contrast fashion-magazine serif (Vogue look)" },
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
  FONT_GROUPS.map((g) => `${g.group}:\n${g.fonts.map((f) => `  ${f.key} — ${f.look || f.label}${f.glow ? " (glow)" : ""}${f.upper ? " (all caps)" : ""}`).join("\n")}`).join("\n");

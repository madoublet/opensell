import type { Brand } from "./schema.ts";

/**
 * A theme is a set of design tokens. Sections only use token utilities (bg-bg, text-fg,
 * bg-primary, rounded-card, font-display…), so switching theme or brand colours restyles the
 * whole site without touching pages.
 */
export interface Theme {
  id: string;
  name: string;
  description: string;
  /** "dark" for themes with dark pages: form controls render dark and logos sit on a light chip. */
  scheme?: "light" | "dark";
  fonts: { body: string; display: string; google: string | null }; // google: a Google Fonts css2 URL
  tokens: {
    bg: string;
    fg: string;
    muted: string; // quiet backgrounds (incentive rows, image placeholders)
    mutedFg: string; // secondary text
    border: string;
    primary: string; // buttons, highlights
    primaryFg: string;
    accent: string; // small touches: eyebrows, stars, badges
    dark: string; // dark sections' background
    darkFg: string;
    radiusCard: string;
    radiusButton: string;
    headingWeight: string;
    headingTracking: string;
    headingCase: "none" | "uppercase";
    headingLeading: string;
  };
}

export const THEMES: Theme[] = [
  {
    id: "minimal",
    name: "Minimal",
    description: "Clean white pages, black buttons, Inter. Lets products do the talking.",
    fonts: { body: '"Inter", ui-sans-serif, system-ui, sans-serif', display: '"Inter", ui-sans-serif, system-ui, sans-serif', google: "https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap" },
    tokens: {
      bg: "#ffffff",
      fg: "#111827",
      muted: "#f3f4f6",
      mutedFg: "#6b7280",
      border: "#e5e7eb",
      primary: "#111827",
      primaryFg: "#ffffff",
      accent: "#4f46e5",
      dark: "#111827",
      darkFg: "#ffffff",
      radiusCard: "0.5rem",
      radiusButton: "0.375rem",
      headingWeight: "700",
      headingTracking: "-0.025em",
      headingCase: "none",
      headingLeading: "1.1",
    },
  },
  {
    id: "bold",
    name: "Bold",
    description: "Streetwear energy: tall condensed uppercase headlines, off-white and black with electric volt buttons, hard square edges. Made for drops.",
    fonts: {
      body: '"Space Grotesk", ui-sans-serif, system-ui, sans-serif',
      display: '"Anton", "Impact", ui-sans-serif, sans-serif',
      google: "https://fonts.googleapis.com/css2?family=Anton&family=Space+Grotesk:wght@400;500;600;700&display=swap",
    },
    tokens: {
      bg: "#f2f2ee",
      fg: "#0b0b0b",
      muted: "#e4e4dc",
      mutedFg: "#55554f",
      border: "#0b0b0b",
      primary: "#0b0b0b",
      primaryFg: "#d4ff3a",
      accent: "#e03a00",
      dark: "#0b0b0b",
      darkFg: "#f2f2ee",
      radiusCard: "0",
      radiusButton: "0",
      headingWeight: "400",
      headingTracking: "0.01em",
      headingCase: "uppercase",
      headingLeading: "0.95",
    },
  },
  {
    id: "boutique",
    name: "Boutique",
    description: "Warm cream, serif headings, soft corners. For crafted and considered goods.",
    fonts: {
      body: '"DM Sans", ui-sans-serif, system-ui, sans-serif',
      display: '"Fraunces", ui-serif, Georgia, serif',
      google: "https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600&family=Fraunces:opsz,wght@9..144,400;9..144,600&display=swap",
    },
    tokens: {
      bg: "#fbf8f3",
      fg: "#2b2420",
      muted: "#f1ebe2",
      mutedFg: "#7a6d63",
      border: "#e6ddd1",
      primary: "#3d3029",
      primaryFg: "#fbf8f3",
      accent: "#b0703c",
      dark: "#3d3029",
      darkFg: "#fbf8f3",
      radiusCard: "1rem",
      radiusButton: "9999px",
      headingWeight: "600",
      headingTracking: "-0.01em",
      headingCase: "none",
      headingLeading: "1.1",
    },
  },
  {
    id: "studio",
    name: "Studio",
    description: "Warm stone background, charcoal type and a terracotta accent. Calm and modern, for design-led goods.",
    fonts: { body: '"Manrope", ui-sans-serif, system-ui, sans-serif', display: '"Manrope", ui-sans-serif, system-ui, sans-serif', google: "https://fonts.googleapis.com/css2?family=Manrope:wght@400;500;600;700;800&display=swap" },
    tokens: {
      bg: "#f7f5f1",
      fg: "#1f1d1a",
      muted: "#ece8e1",
      mutedFg: "#6f6a62",
      border: "#e2ddd4",
      primary: "#1f1d1a",
      primaryFg: "#f7f5f1",
      accent: "#b44d24",
      dark: "#2a2723",
      darkFg: "#f7f5f1",
      radiusCard: "0.75rem",
      radiusButton: "0.625rem",
      headingWeight: "800",
      headingTracking: "-0.035em",
      headingCase: "none",
      headingLeading: "1.05",
    },
  },
  {
    id: "nordic",
    name: "Nordic",
    description: "Cool off-white with deep navy and a teal accent. Crisp and trustworthy, for outdoor, tech and everyday essentials.",
    fonts: {
      body: '"Plus Jakarta Sans", ui-sans-serif, system-ui, sans-serif',
      display: '"Plus Jakarta Sans", ui-sans-serif, system-ui, sans-serif',
      google: "https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap",
    },
    tokens: {
      bg: "#f6f8f9",
      fg: "#16202a",
      muted: "#e9eef1",
      mutedFg: "#5c6b77",
      border: "#dde4e8",
      primary: "#1d3557",
      primaryFg: "#ffffff",
      accent: "#0d7f81",
      dark: "#1d3557",
      darkFg: "#f6f8f9",
      radiusCard: "0.5rem",
      radiusButton: "0.5rem",
      headingWeight: "700",
      headingTracking: "-0.025em",
      headingCase: "none",
      headingLeading: "1.1",
    },
  },
  {
    id: "gallery",
    name: "Gallery",
    description: "Pure white, hairline black, tight type and nearly square edges. Quiet and editorial, so photos do the work.",
    fonts: { body: '"Geist", ui-sans-serif, system-ui, sans-serif', display: '"Geist", ui-sans-serif, system-ui, sans-serif', google: "https://fonts.googleapis.com/css2?family=Geist:wght@400;500;600&display=swap" },
    tokens: {
      bg: "#ffffff",
      fg: "#0a0a0a",
      muted: "#f5f5f5",
      mutedFg: "#737373",
      border: "#e5e5e5",
      primary: "#0a0a0a",
      primaryFg: "#ffffff",
      accent: "#525252",
      dark: "#0a0a0a",
      darkFg: "#ffffff",
      radiusCard: "0.125rem",
      radiusButton: "0.125rem",
      headingWeight: "500",
      headingTracking: "-0.045em",
      headingCase: "none",
      headingLeading: "1.05",
    },
  },
  {
    id: "pop",
    name: "Pop",
    description: "Bright white with electric-blue pill buttons and a hot-pink accent. Friendly and energetic, for fun products and gifts.",
    fonts: { body: '"Rubik", ui-sans-serif, system-ui, sans-serif', display: '"Rubik", ui-sans-serif, system-ui, sans-serif', google: "https://fonts.googleapis.com/css2?family=Rubik:wght@400;500;600;700&display=swap" },
    tokens: {
      bg: "#ffffff",
      fg: "#0f172a",
      muted: "#f1f4ff",
      mutedFg: "#5b6478",
      border: "#e2e8f0",
      primary: "#2547f4",
      primaryFg: "#ffffff",
      accent: "#d6176b",
      dark: "#2547f4",
      darkFg: "#ffffff",
      radiusCard: "1.25rem",
      radiusButton: "9999px",
      headingWeight: "700",
      headingTracking: "-0.02em",
      headingCase: "none",
      headingLeading: "1.05",
    },
  },
  {
    id: "midnight",
    name: "Midnight",
    scheme: "dark",
    description: "A dark theme: near-black pages, light type and lime highlights. Sleek after-hours energy for tech, audio and night drops.",
    fonts: { body: '"Sora", ui-sans-serif, system-ui, sans-serif', display: '"Sora", ui-sans-serif, system-ui, sans-serif', google: "https://fonts.googleapis.com/css2?family=Sora:wght@400;500;600;700&display=swap" },
    tokens: {
      bg: "#0e1013",
      fg: "#f2f3f5",
      muted: "#1a1d22",
      mutedFg: "#9aa1ab",
      border: "#2a2e35",
      primary: "#f2f3f5",
      primaryFg: "#0e1013",
      accent: "#c6f432",
      // "Dark" sections become lime blocks, the theme's contrast colour.
      dark: "#c6f432",
      darkFg: "#0e1013",
      radiusCard: "0.75rem",
      radiusButton: "0.625rem",
      headingWeight: "600",
      headingTracking: "-0.03em",
      headingCase: "none",
      headingLeading: "1.05",
    },
  },
  {
    id: "botanical",
    name: "Botanical",
    description: "Sage and cream with an elegant serif. Soft, natural and calm, for plants, wellness and slow living.",
    fonts: { body: '"Karla", ui-sans-serif, system-ui, sans-serif', display: '"Cormorant Garamond", ui-serif, Georgia, serif', google: "https://fonts.googleapis.com/css2?family=Cormorant+Garamond:wght@500;600;700&family=Karla:wght@400;500;600&display=swap" },
    tokens: {
      bg: "#f6f4ec",
      fg: "#26302a",
      muted: "#e9ecdf",
      mutedFg: "#66705f",
      border: "#d9ddcc",
      primary: "#3f5b45",
      primaryFg: "#f6f4ec",
      accent: "#9a6b3f",
      dark: "#2c3a30",
      darkFg: "#f6f4ec",
      radiusCard: "0.75rem",
      radiusButton: "9999px",
      headingWeight: "600",
      headingTracking: "0",
      headingCase: "none",
      headingLeading: "1.05",
    },
  },
  {
    id: "coastal",
    name: "Coastal",
    description: "Sandy white, ocean blue and rounded corners. Breezy and relaxed, for swimwear, travel and summer goods.",
    fonts: { body: '"Nunito Sans", ui-sans-serif, system-ui, sans-serif', display: '"Nunito Sans", ui-sans-serif, system-ui, sans-serif', google: "https://fonts.googleapis.com/css2?family=Nunito+Sans:wght@400;600;700;800&display=swap" },
    tokens: {
      bg: "#fdfbf6",
      fg: "#14303f",
      muted: "#eef3f2",
      mutedFg: "#5c7380",
      border: "#dde6e6",
      primary: "#1c6e8c",
      primaryFg: "#ffffff",
      accent: "#e8a05c",
      dark: "#123a4d",
      darkFg: "#fdfbf6",
      radiusCard: "1.25rem",
      radiusButton: "9999px",
      headingWeight: "800",
      headingTracking: "-0.02em",
      headingCase: "none",
      headingLeading: "1.1",
    },
  },
  {
    id: "retro",
    name: "Retro",
    description: "Seventies warmth: cream, mustard and burnt orange with a chunky display serif. Nostalgic and fun, for vintage and vinyl.",
    fonts: { body: '"Work Sans", ui-sans-serif, system-ui, sans-serif', display: '"DM Serif Display", ui-serif, Georgia, serif', google: "https://fonts.googleapis.com/css2?family=DM+Serif+Display&family=Work+Sans:wght@400;500;600&display=swap" },
    tokens: {
      bg: "#f8efdc",
      fg: "#3a2417",
      muted: "#efe0c2",
      mutedFg: "#7d5f48",
      border: "#e2cfa8",
      primary: "#c4501d",
      primaryFg: "#fff8ea",
      accent: "#d89b1d",
      dark: "#3a2417",
      darkFg: "#f8efdc",
      radiusCard: "1rem",
      radiusButton: "0.75rem",
      headingWeight: "400",
      headingTracking: "0",
      headingCase: "none",
      headingLeading: "1.05",
    },
  },
  {
    id: "noir",
    name: "Noir",
    scheme: "dark",
    description: "A dark luxury theme: deep black, ivory type and gold details with a refined serif. For jewellery, fragrance and premium goods.",
    fonts: { body: '"Montserrat", ui-sans-serif, system-ui, sans-serif', display: '"Cormorant", ui-serif, Georgia, serif', google: "https://fonts.googleapis.com/css2?family=Cormorant:wght@500;600&family=Montserrat:wght@400;500;600&display=swap" },
    tokens: {
      bg: "#0c0b0a",
      fg: "#f1ece2",
      muted: "#1a1816",
      mutedFg: "#a69d8f",
      border: "#2e2a25",
      primary: "#c9a45c",
      primaryFg: "#0c0b0a",
      accent: "#c9a45c",
      // "Dark" sections become ivory blocks, the theme's contrast colour.
      dark: "#f1ece2",
      darkFg: "#0c0b0a",
      radiusCard: "0",
      radiusButton: "0",
      headingWeight: "500",
      headingTracking: "0.02em",
      headingCase: "none",
      headingLeading: "1.05",
    },
  },
  {
    id: "atelier",
    name: "Atelier",
    description: "Fashion editorial: crisp white, black type, a high-contrast serif in capitals and sharp edges. For clothing and collections.",
    fonts: { body: '"Jost", ui-sans-serif, system-ui, sans-serif', display: '"Playfair Display", ui-serif, Georgia, serif', google: "https://fonts.googleapis.com/css2?family=Jost:wght@400;500;600&family=Playfair+Display:wght@500;600&display=swap" },
    tokens: {
      bg: "#ffffff",
      fg: "#0a0a0a",
      muted: "#f4f2ef",
      mutedFg: "#6b6762",
      border: "#e4e0da",
      primary: "#0a0a0a",
      primaryFg: "#ffffff",
      accent: "#8c6a4f",
      dark: "#0a0a0a",
      darkFg: "#ffffff",
      radiusCard: "0",
      radiusButton: "0",
      headingWeight: "500",
      headingTracking: "0.06em",
      headingCase: "uppercase",
      headingLeading: "1.1",
    },
  },
  {
    id: "sprout",
    name: "Sprout",
    description: "Sunny, rounded and playful with soft greens and a bubbly font. For kids, toys, pets and anything cheerful.",
    fonts: { body: '"Nunito", ui-sans-serif, system-ui, sans-serif', display: '"Baloo 2", ui-sans-serif, system-ui, sans-serif', google: "https://fonts.googleapis.com/css2?family=Baloo+2:wght@600;700;800&family=Nunito:wght@400;600;700&display=swap" },
    tokens: {
      bg: "#fffdf5",
      fg: "#243326",
      muted: "#f1f7e8",
      mutedFg: "#61705f",
      border: "#e2ecd3",
      primary: "#237a40",
      primaryFg: "#ffffff",
      accent: "#ff8a3d",
      dark: "#1f4d2e",
      darkFg: "#fffdf5",
      radiusCard: "1.5rem",
      radiusButton: "9999px",
      headingWeight: "800",
      headingTracking: "-0.01em",
      headingCase: "none",
      headingLeading: "1.05",
    },
  },
  {
    id: "circuit",
    name: "Circuit",
    scheme: "dark",
    description: "A dark technical theme: slate pages, monospace headings and a cyan glow. For gadgets, software and maker kits.",
    fonts: { body: '"IBM Plex Sans", ui-sans-serif, system-ui, sans-serif', display: '"JetBrains Mono", ui-monospace, monospace', google: "https://fonts.googleapis.com/css2?family=IBM+Plex+Sans:wght@400;500;600&family=JetBrains+Mono:wght@500;700&display=swap" },
    tokens: {
      bg: "#0f1419",
      fg: "#e6edf3",
      muted: "#161d24",
      mutedFg: "#8b98a5",
      border: "#26313c",
      primary: "#22d3ee",
      primaryFg: "#06222a",
      accent: "#a78bfa",
      // "Dark" sections become cyan blocks, the theme's contrast colour.
      dark: "#22d3ee",
      darkFg: "#06222a",
      radiusCard: "0.375rem",
      radiusButton: "0.25rem",
      headingWeight: "700",
      headingTracking: "-0.02em",
      headingCase: "none",
      headingLeading: "1.15",
    },
  },
  {
    id: "harvest",
    name: "Harvest",
    description: "Kraft paper tones, forest green and a sturdy slab serif. Honest and wholesome, for food, coffee and farm goods.",
    fonts: { body: '"Source Sans 3", ui-sans-serif, system-ui, sans-serif', display: '"Bitter", ui-serif, Georgia, serif', google: "https://fonts.googleapis.com/css2?family=Bitter:wght@600;700;800&family=Source+Sans+3:wght@400;600;700&display=swap" },
    tokens: {
      bg: "#f4ede1",
      fg: "#2a2419",
      muted: "#e9dfcd",
      mutedFg: "#6f6452",
      border: "#d8cbb3",
      primary: "#2f4a2a",
      primaryFg: "#f4ede1",
      accent: "#b5542b",
      dark: "#2a2419",
      darkFg: "#f4ede1",
      radiusCard: "0.5rem",
      radiusButton: "0.375rem",
      headingWeight: "700",
      headingTracking: "-0.01em",
      headingCase: "none",
      headingLeading: "1.1",
    },
  },
  {
    id: "blush",
    name: "Blush",
    description: "Pale pink, rose and a delicate display serif with pill buttons. Soft and polished, for beauty, skincare and gifts.",
    fonts: { body: '"Jost", ui-sans-serif, system-ui, sans-serif', display: '"Marcellus", ui-serif, Georgia, serif', google: "https://fonts.googleapis.com/css2?family=Jost:wght@400;500;600&family=Marcellus&display=swap" },
    tokens: {
      bg: "#fdf6f4",
      fg: "#3b2a2c",
      muted: "#f7e8e5",
      mutedFg: "#8a6f72",
      border: "#efd9d5",
      primary: "#b5546a",
      primaryFg: "#ffffff",
      accent: "#c98b5e",
      dark: "#4a2f35",
      darkFg: "#fdf6f4",
      radiusCard: "1rem",
      radiusButton: "9999px",
      headingWeight: "400",
      headingTracking: "0.01em",
      headingCase: "none",
      headingLeading: "1.1",
    },
  },
  {
    id: "heritage",
    name: "Heritage",
    description: "Navy, ivory and brass with a classic book serif. Timeless and dependable, for workwear, leather and tools.",
    fonts: { body: '"Lato", ui-sans-serif, system-ui, sans-serif', display: '"Libre Baskerville", ui-serif, Georgia, serif', google: "https://fonts.googleapis.com/css2?family=Lato:wght@400;700&family=Libre+Baskerville:wght@400;700&display=swap" },
    tokens: {
      bg: "#faf7f0",
      fg: "#1b2536",
      muted: "#efeadf",
      mutedFg: "#5f6776",
      border: "#ddd5c4",
      primary: "#1f2f4d",
      primaryFg: "#faf7f0",
      accent: "#a77b32",
      dark: "#1b2536",
      darkFg: "#faf7f0",
      radiusCard: "0.25rem",
      radiusButton: "0.25rem",
      headingWeight: "700",
      headingTracking: "-0.01em",
      headingCase: "none",
      headingLeading: "1.15",
    },
  },
  {
    id: "zen",
    name: "Zen",
    description: "Rice-paper white, ink black and a single vermilion accent with a quiet serif. Spacious and still, for ceramics, tea and homewares.",
    fonts: { body: '"Zen Kaku Gothic New", ui-sans-serif, system-ui, sans-serif', display: '"Shippori Mincho", ui-serif, Georgia, serif', google: "https://fonts.googleapis.com/css2?family=Shippori+Mincho:wght@500;600&family=Zen+Kaku+Gothic+New:wght@400;500;700&display=swap" },
    tokens: {
      bg: "#f7f5f0",
      fg: "#1f1d1a",
      muted: "#ece8df",
      mutedFg: "#6e6a63",
      border: "#dcd7cc",
      primary: "#1f1d1a",
      primaryFg: "#f7f5f0",
      accent: "#c8412b",
      dark: "#1f1d1a",
      darkFg: "#f7f5f0",
      radiusCard: "0.125rem",
      radiusButton: "0.125rem",
      headingWeight: "500",
      headingTracking: "0.02em",
      headingCase: "none",
      headingLeading: "1.25",
    },
  },
  {
    id: "velocity",
    name: "Velocity",
    description: "Athletic and fast: condensed capitals, racing red and bold black. For sportswear, cycling and performance gear.",
    fonts: { body: '"Barlow", ui-sans-serif, system-ui, sans-serif', display: '"Barlow Condensed", ui-sans-serif, system-ui, sans-serif', google: "https://fonts.googleapis.com/css2?family=Barlow:wght@400;500;600&family=Barlow+Condensed:ital,wght@0,700;0,800;1,800&display=swap" },
    tokens: {
      bg: "#ffffff",
      fg: "#111111",
      muted: "#f2f2f2",
      mutedFg: "#5e5e5e",
      border: "#dedede",
      primary: "#e10600",
      primaryFg: "#ffffff",
      accent: "#111111",
      dark: "#111111",
      darkFg: "#ffffff",
      radiusCard: "0.25rem",
      radiusButton: "0.25rem",
      headingWeight: "800",
      headingTracking: "0",
      headingCase: "uppercase",
      headingLeading: "0.95",
    },
  },
];

export function getTheme(id: string): Theme {
  return THEMES.find((t) => t.id === id) ?? THEMES[0]!;
}

const RADIUS: Record<NonNullable<Brand["radius"]>, [string, string]> = {
  none: ["0", "0"],
  small: ["0.25rem", "0.25rem"],
  medium: ["0.5rem", "0.5rem"],
  large: ["1rem", "0.75rem"],
  full: ["1.25rem", "9999px"],
};

/** The stylesheet entry: Tailwind, the token utilities, and the theme + brand values. */
export function themeCss(theme: Theme, brand: Brand): string {
  const t = { ...theme.tokens };
  if (brand.primary) t.primary = brand.primary;
  if (brand.primaryText) t.primaryFg = brand.primaryText;
  if (brand.background) t.bg = brand.background;
  if (brand.surface) t.muted = brand.surface;
  if (brand.text) t.fg = brand.text;
  if (brand.accent) t.accent = brand.accent;
  if (brand.radius) [t.radiusCard, t.radiusButton] = RADIUS[brand.radius];
  return `@import "tailwindcss";

@theme inline {
  --color-bg: var(--os-bg);
  --color-fg: var(--os-fg);
  --color-muted: var(--os-muted);
  --color-muted-fg: var(--os-muted-fg);
  --color-border: var(--os-border);
  --color-primary: var(--os-primary);
  --color-primary-fg: var(--os-primary-fg);
  --color-accent: var(--os-accent);
  --color-dark: var(--os-dark);
  --color-dark-fg: var(--os-dark-fg);
  --font-sans: var(--os-font-body);
  --font-display: var(--os-font-display);
  --radius-card: var(--os-radius-card);
  --radius-button: var(--os-radius-button);
}

:root {
  --os-bg: ${t.bg};
  --os-fg: ${t.fg};
  --os-muted: ${t.muted};
  --os-muted-fg: ${t.mutedFg};
  --os-border: ${t.border};
  --os-primary: ${t.primary};
  --os-primary-fg: ${t.primaryFg};
  --os-accent: ${t.accent};
  --os-dark: ${t.dark};
  --os-dark-fg: ${t.darkFg};
  --os-font-body: ${theme.fonts.body};
  --os-font-display: ${theme.fonts.display};
  --os-radius-card: ${t.radiusCard};
  --os-radius-button: ${t.radiusButton};
}

@layer base {
  html { background: var(--os-bg); color: var(--os-fg); color-scheme: ${theme.scheme ?? "light"}; -webkit-font-smoothing: antialiased; }
  h1, h2, h3 { font-family: var(--os-font-display); font-weight: ${t.headingWeight}; letter-spacing: ${t.headingTracking}; text-transform: ${t.headingCase}; line-height: ${t.headingLeading}; text-wrap: balance; }
  [hidden] { display: none !important; }
}
`;
}

export type ThemeMode = "light" | "dark";
export type ThemePreference = "system" | ThemeMode;
export type HindiTextSize = "normal" | "large" | "extra_large";

export const HINDI_TEXT_SCALES: Record<HindiTextSize, number> = {
  normal: 1,
  large: 1.2,
  extra_large: 1.4,
};

export interface ThemeColors {
  bg: string;
  surface: string;
  surface2: string;
  text: string;
  text2: string;
  text3: string;
  border: string;
  fieldBorder: string;
  hairline: string;
  primary: string;
  onPrimary: string;
  primarySoft: string;
  hindi: string;
  hindiSoft: string;
  warn: string;
  warnSoft: string;
  ok: string;
  okSoft: string;
  danger: string;
}

export const LIGHT_COLORS: ThemeColors = {
  bg: "#fbf8f3",
  surface: "#ffffff",
  surface2: "#f3eee6",
  text: "#1c1917",
  text2: "#57534e",
  text3: "#78716c",
  border: "#e5dfd6",
  fieldBorder: "#8a8178",
  hairline: "#e5dfd6",
  primary: "#0b6b4f",
  onPrimary: "#ffffff",
  primarySoft: "#dff1e8",
  hindi: "#9f1239",
  hindiSoft: "#fbe4e9",
  warn: "#9a3412",
  warnSoft: "#ffedd5",
  ok: "#166534",
  okSoft: "#dcfce7",
  danger: "#b42318",
};

export const DARK_COLORS: ThemeColors = {
  bg: "#14110f",
  surface: "#1f1b18",
  surface2: "#2a2521",
  text: "#f5efe8",
  text2: "#b8aea5",
  text3: "#8f857c",
  border: "#3a332d",
  fieldBorder: "#7d736a",
  hairline: "#3a332d",
  primary: "#5ee0a8",
  onPrimary: "#052e1d",
  primarySoft: "#163b2e",
  hindi: "#fda4af",
  hindiSoft: "#3b1a22",
  warn: "#fdba74",
  warnSoft: "#3b1f0f",
  ok: "#86efac",
  okSoft: "#14331f",
  danger: "#ff8a80",
};

export const DEVANAGARI_LINE_HEIGHT_RATIO = 1.55;

export const FONT_FAMILIES = {
  regular: "NotoSansDevanagari-Regular",
  semiBold: "NotoSansDevanagari-SemiBold",
  bold: "NotoSansDevanagari-Bold",
} as const;

export const SPACING = { xs: 4, sm: 8, md: 12, lg: 16, xl: 20 } as const;
export const RADII = { sm: 8, md: 12, lg: 16, pill: 999 } as const;

/** Compute line-height for Devanagari text using the section 8.1 1.55 ratio. */
export function devanagariLineHeight(fontSize: number): number {
  return Math.round(fontSize * DEVANAGARI_LINE_HEIGHT_RATIO * 100) / 100;
}

/** Font-scale caps (F03 / WCAG 1.4.4): apply maxFontSizeMultiplier ONLY to fixed chrome. */
export const MAX_FONT_SCALE = {
  /** Applied only to the मू header tile and all-words A–Z index rail. */
  fixedChrome: 1.25,
  /** Never cap reader-facing Devanagari, glosses, sense chips, or eyebrows. */
  readerText: undefined,
} as const;

export type DevanagariWeight = keyof typeof FONT_FAMILIES;

export interface HindiTextStyleOptions {
  scale?: number;
  weight?: DevanagariWeight;
  color?: string;
}

/** Build a scaled Devanagari text style with Noto Sans Devanagari and 1.55 line height. */
export function hindiTextStyle(
  baseSize: number,
  { scale = 1, weight = "semiBold", color }: HindiTextStyleOptions = {},
) {
  const fontSize = Math.round(baseSize * scale);
  const style: {
    fontFamily: (typeof FONT_FAMILIES)[DevanagariWeight];
    fontSize: number;
    lineHeight: number;
    includeFontPadding: true;
    color?: string;
  } = {
    fontFamily: FONT_FAMILIES[weight],
    fontSize,
    lineHeight: devanagariLineHeight(fontSize),
    includeFontPadding: true,
  };
  if (color !== undefined) style.color = color;
  return style;
}

/** Shared typography scale aligned 1:1 with DESIGN.md. */
export const TYPOGRAPHY = {
  headwordDisplay: {
    fontSize: 32,
    fontWeight: "700",
    lineHeight: 38.4,
    letterSpacing: -0.3,
  },
  screenTitle: {
    fontSize: 28,
    fontWeight: "700",
    lineHeight: 33.6,
  },
  headerTitle: {
    fontSize: 18,
    fontWeight: "700",
    lineHeight: 23.4,
  },
  hindiWotd: {
    fontFamily: FONT_FAMILIES.bold,
    fontSize: 38,
    lineHeight: devanagariLineHeight(38),
    includeFontPadding: true,
  },
  hindiDisplay: {
    fontFamily: FONT_FAMILIES.bold,
    fontSize: 28,
    lineHeight: devanagariLineHeight(28),
    includeFontPadding: true,
  },
  hindiSecondary: {
    fontFamily: FONT_FAMILIES.semiBold,
    fontSize: 20,
    lineHeight: devanagariLineHeight(20),
    includeFontPadding: true,
  },
  hindiExample: {
    fontFamily: FONT_FAMILIES.semiBold,
    fontSize: 18,
    lineHeight: devanagariLineHeight(18),
    includeFontPadding: true,
  },
  hindiList: {
    fontFamily: FONT_FAMILIES.semiBold,
    fontSize: 17,
    lineHeight: devanagariLineHeight(17),
    includeFontPadding: true,
  },
  hindiRecentChip: {
    fontFamily: FONT_FAMILIES.semiBold,
    fontSize: 15,
    lineHeight: devanagariLineHeight(15),
    includeFontPadding: true,
  },
  hindiDiff: {
    fontSize: 15,
    lineHeight: devanagariLineHeight(15),
  },
  bodyLg: {
    fontSize: 16,
    fontWeight: "400",
    lineHeight: 23.2,
  },
  bodyMd: {
    fontSize: 15,
    fontWeight: "400",
    lineHeight: 21,
  },
  bodySm: {
    fontSize: 14,
    fontWeight: "400",
    lineHeight: 20.02,
  },
  caption: {
    fontSize: 13,
    fontWeight: "400",
    lineHeight: 18.2,
  },
  labelXs: {
    fontSize: 12,
    fontWeight: "600",
    lineHeight: 16.8,
  },
  eyebrow: {
    fontSize: 11,
    fontWeight: "600",
    lineHeight: 14.3,
    letterSpacing: 0.8,
  },
  inviteCode: {
    fontFamily: "monospace",
    fontSize: 18,
    fontWeight: "700",
    lineHeight: 23.4,
    letterSpacing: 1,
  },
} as const;

export interface MoolTheme {
  mode: ThemeMode;
  colors: ThemeColors;
  fonts: typeof FONT_FAMILIES;
  spacing: typeof SPACING;
  radii: typeof RADII;
  devanagariLineHeight: (fontSize: number) => number;
}

/** Resolve user theme preference against the OS color scheme. */
export function resolveThemeMode(
  pref: ThemePreference,
  sys: ThemeMode | null | undefined,
): ThemeMode {
  if (pref === "light" || pref === "dark") return pref;
  return sys === "dark" ? "dark" : "light";
}

/** Return the full theme object for the given mode. */
export function getTheme(mode: ThemeMode): MoolTheme {
  return {
    mode,
    colors: mode === "dark" ? DARK_COLORS : LIGHT_COLORS,
    fonts: FONT_FAMILIES,
    spacing: SPACING,
    radii: RADII,
    devanagariLineHeight,
  };
}

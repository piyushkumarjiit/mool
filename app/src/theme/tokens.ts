export type ThemeMode = "light" | "dark";
export type ThemePreference = "system" | ThemeMode;
export type HindiTextSize = "normal" | "large" | "extra_large";

export const HINDI_TEXT_SCALES: Record<HindiTextSize, number> = {
  normal: 1,
  large: 1.2,
  extra_large: 1.4,
};

/** Scale a base Devanagari font size by the user's Hindi text-size preference. */
export function scaleHindiSize(baseSize: number, size: HindiTextSize): number {
  return Math.round(baseSize * HINDI_TEXT_SCALES[size]);
}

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

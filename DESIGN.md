---
version: alpha
name: Mool Design System
description: Calm, offline-first English-to-Hindi dictionary UI for React Native / Expo.
---

# Mool Design System

This document is the normative design reference for Mool (`app/`). It records the approved visual tokens, Devanagari typography rules, component patterns, layout constraints, and accessibility minimums already implemented in the codebase so routine UI mockups and changes can be checked against it without per-screen escalation.

## Overview

Mool is an offline-first English-to-Hindi dictionary with human-reviewed entries. Its interface is intentionally calm, warm, and unbranded:

- **Warm paper & ink:** Light mode uses warm off-white paper (`#fbf8f3`) and deep espresso ink (`#1c1917`); dark mode uses warm charcoal (`#14110f`) and soft parchment (`#f5efe8`).
- **Two semantic accents:** Forest green (`#0b6b4f` light / `#5ee0a8` dark) marks primary actions and navigation focus; crimson/rose (`#9f1239` light / `#fda4af` dark) is reserved for Hindi (Devanagari) headwords and answers.
- **Marigold app mark:** The launcher icon (`app/assets/icon.png`) pairs the Devanagari letter **म** (from _मूल_, "root / origin") with a tapered taproot in espresso ink (`#1c1917`) on a marigold-orange (`#f59e0b`) square/adaptive tile. Inside the app header (`SearchScreen`), the compact 28×28 mark uses `primary` (`#0b6b4f` / `#5ee0a8`) with `मू` in `onPrimary`.
- **Plain-text restraint:** No ads, no tracking, no decorative badges, and no HTML/WebView rendering in app screens.

Theme mode defaults to `"system"` and resolves via `resolveThemeMode(themePreference, systemColorScheme)` in `app/src/theme/PreferencesContext.tsx` and `app/src/theme/tokens.ts`.

## Colors

All color tokens are defined in `app/src/theme/tokens.ts` (`LIGHT_COLORS` and `DARK_COLORS`) and consumed via `usePreferences().theme.colors`. The app-icon and overlay values below are the only exceptions: they are not theme tokens and are not available on `theme.colors`.

- **Primary (`#0b6b4f` light / `#5ee0a8` dark):** Primary buttons, active tab tint, active segment/chip text, and primary links. Paired with `onPrimary` (`#ffffff` light / `#052e1d` dark) and `primarySoft` (`#dff1e8` light / `#163b2e` dark).
- **Hindi (`#9f1239` light / `#fda4af` dark):** Devanagari dictionary answers and Hindi reverse-search results. Paired with `hindiSoft` (`#fbe4e9` light / `#3b1a22` dark).
- **Surfaces & Neutrals:** `bg` (`#fbf8f3` / `#14110f`) for screen canvas, `surface` (`#ffffff` / `#1f1b18`) for cards, sheets, and tab bars, `surface2` (`#f3eee6` / `#2a2521`) for subtle wells and secondary chips.
- **Text hierarchy:** `text` (`#1c1917` / `#f5efe8`) for primary copy, `text2` (`#57534e` / `#b8aea5`) for subtitles, eyebrows, and metadata, `text3` (`#78716c` / `#8f857c`) for placeholders, inactive tab icons, and chevrons.
- **Borders & Inputs:** `border` and `hairline` (`#e5dfd6` / `#3a332d`) for card strokes and row dividers; `fieldBorder` (`#8a8178` / `#7d736a`) for text-input outlines.
- **Status:** `warn` (`#9a3412` / `#fdba74`) with `warnSoft` (`#ffedd5` / `#3b1f0f`), `ok` (`#166534` / `#86efac`) with `okSoft` (`#dcfce7` / `#14331f`), and `danger` (`#b42318` / `#ff8a80`) for destructive actions and validation errors.
- **App Icon & Overlay (not theme tokens):** marigold (`#f59e0b`) and espresso (`#1c1917`) are icon asset constants for the launcher icon across both light and dark OS drawers (marigold is `android.adaptiveIcon.backgroundColor` in `app/app.json`; both are baked into `app/assets/icon.png`). The scrim (`rgba(0,0,0,0.45)`) is a component-local backdrop value set inline in `ReviewerSignInModal` and `ManageReviewersScreen` for modal backdrops.

```yaml
iconAssets:
  marigold: "#f59e0b"
  espresso: "#1c1917"
componentLocal:
  scrim: "rgba(0,0,0,0.45)"
colors:
  primary: "#0b6b4f"
  light:
    bg: "#fbf8f3"
    surface: "#ffffff"
    surface2: "#f3eee6"
    text: "#1c1917"
    text2: "#57534e"
    text3: "#78716c"
    border: "#e5dfd6"
    fieldBorder: "#8a8178"
    hairline: "#e5dfd6"
    primary: "#0b6b4f"
    onPrimary: "#ffffff"
    primarySoft: "#dff1e8"
    hindi: "#9f1239"
    hindiSoft: "#fbe4e9"
    warn: "#9a3412"
    warnSoft: "#ffedd5"
    ok: "#166534"
    okSoft: "#dcfce7"
    danger: "#b42318"
  dark:
    bg: "#14110f"
    surface: "#1f1b18"
    surface2: "#2a2521"
    text: "#f5efe8"
    text2: "#b8aea5"
    text3: "#8f857c"
    border: "#3a332d"
    fieldBorder: "#7d736a"
    hairline: "#3a332d"
    primary: "#5ee0a8"
    onPrimary: "#052e1d"
    primarySoft: "#163b2e"
    hindi: "#fda4af"
    hindiSoft: "#3b1a22"
    warn: "#fdba74"
    warnSoft: "#3b1f0f"
    ok: "#86efac"
    okSoft: "#14331f"
    danger: "#ff8a80"
```

## Typography

Mool pairs the OS system sans-serif for Latin UI copy with bundled **Noto Sans Devanagari** (`app/assets/fonts/NotoSansDevanagari-{Regular,SemiBold,Bold}.ttf`, SIL OFL 1.1) for all Hindi script, plus `monospace` for one-time invite codes. Three shipped surfaces depart from the Devanagari rules below (see the approved exceptions).

### Devanagari Typography Rules

- **Font family:** Dedicated Hindi `<Text>` elements use `FONT_FAMILIES.regular` (`NotoSansDevanagari-Regular`), `FONT_FAMILIES.semiBold` (`NotoSansDevanagari-SemiBold`), or `FONT_FAMILIES.bold` (`NotoSansDevanagari-Bold`) from `app/src/theme/tokens.ts`.
- **Line height for conjuncts & matras:** Dedicated Hindi `<Text>` elements compute line height with `devanagariLineHeight(fontSize)` (`DEVANAGARI_LINE_HEIGHT_RATIO = 1.55`, rounded to 2 decimal places). The `1.55` ratio prevents clipping of upper matras (`ि`, `ी`, `ै`, `ो`), shirorekha, nukta, and vertically stacked conjuncts (e.g., `क्ष`, `त्र`, `ज्ञ`, `द्व`, `श्र`).
- **Android font padding:** `includeFontPadding: true` is set on every Hindi `<Text>` in `WordScreen` and on the Hindi list text in `SearchScreen`, `SavedRecentScreen`, and `all-words` so tall glyphs are never clipped.
- **Hindi text size preference:** The Settings **Hindi text size** control (Normal / Large / Extra Large) multiplies the reader-facing Devanagari sizes below (`WordScreen`, `SearchScreen`, `SavedRecentScreen`, `all-words`; reviewer screens are not scaled) by `HINDI_TEXT_SCALES` (`1` / `1.2` / `1.4`, `app/src/theme/tokens.ts`), rounded to whole pixels, with line height recomputed via `devanagariLineHeight` on the scaled size. Latin UI copy is not scaled. The sizes listed below are the Normal (`1.0x`) values.
- **Font-scaling caps (`MAX_FONT_SCALE`):** Apply `maxFontSizeMultiplier` **only** to fixed chrome (`SearchScreen` `मू` logo tile and `all-words` A–Z index rail). Never cap Devanagari answers, sense chips, glosses, or eyebrows (WCAG 1.4.4). When `PixelRatio.getFontScale() * hindiScale >= 1.4`, switch horizontal action rows (`Speak`/`Copy`/`Save`/`Share`/`Open`) deterministically to stacked full-width rows so labels never wrap inconsistently or truncate.
- **Minimum Devanagari sizes:**
  - `36–40px` (`38px` default, `lineHeight: 58.9px`, Bold `700`): Word of the Day hero (`SearchScreen`, `hindi-wotd` typographic poster).
  - `28px` (`lineHeight: 43.4px`, Bold `700`): Primary word answer (`WordScreen` formal Hindi).
  - `20px` (`lineHeight: 31px`, SemiBold): Secondary translations (`WordScreen` "Other formal words" and "Everyday Hindi").
  - `18px` (`lineHeight: 27.9px`, SemiBold): Hindi example sentence (`WordScreen` "Example").
  - `17px` (`lineHeight: 26.35px`, SemiBold): List row Hindi previews (`SearchScreen` results, `SavedRecentScreen`, `all-words`). Minimum size for general reading/list Devanagari.
  - `15px` (`lineHeight: 23.25px`, SemiBold): Recent search chip Devanagari preview (`SearchScreen`, raised from `14px`).
  - `15px` (`lineHeight: 23.25px`, system font, weight `400` before / `600` after): Compact reviewer diff cells (`ReviewScreen`). Smallest standalone Devanagari text element in the app.
- **Approved exceptions (shipped as-is):**
  - The in-app header mark `मू` (`app/src/components/SearchScreen.tsx:41-43`) is a `16px` `NotoSansDevanagari-Bold` `<Text>` in `onPrimary` on a `primary` tile, with no `lineHeight` (no `devanagariLineHeight`) and no `accessibilityLanguage`.
  - Reviewer diff cells (`ReviewScreen` `diffBefore` / `diffAfter`, `app/src/components/ReviewScreen.tsx:509-524`, styles at `:827-828`) show mixed-script field values at `15px` with `devanagariLineHeight(15)` but no `fontFamily` (system font) and no `accessibilityLanguage`.
  - The Word of the Day card (`SearchScreen`, `app/src/components/SearchScreen.tsx:98-104`) renders the inline also-heard word inside a `13px` `text2` system-font sentence ("The formal word for everyday …") with no Noto family and no Devanagari line height; the inline span sets `accessibilityLanguage="hi-IN"`.
- **Screen reader language:** Set `accessibilityLanguage="hi-IN"` on dedicated Devanagari `<Text>` elements and inline Devanagari spans (header mark and reviewer diff cells excepted).

```yaml
typography:
  headword-display:
    fontFamily: System
    fontSize: 32px
    fontWeight: 700
    lineHeight: 1.2
    letterSpacing: -0.3px
  screen-title:
    fontFamily: System
    fontSize: 28px
    fontWeight: 700
    lineHeight: 1.2
  header-title:
    fontFamily: System
    fontSize: 18px
    fontWeight: 700
    lineHeight: 1.3
  hindi-display:
    fontFamily: NotoSansDevanagari-Bold
    fontSize: 28px
    fontWeight: 700
    lineHeight: 1.55
  hindi-wotd:
    fontFamily: NotoSansDevanagari-Bold
    fontSize: 38px
    fontWeight: 700
    lineHeight: 1.55
  hindi-recent-chip:
    fontFamily: NotoSansDevanagari-SemiBold
    fontSize: 15px
    fontWeight: 600
    lineHeight: 1.55
  hindi-secondary:
    fontFamily: NotoSansDevanagari-SemiBold
    fontSize: 20px
    fontWeight: 600
    lineHeight: 1.55
  hindi-example:
    fontFamily: NotoSansDevanagari-SemiBold
    fontSize: 18px
    fontWeight: 600
    lineHeight: 1.55
  hindi-list:
    fontFamily: NotoSansDevanagari-SemiBold
    fontSize: 17px
    fontWeight: 600
    lineHeight: 1.55
  hindi-diff:
    fontFamily: System
    fontSize: 15px
    fontWeight: 400 (before) / 600 (after)
    lineHeight: 1.55
  body-lg:
    fontFamily: System
    fontSize: 16px
    fontWeight: 400
    lineHeight: 1.45
  body-md:
    fontFamily: System
    fontSize: 15px
    fontWeight: 400
    lineHeight: 1.4
  body-sm:
    fontFamily: System
    fontSize: 14px
    fontWeight: 400
    lineHeight: 1.43
  caption:
    fontFamily: System
    fontSize: 13px
    fontWeight: 400
    lineHeight: 1.4
  label-xs:
    fontFamily: System
    fontSize: 12px
    fontWeight: 600
    lineHeight: 1.4
  eyebrow:
    fontFamily: System
    fontSize: 11px
    fontWeight: 600
    lineHeight: 1.3
    letterSpacing: 0.8px
  invite-code:
    fontFamily: monospace
    fontSize: 18px
    fontWeight: 700
    lineHeight: 1.3
    letterSpacing: 1px
maxFontScale:
  fixedChrome: 1.25 # Applied ONLY to मू header tile and A–Z index rail
  readerText: null # Never cap Devanagari, glosses, sense chips, or eyebrows
```

## Layout

Spacing tokens are defined in `SPACING` (`app/src/theme/tokens.ts`).

- **Screen baseline & orientation:** Portrait phone-first (`"orientation": "portrait"` in `app/app.json`, baseline `360×800` dp viewport).
- **Screen gutters & rhythm:** Standard screen padding is `16px` (`lg`), vertical gap between cards/sections is `12px` (`md`, or `10px` in dense settings lists), and bottom scroll padding is `48px`–`72px` when floating toasts or undo bars may appear.
- **Tablet & narrow-screen adaptation:** `app/app.json` sets `"ios": { "supportsTablet": false }` (iPhone-only for 1.0), but Android tablets remain supported. Wrap reader screens (`SearchScreen`, `WordScreen`, `SavedRecentScreen`, `SettingsScreen`, `all-words`) in a shared `<ContentColumn>` (`width: "100%", maxWidth: 640, alignSelf: "center"`) so content stays comfortable to scan on `>=800dp` tablets without stretching edge-to-edge. Avoid fixed horizontal pixel widths for text columns: use `flex: 1`, `minWidth: 0`, and `flexWrap: "wrap"` on chip rows and answer rows (`wordCol: { flexShrink: 1, minWidth: 160 }`) so layouts neither overflow `320px`–`360px` phones nor break on tablets.

```yaml
spacing:
  xs: 4px
  sm: 8px
  md: 12px
  lg: 16px
  xl: 20px
contentColumn:
  maxWidth: 640px
```

## Elevation & Depth

Mool is flat and surface-driven: hierarchy comes from `bg` → `surface` / `surface2` contrast and `1px` `hairline` / `border` strokes (`StyleSheet.hairlineWidth` in dense diff tables), not drop shadows. Modal bottom sheets (`ReviewerSignInModal`, `ManageReviewersScreen`) separate from the underlying screen with a component-local scrim (`rgba(0,0,0,0.45)`) backdrop and a `1px` top border.

## Shapes

Corner radii are defined in `RADII` (`app/src/theme/tokens.ts`).

- **`sm` (`8px`):** Compact inline buttons (`Copy`, `Generate code`, settings text inputs, in-app 28×28 logo tile).
- **`md` (`12px`):** Standard cards, grouped list containers, primary CTA buttons, search input bar, notice banners, undo bar, and modal text inputs (`10px` in `SettingsScreen` / `ReviewerSignInModal` segmented controls & inputs).
- **`lg` (`16px`):** Bottom-sheet modal top corners (`borderTopLeftRadius: 16`, `borderTopRightRadius: 16`).
- **`pill` (`999px`):** Sense chips, role/status badges (`Admin`, `Reviewer`, `This device`), and floating toast pills.

```yaml
rounded:
  sm: 8px
  md: 12px
  lg: 16px
  pill: 999px
```

## Motion & Haptics

Mool's motion is brief, purposeful, and strictly honors the OS Reduce Motion setting via `useReducedMotion()` (`AccessibilityInfo.isReduceMotionEnabled()` + change listener).

- **Duration tokens (`MOTION` in `app/src/theme/tokens.ts`):**
  - `fast` (`120ms`): Save-star press feedback and floating toast/Undo entrance.
  - `normal` (`180ms`): `SwipeRow` exit slide in `SavedRecentScreen`.
  - `slow` (`220ms`): Bottom-sheet reveal/dismiss.
- **Reduce Motion:** When Reduce Motion is enabled, `SwipeRow`, toast/Undo entrance, and save-star feedback snap immediately (`0ms`) with no spring or slide transition.
- **Cut scope (kept calm):** No WotD hero entrance animation, no sense-chip cross-fade, and no sense-switch haptics.
- **Haptics:** Trigger light haptic feedback **only** on save/unsave, copy (`WordScreen`), and swipe-remove/undo.

```yaml
motion:
  fast: 120ms
  normal: 180ms
  slow: 220ms
  reduceMotion: snap-0ms
haptics:
  - save-unsave
  - copy
  - swipe-remove-undo
```

## Voice & Content Strategy

- **Calm, honest, plain-text copy:** Short sentences in plain language; no marketing hype or exclamation marks.
- **Error & auth copy:** Uniform `401` invite-code errors (`"Invalid or expired invite code..."`) never leak whether a code was expired, used, or nonexistent.
- **Attribution & privacy:** Explicitly state local-only storage (`"Stays on this phone..."`, `"No account. No ads. No tracking."`) and institutional acknowledgements (CSTT, CFILT / IIT Bombay, Wiktionary / Kaikki.org, NGSL / wordfreq) in plain text.

## Components

Component patterns are implemented in `app/src/app/` and `app/src/components/`:

- **Navigation (`app/src/app/_layout.tsx`, `app/src/app/(tabs)/_layout.tsx`):**
  - Root `Stack` (`headerShown: false`, `contentStyle: { backgroundColor: theme.colors.bg }`) hosting `(tabs)` and stack routes (`word/[id]`, `all-words`, `recent`, `review`, `manage-reviewers`).
  - Bottom `NativeTabs` with 3 tabs: `Search` (`index`), `Saved` (`saved`), `Settings` (`settings`), styled with `surface` background, `primary` active tint, `primarySoft` Android M3 active indicator pill (replacing default lavender), and `text3` default icon/label color.
  - **Icons (`<Icon />`):** All in-screen icons and Android tab icons use monochrome 1×/2×/3× Apache-2.0 **Material Symbols Outlined** PNGs tinted via `tintColor` (zero emoji glyphs such as `🔊`, `☆`, `★`, `›`, `⌄`, `←`, `✕`). **Platform-native tab exception (F13 Option A, pending captain confirmation):** iOS `NativeTabs` keeps native SF Symbols (`magnifyingglass`, `bookmark`, `gearshape`) to preserve native `UITabBar` stroke weight and feel. _(Option B replaces them with Material Symbols PNGs everywhere and retires `app/test/tab-icons.test.ts:48`.)_
  - **Android Switches:** Theme `Switch` track/thumb colors in `SettingsScreen` with `primary` / `primarySoft`.
  - Stack top bar: `←` Back button (`minWidth: 40–44px`, `minHeight: 40–44px`), `18px` bold header title (`accessibilityRole="header"`), and optional right action (`Refresh`, `Share`, `Save`).
- **Cards & Editorial Layout (`SearchScreen`, `WordScreen`, `SettingsScreen`, `ManageReviewersScreen`):**
  - `surface` background, `1px` `hairline`/`border`, `RADII.md` (`12px`) radius, `14px`–`16px` padding. Grouped settings/list cards use `overflow: "hidden"` with `1px` `hairline` top dividers between rows.
  - **WotD Typographic Poster (`SearchScreen`):** Approved `hindiSoft` upper tonal band (`hindi` hero Devanagari at `38px`, `text2` English eyebrow & transliteration — never `text3` on tonal fill) above a `surface` footer holding the exact sentence `"The formal word for everyday …."` and `>=44px` `<Icon />` actions.
  - **Editorial `WordScreen` layout:** Single-flow layout with **one** hero `FORMAL HINDI` surface card (primary Speak + Copy buttons). Secondary sections (`Other formal words`, `Everyday Hindi`, `Example`, `Usage note`) sit directly on `bg` separated by `1px` `hairline` dividers and spacing — not stacked bordered cards — with quiet borderless `>=44×44` icon buttons. Keep `Suggest a fix` as a quiet footer card.
  - Notice banners use `12px` radius, `12px` padding, `1px` border (`primarySoft`/`primary` for info tips; `warnSoft`/`warn` for warnings/access-ended notices).
- **Buttons:**
  - `button-primary`: `primary` background, `onPrimary` text (`15px`–`16px` bold/semibold), `RADII.md` (`12px`), `minHeight: 48px` (`46px`–`52px` across screens), `opacity: 0.55` when disabled.
  - `button-secondary`: `primarySoft` background with `primary` text, or `surface` with `1px` `border` (`RADII.sm` `8px` for compact actions).
  - `button-danger`: `danger` text for inline destructive rows (`Clear profile`, `Sign out of reviewing`, `Revoke`), or `danger` solid/bordered button for explicit reject actions (`ReviewScreen`).
  - Segmented controls (`SettingsScreen` Theme & Hindi size, `SavedRecentScreen` Sort): `fieldBorder` container (`10px` radius, `overflow: "hidden"`, `minHeight: 44px`) with `primarySoft` active segment, `primary` active label, and `accessibilityRole="tab"`.
  - Pronunciation actions: Tri-state cached `voiceStatus` (`"unknown" | "available" | "unavailable"`). Reserve slot width with no flash while `"unknown"`; toggle `<Icon name="volume" />` ↔ `<Icon name="stop" />` while playing; show muted icon button with `accessibilityLabel="Set up Hindi voice"` on primary slots when `"unavailable"`.
- **Forms:**
  - Inputs use `1px` `fieldBorder` (`c.danger` on validation error), `8px`–`12px` radius, `minHeight: 40–46px`, `15px`–`16px` text, `placeholderTextColor: c.text3`.
  - Inline validation errors render below the input in `danger` (`13px`) with `accessibilityLiveRegion="polite"`.
- **Badges & Eyebrows:**
  - Pill badges (`RADII.pill`): `Admin` (`primarySoft` / `primary`), `Reviewer` (`surface2` / `text2`), `This device` (`okSoft` / `ok`), and sense selector chips (`1. noun`).
  - Plain-text eyebrows (`11px`, `600`, `letterSpacing: 0.8`, `text2`): `FORMAL HINDI` or `FORMAL HINDI · CSTT STANDARD` (no icons).
- **Empty States, Sheets & Toasts:**
  - Empty states: centered (`padding: 20–24px`, `gap: 10–12px`), bold heading (`18–20px`), `text2` body (`14px`, `lineHeight: 20`), and primary CTA (`Browse all words`) when actionable. Search no-results instead leads with `Suggest “<query>”` (opens `FeedbackSheet` in new-word mode), with `Browse all words` as an outlined secondary button. When results show but none is an exact match, a quiet card row below the list reads `Can’t find it? Suggest “<query>”` and opens the same sheet.
  - Bottom sheets (`ReviewerSignInModal`, `ManageReviewersScreen`, `FeedbackSheet`): component-local scrim (`rgba(0,0,0,0.45)`) backdrop, `surface` sheet with `RADII.lg` (`16px`) top corners, `36×4px` grab handle, `16px` padding (`24px` bottom). Sheets with text inputs must wrap in `KeyboardAvoidingView`, scroll form fields inside a `ScrollView` (`keyboardShouldPersistTaps="handled"`), and keep the primary CTA visible above the soft keyboard.
  - Floating toast / Undo bar: `text` background, `bg` text (`13px`), `accessibilityLiveRegion="polite"`.

```yaml
components:
  card-default:
    backgroundColor: "{colors.light.surface}"
    textColor: "{colors.light.text}"
    rounded: "{rounded.md}"
    padding: "{spacing.lg}"
  button-primary:
    backgroundColor: "{colors.light.primary}"
    textColor: "{colors.light.onPrimary}"
    typography: "{typography.body-lg}"
    rounded: "{rounded.md}"
    height: 48px
  button-secondary:
    backgroundColor: "{colors.light.primarySoft}"
    textColor: "{colors.light.primary}"
    typography: "{typography.body-md}"
    rounded: "{rounded.sm}"
    height: 44px
  input-default:
    backgroundColor: "{colors.light.surface}"
    textColor: "{colors.light.text}"
    typography: "{typography.body-md}"
    rounded: "{rounded.sm}"
    height: 44px
  badge-pill:
    backgroundColor: "{colors.light.primarySoft}"
    textColor: "{colors.light.primary}"
    typography: "{typography.label-xs}"
    rounded: "{rounded.pill}"
```

## Accessibility

- **Contrast:** Maintain WCAG 2.1 AA (`4.5:1` for normal text, `3:1` for large text and non-text input borders such as `fieldBorder`). **Never place `text3` on tonal fills** (`surface2`, `primarySoft`, or `hindiSoft`), where contrast falls below `4.5:1` (`3.42–4.29:1`); use `text2`, `primary`, or `hindi` instead (verified by automated test in `app/test/app.test.ts`).
- **Touch targets:** Minimum `44×44px` on all primary controls including WotD actions/Open, recent chips, See all, Saved filter/sort/Undo (full toast height), and Settings segments/inputs/links (`48×48px` preferred for primary CTAs and list rows; `36px` minimum only for compact reviewer row actions like `Generate code`, `Revoke`, or modal `Close` with clear separation).
- **Semantics & screen readers:**
  - Set `accessibilityRole` (`button`, `header`, `tab`) and `accessibilityState` (`disabled`, `selected`) on interactive elements.
  - Provide `accessibilityLabel` on all icon-only buttons (`Back`, `Close`, `Clear search`, `Dismiss`).
  - Use `accessibilityLiveRegion="polite"` on dynamic errors, notices, toasts, and undo bars.
  - Set `accessibilityViewIsModal` on modal bottom sheets and `accessibilityLanguage="hi-IN"` on dedicated Devanagari text (header mark and reviewer diff cells excepted).

## Do's and Don'ts

- Do pull all colors, fonts, spacing, and radii from `app/src/theme/tokens.ts` via `usePreferences().theme`; never hardcode hex values in screen components. The only approved literal color is the modal scrim (`rgba(0,0,0,0.45)`).
- Do use `devanagariLineHeight(fontSize)` (`1.55` ratio) and `NotoSansDevanagari` for dedicated Hindi text, and keep it at `>= 15px` (`>= 17px` in lists); the header mark, the reviewer diff cells, and the inline Word of the Day sentence are the approved exceptions listed under Typography.
- Do keep reader-facing Settings and Word screens calm and uncluttered (no promotional badges, no webviews, no unrequested icons on eyebrows).
- Don't add a new theme, change palette hex values, or mix sharp and rounded corners in the same card group.
- Don't distinguish expired vs. already-used vs. unknown invite codes in UI error copy.

## Needs Captain Approval

Routine UI mockups and implementation changes that follow this `DESIGN.md` can be approved without escalating. The following always require explicit captain approval:

1. **New top-level screens or routes** (new bottom tabs or new `Stack` screens).
2. **New user flows** (e.g., new onboarding, authentication, or feedback/review workflows).
3. **Brand or theme changes** (app icon artwork, palette hex tokens, font families, or new theme modes).
4. **Edits to `DESIGN.md` itself.**

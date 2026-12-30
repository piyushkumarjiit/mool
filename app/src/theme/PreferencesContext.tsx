import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { useColorScheme } from "react-native";
import { localStore, type LocalStore } from "../store/localStore";
import {
  getTheme,
  HINDI_TEXT_SCALES,
  resolveThemeMode,
  type HindiTextSize,
  type MoolTheme,
  type ThemePreference,
} from "./tokens";

export interface PreferencesValue {
  theme: MoolTheme;
  themePreference: ThemePreference;
  hindiTextSize: HindiTextSize;
  hindiScale: number;
  showTransliteration: boolean;
  useVoiceClips: boolean;
  hydrated: boolean;
  setThemePreference: (pref: ThemePreference) => void;
  setHindiTextSize: (size: HindiTextSize) => void;
  setShowTransliteration: (show: boolean) => void;
  setUseVoiceClips: (enabled: boolean) => void;
}

const PreferencesContext = createContext<PreferencesValue | null>(null);

/** Hydrates Theme, Hindi text size, and transliteration preferences from localStore. */
export function PreferencesProvider({
  children,
  store = localStore,
}: {
  children: ReactNode;
  store?: LocalStore;
}) {
  const sys = useColorScheme();
  const [themePreference, setThemePrefState] = useState<ThemePreference>("system");
  const [hindiTextSize, setHindiTextSizeState] = useState<HindiTextSize>("normal");
  const [showTransliteration, setShowTranslitState] = useState(true);
  const [useVoiceClips, setUseVoiceClipsState] = useState(true);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    let active = true;
    void Promise.all([
      store.getThemePreference(),
      store.getHindiTextSize(),
      store.getShowTransliteration(),
      store.getUseVoiceClips(),
    ])
      .then(([p, h, s, v]) => {
        if (!active) return;
        setThemePrefState(p);
        setHindiTextSizeState(h);
        setShowTranslitState(s);
        setUseVoiceClipsState(v);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setHydrated(true);
      });
    return () => {
      active = false;
    };
  }, [store]);

  const value: PreferencesValue = {
    theme: getTheme(resolveThemeMode(themePreference, sys)),
    themePreference,
    hindiTextSize,
    hindiScale: HINDI_TEXT_SCALES[hindiTextSize],
    showTransliteration,
    useVoiceClips,
    hydrated,
    setThemePreference: (pref) => {
      setThemePrefState(pref);
      store.setThemePreference(pref).catch(() => {});
    },
    setHindiTextSize: (size) => {
      setHindiTextSizeState(size);
      store.setHindiTextSize(size).catch(() => {});
    },
    setShowTransliteration: (show) => {
      setShowTranslitState(show);
      store.setShowTransliteration(show).catch(() => {});
    },
    setUseVoiceClips: (enabled) => {
      setUseVoiceClipsState(enabled);
      store.setUseVoiceClips(enabled).catch(() => {});
    },
  };

  return <PreferencesContext.Provider value={value}>{children}</PreferencesContext.Provider>;
}

const noop = () => {};

/** Read current theme & display preferences, falling back to OS/defaults outside a provider. */
export function usePreferences(): PreferencesValue {
  const ctx = useContext(PreferencesContext);
  const sys = useColorScheme();
  if (ctx) return ctx;
  return {
    theme: getTheme(resolveThemeMode("system", sys)),
    themePreference: "system",
    hindiTextSize: "normal",
    hindiScale: HINDI_TEXT_SCALES.normal,
    showTransliteration: true,
    useVoiceClips: true,
    hydrated: true,
    setThemePreference: noop,
    setHindiTextSize: noop,
    setShowTransliteration: noop,
    setUseVoiceClips: noop,
  };
}

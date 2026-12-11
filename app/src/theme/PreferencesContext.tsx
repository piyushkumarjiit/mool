import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { useColorScheme } from "react-native";
import { localStore, type LocalStore } from "../store/localStore";
import { getTheme, resolveThemeMode, type MoolTheme, type ThemePreference } from "./tokens";

export interface PreferencesValue {
  theme: MoolTheme;
  themePreference: ThemePreference;
  showTransliteration: boolean;
  setThemePreference: (pref: ThemePreference) => void;
  setShowTransliteration: (show: boolean) => void;
}

const PreferencesContext = createContext<PreferencesValue | null>(null);

/** Hydrates Theme and transliteration preferences from localStore and shares them app-wide. */
export function PreferencesProvider({
  children,
  store = localStore,
}: {
  children: ReactNode;
  store?: LocalStore;
}) {
  const sys = useColorScheme();
  const [themePreference, setThemePrefState] = useState<ThemePreference>("system");
  const [showTransliteration, setShowTranslitState] = useState(true);

  useEffect(() => {
    let active = true;
    void store.getThemePreference().then((p) => active && setThemePrefState(p));
    void store.getShowTransliteration().then((s) => active && setShowTranslitState(s));
    return () => {
      active = false;
    };
  }, [store]);

  const value: PreferencesValue = {
    theme: getTheme(resolveThemeMode(themePreference, sys)),
    themePreference,
    showTransliteration,
    setThemePreference: (pref) => {
      setThemePrefState(pref);
      void store.setThemePreference(pref);
    },
    setShowTransliteration: (show) => {
      setShowTranslitState(show);
      void store.setShowTransliteration(show);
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
    showTransliteration: true,
    setThemePreference: noop,
    setShowTransliteration: noop,
  };
}

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { useColorScheme } from "react-native";
import { localStore, type LocalStore } from "../store/localStore";
import { getTheme, resolveThemeMode, type MoolTheme, type ThemePreference } from "./tokens";

export interface PreferencesValue {
  theme: MoolTheme;
  themePreference: ThemePreference;
  showTransliteration: boolean;
  hydrated: boolean;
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
  const [hydrated, setHydrated] = useState(false);
  const userSet = useRef({ theme: false, translit: false });

  useEffect(() => {
    let active = true;
    void Promise.all([store.getThemePreference(), store.getShowTransliteration()])
      .then(([p, s]) => {
        if (!active) return;
        if (!userSet.current.theme) setThemePrefState(p);
        if (!userSet.current.translit) setShowTranslitState(s);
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
    showTransliteration,
    hydrated,
    setThemePreference: (pref) => {
      userSet.current.theme = true;
      setThemePrefState(pref);
      store.setThemePreference(pref).catch(() => {});
    },
    setShowTransliteration: (show) => {
      userSet.current.translit = true;
      setShowTranslitState(show);
      store.setShowTransliteration(show).catch(() => {});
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
    hydrated: true,
    setThemePreference: noop,
    setShowTransliteration: noop,
  };
}

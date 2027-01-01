import { NativeTabs } from "expo-router/native-tabs";
import bookmarkIcon from "../../../assets/icons/bookmark.png";
import searchIcon from "../../../assets/icons/search.png";
import settingsIcon from "../../../assets/icons/settings.png";
import { usePreferences } from "../../theme/PreferencesContext";

const TABS = [
  { name: "index", title: "Search", sf: "magnifyingglass", src: searchIcon },
  { name: "saved", title: "Saved", sf: "bookmark", src: bookmarkIcon },
  { name: "settings", title: "Settings", sf: "gearshape", src: settingsIcon },
] as const;

export default function TabsLayout() {
  const { theme } = usePreferences();

  return (
    <NativeTabs
      backgroundColor={theme.colors.surface}
      tintColor={theme.colors.primary}
      indicatorColor={theme.colors.primarySoft}
      rippleColor={theme.colors.primarySoft}
      iconColor={{ default: theme.colors.text3, selected: theme.colors.primary }}
      labelStyle={{
        default: { color: theme.colors.text3 },
        selected: { color: theme.colors.primary },
      }}
    >
      {TABS.map((t) => (
        <NativeTabs.Trigger key={t.name} name={t.name}>
          <NativeTabs.Trigger.Icon sf={t.sf} src={t.src} />
          <NativeTabs.Trigger.Label>{t.title}</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>
      ))}
    </NativeTabs>
  );
}

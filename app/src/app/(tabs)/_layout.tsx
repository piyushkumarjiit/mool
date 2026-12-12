import { NativeTabs } from "expo-router/native-tabs";
import { usePreferences } from "../../theme/PreferencesContext";

const TABS = [
  { name: "index", title: "Search", sf: "magnifyingglass", md: "search" },
  { name: "saved", title: "Saved", sf: "bookmark", md: "bookmark" },
  { name: "settings", title: "Settings", sf: "gearshape", md: "settings" },
] as const;

export default function TabsLayout() {
  const { theme } = usePreferences();

  return (
    <NativeTabs
      backgroundColor={theme.colors.surface}
      tintColor={theme.colors.primary}
      iconColor={{ default: theme.colors.text3, selected: theme.colors.primary }}
      labelStyle={{
        default: { color: theme.colors.text3 },
        selected: { color: theme.colors.primary },
      }}
    >
      {TABS.map((t) => (
        <NativeTabs.Trigger key={t.name} name={t.name}>
          <NativeTabs.Trigger.Icon sf={t.sf} md={t.md} />
          <NativeTabs.Trigger.Label>{t.title}</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>
      ))}
    </NativeTabs>
  );
}

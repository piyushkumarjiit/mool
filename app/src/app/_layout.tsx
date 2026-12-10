import { useFonts } from "expo-font";
import { NativeTabs } from "expo-router/native-tabs";
import { StatusBar } from "expo-status-bar";
import { useColorScheme } from "react-native";
import boldFont from "../../assets/fonts/NotoSansDevanagari-Bold.ttf";
import regularFont from "../../assets/fonts/NotoSansDevanagari-Regular.ttf";
import semiBoldFont from "../../assets/fonts/NotoSansDevanagari-SemiBold.ttf";
import { SnapshotProvider } from "../snapshot/SnapshotContext";
import { FONT_FAMILIES, getTheme, resolveThemeMode } from "../theme/tokens";

const TABS = [
  { name: "index", title: "Search", sf: "magnifyingglass", md: "search" },
  { name: "saved", title: "Saved", sf: "bookmark", md: "bookmark" },
  { name: "settings", title: "Settings", sf: "gearshape", md: "settings" },
] as const;

export default function RootLayout() {
  const theme = getTheme(resolveThemeMode("system", useColorScheme()));
  const [fontsLoaded, fontError] = useFonts({
    [FONT_FAMILIES.regular]: regularFont,
    [FONT_FAMILIES.semiBold]: semiBoldFont,
    [FONT_FAMILIES.bold]: boldFont,
  });

  if (!fontsLoaded && !fontError) return null;

  return (
    <SnapshotProvider>
      <StatusBar style={theme.mode === "dark" ? "light" : "dark"} />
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
    </SnapshotProvider>
  );
}

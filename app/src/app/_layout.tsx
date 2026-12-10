import { Ionicons } from "@expo/vector-icons";
import { useFonts } from "expo-font";
import { Tabs } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useColorScheme } from "react-native";
import boldFont from "../../assets/fonts/NotoSansDevanagari-Bold.ttf";
import regularFont from "../../assets/fonts/NotoSansDevanagari-Regular.ttf";
import semiBoldFont from "../../assets/fonts/NotoSansDevanagari-SemiBold.ttf";
import { FONT_FAMILIES, getTheme, resolveThemeMode } from "../theme/tokens";

const TABS = [
  { name: "index", title: "Search", icon: "search" },
  { name: "saved", title: "Saved", icon: "bookmark" },
  { name: "settings", title: "Settings", icon: "settings" },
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
    <>
      <StatusBar style={theme.mode === "dark" ? "light" : "dark"} />
      <Tabs
        screenOptions={{
          headerStyle: { backgroundColor: theme.colors.bg },
          headerTintColor: theme.colors.text,
          headerShadowVisible: false,
          tabBarStyle: {
            backgroundColor: theme.colors.surface,
            borderTopColor: theme.colors.hairline,
          },
          tabBarActiveTintColor: theme.colors.primary,
          tabBarInactiveTintColor: theme.colors.text3,
        }}
      >
        {TABS.map((t) => (
          <Tabs.Screen
            key={t.name}
            name={t.name}
            options={{
              title: t.title,
              tabBarIcon: ({ color, size }) => (
                <Ionicons
                  name={t.icon}
                  size={size}
                  color={typeof color === "string" ? color : theme.colors.text3}
                />
              ),
            }}
          />
        ))}
      </Tabs>
    </>
  );
}

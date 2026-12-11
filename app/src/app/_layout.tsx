import { useFonts } from "expo-font";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import boldFont from "../../assets/fonts/NotoSansDevanagari-Bold.ttf";
import regularFont from "../../assets/fonts/NotoSansDevanagari-Regular.ttf";
import semiBoldFont from "../../assets/fonts/NotoSansDevanagari-SemiBold.ttf";
import { SnapshotProvider } from "../snapshot/SnapshotContext";
import { PreferencesProvider, usePreferences } from "../theme/PreferencesContext";
import { FONT_FAMILIES } from "../theme/tokens";

function RootStack() {
  const { theme, hydrated } = usePreferences();
  if (!hydrated) return null;
  return (
    <>
      <StatusBar style={theme.mode === "dark" ? "light" : "dark"} />
      <Stack
        screenOptions={{ headerShown: false, contentStyle: { backgroundColor: theme.colors.bg } }}
      >
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="all-words" />
        <Stack.Screen name="recent" />
        <Stack.Screen name="word/[id]" />
      </Stack>
    </>
  );
}

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts({
    [FONT_FAMILIES.regular]: regularFont,
    [FONT_FAMILIES.semiBold]: semiBoldFont,
    [FONT_FAMILIES.bold]: boldFont,
  });

  if (!fontsLoaded && !fontError) return null;

  return (
    <SnapshotProvider>
      <PreferencesProvider>
        <RootStack />
      </PreferencesProvider>
    </SnapshotProvider>
  );
}

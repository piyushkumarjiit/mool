import { useFonts } from "expo-font";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useEffect, useState } from "react";
import { ActivityIndicator, AppState, useColorScheme, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import boldFont from "../../assets/fonts/NotoSansDevanagari-Bold.ttf";
import regularFont from "../../assets/fonts/NotoSansDevanagari-Regular.ttf";
import semiBoldFont from "../../assets/fonts/NotoSansDevanagari-SemiBold.ttf";
import { flushFeedbackQueue } from "../feedback/feedbackApi";
import { SnapshotProvider, useSnapshot } from "../snapshot/SnapshotContext";
import { preloadBundledSnapshot } from "../snapshot/loader";
import { PreferencesProvider, usePreferences } from "../theme/PreferencesContext";
import { DARK_COLORS, FONT_FAMILIES, LIGHT_COLORS } from "../theme/tokens";

function RootStack() {
  const { theme, hydrated } = usePreferences();
  const { checkForUpdatesIfDue } = useSnapshot();
  const insets = useSafeAreaInsets();
  useEffect(() => {
    void checkForUpdatesIfDue();
    void flushFeedbackQueue();
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        void checkForUpdatesIfDue();
        void flushFeedbackQueue();
      }
    });
    return () => sub.remove();
  }, [checkForUpdatesIfDue]);
  if (!hydrated) return null;
  return (
    <>
      <StatusBar style={theme.mode === "dark" ? "light" : "dark"} />
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: theme.colors.bg, paddingTop: insets.top },
        }}
      >
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="all-words" />
        <Stack.Screen name="recent" />
        <Stack.Screen name="review" />
        <Stack.Screen name="manage-reviewers" />
        <Stack.Screen name="word/[id]" />
      </Stack>
    </>
  );
}

export default function RootLayout() {
  const colorScheme = useColorScheme();
  const loadingBg = colorScheme === "dark" ? DARK_COLORS.bg : LIGHT_COLORS.bg;
  const indicatorColor = colorScheme === "dark" ? DARK_COLORS.primary : LIGHT_COLORS.primary;
  const [fontsLoaded, fontError] = useFonts({
    [FONT_FAMILIES.regular]: regularFont,
    [FONT_FAMILIES.semiBold]: semiBoldFont,
    [FONT_FAMILIES.bold]: boldFont,
  });
  const [snapshotReady, setSnapshotReady] = useState(false);
  const [snapshotError, setSnapshotError] = useState<Error | null>(null);
  useEffect(() => {
    void preloadBundledSnapshot().then(
      () => setSnapshotReady(true),
      (err: Error) => setSnapshotError(err),
    );
  }, []);

  if (snapshotError) throw snapshotError;
  if (!fontsLoaded && !fontError) return null;
  if (!snapshotReady) {
    return (
      <View
        accessibilityLabel="Loading dictionary"
        style={{
          flex: 1,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: loadingBg,
        }}
      >
        <ActivityIndicator size="large" color={indicatorColor} />
      </View>
    );
  }

  return (
    <SnapshotProvider>
      <PreferencesProvider>
        <RootStack />
      </PreferencesProvider>
    </SnapshotProvider>
  );
}

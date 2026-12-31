import { useFonts } from "expo-font";
import { Stack } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { useEffect, useState } from "react";
import { AppState } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import boldFont from "../../assets/fonts/NotoSansDevanagari-Bold.ttf";
import regularFont from "../../assets/fonts/NotoSansDevanagari-Regular.ttf";
import semiBoldFont from "../../assets/fonts/NotoSansDevanagari-SemiBold.ttf";
import { flushFeedbackQueue } from "../feedback/feedbackApi";
import { SnapshotProvider, useSnapshot } from "../snapshot/SnapshotContext";
import { preloadBundledSnapshot } from "../snapshot/loader";
import { PreferencesProvider, usePreferences } from "../theme/PreferencesContext";
import { FONT_FAMILIES } from "../theme/tokens";

void SplashScreen.preventAutoHideAsync().catch(() => {});

function RootStack() {
  const { theme } = usePreferences();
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

function RootLayoutGate() {
  const { hydrated } = usePreferences();
  const [fontsLoaded, fontError] = useFonts({
    [FONT_FAMILIES.regular]: regularFont,
    [FONT_FAMILIES.semiBold]: semiBoldFont,
    [FONT_FAMILIES.bold]: boldFont,
  });
  const [snapshotReady, setSnapshotReady] = useState(false);
  const [snapshotError, setSnapshotError] = useState<Error | null>(null);
  useEffect(() => {
    void preloadBundledSnapshot({ lazyIndex: true }).then(
      () => setSnapshotReady(true),
      (err: Error) => {
        void SplashScreen.hideAsync().catch(() => {});
        setSnapshotError(err);
      },
    );
  }, []);

  const ready = (fontsLoaded || Boolean(fontError)) && snapshotReady && hydrated;
  useEffect(() => {
    if (ready) {
      void SplashScreen.hideAsync().catch(() => {});
    }
  }, [ready]);

  if (snapshotError) throw snapshotError;
  if (!ready) return null;

  return (
    <SnapshotProvider lazyIndex>
      <RootStack />
    </SnapshotProvider>
  );
}

export default function RootLayout() {
  return (
    <PreferencesProvider>
      <RootLayoutGate />
    </PreferencesProvider>
  );
}

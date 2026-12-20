import { useState } from "react";
import { Redirect } from "expo-router";
import { Pressable, Text, View } from "react-native";
import { FeedbackSheet } from "../components/FeedbackSheet";
import { usePreferences } from "../theme/PreferencesContext";
import { RADII, SPACING } from "../theme/tokens";

function FeedbackTestHarness() {
  const { theme } = usePreferences();
  const c = theme.colors;
  const [mode, setMode] = useState<"fix" | "new_word" | null>(null);
  const btn = {
    borderRadius: RADII.md,
    paddingVertical: SPACING.md,
    alignItems: "center" as const,
  };

  return (
    <View
      style={{
        flex: 1,
        justifyContent: "center",
        padding: SPACING.xl,
        gap: SPACING.md,
        backgroundColor: c.bg,
      }}
    >
      <Text style={{ fontSize: 18, fontWeight: "700", color: c.text }}>
        Feedback Sheet Test Harness
      </Text>
      <Pressable
        accessibilityLabel="Open fix sheet"
        accessibilityRole="button"
        onPress={() => setMode("fix")}
        style={[btn, { backgroundColor: c.primary }]}
      >
        <Text style={{ fontSize: 15, fontWeight: "700", color: c.onPrimary }}>Open fix sheet</Text>
      </Pressable>
      <Pressable
        accessibilityLabel="Open new word sheet"
        accessibilityRole="button"
        onPress={() => setMode("new_word")}
        style={[btn, { backgroundColor: c.surface2, borderColor: c.border, borderWidth: 1 }]}
      >
        <Text style={{ fontSize: 15, fontWeight: "700", color: c.text }}>Open new word sheet</Text>
      </Pressable>
      <FeedbackSheet
        entryId="hospital"
        headword="hospital"
        hindiDisplay="चिकित्सालय"
        mode="fix"
        onClose={() => setMode(null)}
        senseId="s1"
        senseLabel="Sense 1 (noun)"
        visible={mode === "fix"}
      />
      <FeedbackSheet
        initialHeadword="stethoscope"
        mode="new_word"
        onClose={() => setMode(null)}
        visible={mode === "new_word"}
      />
    </View>
  );
}

const LOCAL_RELAY_HOSTS = new Set(["10.0.2.2", "localhost", "127.0.0.1"]);

/** Return true when test routes are explicitly enabled or the build targets a local mock relay. */
export function isTestRouteEnabled(
  flag = process.env.EXPO_PUBLIC_ENABLE_TEST_ROUTES,
  relayUrl = process.env.EXPO_PUBLIC_RELAY_URL,
): boolean {
  if (flag === "1") return true;
  if (!relayUrl) return false;
  try {
    return LOCAL_RELAY_HOSTS.has(new URL(relayUrl).hostname);
  } catch {
    return false;
  }
}

/** Test-only harness route to launch FeedbackSheet directly in device UI tests. */
export default function FeedbackTestRoute() {
  if (!isTestRouteEnabled()) {
    return <Redirect href="/" />;
  }
  return <FeedbackTestHarness />;
}

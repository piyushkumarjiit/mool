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

/** Test-only harness route to launch FeedbackSheet directly in device UI tests. */
export default function FeedbackTestRoute() {
  if (process.env.EXPO_PUBLIC_ENABLE_TEST_ROUTES !== "1") {
    return <Redirect href="/" />;
  }
  return <FeedbackTestHarness />;
}

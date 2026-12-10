import { useLocalSearchParams, useRouter } from "expo-router";
import { Pressable, StyleSheet, Text, View, useColorScheme } from "react-native";
import { useSnapshot } from "../../snapshot/SnapshotContext";
import { getTheme, resolveThemeMode } from "../../theme/tokens";

/** Minimal word route placeholder for PR 13; full word page lands in PR 14. */
export default function WordPlaceholderScreen() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const router = useRouter();
  const theme = getTheme(resolveThemeMode("system", useColorScheme()));
  const { entries } = useSnapshot();
  const entry = entries.find((item) => item.entry_id === id || item.headword === id);

  return (
    <View style={[s.root, { backgroundColor: theme.colors.bg }]}>
      <Pressable accessibilityLabel="Back" onPress={() => router.back()} style={s.back}>
        <Text style={{ color: theme.colors.text, fontSize: 18, fontWeight: "600" }}>←</Text>
      </Pressable>
      <View style={s.center}>
        <Text
          accessibilityRole="header"
          style={{ color: theme.colors.text, fontSize: 28, fontWeight: "700" }}
        >
          {entry?.headword ?? "Word not found"}
        </Text>
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  root: { flex: 1 },
  back: { paddingHorizontal: 18, paddingVertical: 14, alignSelf: "flex-start" },
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: 20 },
});

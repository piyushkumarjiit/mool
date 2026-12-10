import { StyleSheet, Text, View, useColorScheme } from "react-native";
import { useSnapshot } from "../snapshot/SnapshotContext";
import { getTheme, resolveThemeMode } from "../theme/tokens";

const SAMPLE_QUERY = "hospital";

export default function SearchTab() {
  const theme = getTheme(resolveThemeMode("system", useColorScheme()));
  const { index } = useSnapshot();
  const top = index.search(SAMPLE_QUERY)[0]?.entry;
  return (
    <View style={[styles.container, { backgroundColor: theme.colors.bg }]}>
      <Text style={[styles.title, { color: theme.colors.text }]}>
        {top?.headword ?? "No match"}
      </Text>
      <Text
        style={[
          styles.hindi,
          {
            color: theme.colors.hindi,
            fontFamily: theme.fonts.semiBold,
            lineHeight: theme.devanagariLineHeight(28),
          },
        ]}
      >
        {top?.published_revision.payload.senses[0]?.formal_hindi.devanagari ?? ""}
      </Text>
      <Text style={[styles.sub, { color: theme.colors.text2 }]}>
        {index.size} words available offline
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, alignItems: "center", justifyContent: "center", padding: 20 },
  title: { fontSize: 24, fontWeight: "700", marginBottom: 8 },
  hindi: { fontSize: 28 },
  sub: { fontSize: 14, marginTop: 8 },
});

import type { Entry } from "@mool/schema";
import { useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { Alert, Pressable, ScrollView, StyleSheet, Text, View, useColorScheme } from "react-native";
import { useSnapshot } from "../snapshot/SnapshotContext";
import { localStore, type LocalStore } from "../store/localStore";
import { getTheme, resolveThemeMode } from "../theme/tokens";

/** Recent: words opened on this phone, newest first; Clear asks first; M10 empty state. */
export function RecentScreen({ store = localStore }: { store?: LocalStore }) {
  const router = useRouter();
  const theme = getTheme(resolveThemeMode("system", useColorScheme()));
  const c = theme.colors;
  const { entries } = useSnapshot();
  const [ids, setIds] = useState<string[] | null>(null);
  const [keepHistory, setKeepHistory] = useState(true);

  useEffect(() => {
    let active = true;
    void Promise.all([store.getRecents(), store.getKeepHistory()]).then(([r, k]) => {
      if (!active) return;
      setIds(r);
      setKeepHistory(k);
    });
    return () => {
      active = false;
    };
  }, [store]);

  const byId = new Map(entries.map((e) => [e.entry_id, e]));
  const items = (ids ?? []).map((id) => byId.get(id)).filter((e): e is Entry => !!e);
  const clear = () =>
    Alert.alert("Clear search history?", "Recent words on this phone will be removed.", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Clear",
        style: "destructive",
        onPress: () => void store.clearRecents().then(() => setIds([])),
      },
    ]);
  const hindiStyle = {
    color: c.hindi,
    fontFamily: theme.fonts.semiBold,
    fontSize: 17,
    lineHeight: theme.devanagariLineHeight(17),
  };

  return (
    <View style={[s.f1, { backgroundColor: c.bg }]}>
      <View style={[s.appbar, { borderBottomColor: c.hairline }]}>
        <Pressable accessibilityLabel="Back" onPress={() => router.back()} style={s.ib}>
          <Text style={[s.b6, { color: c.text, fontSize: 18 }]}>←</Text>
        </Pressable>
        <Text accessibilityRole="header" style={[s.title, { color: c.text }]}>
          Recent
        </Text>
        {items.length > 0 && (
          <Pressable accessibilityLabel="Clear search history" onPress={clear} style={s.ib}>
            <Text style={[s.b6, { color: c.danger, fontSize: 15 }]}>Clear</Text>
          </Pressable>
        )}
      </View>
      {ids !== null && items.length === 0 ? (
        <View style={s.empty}>
          <Text style={[s.emptyTitle, { color: c.text }]}>No recent words</Text>
          <Text style={[s.emptySub, { color: c.text2 }]}>
            {keepHistory
              ? "Words you open appear here. History is kept only on this phone."
              : "Search history is off. Turn it on in Settings."}
          </Text>
        </View>
      ) : (
        <ScrollView contentContainerStyle={{ paddingBottom: 24 }}>
          {items.map((entry) => (
            <Pressable
              key={entry.entry_id}
              onPress={() =>
                router.push({ pathname: "/word/[id]", params: { id: entry.entry_id } })
              }
              style={[s.row, { backgroundColor: c.surface, borderBottomColor: c.hairline }]}
            >
              <Text style={[s.rt, { color: c.text }]}>{entry.headword}</Text>
              <Text accessibilityLanguage="hi-IN" style={hindiStyle}>
                {entry.published_revision.payload.senses[0]?.formal_hindi.devanagari ?? ""}
              </Text>
            </Pressable>
          ))}
          <Text style={[s.note, { color: c.text2 }]}>
            History is kept only on this phone. Turn it off in Settings.
          </Text>
        </ScrollView>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  f1: { flex: 1 },
  b6: { fontWeight: "600" },
  appbar: { flexDirection: "row", alignItems: "center", padding: 12, borderBottomWidth: 1, gap: 8 },
  title: { flex: 1, fontSize: 18, fontWeight: "700" },
  ib: { minHeight: 44, minWidth: 44, alignItems: "center", justifyContent: "center" },
  row: {
    flexDirection: "row",
    alignItems: "center",
    padding: 14,
    minHeight: 48,
    borderBottomWidth: 1,
    gap: 12,
  },
  rt: { flex: 1, fontSize: 16, fontWeight: "600" },
  note: { fontSize: 13, textAlign: "center", padding: 16 },
  empty: { flex: 1, alignItems: "center", justifyContent: "center", padding: 32 },
  emptyTitle: { fontSize: 20, fontWeight: "700", marginBottom: 8 },
  emptySub: { fontSize: 15, textAlign: "center", lineHeight: 22 },
});

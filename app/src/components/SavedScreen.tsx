import type { Entry } from "@mool/schema";
import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  Animated,
  PanResponder,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  useColorScheme,
} from "react-native";
import { buildSavedSections, type SavedSort } from "../search/searchModel";
import { useSnapshot } from "../snapshot/SnapshotContext";
import { localStore, type LocalStore } from "../store/localStore";
import { getTheme, resolveThemeMode } from "../theme/tokens";

export const UNDO_MS = 5000;
const SWIPE_REMOVE_PX = 80;

type Colors = ReturnType<typeof getTheme>["colors"];

interface SwipeRowProps {
  entry: Entry;
  c: Colors;
  hindiStyle: object;
  onOpen: () => void;
  onRemove: () => void;
}

/** One saved word: tap opens it, swipe left (or the screen-reader "Remove" action) removes it. */
function SwipeRow({ entry, c, hindiStyle, onOpen, onRemove }: SwipeRowProps) {
  const dx = useRef(new Animated.Value(0)).current;
  // The PanResponder is created once; read the latest onRemove through a ref.
  const removeRef = useRef(onRemove);
  removeRef.current = onRemove;
  const pan = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_e, g) => Math.abs(g.dx) > 10 && Math.abs(g.dx) > Math.abs(g.dy),
      // Offset from where the drag was granted. Not g.dx: on web, Chrome can deliver the previous
      // swipe's last touchmove late, and PanResponder adds it into g.dx for the whole next drag.
      onPanResponderMove: (_e, g) => dx.setValue(Math.min(0, g.moveX - g.x0)),
      onPanResponderRelease: (_e, g) => {
        if (g.moveX - g.x0 <= -SWIPE_REMOVE_PX) removeRef.current();
        Animated.spring(dx, { toValue: 0, useNativeDriver: true }).start();
      },
      onPanResponderTerminate: () =>
        Animated.spring(dx, { toValue: 0, useNativeDriver: true }).start(),
    }),
  ).current;
  const sense = entry.published_revision.payload.senses[0];
  const devanagari = sense?.formal_hindi.devanagari ?? "";
  return (
    <View style={{ backgroundColor: c.danger }}>
      <Text style={[s.act, { color: c.onPrimary }]} importantForAccessibility="no">
        Remove
      </Text>
      <Animated.View style={{ transform: [{ translateX: dx }] }} {...pan.panHandlers}>
        <Pressable
          accessibilityLabel={`${entry.headword}, ${devanagari}. Swipe actions available`}
          accessibilityActions={[{ name: "remove", label: "Remove" }]}
          onAccessibilityAction={(e) => e.nativeEvent.actionName === "remove" && onRemove()}
          onPress={onOpen}
          style={[s.row, { backgroundColor: c.surface, borderBottomColor: c.hairline }]}
        >
          <View style={s.f1}>
            <Text style={[s.rt, { color: c.text }]}>{entry.headword}</Text>
            {sense ? <Text style={[s.sub, { color: c.text2 }]}>{sense.pos}</Text> : null}
          </View>
          <Text accessibilityLanguage="hi-IN" style={hindiStyle}>
            {devanagari}
          </Text>
        </Pressable>
      </Animated.View>
    </View>
  );
}

/** Saved tab (N3): filter, A–Z / Newest sort, swipe to remove with a 5 s Undo, M10 empty state. */
export function SavedScreen({ store = localStore }: { store?: LocalStore }) {
  const router = useRouter();
  const theme = getTheme(resolveThemeMode("system", useColorScheme()));
  const c = theme.colors;
  const { entries } = useSnapshot();
  const [ids, setIds] = useState<string[] | null>(null);
  const [filter, setFilter] = useState("");
  const [sort, setSort] = useState<SavedSort>("az");
  const [undo, setUndo] = useState<{ id: string; index: number; headword: string } | null>(null);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      void store.getSavedIds().then((next) => active && setIds(next));
      return () => {
        active = false;
      };
    }, [store]),
  );

  useEffect(() => {
    if (!undo) return;
    const t = setTimeout(() => setUndo(null), UNDO_MS);
    return () => clearTimeout(t);
  }, [undo]);

  const remove = (entry: Entry) => {
    const index = (ids ?? []).indexOf(entry.entry_id);
    setIds((cur) => (cur ?? []).filter((id) => id !== entry.entry_id));
    setUndo({ id: entry.entry_id, index, headword: entry.headword });
    void store.removeSavedWord(entry.entry_id);
  };
  const undoRemove = () => {
    if (!undo) return;
    const { id, index } = undo;
    setUndo(null);
    void store.restoreSavedWord(id, index).then(setIds);
  };

  const all = ids ?? [];
  const total = buildSavedSections(all, entries, "", "newest")[0]?.data.length ?? 0;
  const sections = buildSavedSections(all, entries, filter, sort);
  const hindiStyle = {
    color: c.hindi,
    fontFamily: theme.fonts.semiBold,
    fontSize: 17,
    lineHeight: theme.devanagariLineHeight(17),
  };
  const segBtn = (value: SavedSort, label: string) => (
    <Pressable
      accessibilityLabel={`Sort ${label}`}
      accessibilityState={{ selected: sort === value }}
      onPress={() => setSort(value)}
      style={[s.segBtn, sort === value && { backgroundColor: c.surface }]}
    >
      <Text style={[s.b6, { color: sort === value ? c.text : c.text2 }]}>{label}</Text>
    </Pressable>
  );

  return (
    <View style={[s.f1, { backgroundColor: c.bg }]}>
      <View style={s.appbar}>
        <Text accessibilityRole="header" style={[s.title, { color: c.text }]}>
          Saved
        </Text>
        <Pressable accessibilityLabel="Recent" onPress={() => router.push("/recent")} style={s.ib}>
          <Text style={[s.b6, { color: c.primary, fontSize: 15 }]}>Recent</Text>
        </Pressable>
      </View>
      {ids !== null && total === 0 ? (
        <View style={s.empty}>
          <Text style={[s.emptyTitle, { color: c.text }]}>No saved words yet</Text>
          <Text style={[s.emptySub, { color: c.text2 }]}>
            Tap Save on any word to keep it here. Saved words stay on this phone and work offline.
          </Text>
          <Pressable
            onPress={() => router.push("/")}
            style={[s.cta, { backgroundColor: c.primary }]}
          >
            <Text style={[s.b6, { color: c.onPrimary, fontSize: 15 }]}>Search a word</Text>
          </Pressable>
        </View>
      ) : (
        <ScrollView contentContainerStyle={{ paddingBottom: 96 }}>
          <View style={{ paddingHorizontal: 16 }}>
            <TextInput
              value={filter}
              onChangeText={setFilter}
              placeholder={`Filter ${total} saved words`}
              placeholderTextColor={c.text3}
              accessibilityLabel="Filter saved words"
              autoCapitalize="none"
              autoCorrect={false}
              style={[
                s.filter,
                { color: c.text, backgroundColor: c.surface, borderColor: c.fieldBorder },
              ]}
            />
            <View style={[s.seg, { borderColor: c.hairline }]}>
              {segBtn("az", "A–Z")}
              {segBtn("newest", "Newest")}
            </View>
          </View>
          {ids !== null && sections.length === 0 && (
            <Text style={[s.note, { color: c.text2 }]}>No saved words match “{filter.trim()}”.</Text>
          )}
          {sections.map((sec) => (
            <View key={sec.title}>
              {sort === "az" && (
                <Text style={[s.secHead, { color: c.text2, backgroundColor: c.bg }]}>
                  {sec.title}
                </Text>
              )}
              {sec.data.map((entry) => (
                <SwipeRow
                  key={entry.entry_id}
                  entry={entry}
                  c={c}
                  hindiStyle={hindiStyle}
                  onOpen={() =>
                    router.push({ pathname: "/word/[id]", params: { id: entry.entry_id } })
                  }
                  onRemove={() => remove(entry)}
                />
              ))}
            </View>
          ))}
          <Text style={[s.note, { color: c.text2 }]}>Saved words stay on this phone.</Text>
        </ScrollView>
      )}
      {undo && (
        <View accessibilityRole="alert" style={[s.snack, { backgroundColor: c.text }]}>
          <Text style={[s.f1, { color: c.bg, fontSize: 14 }]}>Removed “{undo.headword}”</Text>
          <Pressable accessibilityLabel="Undo" onPress={undoRemove} style={s.ib}>
            <Text style={[s.b6, { color: c.bg, fontSize: 15 }]}>Undo</Text>
          </Pressable>
        </View>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  f1: { flex: 1 },
  b6: { fontWeight: "600" },
  appbar: { flexDirection: "row", alignItems: "center", padding: 16, paddingBottom: 8 },
  title: { flex: 1, fontSize: 24, fontWeight: "700" },
  ib: { minHeight: 44, minWidth: 44, alignItems: "center", justifyContent: "center" },
  filter: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, height: 44, fontSize: 16 },
  seg: { flexDirection: "row", borderWidth: 1, borderRadius: 10, padding: 2, marginVertical: 10 },
  segBtn: { flex: 1, alignItems: "center", paddingVertical: 8, borderRadius: 8 },
  secHead: { fontSize: 13, fontWeight: "700", paddingHorizontal: 16, paddingVertical: 6 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    padding: 14,
    minHeight: 56,
    borderBottomWidth: 1,
    gap: 12,
  },
  rt: { fontSize: 16, fontWeight: "600" },
  sub: { fontSize: 13, marginTop: 2 },
  act: {
    position: "absolute",
    right: 16,
    top: 0,
    bottom: 0,
    textAlignVertical: "center",
    fontWeight: "700",
    lineHeight: 56,
  },
  note: { fontSize: 13, textAlign: "center", padding: 16 },
  empty: { flex: 1, alignItems: "center", justifyContent: "center", padding: 32 },
  emptyTitle: { fontSize: 20, fontWeight: "700", marginBottom: 8 },
  emptySub: { fontSize: 15, textAlign: "center", lineHeight: 22 },
  cta: { marginTop: 20, paddingHorizontal: 20, paddingVertical: 12, borderRadius: 12 },
  snack: {
    position: "absolute",
    left: 16,
    right: 16,
    bottom: 16,
    flexDirection: "row",
    alignItems: "center",
    borderRadius: 12,
    paddingLeft: 16,
    paddingRight: 4,
  },
});

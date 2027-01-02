import type { Entry } from "@mool/schema";
import * as Haptics from "expo-haptics";
import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  Alert,
  Animated,
  PanResponder,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useReducedMotion } from "../hooks/useReducedMotion";
import { useSnapshot } from "../snapshot/SnapshotContext";
import { localStore, type LocalStore } from "../store/localStore";
import { usePreferences } from "../theme/PreferencesContext";
import { FONT_FAMILIES, type MoolTheme } from "../theme/tokens";
import { ContentColumn } from "./ContentColumn";
import { Icon } from "./Icon";

type SortMode = "recent" | "az";

function matches(entry: Entry, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  if (entry.headword.toLowerCase().includes(q)) return true;
  const f = entry.published_revision.payload.senses[0]?.formal_hindi;
  return Boolean(
    f && (f.devanagari.includes(q) || f.transliteration_simple.toLowerCase().includes(q)),
  );
}

function SwipeRow({
  entry,
  theme,
  hindiScale,
  showTransliteration,
  showRemoveButton,
  removeLabel,
  reducedMotion,
  top,
  onPress,
  onRemove,
}: {
  entry: Entry;
  theme: MoolTheme;
  hindiScale: number;
  showTransliteration: boolean;
  showRemoveButton: boolean;
  removeLabel: string;
  reducedMotion: boolean;
  top: boolean;
  onPress: () => void;
  onRemove: () => void;
}) {
  const c = theme.colors;
  const tx = useRef(new Animated.Value(0)).current;
  const removeRef = useRef(onRemove);
  removeRef.current = onRemove;
  const reducedMotionRef = useRef(reducedMotion);
  reducedMotionRef.current = reducedMotion;
  const reset = () => {
    if (reducedMotionRef.current) {
      tx.setValue(0);
      return;
    }
    Animated.spring(tx, { toValue: 0, useNativeDriver: true }).start();
  };
  const pan = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dx) > Math.abs(g.dy) && g.dx < -10,
      onPanResponderMove: (_, g) => g.dx < 0 && tx.setValue(Math.max(g.dx, -160)),
      onPanResponderRelease: (_, g) => {
        if (g.dx < -72) {
          if (reducedMotionRef.current) {
            tx.setValue(-360);
            removeRef.current();
            return;
          }
          // Defer removal past release so react-native-web resets touch handling for other rows.
          Animated.timing(tx, { toValue: -360, duration: 180, useNativeDriver: true }).start(
            ({ finished }) => finished && removeRef.current(),
          );
        } else reset();
      },
      onPanResponderTerminate: reset,
    }),
  ).current;
  const f = entry.published_revision.payload.senses[0]?.formal_hindi;
  const rowA11yLabel = `${entry.headword}${f?.devanagari ? `, ${f.devanagari}` : ""}`;
  return (
    <View style={[s.wrap, top && { borderTopWidth: 1, borderTopColor: c.hairline }]}>
      <View style={[s.bg, { backgroundColor: c.danger }]}>
        <Text style={[s.b7, { color: c.onPrimary, fontSize: 13 }]}>Remove</Text>
      </View>
      <Animated.View style={{ transform: [{ translateX: tx }] }} {...pan.panHandlers}>
        <View style={[s.row, { backgroundColor: c.surface }]}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={rowA11yLabel}
            onPress={onPress}
            accessibilityActions={[{ name: "remove", label: removeLabel }]}
            onAccessibilityAction={(e) =>
              e.nativeEvent.actionName === "remove" && removeRef.current()
            }
            style={s.rowMain}
          >
            <View style={[s.f1, s.minW0]}>
              <Text style={[s.b6, { color: c.text, fontSize: 16 }]}>{entry.headword}</Text>
              {showTransliteration && f?.transliteration_simple ? (
                <Text style={{ color: c.text2, fontSize: 13, fontStyle: "italic" }}>
                  {f.transliteration_simple}
                </Text>
              ) : null}
            </View>
            <Text accessibilityLanguage="hi-IN" style={[hiStyle(c.hindi, theme, hindiScale), s.rh]}>
              {f?.devanagari ?? ""}
            </Text>
          </Pressable>
          {showRemoveButton && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={removeLabel}
              onPress={() => removeRef.current()}
              style={s.removeBtn}
            >
              <Icon name="close" size={18} color={c.text2} />
            </Pressable>
          )}
        </View>
      </Animated.View>
    </View>
  );
}

const hiStyle = (color: string, t: MoolTheme, scale: number) => {
  const sz = Math.round(17 * scale);
  return {
    color,
    fontFamily: (t.fonts ?? FONT_FAMILIES).semiBold,
    fontSize: sz,
    lineHeight: t.devanagariLineHeight(sz),
    includeFontPadding: true,
  };
};

/** Shared Saved/Recent list with N3 filter, sort, deferred swipe-to-remove, Undo, and M10 states. */
function LocalWordList({ mode, store }: { mode: "saved" | "recent"; store: LocalStore }) {
  const router = useRouter();
  const { theme, showTransliteration, hindiScale = 1 } = usePreferences();
  const c = theme.colors;
  const reducedMotion = useReducedMotion();
  const { entries } = useSnapshot();
  const isSaved = mode === "saved";
  const [ids, setIds] = useState<string[]>([]);
  const [keepHistory, setKeepHistory] = useState(true);
  const [filter, setFilter] = useState("");
  const [sort, setSort] = useState<SortMode>("recent");
  const [undo, setUndo] = useState<{ entry: Entry; index: number } | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      void (isSaved ? store.getSavedIds() : store.getRecents()).then((v) => active && setIds(v));
      if (!isSaved) void store.getKeepHistory().then((k) => active && setKeepHistory(k));
      return () => {
        active = false;
      };
    }, [isSaved, store]),
  );
  useEffect(
    () => () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    },
    [],
  );

  const byId = new Map(entries.filter((e) => !e.is_archived).map((e) => [e.entry_id, e]));
  const items = ids.map((id) => byId.get(id)).filter((e): e is Entry => Boolean(e));
  const visible = items.filter((e) => matches(e, filter));
  if (isSaved && sort === "az") visible.sort((a, b) => a.headword.localeCompare(b.headword));
  const resetTimer = () => timerRef.current && clearTimeout(timerRef.current);
  const remove = (entry: Entry) => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    setIds(ids.filter((id) => id !== entry.entry_id));
    void (isSaved ? store.removeSavedWord(entry.entry_id) : store.removeRecent(entry.entry_id));
    setUndo({ entry, index: ids.indexOf(entry.entry_id) });
    resetTimer();
    timerRef.current = setTimeout(() => setUndo(null), 4000);
  };
  const clearAllRecents = () => {
    Alert.alert("Clear recent words?", "This removes recent words from this phone.", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Clear",
        style: "destructive",
        onPress: () => {
          setIds([]);
          setFilter("");
          setUndo(null);
          resetTimer();
          void store.clearRecents();
        },
      },
    ]);
  };
  const restore = () => {
    if (!undo) return;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    const { entry_id } = undo.entry;
    void (
      isSaved
        ? store.restoreSavedWord(entry_id, undo.index)
        : store.restoreRecent(entry_id, undo.index)
    ).then(setIds);
    setUndo(null);
    resetTimer();
  };

  const emptyTitle = isSaved
    ? "No saved words yet"
    : keepHistory
      ? "No recent words yet"
      : "Search history is paused";
  const emptyBody = isSaved
    ? "Tap Save on any word to keep it here. Saved words stay on this phone and work offline."
    : keepHistory
      ? "Words you open appear here automatically. Works offline."
      : "Turn on Keep search history in Settings to record words you open.";

  const savedSubtitle =
    items.length > 0
      ? `Saved on this phone · works offline · ${items.length} ${items.length === 1 ? "word" : "words"}`
      : "Saved on this phone · works offline";
  const recentSubtitle =
    items.length > 0
      ? `Stored on this phone · works offline · ${items.length} ${items.length === 1 ? "word" : "words"}`
      : "Stored on this phone · works offline";
  const isFiltering = filter.trim().length > 0 && items.length > 0;

  return (
    <View style={[s.f1, { backgroundColor: c.bg }]}>
      <ContentColumn style={s.f1}>
        <View style={[s.hdr, !isSaved && { borderBottomWidth: 1, borderBottomColor: c.hairline }]}>
          <View style={s.hdrLeft}>
            {!isSaved && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Back"
                onPress={() => router.back()}
                style={s.back}
              >
                <Icon name="back" size={20} color={c.text} />
              </Pressable>
            )}
            <Text
              accessibilityRole="header"
              style={[s.b7, { color: c.text, fontSize: isSaved ? 28 : 18 }]}
            >
              {isSaved ? "Saved" : "Recent"}
            </Text>
          </View>
          {!isSaved && items.length > 0 && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Clear recent words"
              onPress={clearAllRecents}
              style={s.clearBtn}
            >
              <Text style={[s.b6, { color: c.danger, fontSize: 14 }]}>Clear</Text>
            </Pressable>
          )}
        </View>
        <Text style={[s.sub, { color: c.text2 }]}>{isSaved ? savedSubtitle : recentSubtitle}</Text>
        {items.length > 0 && (
          <View style={s.ctrl}>
            <TextInput
              value={filter}
              onChangeText={setFilter}
              placeholder={isSaved ? "Filter saved words" : "Filter recent words"}
              placeholderTextColor={c.text3}
              accessibilityLabel={isSaved ? "Filter saved words" : "Filter recent words"}
              autoCapitalize="none"
              autoCorrect={false}
              style={[
                s.input,
                { color: c.text, backgroundColor: c.surface, borderColor: c.fieldBorder },
              ]}
            />
            {isSaved && (
              <View
                accessibilityRole="tablist"
                style={[s.seg, { borderColor: c.fieldBorder, backgroundColor: c.surface }]}
              >
                {(
                  [
                    ["recent", "Recent"],
                    ["az", "A–Z"],
                  ] as const
                ).map(([m, label]) => (
                  <Pressable
                    key={m}
                    accessibilityRole="tab"
                    accessibilityState={{ selected: sort === m }}
                    onPress={() => setSort(m)}
                    style={[s.segBtn, sort === m && { backgroundColor: c.primarySoft }]}
                  >
                    <Text style={[s.b6, { color: sort === m ? c.primary : c.text2, fontSize: 13 }]}>
                      {label}
                    </Text>
                  </Pressable>
                ))}
              </View>
            )}
            {isFiltering && (
              <Text style={[s.filterCount, { color: c.text2 }]}>
                {`Showing ${visible.length} of ${items.length}`}
              </Text>
            )}
          </View>
        )}
        <ScrollView contentContainerStyle={s.content} keyboardShouldPersistTaps="handled">
          {items.length === 0 ? (
            <View style={s.empty}>
              <View style={[s.emptyMark, { backgroundColor: c.surface2 }]}>
                <Icon name={isSaved ? "bookmark-outline" : "history"} size={28} color={c.text2} />
              </View>
              <Text style={[s.b7, { color: c.text, fontSize: 18, textAlign: "center" }]}>
                {emptyTitle}
              </Text>
              <Text style={[s.es, { color: c.text2 }]}>{emptyBody}</Text>
              {isSaved && (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => router.push("/all-words")}
                  style={[s.btn, { backgroundColor: c.primary }]}
                >
                  <Text style={[s.b6, { color: c.onPrimary, fontSize: 15 }]}>Browse all words</Text>
                </Pressable>
              )}
            </View>
          ) : visible.length === 0 ? (
            <View style={s.empty}>
              <Text style={[s.b7, { color: c.text, fontSize: 18, textAlign: "center" }]}>
                {`No ${isSaved ? "saved" : "recent"} words match “${filter.trim()}”`}
              </Text>
            </View>
          ) : (
            <View style={[s.box, { backgroundColor: c.surface, borderColor: c.hairline }]}>
              {visible.map((entry, idx) => (
                <SwipeRow
                  key={entry.entry_id}
                  entry={entry}
                  theme={theme}
                  hindiScale={hindiScale}
                  showTransliteration={showTransliteration}
                  showRemoveButton={!isSaved}
                  removeLabel={`Remove ${entry.headword} from ${mode}`}
                  reducedMotion={reducedMotion}
                  top={idx > 0}
                  onPress={() =>
                    router.push({ pathname: "/word/[id]", params: { id: entry.entry_id } })
                  }
                  onRemove={() => remove(entry)}
                />
              ))}
            </View>
          )}
        </ScrollView>
        {undo && (
          <View
            accessibilityLiveRegion="polite"
            style={[s.undo, { backgroundColor: c.text, borderColor: c.border }]}
          >
            <Text style={{ color: c.bg, fontSize: 13, flex: 1 }}>
              Removed “{undo.entry.headword}”
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Undo remove ${undo.entry.headword}`}
              onPress={restore}
              style={s.undoBtn}
            >
              <Text style={[s.b7, { color: c.primarySoft, fontSize: 13 }]}>Undo</Text>
            </Pressable>
          </View>
        )}
      </ContentColumn>
    </View>
  );
}

/** Saved tab screen. */
export const SavedScreen = ({ store = localStore }: { store?: LocalStore }) => (
  <LocalWordList mode="saved" store={store} />
);

/** Recent words screen. */
export const RecentScreen = ({ store = localStore }: { store?: LocalStore }) => (
  <LocalWordList mode="recent" store={store} />
);

const s = StyleSheet.create({
  f1: { flex: 1 },
  minW0: { minWidth: 0 },
  rh: { flexShrink: 1, maxWidth: "48%", textAlign: "right" },
  b6: { fontWeight: "600" },
  b7: { fontWeight: "700" },
  hdr: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    padding: 16,
    paddingBottom: 8,
    gap: 8,
  },
  hdrLeft: { flexDirection: "row", alignItems: "center", gap: 8, flex: 1, minWidth: 0 },
  back: {
    minWidth: 44,
    minHeight: 44,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 8,
  },
  clearBtn: { minHeight: 44, paddingHorizontal: 10, justifyContent: "center", borderRadius: 8 },
  removeBtn: {
    minWidth: 44,
    minHeight: 44,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 8,
    marginRight: -6,
  },
  sub: { fontSize: 13, paddingHorizontal: 16, paddingBottom: 6 },
  ctrl: { paddingHorizontal: 16, paddingVertical: 6, gap: 8 },
  input: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, minHeight: 44, fontSize: 15 },
  filterCount: { fontSize: 12, fontWeight: "600" },
  seg: {
    flexDirection: "row",
    borderWidth: 1,
    borderRadius: 10,
    alignSelf: "flex-start",
    overflow: "hidden",
  },
  segBtn: { paddingHorizontal: 14, minHeight: 44, justifyContent: "center" },
  content: { padding: 16, paddingTop: 6, paddingBottom: 72 },
  box: { borderWidth: 1, borderRadius: 12, overflow: "hidden" },
  wrap: { overflow: "hidden" },
  bg: {
    position: "absolute",
    inset: 0,
    alignItems: "flex-end",
    justifyContent: "center",
    paddingHorizontal: 18,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 14,
    minHeight: 48,
    gap: 12,
  },
  rowMain: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 14,
    gap: 12,
  },
  empty: { alignItems: "center", padding: 24, gap: 10 },
  emptyMark: {
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 4,
  },
  es: { fontSize: 14, textAlign: "center", lineHeight: 20 },
  btn: { paddingHorizontal: 20, minHeight: 46, borderRadius: 12, justifyContent: "center" },
  undo: {
    position: "absolute",
    bottom: 16,
    left: 16,
    right: 16,
    flexDirection: "row",
    alignItems: "center",
    paddingLeft: 14,
    paddingRight: 6,
    paddingVertical: 4,
    minHeight: 48,
    borderRadius: 12,
    borderWidth: 1,
  },
  undoBtn: {
    minWidth: 44,
    minHeight: 44,
    paddingHorizontal: 10,
    justifyContent: "center",
    alignItems: "center",
  },
});

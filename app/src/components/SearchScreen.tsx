import type { Entry } from "@mool/schema";
import * as Haptics from "expo-haptics";
import { useFocusEffect, useRouter } from "expo-router";
import { Suspense, lazy, useCallback, useMemo, useRef, useState } from "react";
import { Pressable, ScrollView, Share, StyleSheet, Text, TextInput, View } from "react-native";
import {
  canPlayPronunciation,
  playPronunciation,
  probeHindiTtsAvailability,
} from "../audio/pronunciation";
import {
  formatShareMessage,
  getReverseSubtitle,
  hasExactMatch,
  isLooseHindiMatch,
  pickWordOfTheDay,
  resolveSearchState,
  splitMatchedPrefix,
} from "../search/searchModel";
import { useSnapshot } from "../snapshot/SnapshotContext";
import { localStore, type LocalStore } from "../store/localStore";
import { usePreferences } from "../theme/PreferencesContext";
import { FONT_FAMILIES } from "../theme/tokens";

const FeedbackSheet = lazy(() =>
  import("./FeedbackSheet").then((m) => ({ default: m.FeedbackSheet })),
);

export interface SearchScreenProps {
  initialQuery?: string;
  store?: LocalStore;
}

const PAGE_SIZE = 20;

/** Search tab: M4 idle, typing, reverse Hindi search, and M11 no-result states. */
export function SearchScreen({ initialQuery = "", store = localStore }: SearchScreenProps) {
  const router = useRouter();
  const { theme, showTransliteration, useVoiceClips, hindiScale = 1 } = usePreferences();
  const fonts = theme.fonts ?? FONT_FAMILIES;
  const { entries, index } = useSnapshot();
  const [query, setQuery] = useState(initialQuery);
  const [recentIds, setRecentIds] = useState<string[]>([]);
  const [wotdSaved, setWotdSaved] = useState(false);
  const [ttsAvailable, setTtsAvailable] = useState(false);
  const [visibleLimit, setVisibleLimit] = useState(PAGE_SIZE);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const wotdSavedTouchedRef = useRef(false);
  const c = theme.colors;
  const allHits = query.trim()
    ? index.search(query, { limit: Math.max(entries.length, PAGE_SIZE) })
    : [];
  const hits = allHits.slice(0, visibleLimit);
  const state = resolveSearchState(query, allHits);
  const today = new Date();
  const dayKey = today.toDateString();
  const wotd = useMemo(() => pickWordOfTheDay(entries, today), [entries, dayKey]);
  const wotdSense = wotd?.published_revision.payload.senses[0];
  const wotdClipKeys =
    wotd && wotdSense ? [`${wotd.entry_id}:${wotdSense.sense_id}`, wotd.entry_id] : undefined;

  useFocusEffect(
    useCallback(() => {
      let active = true;
      wotdSavedTouchedRef.current = false;
      void store.getRecents().then((ids) => active && setRecentIds(ids));
      if (wotd) {
        void store
          .isSaved(wotd.entry_id)
          .then((v) => active && !wotdSavedTouchedRef.current && setWotdSaved(v));
      }
      const cancelVoiceProbe = probeHindiTtsAvailability(
        (available) => active && setTtsAvailable(available),
      );
      return () => {
        active = false;
        cancelVoiceProbe();
      };
    }, [store, wotd?.entry_id]),
  );

  const byId = useMemo(
    () => new Map(entries.filter((e) => !e.is_archived).map((e) => [e.entry_id, e])),
    [entries],
  );
  const recentEntries = recentIds
    .map((id) => byId.get(id))
    .filter((e): e is Entry => Boolean(e))
    .slice(0, 5);

  const openWord = (id: string, sense?: string) =>
    router.push({ pathname: "/word/[id]", params: sense ? { id, sense } : { id } });
  const toggleWotdSave = () => {
    if (!wotd) return;
    const next = !wotdSaved;
    wotdSavedTouchedRef.current = true;
    setWotdSaved(next);
    void (next ? store.saveWord(wotd.entry_id) : store.removeSavedWord(wotd.entry_id));
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
  };
  const onChangeQuery = (next: string) => {
    setQuery(next);
    setVisibleLimit(PAGE_SIZE);
  };
  const box = [s.box, { backgroundColor: c.surface, borderColor: c.hairline }];
  const hi = (sz: number) => {
    const scaled = Math.round(sz * hindiScale);
    return {
      color: c.hindi,
      fontFamily: fonts.semiBold,
      fontSize: scaled,
      lineHeight: theme.devanagariLineHeight(scaled),
      includeFontPadding: true,
    };
  };

  return (
    <View style={[s.f1, { backgroundColor: c.bg }]}>
      {state === "idle" && (
        <View style={[s.row, s.appbar]}>
          <View style={[s.logo, { backgroundColor: c.primary }]}>
            <Text style={{ color: c.onPrimary, fontFamily: theme.fonts.bold, fontSize: 16 }}>
              मू
            </Text>
          </View>
          <Text style={[s.b7, { color: c.text, fontSize: 18 }]}>Mool</Text>
          <Text style={{ color: c.text2, fontSize: 13 }}>English ↔ Hindi</Text>
        </View>
      )}
      <View
        style={[
          s.row,
          s.bar,
          { backgroundColor: c.surface, borderColor: state === "idle" ? c.fieldBorder : c.primary },
        ]}
      >
        {state !== "idle" && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Back"
            onPress={() => setQuery("")}
            style={s.ib}
          >
            <Text style={[s.b6, { color: c.text, fontSize: 16 }]}>←</Text>
          </Pressable>
        )}
        <TextInput
          value={query}
          onChangeText={onChangeQuery}
          onSubmitEditing={() =>
            hits[0] && openWord(hits[0].entry.entry_id, hits[0].hindi?.senseId)
          }
          placeholder="Search English or Hindi"
          placeholderTextColor={c.text3}
          returnKeyType="search"
          autoCapitalize="none"
          autoCorrect={false}
          accessibilityLabel="Search English or Hindi"
          style={[s.f1, { color: c.text, fontSize: 16, paddingVertical: 8 }]}
        />
        {query.length > 0 && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Clear search"
            onPress={() => setQuery("")}
            style={s.ib}
          >
            <Text style={[s.b6, { color: c.text2, fontSize: 16 }]}>✕</Text>
          </Pressable>
        )}
      </View>
      {state === "idle" && (
        <Text style={{ color: c.text2, fontSize: 13, paddingHorizontal: 16, marginBottom: 4 }}>
          Type English, Hindi in देवनागरी, or Hindi in roman letters.
        </Text>
      )}
      <ScrollView contentContainerStyle={s.content} keyboardShouldPersistTaps="handled">
        {state === "idle" && (
          <>
            {recentEntries.length > 0 && (
              <>
                <View style={s.secRow}>
                  <Text style={[s.sec, { color: c.text2, marginTop: 0 }]}>Recent</Text>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="See all recent words"
                    onPress={() => router.push("/recent")}
                    style={s.secLinkBtn}
                  >
                    <Text style={[s.b6, { color: c.primary, fontSize: 13 }]}>See all</Text>
                  </Pressable>
                </View>
                <View style={s.chips}>
                  {recentEntries.map((entry) => {
                    const hiWord =
                      entry.published_revision.payload.senses[0]?.formal_hindi.devanagari ?? "";
                    return (
                      <Pressable
                        key={entry.entry_id}
                        accessibilityRole="button"
                        accessibilityLabel={`Open recent word ${entry.headword}`}
                        onPress={() => openWord(entry.entry_id)}
                        style={[
                          s.recentChip,
                          { backgroundColor: c.surface, borderColor: c.hairline },
                        ]}
                      >
                        <Text style={{ color: c.text, fontSize: 14 }}>{entry.headword}</Text>
                        {hiWord ? (
                          <Text accessibilityLanguage="hi-IN" style={hi(14)}>
                            {hiWord}
                          </Text>
                        ) : null}
                      </Pressable>
                    );
                  })}
                </View>
              </>
            )}
            {wotd && wotdSense && (
              <>
                <Text style={[s.sec, { color: c.text2 }]}>Word of the day</Text>
                <View style={[...box, { padding: 16 }]}>
                  <Text style={{ color: c.text2, fontSize: 13 }}>{wotd.headword}</Text>
                  <Text accessibilityLanguage="hi-IN" style={[hi(28), { marginTop: 4 }]}>
                    {wotdSense.formal_hindi.devanagari}
                  </Text>
                  {showTransliteration && (
                    <Text
                      style={{ color: c.text2, fontSize: 14, fontStyle: "italic", marginTop: 2 }}
                    >
                      {wotdSense.formal_hindi.transliteration_simple}
                    </Text>
                  )}
                  {wotdSense.also_heard[0] && (
                    <Text style={{ color: c.text2, fontSize: 13, marginTop: 8 }}>
                      The formal word for everyday{" "}
                      <Text accessibilityLanguage="hi-IN">
                        {wotdSense.also_heard[0].devanagari}
                      </Text>
                      .
                    </Text>
                  )}
                  <View style={[s.wotdActions, { borderTopColor: c.hairline }]}>
                    <View style={s.wotdActionGroup}>
                      {canPlayPronunciation({
                        entry: wotd,
                        clipKeys: wotdClipKeys,
                        useVoiceClips,
                        ttsAvailable,
                      }) && (
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={`Speak ${wotdSense.formal_hindi.devanagari}`}
                          onPress={() =>
                            void playPronunciation({
                              text: wotdSense.formal_hindi.devanagari,
                              entry: wotd,
                              clipKeys: wotdClipKeys,
                              useVoiceClips,
                              ttsAvailable,
                            })
                          }
                          style={[
                            s.wotdChipBtn,
                            { backgroundColor: c.surface2, borderColor: c.border },
                          ]}
                        >
                          <Text style={[s.b6, { color: c.text, fontSize: 13 }]}>🔊 Speak</Text>
                        </Pressable>
                      )}
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={wotdSaved ? "Remove from saved" : "Save word"}
                        accessibilityState={{ selected: wotdSaved }}
                        onPress={toggleWotdSave}
                        style={[
                          s.wotdChipBtn,
                          {
                            backgroundColor: wotdSaved ? c.primarySoft : c.surface2,
                            borderColor: wotdSaved ? c.primary : c.border,
                          },
                        ]}
                      >
                        <Text
                          style={[s.b6, { color: wotdSaved ? c.primary : c.text, fontSize: 13 }]}
                        >
                          {wotdSaved ? "★ Saved" : "☆ Save"}
                        </Text>
                      </Pressable>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={`Share ${wotd.headword}`}
                        onPress={() =>
                          void Share.share({
                            message: formatShareMessage(wotd, wotdSense, showTransliteration),
                          }).catch(() => {})
                        }
                        style={[
                          s.wotdChipBtn,
                          { backgroundColor: c.surface2, borderColor: c.border },
                        ]}
                      >
                        <Text style={[s.b6, { color: c.text, fontSize: 13 }]}>Share</Text>
                      </Pressable>
                    </View>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`Open ${wotd.headword}`}
                      onPress={() => openWord(wotd.entry_id)}
                      style={s.wotdOpenBtn}
                    >
                      <Text style={[s.b6, { color: c.primary, fontSize: 14 }]}>Open ›</Text>
                    </Pressable>
                  </View>
                </View>
              </>
            )}
            <Text style={[s.sec, { color: c.text2 }]}>Browse</Text>
            <View style={box}>
              <Pressable onPress={() => router.push("/all-words")} style={s.lr}>
                <View style={s.rm}>
                  <Text style={[s.rt, { color: c.text }]}>All words, A–Z</Text>
                  <Text style={{ color: c.text2, fontSize: 13, marginTop: 2 }}>
                    {index.size} words
                  </Text>
                </View>
                <Text style={[s.b6, { color: c.text3, fontSize: 20 }]}>›</Text>
              </Pressable>
              <Pressable
                onPress={() => router.push("/recent")}
                style={[s.lr, { borderTopWidth: 1, borderTopColor: c.hairline }]}
              >
                <View style={s.rm}>
                  <Text style={[s.rt, { color: c.text }]}>Recent words</Text>
                </View>
                <Text style={[s.b6, { color: c.text3, fontSize: 20 }]}>›</Text>
              </Pressable>
            </View>
          </>
        )}
        {(state === "typing" || state === "reverse") && (
          <>
            {state === "reverse" && (
              <Text style={[s.sec, { color: c.text2 }]}>
                {isLooseHindiMatch(hits) ? "Similar Hindi words" : "From Hindi you may hear"}
              </Text>
            )}
            <View style={box}>
              {hits.map((hit, idx) => {
                const { prefix, rest } = splitMatchedPrefix(hit.entry.headword, query);
                const heard = hit.hindi?.devanagari ?? "";
                const sub = heard
                  ? getReverseSubtitle(hit.entry, heard, showTransliteration)
                  : null;
                const hiWord =
                  hit.entry.published_revision.payload.senses[0]?.formal_hindi.devanagari ?? "";
                return (
                  <Pressable
                    key={hit.entry.entry_id}
                    onPress={() => openWord(hit.entry.entry_id, hit.hindi?.senseId)}
                    style={[
                      s.lr,
                      idx > 0 && { borderTopWidth: 1, borderTopColor: c.hairline },
                      idx === 0 && { backgroundColor: c.surface2 },
                    ]}
                  >
                    <View style={s.rm}>
                      <Text style={[s.rt, { color: c.text }]}>
                        {prefix ? <Text style={{ fontWeight: "800" }}>{prefix}</Text> : null}
                        {rest}
                      </Text>
                      {sub ? (
                        <Text style={{ color: c.text2, fontSize: 13, marginTop: 2 }}>
                          <Text accessibilityLanguage="hi-IN">{heard}</Text>
                          {sub.slice(heard.length)}
                        </Text>
                      ) : (
                        hit.matchType === "fuzzy" && (
                          <Text style={{ color: c.text2, fontSize: 13, marginTop: 2 }}>
                            Closest match
                          </Text>
                        )
                      )}
                    </View>
                    <Text accessibilityLanguage="hi-IN" style={[hi(17), s.rh]}>
                      {hiWord}
                    </Text>
                  </Pressable>
                );
              })}
              {allHits.length > hits.length && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Show more (${allHits.length - hits.length} remaining)`}
                  onPress={() => setVisibleLimit((n) => n + PAGE_SIZE)}
                  style={[
                    s.showMoreBtn,
                    { borderTopColor: c.hairline, backgroundColor: c.surface },
                  ]}
                >
                  <Text style={[s.b6, { color: c.primary, fontSize: 14 }]}>
                    {`Show more (${allHits.length - hits.length} remaining)`}
                  </Text>
                </Pressable>
              )}
            </View>
            <Text style={{ color: c.text2, fontSize: 13, marginTop: 4 }}>
              {allHits.length > PAGE_SIZE ? `Showing ${hits.length} of ${allHits.length} · ` : ""}
              {state === "reverse"
                ? "Type English, Hindi in देवनागरी, or Hindi in roman letters."
                : `Return opens ${hits[0]?.entry.headword ?? ""}.`}
            </Text>
            {!hasExactMatch(hits) && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Can’t find it? Suggest “${query.trim()}”`}
                onPress={() => setFeedbackOpen(true)}
                style={[...box, s.lr]}
              >
                <Text style={{ color: c.text2, fontSize: 14, flex: 1 }}>
                  Can’t find it?{" "}
                  <Text style={[s.b6, { color: c.primary }]}>{`Suggest “${query.trim()}”`}</Text>
                </Text>
                <Text style={[s.b6, { color: c.text3, fontSize: 20 }]}>›</Text>
              </Pressable>
            )}
          </>
        )}
        {state === "no-result" && (
          <View style={s.empty}>
            <Text
              style={[s.b7, { color: c.text, fontSize: 20, textAlign: "center" }]}
            >{`No entry for “${query.trim()}”`}</Text>
            <Text style={{ color: c.text2, fontSize: 14, textAlign: "center", lineHeight: 20 }}>
              Mool covers about 3,000 of the most common English words. Check the spelling, or
              suggest it for a future update.
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Suggest “${query.trim()}”`}
              onPress={() => setFeedbackOpen(true)}
              style={[s.btn, { backgroundColor: c.primary }]}
            >
              <Text style={[s.b6, { color: c.onPrimary, fontSize: 16 }]}>
                {`Suggest “${query.trim()}”`}
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Browse all words"
              onPress={() => router.push("/all-words")}
              style={[
                s.btn,
                {
                  backgroundColor: c.surface,
                  borderWidth: 1,
                  borderColor: c.fieldBorder,
                },
              ]}
            >
              <Text style={[s.b6, { color: c.primary, fontSize: 16 }]}>Browse all words</Text>
            </Pressable>
          </View>
        )}
      </ScrollView>
      {feedbackOpen && (
        <Suspense fallback={null}>
          <FeedbackSheet
            visible
            mode="new_word"
            initialHeadword={query.trim()}
            onClose={() => setFeedbackOpen(false)}
          />
        </Suspense>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  f1: { flex: 1 },
  b6: { fontWeight: "600" },
  b7: { fontWeight: "700" },
  row: { flexDirection: "row", alignItems: "center" },
  appbar: { gap: 8, paddingHorizontal: 16, paddingTop: 14, paddingBottom: 6 },
  logo: { width: 28, height: 28, borderRadius: 8, alignItems: "center", justifyContent: "center" },
  bar: {
    margin: 16,
    marginTop: 8,
    marginBottom: 4,
    borderWidth: 1.5,
    borderRadius: 12,
    paddingHorizontal: 12,
    minHeight: 46,
  },
  ib: { minWidth: 44, minHeight: 44, alignItems: "center", justifyContent: "center" },
  content: { padding: 16, gap: 12 },
  sec: { fontSize: 13, fontWeight: "600", marginTop: 4 },
  secRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginTop: 2,
  },
  secLinkBtn: { minHeight: 36, justifyContent: "center", paddingHorizontal: 4 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  recentChip: {
    minHeight: 36,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  wotdActions: {
    marginTop: 12,
    paddingTop: 12,
    borderTopWidth: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    flexWrap: "wrap",
  },
  wotdActionGroup: { flexDirection: "row", gap: 8, flexWrap: "wrap" },
  wotdChipBtn: {
    minHeight: 36,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  wotdOpenBtn: { minHeight: 36, justifyContent: "center", paddingHorizontal: 4 },
  showMoreBtn: {
    minHeight: 44,
    borderTopWidth: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 14,
  },
  box: { borderWidth: 1, borderRadius: 12, overflow: "hidden" },
  lr: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    padding: 14,
    minHeight: 48,
    gap: 12,
  },
  rm: { flex: 1, minWidth: 0 },
  rh: { flexShrink: 1, maxWidth: "48%", textAlign: "right" },
  rt: { fontSize: 16, fontWeight: "600" },
  empty: { alignItems: "center", padding: 20, gap: 12 },
  btn: {
    width: "100%",
    minHeight: 48,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 4,
  },
});

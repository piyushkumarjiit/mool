import { useRouter } from "expo-router";
import { Suspense, lazy, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import {
  getReverseSubtitle,
  hasExactMatch,
  isLooseHindiMatch,
  pickWordOfTheDay,
  resolveSearchState,
  splitMatchedPrefix,
} from "../search/searchModel";
import { useSnapshot } from "../snapshot/SnapshotContext";
import { usePreferences } from "../theme/PreferencesContext";

const FeedbackSheet = lazy(() =>
  import("./FeedbackSheet").then((m) => ({ default: m.FeedbackSheet })),
);

export interface SearchScreenProps {
  initialQuery?: string;
}

/** Search tab: M4 idle, typing, reverse Hindi search, and M11 no-result states. */
export function SearchScreen({ initialQuery = "" }: SearchScreenProps) {
  const router = useRouter();
  const { theme, showTransliteration } = usePreferences();
  const { entries, index } = useSnapshot();
  const [query, setQuery] = useState(initialQuery);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const c = theme.colors;
  const hits = query.trim() ? index.search(query) : [];
  const state = resolveSearchState(query, hits);
  const wotd = pickWordOfTheDay(entries);
  const wotdSense = wotd?.published_revision.payload.senses[0];
  const openWord = (id: string, sense?: string) =>
    router.push({ pathname: "/word/[id]", params: sense ? { id, sense } : { id } });
  const box = [s.box, { backgroundColor: c.surface, borderColor: c.hairline }];
  const hi = (sz: number) => ({
    color: c.hindi,
    fontFamily: theme.fonts.semiBold,
    fontSize: sz,
    lineHeight: theme.devanagariLineHeight(sz),
    includeFontPadding: true,
  });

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
          onChangeText={setQuery}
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
                  <Pressable
                    onPress={() => openWord(wotd.entry_id)}
                    style={{ marginTop: 10, alignSelf: "flex-start" }}
                  >
                    <Text style={[s.b6, { color: c.primary, fontSize: 14 }]}>Open entry</Text>
                  </Pressable>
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
            </View>
            <Text style={{ color: c.text2, fontSize: 13, marginTop: 4 }}>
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

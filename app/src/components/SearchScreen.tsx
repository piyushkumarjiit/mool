import type { Entry } from "@mool/schema";
import * as Haptics from "expo-haptics";
import { useFocusEffect, useRouter } from "expo-router";
import { Suspense, lazy, useCallback, useMemo, useRef, useState } from "react";
import {
  BackHandler,
  PixelRatio,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { canPlayPronunciation } from "../audio/pronunciation";
import { usePronunciation } from "../audio/usePronunciation";
import { openVoiceSettings } from "../audio/voiceSettings";
import {
  formatShareMessage,
  getReverseMatchInfo,
  hasExactMatch,
  isLooseHindiMatch,
  pickWordOfTheDay,
  resolveSearchState,
  splitMatchedPrefix,
} from "../search/searchModel";
import { useSnapshot } from "../snapshot/SnapshotContext";
import { localStore, type LocalStore } from "../store/localStore";
import { usePreferences } from "../theme/PreferencesContext";
import { FONT_FAMILIES, MAX_FONT_SCALE, TYPOGRAPHY, hindiTextStyle } from "../theme/tokens";
import { ContentColumn } from "./ContentColumn";
import { Icon } from "./Icon";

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
  const { entries, index } = useSnapshot();
  const [query, setQuery] = useState(initialQuery);
  const [recentIds, setRecentIds] = useState<string[]>([]);
  const [wotdSaved, setWotdSaved] = useState(false);
  const [visibleLimit, setVisibleLimit] = useState(PAGE_SIZE);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const wotdSavedTouchedRef = useRef(false);
  const queryRef = useRef(query);
  queryRef.current = query;
  const c = theme.colors;
  const allHits = useMemo(
    () => (query.trim() ? index.search(query, { limit: Math.max(entries.length, PAGE_SIZE) }) : []),
    [query, index, entries.length],
  );
  const hits = allHits.slice(0, visibleLimit);
  const state = resolveSearchState(query, allHits);
  const today = new Date();
  const dayKey = today.toDateString();
  const wotd = useMemo(() => pickWordOfTheDay(entries, today), [entries, dayKey]);
  const wotdSense = wotd?.published_revision.payload.senses[0];
  const wotdClipKeys =
    wotd && wotdSense ? [`${wotd.entry_id}:${wotdSense.sense_id}`, wotd.entry_id] : undefined;
  const pronunciation = usePronunciation({
    scopeKey: wotd ? `wotd:${wotd.entry_id}` : undefined,
  });
  const isLargeScale = PixelRatio.getFontScale() * hindiScale >= 1.4;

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
      const backSub = BackHandler.addEventListener("hardwareBackPress", () => {
        if (queryRef.current.length > 0) {
          setQuery("");
          setVisibleLimit(PAGE_SIZE);
          return true;
        }
        return false;
      });
      return () => {
        active = false;
        backSub.remove();
      };
    }, [store, wotd?.entry_id]),
  );

  const byId = useMemo(
    () => new Map(entries.filter((e) => !e.is_archived).map((e) => [e.entry_id, e])),
    [entries],
  );
  const allRecentEntries = recentIds
    .map((id) => byId.get(id))
    .filter((e): e is Entry => Boolean(e));
  const recentEntries = allRecentEntries.slice(0, 5);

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
  const hi = (sz: number, weight: keyof typeof FONT_FAMILIES = "semiBold") =>
    hindiTextStyle(sz, { scale: hindiScale, weight, color: c.hindi });
  const canSpeakWotd =
    wotd && wotdSense
      ? canPlayPronunciation({
          entry: wotd,
          clipKeys: wotdClipKeys,
          useVoiceClips,
          ttsAvailable: pronunciation.voiceStatus === "available",
        })
      : false;
  const wotdPlaying = pronunciation.isPlaying("wotd");

  return (
    <View style={[s.f1, { backgroundColor: c.bg }]}>
      <ContentColumn>
        <View style={[s.row, s.appbar]}>
          <View style={[s.logo, { backgroundColor: c.primary }]}>
            <Text
              maxFontSizeMultiplier={MAX_FONT_SCALE.fixedChrome}
              style={{ color: c.onPrimary, fontFamily: theme.fonts.bold, fontSize: 16 }}
            >
              मू
            </Text>
          </View>
          <Text style={[TYPOGRAPHY.headerTitle, { color: c.text }]}>Mool</Text>
          <Text style={[TYPOGRAPHY.caption, { color: c.text2 }]}>English ↔ Hindi</Text>
        </View>
        <View
          style={[
            s.row,
            s.bar,
            {
              backgroundColor: c.surface,
              borderColor: state === "idle" ? c.fieldBorder : c.primary,
            },
          ]}
        >
          {state !== "idle" ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Back"
              onPress={() => setQuery("")}
              style={s.ib}
            >
              <Icon name="back" size={20} color={c.text} />
            </Pressable>
          ) : (
            <View style={s.searchIconWrap}>
              <Icon name="search" size={20} color={c.text2} />
            </View>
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
              <Icon name="close" size={20} color={c.text2} />
            </Pressable>
          )}
        </View>
        {state === "idle" && (
          <Text
            style={[TYPOGRAPHY.caption, { color: c.text2, paddingHorizontal: 16, marginBottom: 4 }]}
          >
            Type English, Hindi in देवनागरी, or Hindi in roman letters.
          </Text>
        )}
      </ContentColumn>
      <ScrollView
        contentContainerStyle={s.content}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
      >
        <ContentColumn style={s.colGap}>
          {state === "idle" && (
            <>
              {recentEntries.length > 0 && (
                <>
                  <View style={s.secRow}>
                    <Text
                      accessibilityRole="header"
                      style={[s.sec, { color: c.text2, marginTop: 0 }]}
                    >
                      Recent
                    </Text>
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
                          <Text style={[TYPOGRAPHY.bodySm, { color: c.text }]}>
                            {entry.headword}
                          </Text>
                          {hiWord ? (
                            <Text
                              accessibilityLanguage="hi-IN"
                              style={hi(TYPOGRAPHY.hindiRecentChip.fontSize)}
                            >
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
                  <Text accessibilityRole="header" style={[s.sec, { color: c.text2 }]}>
                    Word of the day
                  </Text>
                  <View style={box}>
                    <View style={[s.wotdHeroBand, { backgroundColor: c.hindiSoft }]}>
                      <Text style={[TYPOGRAPHY.caption, { color: c.text2 }]}>
                        {wotdSense.pos ? `${wotd.headword} · ${wotdSense.pos}` : wotd.headword}
                      </Text>
                      <Text
                        accessibilityLanguage="hi-IN"
                        style={[hi(TYPOGRAPHY.hindiWotd.fontSize, "bold"), { marginTop: 4 }]}
                      >
                        {wotdSense.formal_hindi.devanagari}
                      </Text>
                      {showTransliteration && (
                        <Text
                          style={[
                            TYPOGRAPHY.bodySm,
                            { color: c.text2, fontStyle: "italic", marginTop: 2 },
                          ]}
                        >
                          {wotdSense.formal_hindi.transliteration_simple}
                        </Text>
                      )}
                    </View>
                    <View style={s.wotdFooter}>
                      {wotdSense.also_heard[0] && (
                        <Text style={[TYPOGRAPHY.caption, { color: c.text2 }]}>
                          The formal word for everyday{" "}
                          <Text accessibilityLanguage="hi-IN">
                            {wotdSense.also_heard[0].devanagari}
                          </Text>
                          .
                        </Text>
                      )}
                      <View
                        style={[
                          s.wotdActions,
                          {
                            borderTopColor: c.hairline,
                            marginTop: wotdSense.also_heard[0] ? 12 : 0,
                          },
                          isLargeScale && s.wotdActionsStacked,
                        ]}
                      >
                        <View style={[s.wotdActionGroup, isLargeScale && s.wotdActionGroupStacked]}>
                          {canSpeakWotd ? (
                            <Pressable
                              accessibilityRole="button"
                              accessibilityLabel={`Speak ${wotdSense.formal_hindi.devanagari}`}
                              accessibilityState={{ selected: wotdPlaying }}
                              onPress={() =>
                                void pronunciation.play({
                                  key: "wotd",
                                  text: wotdSense.formal_hindi.devanagari,
                                  entry: wotd,
                                  clipKeys: wotdClipKeys,
                                  useVoiceClips,
                                })
                              }
                              style={[
                                s.wotdChipBtn,
                                isLargeScale && s.wotdStackedBtn,
                                {
                                  backgroundColor: wotdPlaying ? c.primarySoft : c.surface2,
                                  borderColor: wotdPlaying ? c.primary : c.border,
                                },
                              ]}
                            >
                              <Icon
                                name={wotdPlaying ? "stop" : "volume"}
                                size={18}
                                color={wotdPlaying ? c.primary : c.text}
                              />
                              <Text
                                style={[
                                  s.b6,
                                  { color: wotdPlaying ? c.primary : c.text, fontSize: 13 },
                                ]}
                              >
                                {wotdPlaying ? "Stop" : "Speak"}
                              </Text>
                            </Pressable>
                          ) : pronunciation.voiceStatus === "unavailable" ? (
                            <Pressable
                              accessibilityRole="button"
                              accessibilityLabel="Set up Hindi voice"
                              onPress={() => void openVoiceSettings()}
                              style={[
                                s.wotdChipBtn,
                                isLargeScale && s.wotdStackedBtn,
                                { backgroundColor: c.surface2, borderColor: c.border },
                              ]}
                            >
                              <Icon name="voice-off" size={18} color={c.text2} />
                              <Text style={[s.b6, { color: c.text2, fontSize: 13 }]}>Voice</Text>
                            </Pressable>
                          ) : (
                            <View
                              style={[s.wotdSpeakPlaceholder, isLargeScale && s.wotdStackedBtn]}
                            />
                          )}
                          <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={wotdSaved ? "Remove from saved" : "Save word"}
                            accessibilityState={{ selected: wotdSaved }}
                            onPress={toggleWotdSave}
                            style={[
                              s.wotdChipBtn,
                              isLargeScale && s.wotdStackedBtn,
                              {
                                backgroundColor: wotdSaved ? c.primarySoft : c.surface2,
                                borderColor: wotdSaved ? c.primary : c.border,
                              },
                            ]}
                          >
                            <Icon
                              name={wotdSaved ? "bookmark" : "bookmark-outline"}
                              size={18}
                              color={wotdSaved ? c.primary : c.text}
                            />
                            <Text
                              style={[
                                s.b6,
                                { color: wotdSaved ? c.primary : c.text, fontSize: 13 },
                              ]}
                            >
                              {wotdSaved ? "Saved" : "Save"}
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
                              isLargeScale && s.wotdStackedBtn,
                              { backgroundColor: c.surface2, borderColor: c.border },
                            ]}
                          >
                            <Icon name="share" size={18} color={c.text} />
                            <Text style={[s.b6, { color: c.text, fontSize: 13 }]}>Share</Text>
                          </Pressable>
                        </View>
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={`Open ${wotd.headword}`}
                          onPress={() => openWord(wotd.entry_id)}
                          style={[
                            s.wotdOpenBtn,
                            isLargeScale && [
                              s.wotdStackedBtn,
                              {
                                backgroundColor: c.primarySoft,
                                borderColor: c.primary,
                                borderWidth: 1,
                                borderRadius: 8,
                              },
                            ],
                          ]}
                        >
                          <Text style={[s.b6, { color: c.primary, fontSize: 14 }]}>
                            {isLargeScale ? "Open entry" : "Open"}
                          </Text>
                          <Icon name="chevron-right" size={18} color={c.primary} />
                        </Pressable>
                      </View>
                    </View>
                  </View>
                </>
              )}
              <Text accessibilityRole="header" style={[s.sec, { color: c.text2 }]}>
                Browse
              </Text>
              <View style={box}>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => router.push("/all-words")}
                  style={s.lr}
                >
                  <View style={[s.browseIconBadge, { backgroundColor: c.primarySoft }]}>
                    <Icon name="book" size={20} color={c.primary} />
                  </View>
                  <View style={s.rm}>
                    <Text style={[s.rt, { color: c.text }]}>All words, A–Z</Text>
                    <Text style={[TYPOGRAPHY.caption, { color: c.text2, marginTop: 2 }]}>
                      {index.size} words · works offline
                    </Text>
                  </View>
                  <Icon name="chevron-right" size={20} color={c.text3} />
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => router.push("/recent")}
                  style={[s.lr, { borderTopWidth: 1, borderTopColor: c.hairline }]}
                >
                  <View style={[s.browseIconBadge, { backgroundColor: c.primarySoft }]}>
                    <Icon name="history" size={20} color={c.primary} />
                  </View>
                  <View style={s.rm}>
                    <Text style={[s.rt, { color: c.text }]}>Recent words</Text>
                    <Text style={[TYPOGRAPHY.caption, { color: c.text2, marginTop: 2 }]}>
                      {allRecentEntries.length} {allRecentEntries.length === 1 ? "word" : "words"}{" "}
                      on this phone
                    </Text>
                  </View>
                  <Icon name="chevron-right" size={20} color={c.text3} />
                </Pressable>
              </View>
            </>
          )}
          {(state === "typing" || state === "reverse") && (
            <>
              {state === "reverse" && (
                <Text accessibilityRole="header" style={[s.sec, { color: c.text2 }]}>
                  {isLooseHindiMatch(hits)
                    ? `Similar Hindi words · ${allHits.length}`
                    : `Matches for ${query.trim()} · ${allHits.length}`}
                </Text>
              )}
              <View style={box}>
                {hits.map((hit, idx) => {
                  const { prefix, rest } = splitMatchedPrefix(hit.entry.headword, query);
                  const reverseInfo = hit.hindi
                    ? getReverseMatchInfo(hit.entry, hit.hindi, showTransliteration)
                    : null;
                  const hiWord =
                    reverseInfo?.formalDevanagari ??
                    hit.entry.published_revision.payload.senses[0]?.formal_hindi.devanagari ??
                    "";
                  const rowAccessibilityLabel = reverseInfo
                    ? `${hit.entry.headword}, ${reverseInfo.registerLabel}${
                        reverseInfo.matchedDevanagari ? `, ${reverseInfo.matchedDevanagari}` : ""
                      }, ${hiWord}`
                    : `${hit.entry.headword}, ${hiWord}`;
                  return (
                    <Pressable
                      key={hit.entry.entry_id}
                      accessibilityRole="button"
                      accessibilityLabel={rowAccessibilityLabel}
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
                        {reverseInfo ? (
                          <Text style={[TYPOGRAPHY.caption, { color: c.text2, marginTop: 2 }]}>
                            {reverseInfo.registerLabel}
                            {reverseInfo.matchedDevanagari ? (
                              <>
                                {" · "}
                                <Text accessibilityLanguage="hi-IN">
                                  {reverseInfo.matchedDevanagari}
                                </Text>
                                {reverseInfo.matchedSuffix}
                              </>
                            ) : null}
                          </Text>
                        ) : (
                          hit.matchType === "fuzzy" && (
                            <Text style={[TYPOGRAPHY.caption, { color: c.text2, marginTop: 2 }]}>
                              Closest match
                            </Text>
                          )
                        )}
                      </View>
                      <Text
                        accessibilityLanguage="hi-IN"
                        style={[hi(TYPOGRAPHY.hindiList.fontSize), s.rh]}
                      >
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
              {(allHits.length > PAGE_SIZE || state === "typing") && (
                <Text style={[TYPOGRAPHY.caption, { color: c.text2, marginTop: 4 }]}>
                  {allHits.length > PAGE_SIZE ? `Showing ${hits.length} of ${allHits.length}` : ""}
                  {allHits.length > PAGE_SIZE && state === "typing" ? " · " : ""}
                  {state === "typing" ? `Return opens ${hits[0]?.entry.headword ?? ""}.` : ""}
                </Text>
              )}
              {!hasExactMatch(hits) && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Can’t find it? Suggest “${query.trim()}”`}
                  onPress={() => setFeedbackOpen(true)}
                  style={[...box, s.lr]}
                >
                  <Text style={[TYPOGRAPHY.bodySm, { color: c.text2, flex: 1 }]}>
                    Can’t find it?{" "}
                    <Text style={[s.b6, { color: c.primary }]}>{`Suggest “${query.trim()}”`}</Text>
                  </Text>
                  <Icon name="chevron-right" size={20} color={c.text3} />
                </Pressable>
              )}
            </>
          )}
          {state === "no-result" && (
            <View style={s.empty}>
              <Text
                style={[s.b7, { color: c.text, fontSize: 20, textAlign: "center" }]}
              >{`No entry for “${query.trim()}”`}</Text>
              <Text style={[TYPOGRAPHY.bodySm, { color: c.text2, textAlign: "center" }]}>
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
        </ContentColumn>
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
  appbar: {
    gap: 8,
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 6,
    flexWrap: "wrap",
  },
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
  searchIconWrap: {
    minWidth: 32,
    minHeight: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  ib: { minWidth: 44, minHeight: 44, alignItems: "center", justifyContent: "center" },
  content: { padding: 16 },
  colGap: { gap: 12 },
  sec: { fontSize: 13, fontWeight: "600", marginTop: 4 },
  secRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginTop: 2,
  },
  secLinkBtn: { minHeight: 44, justifyContent: "center", paddingHorizontal: 4 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  recentChip: {
    minHeight: 44,
    maxWidth: "100%",
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 999,
    borderWidth: 1,
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 6,
  },
  wotdHeroBand: { padding: 16 },
  wotdFooter: { padding: 16 },
  wotdActions: {
    paddingTop: 12,
    borderTopWidth: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    flexWrap: "wrap",
  },
  wotdActionsStacked: {
    flexDirection: "column",
    alignItems: "stretch",
  },
  wotdActionGroup: { flexDirection: "row", gap: 8, flexWrap: "wrap", alignItems: "center" },
  wotdActionGroupStacked: { flexDirection: "column", alignItems: "stretch" },
  wotdChipBtn: {
    minHeight: 44,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
  },
  wotdStackedBtn: { width: "100%" },
  wotdSpeakPlaceholder: { minWidth: 84, minHeight: 44 },
  wotdOpenBtn: {
    minHeight: 44,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
    paddingHorizontal: 8,
  },
  browseIconBadge: {
    width: 36,
    height: 36,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
  },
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

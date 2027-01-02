import type { Entry, FormalHindi, ProvenanceItem, Sense, SourceType } from "@mool/schema";
import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import { useRouter } from "expo-router";
import { Suspense, lazy, useEffect, useRef, useState } from "react";
import {
  AccessibilityInfo,
  PixelRatio,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { canPlayPronunciation } from "../audio/pronunciation";
import { usePronunciation } from "../audio/usePronunciation";
import { openVoiceSettings } from "../audio/voiceSettings";
import { formatShareMessage } from "../search/searchModel";
import { useSnapshot } from "../snapshot/SnapshotContext";
import { localStore, type LocalStore } from "../store/localStore";
import { usePreferences } from "../theme/PreferencesContext";
import { TYPOGRAPHY, hindiTextStyle } from "../theme/tokens";
import { ContentColumn } from "./ContentColumn";
import { Icon } from "./Icon";

const FeedbackSheet = lazy(() =>
  import("./FeedbackSheet").then((m) => ({ default: m.FeedbackSheet })),
);

const GENDER: Record<string, string> = { m: "masculine", f: "feminine", mf: "m/f" };
const sortSenses = (e: Entry): Sense[] =>
  [...e.published_revision.payload.senses].sort((a, b) => a.sense_order - b.sense_order);

function isSenseAttestedBy(
  provenance: readonly ProvenanceItem[],
  sourceType: SourceType,
  senseId: string,
): boolean {
  return provenance.some((item) => {
    if (item.source_type !== sourceType) return false;
    const hashIdx = item.source_ref.indexOf("#");
    if (hashIdx === -1) return true;
    const ids = item.source_ref
      .slice(hashIdx + 1)
      .split(",")
      .map((part) => part.trim())
      .filter(Boolean);
    return ids.length === 0 || ids.includes(senseId);
  });
}

/** Word screen: M2 TTS, M3 chips, M7 chrome, copy/toast/haptic, M9 a11y, M10 tip, CSTT eyebrow. */
export function WordScreen({
  entryId,
  initialSenseId,
  store = localStore,
}: {
  entryId?: string | undefined;
  /** Sense to open on, e.g. the one a Hindi search matched. Unknown ids open the first sense. */
  initialSenseId?: string | undefined;
  store?: LocalStore;
}) {
  const router = useRouter();
  const { theme, showTransliteration, useVoiceClips, hindiScale = 1 } = usePreferences();
  const c = theme.colors;
  const entry = useSnapshot().entries.find(
    (item) => item.entry_id === entryId && !item.is_archived,
  );
  const senses = entry ? sortSenses(entry) : [];
  const startIdx = Math.max(
    0,
    senses.findIndex((item) => item.sense_id === initialSenseId),
  );
  const [senseIdx, setSenseIdx] = useState(startIdx);
  const [prevEntryId, setPrevEntryId] = useState(entry?.entry_id);
  const [prevInitialSenseId, setPrevInitialSenseId] = useState(initialSenseId);
  if (prevEntryId !== entry?.entry_id || prevInitialSenseId !== initialSenseId) {
    setPrevEntryId(entry?.entry_id);
    setPrevInitialSenseId(initialSenseId);
    setSenseIdx(startIdx);
  }
  const [saved, setSaved] = useState(false);
  const [showTip, setShowTip] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const savedTouchedRef = useRef(false);

  const sense = senses[senseIdx] ?? senses[0];
  const pronunciation = usePronunciation({
    scopeKey: entry && sense ? `${entry.entry_id}:${sense.sense_id}` : undefined,
  });
  const stackActions = PixelRatio.getFontScale() * hindiScale >= 1.4;

  useEffect(() => {
    let active = true;
    savedTouchedRef.current = false;
    setFeedbackOpen(false);
    if (entry) {
      void store
        .isSaved(entry.entry_id)
        .then((v) => active && !savedTouchedRef.current && setSaved(v));
      void store.addRecent(entry.entry_id);
    }
    void store.hasSeenLegendTip().then((seen) => active && setShowTip(!seen));
    return () => {
      active = false;
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [entry?.entry_id, store]);

  const copy = (text: string) => {
    Clipboard.setStringAsync(text)
      .then((ok) => {
        if (!ok) return;
        const message = `Copied ${text}`;
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
        AccessibilityInfo.announceForAccessibility(message);
        setToast(message);
        if (timerRef.current) clearTimeout(timerRef.current);
        timerRef.current = setTimeout(() => setToast(null), 2000);
      })
      .catch(() => {});
  };

  const toggleSave = () => {
    if (!entry) return;
    const next = !saved;
    savedTouchedRef.current = true;
    setSaved(next);
    void (next ? store.saveWord(entry.entry_id) : store.removeSavedWord(entry.entry_id));
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
  };

  const isCsttAttested = Boolean(
    entry &&
    sense &&
    isSenseAttestedBy(entry.published_revision.provenance, "cstt", sense.sense_id),
  );
  const card = [s.card, { backgroundColor: c.surface, borderColor: c.hairline }];
  const speakBtn = (
    speakKey: string,
    text: string,
    clipKeys?: readonly string[],
    isPrimary = false,
  ) => {
    const canPlay = canPlayPronunciation({
      entry,
      clipKeys,
      useVoiceClips,
      ttsAvailable: pronunciation.ttsAvailable,
    });
    if (canPlay) {
      const playing = pronunciation.isPlaying(speakKey);
      return (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={playing ? `Stop ${text}` : `Play ${text}`}
          accessibilityState={{ selected: playing }}
          onPress={() =>
            void pronunciation.play({
              key: speakKey,
              text,
              entry,
              clipKeys,
              useVoiceClips,
            })
          }
          style={
            isPrimary
              ? [
                  s.btn,
                  s.primaryActionBtn,
                  { borderColor: c.fieldBorder, backgroundColor: c.surface2 },
                ]
              : [s.btn, s.quietIconBtn]
          }
        >
          <Icon name={playing ? "stop" : "volume"} size={20} color={c.primary} />
        </Pressable>
      );
    }
    if (!isPrimary) return null;
    if (pronunciation.voiceStatus === "unavailable") {
      return (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Set up Hindi voice"
          onPress={() => void openVoiceSettings()}
          style={[
            s.btn,
            s.primaryActionBtn,
            { borderColor: c.border, backgroundColor: c.surface2 },
          ]}
        >
          <Icon name="voice-off" size={20} color={c.text2} />
        </Pressable>
      );
    }
    return <View style={s.speakSlotPlaceholder} />;
  };
  const copyBtn = (text: string, label: string, isPrimary = false) =>
    isPrimary ? (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        onPress={() => copy(text)}
        style={[
          s.btn,
          s.primaryActionBtn,
          { borderColor: c.fieldBorder, backgroundColor: c.surface2 },
        ]}
      >
        <Icon name="copy" size={16} color={c.primary} />
        <Text style={[s.b6, { color: c.primary, fontSize: TYPOGRAPHY.caption.fontSize }]}>
          Copy
        </Text>
      </Pressable>
    ) : (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        onPress={() => copy(text)}
        style={[s.btn, s.quietIconBtn]}
      >
        <Icon name="copy" size={18} color={c.text2} />
      </Pressable>
    );
  const hindiRow = (
    item: FormalHindi,
    sz: number,
    bold = false,
    clipKeys?: readonly string[],
    speakKey = item.devanagari,
    isPrimary = false,
  ) => {
    const meta = [
      showTransliteration ? item.transliteration_simple : "",
      item.gender ? GENDER[item.gender] : "",
    ]
      .filter(Boolean)
      .join(" · ");
    return (
      <View key={item.devanagari} style={[s.answerRow, stackActions && s.answerRowStacked]}>
        <View style={[s.wordCol, stackActions && s.wordColStacked]}>
          <Text
            accessibilityLanguage="hi-IN"
            style={hindiTextStyle(sz, {
              scale: hindiScale,
              weight: bold ? "bold" : "semiBold",
              color: c.hindi,
            })}
          >
            {item.devanagari}
          </Text>
          {meta ? <Text style={[s.it, TYPOGRAPHY.bodySm, { color: c.text2 }]}>{meta}</Text> : null}
        </View>
        <View style={[s.row, stackActions && s.actionsStacked]}>
          {speakBtn(speakKey, item.devanagari, clipKeys, isPrimary)}
          {copyBtn(item.devanagari, `Copy ${item.devanagari}`, isPrimary)}
        </View>
      </View>
    );
  };

  return (
    <View style={[s.f1, { backgroundColor: c.bg }]}>
      <View style={[s.topbar, { borderBottomColor: c.hairline }]}>
        <ContentColumn style={s.topbarInner}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Back"
            onPress={() => router.back()}
            style={s.btn}
          >
            <Icon name="back" size={20} color={c.text} />
          </Pressable>
          {entry && sense && (
            <View style={s.row}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Share ${entry.headword}`}
                onPress={() =>
                  void Share.share({
                    message: formatShareMessage(entry, sense, showTransliteration),
                  }).catch(() => {})
                }
                style={[s.btn, s.topbarAction]}
              >
                <Icon name="share" size={18} color={c.text} />
                <Text style={[TYPOGRAPHY.bodyMd, s.b6, { color: c.text }]}>Share</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={saved ? "Remove from saved" : "Save word"}
                accessibilityState={{ selected: saved }}
                onPress={toggleSave}
                style={[s.btn, s.topbarAction]}
              >
                <Icon
                  name={saved ? "bookmark" : "bookmark-outline"}
                  size={18}
                  color={saved ? c.primary : c.text}
                />
                <Text style={[TYPOGRAPHY.bodyMd, s.b6, { color: saved ? c.primary : c.text }]}>
                  {saved ? "Saved" : "Save"}
                </Text>
              </Pressable>
            </View>
          )}
        </ContentColumn>
      </View>

      {!entry || !sense ? (
        <View style={s.center}>
          <ContentColumn style={s.centerCol}>
            <Text accessibilityRole="header" style={[s.b7, { color: c.text, fontSize: 22 }]}>
              Word not found
            </Text>
          </ContentColumn>
        </View>
      ) : (
        <ScrollView contentContainerStyle={s.content}>
          <ContentColumn style={s.column}>
            <Text
              accessibilityRole="header"
              style={[TYPOGRAPHY.headwordDisplay, { color: c.text }]}
            >
              {entry.headword}
            </Text>
            {senses.length > 1 ? (
              <View style={s.chipRow}>
                {senses.map((item, idx) => {
                  const sel = idx === senseIdx;
                  return (
                    <Pressable
                      key={item.sense_id}
                      accessibilityRole="button"
                      accessibilityLabel={`Sense ${idx + 1}: ${item.pos}`}
                      accessibilityState={{ selected: sel }}
                      onPress={() => setSenseIdx(idx)}
                      style={[
                        s.btn,
                        s.chip,
                        {
                          borderColor: sel ? c.primary : c.fieldBorder,
                          backgroundColor: sel ? c.primarySoft : c.surface,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          s.b6,
                          {
                            color: sel ? c.primary : c.text,
                            fontSize: TYPOGRAPHY.caption.fontSize,
                          },
                        ]}
                      >
                        {idx + 1}. {item.pos}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            ) : (
              <Text style={[TYPOGRAPHY.bodySm, { color: c.text2, marginTop: 4 }]}>{sense.pos}</Text>
            )}
            <Text style={[TYPOGRAPHY.bodyLg, { color: c.text, marginTop: 8 }]}>
              {sense.english_gloss}
            </Text>

            {showTip && (
              <View style={[s.tip, { backgroundColor: c.primarySoft, borderColor: c.primary }]}>
                <Text style={[TYPOGRAPHY.caption, { color: c.text, flex: 1 }]}>
                  Formal Hindi is standard written & official Hindi; Also heard is everyday speech.
                </Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Dismiss tip"
                  onPress={() => {
                    setShowTip(false);
                    void store.markLegendTipSeen();
                  }}
                  style={[s.btn, s.px10]}
                >
                  <Text style={[s.b6, { color: c.primary, fontSize: TYPOGRAPHY.caption.fontSize }]}>
                    Got it
                  </Text>
                </Pressable>
              </View>
            )}

            <View style={card}>
              <Text accessibilityRole="header" style={[TYPOGRAPHY.eyebrow, { color: c.text2 }]}>
                {isCsttAttested ? "FORMAL HINDI · CSTT STANDARD" : "FORMAL HINDI"}
              </Text>
              {hindiRow(
                sense.formal_hindi,
                28,
                true,
                [`${entry.entry_id}:${sense.sense_id}`, entry.entry_id],
                "formal",
                true,
              )}
            </View>

            {sense.alt_formal_hindi.length > 0 && (
              <View style={[s.section, { borderTopColor: c.hairline }]}>
                <Text
                  accessibilityRole="header"
                  style={[TYPOGRAPHY.caption, s.sec, { color: c.text2 }]}
                >
                  Other formal words
                </Text>
                {sense.alt_formal_hindi.map((alt, altIdx) =>
                  hindiRow(
                    alt,
                    20,
                    false,
                    [`${entry.entry_id}:${sense.sense_id}:alt:${altIdx}`],
                    `alt:${altIdx}`,
                    false,
                  ),
                )}
              </View>
            )}

            {sense.also_heard.length > 0 && (
              <View style={[s.section, { borderTopColor: c.hairline }]}>
                <Text
                  accessibilityRole="header"
                  style={[TYPOGRAPHY.caption, s.sec, { color: c.text2 }]}
                >
                  Everyday Hindi
                </Text>
                {sense.also_heard.map((item, heardIdx) => (
                  <View
                    key={item.devanagari}
                    style={[s.answerRow, stackActions && s.answerRowStacked]}
                  >
                    <View style={[s.wordCol, stackActions && s.wordColStacked, { gap: 2 }]}>
                      <Text
                        accessibilityLanguage="hi-IN"
                        style={hindiTextStyle(20, {
                          scale: hindiScale,
                          weight: "semiBold",
                          color: c.hindi,
                        })}
                      >
                        {item.devanagari}
                      </Text>
                      <Text style={[TYPOGRAPHY.bodySm, { color: c.text2 }]}>
                        {showTransliteration ? `${item.roman} · ` : ""}
                        {item.kind === "english_loan" ? "English loan" : "Everyday"}
                      </Text>
                      {item.note ? (
                        <Text style={[TYPOGRAPHY.caption, { color: c.text2 }]}>{item.note}</Text>
                      ) : null}
                    </View>
                    <View style={[s.row, stackActions && s.actionsStacked]}>
                      {speakBtn(`heard:${heardIdx}`, item.devanagari, undefined, false)}
                      {copyBtn(item.devanagari, `Copy ${item.devanagari}`, false)}
                    </View>
                  </View>
                ))}
              </View>
            )}

            <View style={[s.section, { borderTopColor: c.hairline }]}>
              <Text
                accessibilityRole="header"
                style={[TYPOGRAPHY.caption, s.sec, { color: c.text2 }]}
              >
                Example
              </Text>
              <Text
                accessibilityLanguage="hi-IN"
                style={hindiTextStyle(18, {
                  scale: hindiScale,
                  weight: "semiBold",
                  color: c.hindi,
                })}
              >
                {sense.example.hindi_devanagari}
              </Text>
              {showTransliteration && (
                <Text style={[s.it, TYPOGRAPHY.bodySm, { color: c.text2 }]}>
                  {sense.example.hindi_transliteration_simple}
                </Text>
              )}
              <Text style={[TYPOGRAPHY.bodySm, { color: c.text, marginTop: 4 }]}>
                {sense.example.english}
              </Text>
              <View style={[s.row, { marginTop: 10, alignSelf: "flex-start" }]}>
                {speakBtn(
                  "example",
                  sense.example.hindi_devanagari,
                  [`${entry.entry_id}:${sense.sense_id}:example`],
                  false,
                )}
                {copyBtn(sense.example.hindi_devanagari, "Copy example", false)}
              </View>
            </View>

            {sense.usage_note ? (
              <View style={[s.section, { borderTopColor: c.hairline }]}>
                <Text
                  accessibilityRole="header"
                  style={[TYPOGRAPHY.caption, s.sec, { color: c.text2 }]}
                >
                  Usage note
                </Text>
                <Text style={[TYPOGRAPHY.bodySm, { color: c.text, marginTop: 4 }]}>
                  {sense.usage_note}
                </Text>
              </View>
            ) : null}

            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Suggest a fix for ${entry.headword}, sense ${senseIdx + 1}`}
              onPress={() => setFeedbackOpen(true)}
              style={[card, s.feedbackCard]}
            >
              <View style={s.feedbackText}>
                <Text style={[TYPOGRAPHY.bodyMd, s.b6, { color: c.text }]}>Suggest a fix</Text>
                <Text style={[TYPOGRAPHY.caption, { color: c.text2, marginTop: 2 }]}>
                  Wrong word, spelling, gender, or example
                </Text>
              </View>
              <Icon name="chevron-right" size={20} color={c.text3} />
            </Pressable>
          </ContentColumn>
        </ScrollView>
      )}

      {feedbackOpen && entry && sense && (
        <Suspense fallback={null}>
          <FeedbackSheet
            visible
            mode="fix"
            entryId={entry.entry_id}
            headword={entry.headword}
            senseId={sense.sense_id}
            senseLabel={senses.length > 1 ? `${senseIdx + 1}. ${sense.pos}` : sense.pos}
            hindiDisplay={sense.formal_hindi.devanagari}
            onClose={() => setFeedbackOpen(false)}
          />
        </Suspense>
      )}

      {toast && (
        <View style={[s.toast, { backgroundColor: c.text, borderColor: c.border }]}>
          <Text style={[s.b6, { color: c.bg, fontSize: TYPOGRAPHY.caption.fontSize }]}>
            {toast}
          </Text>
        </View>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  f1: { flex: 1 },
  b6: { fontWeight: "600" },
  b7: { fontWeight: "700" },
  it: { fontStyle: "italic", marginTop: 2 },
  row: { flexDirection: "row", alignItems: "center", gap: 6 },
  px10: { paddingHorizontal: 10 },
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: 20 },
  centerCol: { alignItems: "center" },
  topbar: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderBottomWidth: 1,
  },
  topbarInner: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  topbarAction: {
    flexDirection: "row",
    gap: 6,
    paddingHorizontal: 10,
  },
  btn: { minWidth: 44, minHeight: 44, alignItems: "center", justifyContent: "center" },
  content: { padding: 16, paddingBottom: 48 },
  column: { gap: 16 },
  chipRow: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 8 },
  chip: { paddingHorizontal: 14, borderRadius: 999, borderWidth: 1 },
  tip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
  },
  card: { borderRadius: 12, borderWidth: 1, padding: 16 },
  section: { borderTopWidth: 1, paddingTop: 16 },
  feedbackCard: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    minHeight: 48,
  },
  feedbackText: { flex: 1, minWidth: 0 },
  sec: { fontWeight: "600", marginBottom: 4 },
  answerRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    marginTop: 6,
  },
  answerRowStacked: {
    flexDirection: "column",
    alignItems: "flex-start",
  },
  wordCol: { flexShrink: 1, minWidth: 160 },
  wordColStacked: { width: "100%", minWidth: 0 },
  actionsStacked: { alignSelf: "flex-start" },
  primaryActionBtn: {
    flexDirection: "row",
    gap: 6,
    paddingHorizontal: 12,
    borderRadius: 8,
    borderWidth: 1,
  },
  quietIconBtn: {
    borderRadius: 8,
  },
  speakSlotPlaceholder: {
    width: 44,
    height: 44,
  },
  toast: {
    position: "absolute",
    bottom: 20,
    alignSelf: "center",
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 999,
    borderWidth: 1,
  },
});

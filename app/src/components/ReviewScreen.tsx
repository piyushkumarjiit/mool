import { lintPayload } from "@mool/lint";
import {
  computePayloadSha256,
  normalizeNfc,
  normalizeNfcString,
  type Entry,
  type EntryPayload,
  type Gender,
} from "@mool/schema";
import { useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { buildMoolAcceptV1, mapFeedbackToPatch, type PatchMapResult } from "../review/patchMapper";
import {
  fetchFeedbackContact,
  fetchReviewQueue,
  submitReviewAccept,
  submitReviewReject,
  type ReviewQueueItem,
} from "../review/reviewApi";
import {
  loadReviewerSession,
  type RelayClientOptions,
  type ReviewerSession,
} from "../review/reviewerAuth";
import { useSnapshot } from "../snapshot/SnapshotContext";
import { usePreferences } from "../theme/PreferencesContext";
import { RADII, SPACING } from "../theme/tokens";

export interface ReviewScreenProps {
  initialSession?: ReviewerSession | null;
  relayOpts?: RelayClientOptions | undefined;
}

const REASON_LABELS: Record<string, string> = {
  wrong_word: "Wrong Hindi word",
  spelling: "Spelling fix",
  gender: "Gender fix",
  example: "Example sentence",
  better_word: "Better everyday word",
  pronunciation: "Pronunciation",
  new_word: "New word request",
  other: "Other feedback",
};

const GENDER_OPTIONS: ReadonlyArray<{ value: Gender; label: string }> = [
  { value: "m", label: "Masculine" },
  { value: "f", label: "Feminine" },
  { value: "mf", label: "Both" },
];

interface EditDraft {
  formalDeva: string;
  formalTranslit: string;
  isNoun: boolean;
  gender: Gender | null;
  englishGloss: string;
  exampleDeva: string;
  exampleTranslit: string;
  exampleEnglish: string;
  usageNote: string;
}

function makeEditDraft(basePayload: EntryPayload, senseId: string | null): EditDraft {
  const sense = basePayload.senses.find((s) => s.sense_id === senseId) ?? basePayload.senses[0];
  return {
    formalDeva: sense?.formal_hindi.devanagari ?? "",
    formalTranslit: sense?.formal_hindi.transliteration_simple ?? "",
    isNoun: sense?.pos === "noun",
    gender: sense?.formal_hindi.gender ?? null,
    englishGloss: sense?.english_gloss ?? "",
    exampleDeva: sense?.example.hindi_devanagari ?? "",
    exampleTranslit: sense?.example.hindi_transliteration_simple ?? "",
    exampleEnglish: sense?.example.english ?? "",
    usageNote: sense?.usage_note ?? "",
  };
}

function applyEditDraft(
  basePayload: EntryPayload,
  senseId: string | null,
  draft: EditDraft,
): EntryPayload {
  const cloned = normalizeNfc(JSON.parse(JSON.stringify(basePayload))) as EntryPayload;
  const sense = cloned.senses.find((s) => s.sense_id === senseId) ?? cloned.senses[0];
  if (sense) {
    sense.formal_hindi.devanagari = normalizeNfcString(draft.formalDeva).trim();
    sense.formal_hindi.transliteration_simple = draft.formalTranslit.trim();
    sense.formal_hindi.gender = sense.pos === "noun" ? draft.gender : null;
    sense.english_gloss = draft.englishGloss.trim();
    sense.example.hindi_devanagari = normalizeNfcString(draft.exampleDeva).trim();
    sense.example.hindi_transliteration_simple = draft.exampleTranslit.trim();
    sense.example.english = draft.exampleEnglish.trim();
    sense.usage_note = draft.usageNote.trim();
  }
  return cloned;
}

/** Reviewer queue screen with deterministic patch mapping, live @mool/lint, and plain-text safety. */
export function ReviewScreen({ initialSession, relayOpts }: ReviewScreenProps) {
  const { theme } = usePreferences();
  const c = theme.colors;
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { entries, version: snapshotVersion, checkForUpdates } = useSnapshot();

  const [session, setSession] = useState<ReviewerSession | null>(initialSession ?? null);
  const [queue, setQueue] = useState<ReviewQueueItem[]>([]);
  const [cursor, setCursor] = useState(0);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [refreshingSnapshot, setRefreshingSnapshot] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [editDraft, setEditDraft] = useState<EditDraft | null>(null);
  const [contactEmail, setContactEmail] = useState<string | null>(null);
  const [contactLoadingFor, setContactLoadingFor] = useState<string | null>(null);
  const currentFeedbackIdRef = useRef<string | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 2400);
    return () => clearTimeout(t);
  }, [toast]);

  const loadQueue = useCallback(
    async (activeSession: ReviewerSession, notifyRefreshed = false) => {
      setLoading(true);
      setErrorMsg(null);
      const res = await fetchReviewQueue(activeSession.device_token, relayOpts);
      setLoading(false);
      if (res.ok) {
        setQueue(res.items);
        setCursor(0);
        setEditing(false);
        setEditDraft(null);
        setContactEmail(null);
        if (notifyRefreshed) showToast("Queue refreshed");
        return;
      }
      if (res.kind === "revoked") {
        setSession(null);
        router.back();
        return;
      }
      setErrorMsg(res.message);
    },
    [relayOpts, router, showToast],
  );

  useEffect(() => {
    let active = true;
    const init = async () => {
      const s = initialSession !== undefined ? initialSession : await loadReviewerSession();
      if (!active) return;
      if (!s) {
        setSession(null);
        setLoading(false);
        return;
      }
      setSession(s);
      await loadQueue(s);
    };
    void init();
    return () => {
      active = false;
    };
  }, [initialSession, loadQueue]);

  const position = queue.length === 0 ? 0 : cursor % queue.length;
  const currentItem = queue[position] ?? null;
  const currentFeedbackId = currentItem?.feedback.feedback_id ?? null;
  currentFeedbackIdRef.current = currentFeedbackId;
  const contactLoading = contactLoadingFor !== null && contactLoadingFor === currentFeedbackId;
  const currentEntry: Entry | null = currentItem?.feedback.entry_id
    ? (entries.find((e) => e.entry_id === currentItem.feedback.entry_id) ?? null)
    : null;

  const patchResult: PatchMapResult | null = currentItem
    ? mapFeedbackToPatch(currentItem.feedback, currentEntry, { snapshotVersion })
    : null;

  const advanceQueue = useCallback(
    (removeCurrent: boolean) => {
      if (!removeCurrent && (submitting || queue.length <= 1)) return;
      setEditing(false);
      setEditDraft(null);
      setContactEmail(null);
      setErrorMsg(null);
      if (removeCurrent && currentItem) {
        const removedId = currentItem.issue_number;
        setQueue((prev) => prev.filter((item) => item.issue_number !== removedId));
      } else {
        setCursor((position + 1) % Math.max(queue.length, 1));
      }
    },
    [currentItem, position, queue.length, submitting],
  );

  const handleRefreshSnapshot = async () => {
    if (refreshingSnapshot) return;
    setRefreshingSnapshot(true);
    setErrorMsg(null);
    const res = await checkForUpdates();
    setRefreshingSnapshot(false);
    if (res.status === "offline") {
      setErrorMsg(res.error);
    } else if (res.status === "failed") {
      setErrorMsg("Couldn’t refresh dictionary. Try again.");
    } else if (res.status === "updated") {
      showToast(`Dictionary updated to v${res.snapshot.version}`);
    } else {
      showToast("Dictionary is already up to date");
    }
  };

  const handleAccept = async (overridePayload?: EntryPayload) => {
    if (!session || !currentItem || !patchResult || submitting) return;
    if (patchResult.mode === "needs_refresh") return;

    let built;
    if (patchResult.mode === "one_tap_new_word") {
      built = buildMoolAcceptV1({ kind: "new_word", feedback: currentItem.feedback });
    } else {
      const payload =
        overridePayload ?? (patchResult.mode === "one_tap" ? patchResult.patchedPayload : null);
      if (!payload || !currentEntry) return;
      const lint = lintPayload(payload);
      if (!lint.ok) {
        setErrorMsg(lint.errors[0]?.message ?? "Edited entry failed lint checks.");
        return;
      }
      built = buildMoolAcceptV1({
        kind: "edit",
        feedback: currentItem.feedback,
        entry: currentEntry,
        patchedPayload: payload,
      });
    }

    if (!built.ok) {
      setErrorMsg(built.errors[0] ?? "Invalid accept payload.");
      return;
    }

    setSubmitting(true);
    setErrorMsg(null);
    const res = await submitReviewAccept(
      session.device_token,
      currentItem.issue_number,
      built.accept,
      relayOpts,
    );
    setSubmitting(false);

    if (res.ok) {
      showToast("Accepted · queued for batch");
      advanceQueue(true);
      return;
    }
    if (res.kind === "revoked") {
      setSession(null);
      router.back();
      return;
    }
    if (res.kind === "conflict") {
      showToast("Already reviewed");
      advanceQueue(true);
      return;
    }
    setErrorMsg(res.message);
  };

  const handleReject = async () => {
    if (!session || !currentItem || submitting) return;
    setSubmitting(true);
    setErrorMsg(null);
    const res = await submitReviewReject(
      session.device_token,
      currentItem.issue_number,
      currentItem.feedback.feedback_id,
      relayOpts,
    );
    setSubmitting(false);

    if (res.ok) {
      showToast("Rejected");
      advanceQueue(true);
      return;
    }
    if (res.kind === "revoked") {
      setSession(null);
      router.back();
      return;
    }
    if (res.kind === "conflict") {
      showToast("Already closed");
      advanceQueue(true);
      return;
    }
    setErrorMsg(res.message);
  };

  const handleContactSender = async () => {
    if (!session || !currentItem || contactLoading) return;
    const feedbackId = currentItem.feedback.feedback_id;
    setContactLoadingFor(feedbackId);
    setErrorMsg(null);
    const res = await fetchFeedbackContact(session.device_token, feedbackId, relayOpts);
    setContactLoadingFor((prev) => (prev === feedbackId ? null : prev));
    if (!res.ok && res.kind === "revoked") {
      setSession(null);
      router.back();
      return;
    }
    if (currentFeedbackIdRef.current !== feedbackId) return;
    if (res.ok) {
      setContactEmail(res.email);
      return;
    }
    setErrorMsg(res.message);
  };

  const startEditing = () => {
    if (
      !currentItem ||
      !patchResult ||
      patchResult.mode === "one_tap_new_word" ||
      patchResult.mode === "needs_refresh"
    ) {
      return;
    }
    const base =
      patchResult.mode === "one_tap" ? patchResult.patchedPayload : patchResult.basePayload;
    setEditDraft(makeEditDraft(base, currentItem.feedback.sense_id));
    setEditing(true);
    setErrorMsg(null);
  };

  const editedPayload =
    editing &&
    editDraft &&
    patchResult &&
    (patchResult.mode === "one_tap" || patchResult.mode === "edit_required")
      ? applyEditDraft(
          patchResult.mode === "one_tap" ? patchResult.patchedPayload : patchResult.basePayload,
          currentItem?.feedback.sense_id ?? null,
          editDraft,
        )
      : null;

  const editedLint = editedPayload ? lintPayload(editedPayload) : null;
  const baseForEdit =
    patchResult && (patchResult.mode === "one_tap" || patchResult.mode === "edit_required")
      ? patchResult.mode === "one_tap"
        ? (currentEntry?.published_revision.payload ?? null)
        : patchResult.basePayload
      : null;
  const hasEditChanges = Boolean(
    editedPayload &&
    baseForEdit &&
    computePayloadSha256(editedPayload) !== computePayloadSha256(baseForEdit),
  );

  return (
    <View style={[s.screen, { backgroundColor: c.bg }]}>
      <View style={[s.header, { borderBottomColor: c.hairline }]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Back"
          onPress={() => router.back()}
          style={s.backBtn}
        >
          <Text style={{ color: c.primary, fontSize: 16, fontWeight: "600" }}>‹ Back</Text>
        </Pressable>
        <Text style={[s.headerTitle, { color: c.text }]} numberOfLines={1}>
          Review feedback
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Refresh queue"
          disabled={!session || loading}
          onPress={() => session && void loadQueue(session, true)}
          style={s.refreshBtn}
        >
          <Text style={{ color: c.primary, fontSize: 14, fontWeight: "600" }}>
            {loading ? "Loading…" : "Refresh"}
          </Text>
        </Pressable>
      </View>

      {!session ? (
        <View style={s.centerMsg}>
          <Text style={{ color: c.text2, fontSize: 15 }}>Reviewer sign-in required.</Text>
        </View>
      ) : loading && queue.length === 0 ? (
        <View style={s.centerMsg}>
          <Text style={{ color: c.text2, fontSize: 15 }}>Loading feedback queue…</Text>
        </View>
      ) : !currentItem || !patchResult ? (
        errorMsg ? (
          <View style={s.centerMsg}>
            <View
              accessibilityLiveRegion="polite"
              style={[s.notice, { backgroundColor: c.warnSoft, borderColor: c.danger }]}
            >
              <Text style={[s.f1, { color: c.text, fontSize: 13 }]}>{errorMsg}</Text>
            </View>
          </View>
        ) : (
          <View style={s.centerMsg}>
            <Text style={[s.emptyTitle, { color: c.text }]}>All caught up</Text>
            <Text style={{ color: c.text2, fontSize: 14, textAlign: "center", marginTop: 6 }}>
              No pending reader suggestions right now.
            </Text>
          </View>
        )
      ) : (
        <KeyboardAvoidingView
          behavior={Platform.OS === "ios" ? "padding" : "height"}
          // The root stack pads every screen by insets.top, so this view's frame is
          // offset from the screen-space keyboard frame by that much.
          keyboardVerticalOffset={insets.top}
          style={s.f1}
        >
          <ScrollView
            style={s.f1}
            contentContainerStyle={s.content}
            keyboardShouldPersistTaps="handled"
          >
            {errorMsg ? (
              <View
                accessibilityLiveRegion="polite"
                style={[s.notice, { backgroundColor: c.warnSoft, borderColor: c.danger }]}
              >
                <Text style={[s.f1, { color: c.text, fontSize: 13 }]}>{errorMsg}</Text>
              </View>
            ) : null}

            <Text style={[s.counter, { color: c.text2 }]}>
              {`${position + 1} of ${queue.length} · Issue #${currentItem.issue_number}`}
            </Text>

            <View
              style={[s.card, { backgroundColor: c.surface, borderColor: c.hairline }]}
              accessibilityActions={[{ name: "skip", label: "Skip suggestion" }]}
              onAccessibilityAction={(e) => {
                if (e.nativeEvent.actionName === "skip") advanceQueue(false);
              }}
            >
              <View style={s.cardTop}>
                <Text accessibilityRole="header" style={[s.headword, { color: c.text }]}>
                  {currentItem.feedback.headword}
                </Text>
                <View style={[s.badge, { backgroundColor: c.primarySoft }]}>
                  <Text style={[s.badgeText, { color: c.primary }]}>
                    {REASON_LABELS[currentItem.feedback.reason] ?? currentItem.feedback.reason}
                  </Text>
                </View>
              </View>

              {currentItem.feedback.fix ? (
                <View style={s.metaBlock}>
                  <Text style={[s.metaLabel, { color: c.text3 }]}>Reader suggestion</Text>
                  <Text style={[s.metaValue, { color: c.text, fontFamily: theme.fonts.regular }]}>
                    {currentItem.feedback.fix}
                  </Text>
                </View>
              ) : null}

              {currentItem.feedback.name ? (
                <View style={s.metaBlock}>
                  <Text style={[s.metaLabel, { color: c.text3 }]}>Suggested by</Text>
                  <Text style={[s.metaValue, { color: c.text2 }]}>{currentItem.feedback.name}</Text>
                </View>
              ) : null}

              {currentItem.feedback.has_email ? (
                <View style={s.contactRow}>
                  {contactEmail ? (
                    <Text style={[s.metaValue, { color: c.text }]}>{`Email: ${contactEmail}`}</Text>
                  ) : (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Contact sender"
                      disabled={contactLoading}
                      onPress={() => void handleContactSender()}
                      style={[s.linkBtn, { borderColor: c.border }]}
                    >
                      <Text style={{ color: c.primary, fontSize: 13, fontWeight: "600" }}>
                        {contactLoading ? "Loading email…" : "Contact sender"}
                      </Text>
                    </Pressable>
                  )}
                </View>
              ) : null}

              {patchResult.mode === "needs_refresh" ? (
                <View
                  style={[
                    s.notice,
                    { backgroundColor: c.warnSoft, borderColor: c.warn, marginTop: 12 },
                  ]}
                >
                  <View style={s.f1}>
                    <Text style={{ color: c.text, fontSize: 13 }}>{patchResult.message}</Text>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Refresh dictionary"
                      disabled={refreshingSnapshot}
                      onPress={() => void handleRefreshSnapshot()}
                      style={[s.secondaryBtn, { borderColor: c.primary, marginTop: 10 }]}
                    >
                      <Text style={{ color: c.primary, fontSize: 14, fontWeight: "600" }}>
                        {refreshingSnapshot ? "Refreshing…" : "Refresh dictionary"}
                      </Text>
                    </Pressable>
                  </View>
                </View>
              ) : null}

              {(patchResult.mode === "one_tap" || patchResult.mode === "one_tap_new_word") &&
              !editing ? (
                <View
                  style={[s.diffTable, { borderColor: c.hairline, backgroundColor: c.surface2 }]}
                >
                  <Text style={[s.diffHeader, { color: c.text2 }]}>Before / After</Text>
                  {patchResult.diffs.map((d) => (
                    <View key={d.path} style={[s.diffRow, { borderTopColor: c.hairline }]}>
                      <Text style={[s.diffField, { color: c.text3 }]}>{d.field}</Text>
                      <Text
                        style={[
                          s.diffBefore,
                          { color: c.danger, lineHeight: theme.devanagariLineHeight(15) },
                        ]}
                      >
                        {d.before}
                      </Text>
                      <Text
                        style={[
                          s.diffAfter,
                          { color: c.ok, lineHeight: theme.devanagariLineHeight(15) },
                        ]}
                      >
                        {d.after}
                      </Text>
                    </View>
                  ))}
                </View>
              ) : null}

              {patchResult.mode === "one_tap" &&
              patchResult.unchangedTranslit !== null &&
              !editing ? (
                <Text style={{ color: c.text2, fontSize: 12 }}>
                  {`Transliteration (unchanged): ${patchResult.unchangedTranslit} — tap “Edit before accepting” if it needs updating`}
                </Text>
              ) : null}

              {patchResult.mode === "edit_required" && !editing ? (
                <View style={[s.infoBox, { backgroundColor: c.surface2, borderColor: c.hairline }]}>
                  <Text style={{ color: c.text3, fontSize: 11, fontWeight: "600" }}>
                    {`${patchResult.sense.sense_id} · ${patchResult.sense.pos}`}
                  </Text>
                  <Text style={{ color: c.text, fontSize: 14, marginTop: 2 }}>
                    {patchResult.sense.english_gloss}
                  </Text>
                  <Text style={{ color: c.text2, fontSize: 13, marginTop: 2 }}>
                    {`${patchResult.sense.formal_hindi.devanagari} (${patchResult.sense.formal_hindi.transliteration_simple}${patchResult.sense.formal_hindi.gender ? ` · ${patchResult.sense.formal_hindi.gender}` : ""})`}
                  </Text>
                  <Text style={{ color: c.text2, fontSize: 13, marginTop: 6 }}>
                    {patchResult.reason}
                  </Text>
                </View>
              ) : null}

              {editing && editDraft ? (
                <View style={[s.editorBox, { borderColor: c.hairline }]}>
                  <Text style={[s.metaLabel, { color: c.text3 }]}>Formal Hindi (Devanagari)</Text>
                  <TextInput
                    accessibilityLabel="Formal Hindi Devanagari"
                    value={editDraft.formalDeva}
                    onChangeText={(t) => setEditDraft({ ...editDraft, formalDeva: t })}
                    style={[
                      s.input,
                      { color: c.text, borderColor: c.fieldBorder, backgroundColor: c.bg },
                    ]}
                  />

                  <Text style={[s.metaLabel, { color: c.text3, marginTop: 8 }]}>
                    Transliteration
                  </Text>
                  <TextInput
                    accessibilityLabel="Formal Hindi transliteration"
                    value={editDraft.formalTranslit}
                    onChangeText={(t) => setEditDraft({ ...editDraft, formalTranslit: t })}
                    style={[
                      s.input,
                      { color: c.text, borderColor: c.fieldBorder, backgroundColor: c.bg },
                    ]}
                  />

                  {editDraft.isNoun ? (
                    <>
                      <Text style={[s.metaLabel, { color: c.text3, marginTop: 8 }]}>Gender</Text>
                      <View style={s.genderRow}>
                        {GENDER_OPTIONS.map((g) => {
                          const selected = editDraft.gender === g.value;
                          return (
                            <Pressable
                              key={g.value}
                              accessibilityRole="button"
                              accessibilityLabel={`Gender ${g.label}`}
                              accessibilityState={{ selected }}
                              onPress={() => setEditDraft({ ...editDraft, gender: g.value })}
                              style={[
                                s.genderChip,
                                {
                                  borderColor: selected ? c.primary : c.fieldBorder,
                                  backgroundColor: selected ? c.primarySoft : c.bg,
                                },
                              ]}
                            >
                              <Text style={{ color: selected ? c.primary : c.text2, fontSize: 13 }}>
                                {g.label}
                              </Text>
                            </Pressable>
                          );
                        })}
                      </View>
                    </>
                  ) : null}

                  <Text style={[s.metaLabel, { color: c.text3, marginTop: 8 }]}>English gloss</Text>
                  <TextInput
                    accessibilityLabel="English gloss"
                    value={editDraft.englishGloss}
                    onChangeText={(t) => setEditDraft({ ...editDraft, englishGloss: t })}
                    style={[
                      s.input,
                      { color: c.text, borderColor: c.fieldBorder, backgroundColor: c.bg },
                    ]}
                  />

                  <Text style={[s.metaLabel, { color: c.text3, marginTop: 8 }]}>
                    Example (Devanagari)
                  </Text>
                  <TextInput
                    accessibilityLabel="Example sentence Devanagari"
                    value={editDraft.exampleDeva}
                    onChangeText={(t) => setEditDraft({ ...editDraft, exampleDeva: t })}
                    style={[
                      s.input,
                      { color: c.text, borderColor: c.fieldBorder, backgroundColor: c.bg },
                    ]}
                  />

                  <Text style={[s.metaLabel, { color: c.text3, marginTop: 8 }]}>
                    Example transliteration
                  </Text>
                  <TextInput
                    accessibilityLabel="Example sentence transliteration"
                    value={editDraft.exampleTranslit}
                    onChangeText={(t) => setEditDraft({ ...editDraft, exampleTranslit: t })}
                    style={[
                      s.input,
                      { color: c.text, borderColor: c.fieldBorder, backgroundColor: c.bg },
                    ]}
                  />

                  <Text style={[s.metaLabel, { color: c.text3, marginTop: 8 }]}>
                    Example (English)
                  </Text>
                  <TextInput
                    accessibilityLabel="Example sentence English"
                    value={editDraft.exampleEnglish}
                    onChangeText={(t) => setEditDraft({ ...editDraft, exampleEnglish: t })}
                    style={[
                      s.input,
                      { color: c.text, borderColor: c.fieldBorder, backgroundColor: c.bg },
                    ]}
                  />

                  <Text style={[s.metaLabel, { color: c.text3, marginTop: 8 }]}>Usage note</Text>
                  <TextInput
                    accessibilityLabel="Usage note"
                    value={editDraft.usageNote}
                    onChangeText={(t) => setEditDraft({ ...editDraft, usageNote: t })}
                    style={[
                      s.input,
                      { color: c.text, borderColor: c.fieldBorder, backgroundColor: c.bg },
                    ]}
                  />

                  {editedLint && !editedLint.ok ? (
                    <View
                      style={[
                        s.notice,
                        { backgroundColor: c.warnSoft, borderColor: c.danger, marginTop: 8 },
                      ]}
                    >
                      <Text style={{ color: c.danger, fontSize: 12 }}>
                        {editedLint.errors.map((e) => e.message).join(" · ")}
                      </Text>
                    </View>
                  ) : null}

                  {editedLint?.ok && editedLint.warnings.length > 0 ? (
                    <View
                      style={[
                        s.notice,
                        { backgroundColor: c.warnSoft, borderColor: c.warn, marginTop: 8 },
                      ]}
                    >
                      <Text style={{ color: c.text2, fontSize: 12 }}>
                        {editedLint.warnings.map((w) => w.message).join(" · ")}
                      </Text>
                    </View>
                  ) : null}

                  {editedLint?.ok && !hasEditChanges ? (
                    <Text style={{ color: c.text2, fontSize: 12, marginTop: 8 }}>
                      Make a change to enable Save &amp; accept.
                    </Text>
                  ) : null}
                </View>
              ) : null}

              <View style={s.subActionRow}>
                {patchResult.mode === "one_tap" && !editing ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Edit and accept"
                    onPress={startEditing}
                    style={s.textActionBtn}
                  >
                    <Text style={{ color: c.primary, fontSize: 13, fontWeight: "600" }}>
                      Edit before accepting
                    </Text>
                  </Pressable>
                ) : editing ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Cancel edit"
                    onPress={() => setEditing(false)}
                    style={s.textActionBtn}
                  >
                    <Text style={{ color: c.text2, fontSize: 13, fontWeight: "600" }}>
                      Cancel edit
                    </Text>
                  </Pressable>
                ) : (
                  <View />
                )}

                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Skip"
                  disabled={submitting || queue.length <= 1}
                  onPress={() => advanceQueue(false)}
                  style={s.textActionBtn}
                >
                  <Text
                    style={{
                      color: queue.length > 1 ? c.text2 : c.text3,
                      fontSize: 13,
                      fontWeight: "600",
                    }}
                  >
                    Skip ›
                  </Text>
                </Pressable>
              </View>
            </View>
          </ScrollView>

          <View
            style={[
              s.footer,
              {
                backgroundColor: c.surface,
                borderTopColor: c.hairline,
                paddingBottom: Math.max(SPACING.lg, insets.bottom),
              },
            ]}
          >
            <View style={s.actionRow}>
              {editing && editedPayload ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Save and accept"
                  disabled={submitting || !editedLint?.ok || !hasEditChanges}
                  onPress={() => void handleAccept(editedPayload)}
                  style={[
                    s.primaryBtn,
                    {
                      backgroundColor: editedLint?.ok && hasEditChanges ? c.primary : c.text3,
                    },
                  ]}
                >
                  <Text style={[s.primaryBtnText, { color: c.onPrimary }]}>
                    {submitting ? "Saving…" : "Save & accept"}
                  </Text>
                </Pressable>
              ) : patchResult.mode === "one_tap" || patchResult.mode === "one_tap_new_word" ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Accept"
                  disabled={submitting}
                  onPress={() => void handleAccept()}
                  style={[s.primaryBtn, { backgroundColor: c.primary }]}
                >
                  <Text style={[s.primaryBtnText, { color: c.onPrimary }]}>
                    {submitting
                      ? "Accepting…"
                      : patchResult.mode === "one_tap_new_word"
                        ? "Accept & queue word"
                        : "Accept"}
                  </Text>
                </Pressable>
              ) : patchResult.mode === "edit_required" ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Edit and accept"
                  disabled={submitting}
                  onPress={startEditing}
                  style={[s.primaryBtn, { backgroundColor: c.primary }]}
                >
                  <Text style={[s.primaryBtnText, { color: c.onPrimary }]}>Edit and accept</Text>
                </Pressable>
              ) : null}

              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Reject"
                disabled={submitting}
                onPress={() => void handleReject()}
                style={[s.rejectBtn, { borderColor: c.danger }]}
              >
                <Text style={[s.rejectBtnText, { color: c.danger }]}>Reject</Text>
              </Pressable>
            </View>
          </View>
        </KeyboardAvoidingView>
      )}

      {toast ? (
        <View accessibilityLiveRegion="polite" style={[s.toast, { backgroundColor: c.text }]}>
          <Text style={{ color: c.bg, fontSize: 13, fontWeight: "600" }}>{toast}</Text>
        </View>
      ) : null}
    </View>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1 },
  f1: { flex: 1 },
  header: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.md,
    paddingBottom: SPACING.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  backBtn: { paddingVertical: 6, paddingRight: 12 },
  headerTitle: { flex: 1, fontSize: 17, fontWeight: "700" },
  refreshBtn: { paddingVertical: 6, paddingLeft: 12 },
  centerMsg: { flex: 1, alignItems: "center", justifyContent: "center", padding: SPACING.xl },
  emptyTitle: { fontSize: 18, fontWeight: "700" },
  content: { padding: SPACING.lg, gap: SPACING.md },
  counter: { fontSize: 12, fontWeight: "600" },
  card: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: RADII.lg,
    padding: SPACING.lg,
    gap: SPACING.md,
  },
  cardTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  headword: { fontSize: 24, fontWeight: "700", flexShrink: 1 },
  badge: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: RADII.pill },
  badgeText: { fontSize: 12, fontWeight: "700" },
  metaBlock: { gap: 2 },
  metaLabel: { fontSize: 11, fontWeight: "600", textTransform: "uppercase", letterSpacing: 0.4 },
  metaValue: { fontSize: 15 },
  contactRow: { flexDirection: "row", alignItems: "center" },
  linkBtn: { borderWidth: 1, borderRadius: RADII.sm, paddingHorizontal: 12, paddingVertical: 6 },
  diffTable: { borderWidth: StyleSheet.hairlineWidth, borderRadius: RADII.md, overflow: "hidden" },
  diffHeader: { fontSize: 12, fontWeight: "700", paddingHorizontal: 12, paddingVertical: 8 },
  diffRow: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 12,
    paddingVertical: 8,
    gap: 2,
  },
  diffField: { fontSize: 11, fontWeight: "600" },
  diffBefore: { fontSize: 15, textDecorationLine: "line-through" },
  diffAfter: { fontSize: 15, fontWeight: "600" },
  infoBox: { borderWidth: StyleSheet.hairlineWidth, borderRadius: RADII.md, padding: 12 },
  genderRow: { flexDirection: "row", gap: 8, marginTop: 4 },
  genderChip: {
    borderWidth: 1,
    borderRadius: RADII.pill,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  editorBox: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 12 },
  input: {
    borderWidth: 1,
    borderRadius: RADII.sm,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 15,
    marginTop: 4,
  },
  footer: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.md,
    paddingBottom: SPACING.lg,
  },
  actionRow: { flexDirection: "row", gap: 10 },
  primaryBtn: {
    flex: 1,
    minHeight: 52,
    borderRadius: RADII.md,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 12,
  },
  primaryBtnText: { fontSize: 15, fontWeight: "700" },
  rejectBtn: {
    minWidth: 104,
    minHeight: 52,
    borderWidth: 1.5,
    borderRadius: RADII.md,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 14,
  },
  rejectBtnText: { fontSize: 15, fontWeight: "700" },
  secondaryBtn: {
    borderWidth: 1,
    borderRadius: RADII.sm,
    paddingHorizontal: 12,
    paddingVertical: 8,
    alignSelf: "flex-start",
  },
  subActionRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  textActionBtn: { paddingVertical: 6, paddingHorizontal: 4 },
  notice: {
    flexDirection: "row",
    alignItems: "center",
    borderWidth: 1,
    borderRadius: RADII.md,
    padding: 12,
  },
  toast: {
    position: "absolute",
    bottom: 28,
    alignSelf: "center",
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: RADII.pill,
  },
});

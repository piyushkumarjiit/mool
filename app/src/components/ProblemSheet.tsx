import { useEffect, useRef, useState } from "react";
import {
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  APP_PROBLEM_MAX_FIX,
  buildFeedbackPayload,
  generateClientRef,
  saveFeedbackForLater,
  submitFeedback,
  validateFeedbackDraft,
  type FeedbackClientOptions,
  type FeedbackDraft,
  type SubmitFeedbackResult,
} from "../feedback/feedbackApi";
import { useSnapshot } from "../snapshot/SnapshotContext";
import { usePreferences } from "../theme/PreferencesContext";
import { RADII, SPACING } from "../theme/tokens";

export const SUPPORT_EMAIL = "";

type ViewState = "form" | "sent" | "offline" | "saved";

const STATUS_COPY: Record<
  Exclude<ViewState, "form">,
  { title: string; pill: string; bannerTitle: string; bannerBody: string }
> = {
  sent: {
    title: "Report sent",
    pill: "Received",
    bannerTitle: "Thank you for helping improve Mool.",
    bannerBody:
      "Your problem report has been sent. Reports are reviewed to help fix bugs in future app updates.",
  },
  offline: {
    title: "Saved for later",
    pill: "Offline · Queued",
    bannerTitle: "You’re offline right now.",
    bannerBody:
      "Your problem report is saved on this phone and will send automatically next time you’re online.",
  },
  saved: {
    title: "Saved for later",
    pill: "Saved · Queued",
    bannerTitle: "Saved to send later.",
    bannerBody:
      "Your problem report is saved on this phone and will send automatically later.",
  },
};

export type ProblemSheetProps = {
  visible: boolean;
  onClose: () => void;
  onSubmitted?: (result: SubmitFeedbackResult) => void;
  clientOpts?: FeedbackClientOptions;
  snapshotVersion?: number;
  supportEmail?: string;
};

/** Keyboard-safe bottom-sheet modal for reporting an app problem from Settings. */
export function ProblemSheet({
  visible,
  onClose,
  onSubmitted,
  clientOpts,
  snapshotVersion,
  supportEmail = SUPPORT_EMAIL,
}: ProblemSheetProps) {
  const c = usePreferences().theme.colors;
  const insets = useSafeAreaInsets();
  const { version: ctxSnap } = useSnapshot();
  const snapshot = snapshotVersion ?? ctxSnap;

  const [fix, setFix] = useState("");
  const [error, setError] = useState<string | undefined>(undefined);
  const [banner, setBanner] = useState<{
    tone: "danger" | "warn";
    title: string;
    body: string;
    canSave?: boolean;
  } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [viewState, setViewState] = useState<ViewState>("form");
  const [kbdVisible, setKbdVisible] = useState(false);
  const sessionRef = useRef(0);
  const clientRef = useRef("");

  if (visible && !clientRef.current) {
    clientRef.current = generateClientRef();
  }

  useEffect(() => {
    if (!visible) {
      sessionRef.current += 1;
      clientRef.current = "";
      setBanner(null);
      setSubmitting(false);
      setViewState("form");
      return;
    }
    sessionRef.current += 1;
    if (!clientRef.current) {
      clientRef.current = generateClientRef();
    }
    setFix("");
    setError(undefined);
    setBanner(null);
    setSubmitting(false);
    setViewState("form");
    return () => {
      sessionRef.current += 1;
    };
  }, [visible]);

  useEffect(() => {
    if (!visible) {
      setKbdVisible(false);
      return;
    }
    const show = () => setKbdVisible(true);
    const hide = () => setKbdVisible(false);
    const subs = ["keyboardWillShow", "keyboardDidShow", "keyboardWillHide", "keyboardDidHide"].map(
      (ev) => Keyboard.addListener(ev as "keyboardDidShow", ev.endsWith("Show") ? show : hide),
    );
    return () => subs.forEach((sub) => sub.remove());
  }, [visible]);

  const handleRequestClose = () => (kbdVisible ? Keyboard.dismiss() : onClose());

  const buildDraft = (): FeedbackDraft => ({
    entry_id: null,
    headword: "Mool app",
    sense_id: null,
    reason: "app_problem",
    fix: fix.trim() ? fix : null,
    snapshot,
    client_ref: clientRef.current || (clientRef.current = generateClientRef()),
  });

  const validate = (draft: FeedbackDraft): boolean => {
    const draftErrs = validateFeedbackDraft(draft);
    if (draftErrs.length > 0) {
      setError(draftErrs[0]);
      return false;
    }
    setError(undefined);
    return true;
  };

  const handleSubmit = async () => {
    if (submitting) return;
    setBanner(null);
    const draft = buildDraft();
    if (!validate(draft)) return;
    const sessionId = sessionRef.current;
    setSubmitting(true);
    try {
      const res = await submitFeedback(draft, clientOpts);
      if (sessionRef.current !== sessionId) return;
      if (res.ok || res.kind === "offline") {
        setViewState(res.ok ? "sent" : "offline");
        onSubmitted?.(res);
      } else if (res.kind === "rate_limited") {
        const wait = res.retryAfterSec
          ? ` Please wait about ${res.retryAfterSec}s before sending another.`
          : " Please wait a few minutes before sending another.";
        setBanner({
          tone: "warn",
          title: "Too many reports right now.",
          body: `${res.message}${wait}`,
        });
      } else if (res.kind === "server_error" || res.kind === "in_progress") {
        setBanner({
          tone: "danger",
          title: "Couldn’t send report right now.",
          body: `${res.message} Your note is still here — try again, or save it to send later.`,
          canSave: true,
        });
      } else {
        setBanner({ tone: "danger", title: "Couldn’t send report", body: res.message });
      }
    } catch {
      if (sessionRef.current !== sessionId) return;
      setBanner({
        tone: "danger",
        title: "Couldn’t send report",
        body: "Could not save or send your report. Please try again.",
      });
    } finally {
      if (sessionRef.current === sessionId) setSubmitting(false);
    }
  };

  const handleSaveForLater = async () => {
    if (submitting) return;
    const draft = buildDraft();
    if (!validate(draft)) return;
    const sessionId = sessionRef.current;
    setSubmitting(true);
    try {
      await saveFeedbackForLater(draft, clientOpts);
      if (sessionRef.current !== sessionId) return;
      setViewState("saved");
    } catch {
      if (sessionRef.current !== sessionId) return;
      setBanner({
        tone: "danger",
        title: "Couldn’t save report",
        body: "Could not save your report locally. Please try again.",
      });
    } finally {
      if (sessionRef.current === sessionId) setSubmitting(false);
    }
  };

  const previewPayload = buildFeedbackPayload(buildDraft());
  const trimmedEmail = supportEmail.trim();
  const hint = trimmedEmail
    ? `Please don't include names, phone numbers or other private details. We can't reply here; write to ${trimmedEmail} for a reply.`
    : "Please don't include names, phone numbers or other private details. We can't reply here.";

  const isSent = viewState === "sent";
  const statusCopy = viewState === "form" ? null : STATUS_COPY[viewState];
  const toneColor = isSent ? c.ok : c.warn;
  const toneBg = isSent ? c.okSoft : c.warnSoft;
  const title = statusCopy ? statusCopy.title : "Report a problem";
  const submitLabel = submitting ? "Sending…" : banner?.canSave ? "Try again" : "Send report";

  const previewRows: ReadonlyArray<{ label: string; value: string }> = [
    { label: "Target", value: previewPayload.headword },
    { label: "Reason", value: previewPayload.reason },
    { label: "Message", value: previewPayload.fix ?? "—" },
    { label: "App version", value: previewPayload.app },
    { label: "Dictionary", value: String(previewPayload.snapshot) },
    { label: "Platform", value: previewPayload.platform },
    { label: "Report ID", value: previewPayload.client_ref },
  ];

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={handleRequestClose}>
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : "height"}
        style={s.overlay}
      >
        <Pressable accessibilityLabel="Dismiss problem report" onPress={onClose} style={s.scrim} />
        <View
          accessibilityViewIsModal
          style={[s.sheet, { backgroundColor: c.surface, borderColor: c.border }]}
        >
          <View style={s.top}>
            <View style={[s.grab, { backgroundColor: c.border }]} />
            <View style={s.row}>
              <Text style={[s.title, { color: c.text }]}>{title}</Text>
              <Pressable
                accessibilityLabel="Close"
                accessibilityRole="button"
                onPress={onClose}
                style={[s.closeBtn, { backgroundColor: c.surface2 }]}
              >
                <Text style={{ fontSize: 15, fontWeight: "600", color: c.text2 }}>✕</Text>
              </Pressable>
            </View>
          </View>

          <ScrollView
            bounces={false}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={s.scroll}
          >
            {statusCopy ? (
              <View style={s.gapMd}>
                <View style={[s.statusPill, { backgroundColor: toneBg }]}>
                  <Text style={{ fontSize: 12, fontWeight: "700", color: toneColor }}>
                    {statusCopy.pill}
                  </Text>
                </View>
                <View
                  accessibilityLiveRegion="polite"
                  style={[s.banner, { backgroundColor: toneBg, borderColor: toneColor }]}
                >
                  <Text style={[s.bannerTitle, { color: toneColor }]}>
                    {statusCopy.bannerTitle}
                  </Text>
                  <Text style={[s.bannerBody, { color: c.text }]}>{statusCopy.bannerBody}</Text>
                </View>
                {!isSent ? (
                  <Text style={[s.note, { color: c.text3 }]}>
                    Stored locally with an idempotency key so it won’t be sent twice.
                  </Text>
                ) : null}
              </View>
            ) : (
              <>
                {banner && (
                  <View
                    accessibilityRole="alert"
                    style={[
                      s.banner,
                      {
                        backgroundColor: banner.tone === "warn" ? c.warnSoft : c.surface2,
                        borderColor: banner.tone === "warn" ? c.warn : c.danger,
                      },
                    ]}
                  >
                    <Text
                      style={[s.bannerTitle, { color: banner.tone === "warn" ? c.warn : c.danger }]}
                    >
                      {banner.title}
                    </Text>
                    <Text style={[s.bannerBody, { color: c.text }]}>{banner.body}</Text>
                  </View>
                )}

                <View style={s.gapXs}>
                  <View style={s.row}>
                    <Text style={[s.lbl, { color: c.text2 }]}>What went wrong? (required)</Text>
                    <Text style={[s.cnt, { color: c.text3 }]}>
                      {fix.length} / {APP_PROBLEM_MAX_FIX}
                    </Text>
                  </View>
                  <TextInput
                    accessibilityLabel="What went wrong"
                    maxLength={APP_PROBLEM_MAX_FIX}
                    multiline
                    onChangeText={(v) => {
                      setFix(v);
                      if (error) setError(undefined);
                    }}
                    placeholder="Describe what happened or what isn’t working"
                    placeholderTextColor={c.text3}
                    style={[
                      s.area,
                      {
                        color: c.text,
                        backgroundColor: c.bg,
                        borderColor: error ? c.danger : c.fieldBorder,
                      },
                    ]}
                    textAlignVertical="top"
                    value={fix}
                  />
                  {error ? <Text style={[s.err, { color: c.danger }]}>{error}</Text> : null}
                  <Text style={[s.note, { color: c.text2 }]}>{hint}</Text>
                </View>

                <View
                  style={[s.previewBox, { backgroundColor: c.surface2, borderColor: c.border }]}
                >
                  <Text style={[s.previewTitle, { color: c.text }]}>This will be sent</Text>
                  {previewRows.map((item) => (
                    <View key={item.label} style={s.previewRow}>
                      <Text style={[s.previewLbl, { color: c.text2 }]}>{item.label}</Text>
                      <Text style={[s.previewVal, { color: c.text }]}>{item.value}</Text>
                    </View>
                  ))}
                  <Text style={[s.note, { color: c.text3 }]}>No name or email is included.</Text>
                </View>
              </>
            )}
          </ScrollView>

          <View
            style={[
              s.footer,
              {
                borderTopColor: c.hairline,
                paddingBottom: Math.max(SPACING.lg, insets.bottom + SPACING.sm),
              },
            ]}
          >
            {viewState !== "form" ? (
              <Pressable
                accessibilityLabel="Done"
                accessibilityRole="button"
                onPress={onClose}
                style={[s.btn, { backgroundColor: c.primary }]}
              >
                <Text style={[s.btnTxt, { color: c.onPrimary }]}>Done</Text>
              </Pressable>
            ) : (
              <>
                <Pressable
                  accessibilityLabel={submitLabel}
                  accessibilityRole="button"
                  disabled={submitting}
                  onPress={handleSubmit}
                  style={[s.btn, { backgroundColor: c.primary, opacity: submitting ? 0.65 : 1 }]}
                >
                  <Text style={[s.btnTxt, { color: c.onPrimary }]}>{submitLabel}</Text>
                </Pressable>
                {banner?.canSave ? (
                  <Pressable
                    accessibilityLabel="Save to send later"
                    accessibilityRole="button"
                    disabled={submitting}
                    onPress={handleSaveForLater}
                    style={[s.secBtn, { borderColor: c.border, backgroundColor: c.surface }]}
                  >
                    <Text style={{ fontSize: 14, fontWeight: "600", color: c.text }}>
                      Save to send later
                    </Text>
                  </Pressable>
                ) : null}
              </>
            )}
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const s = StyleSheet.create({
  overlay: { flex: 1, justifyContent: "flex-end" },
  scrim: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: "rgba(0, 0, 0, 0.45)",
  },
  sheet: {
    borderTopLeftRadius: RADII.lg,
    borderTopRightRadius: RADII.lg,
    borderTopWidth: 1,
    maxHeight: "92%",
  },
  top: { paddingHorizontal: SPACING.lg, paddingVertical: SPACING.sm },
  grab: {
    alignSelf: "center",
    width: 36,
    height: 4,
    borderRadius: RADII.pill,
    marginBottom: SPACING.sm,
  },
  row: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  title: { fontSize: 18, fontWeight: "700" },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: RADII.pill,
    alignItems: "center",
    justifyContent: "center",
  },
  scroll: {
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.sm,
    paddingBottom: SPACING.md,
    gap: SPACING.md,
  },
  gapXs: { gap: SPACING.xs },
  gapMd: { gap: SPACING.md },
  lbl: { fontSize: 13, fontWeight: "600" },
  cnt: { fontSize: 12 },
  area: {
    borderWidth: 1,
    borderRadius: RADII.sm,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm + 2,
    fontSize: 15,
    minHeight: 84,
  },
  err: { fontSize: 12, fontWeight: "500" },
  previewBox: { borderWidth: 1, borderRadius: RADII.md, padding: SPACING.md, gap: SPACING.sm },
  previewTitle: { fontSize: 13, fontWeight: "600" },
  previewRow: { flexDirection: "row", justifyContent: "space-between", gap: SPACING.md },
  previewLbl: { fontSize: 12 },
  previewVal: { fontSize: 12, flexShrink: 1, textAlign: "right" },
  note: { fontSize: 12, lineHeight: 16 },
  statusPill: {
    alignSelf: "flex-start",
    borderRadius: RADII.pill,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.xs,
  },
  banner: { borderWidth: 1, borderRadius: RADII.md, padding: SPACING.md, gap: SPACING.xs },
  bannerTitle: { fontSize: 14, fontWeight: "700" },
  bannerBody: { fontSize: 13, lineHeight: 19 },
  footer: {
    borderTopWidth: 1,
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.md,
    gap: SPACING.sm,
  },
  btn: {
    borderRadius: RADII.md,
    paddingVertical: SPACING.md,
    alignItems: "center",
    justifyContent: "center",
  },
  btnTxt: { fontSize: 15, fontWeight: "700" },
  secBtn: {
    borderWidth: 1,
    borderRadius: RADII.md,
    paddingVertical: SPACING.md - 2,
    alignItems: "center",
    justifyContent: "center",
  },
});

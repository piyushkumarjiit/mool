import { useEffect, useRef, useState } from "react";
import {
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
  type KeyboardTypeOptions,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  generateClientRef,
  saveFeedbackForLater,
  submitFeedback,
  validateFeedbackDraft,
  type FeedbackClientOptions,
  type FeedbackDraft,
  type FeedbackReason,
  type SubmitFeedbackResult,
} from "../feedback/feedbackApi";
import { useSnapshot } from "../snapshot/SnapshotContext";
import { isValidProfileEmail, isValidProfileName, localStore } from "../store/localStore";
import { usePreferences } from "../theme/PreferencesContext";
import { FONT_FAMILIES, RADII, SPACING, devanagariLineHeight } from "../theme/tokens";
import { Icon } from "./Icon";

type FixReason = Exclude<FeedbackReason, "new_word" | "app_problem">;
type FieldErrors = Partial<Record<"headword" | "fix" | "name" | "email", string | undefined>>;

const FIX_REASONS: ReadonlyArray<{ value: FixReason; label: string; ph: string }> = [
  { value: "wrong_word", label: "Wrong Hindi word", ph: "Type the Hindi word you’d expect" },
  { value: "spelling", label: "Spelling fix", ph: "Type the corrected spelling" },
  { value: "gender", label: "Gender fix", ph: "e.g. masculine, feminine, or m/f" },
  {
    value: "example",
    label: "Example sentence",
    ph: "Describe what’s wrong or suggest an example",
  },
  {
    value: "better_word",
    label: "Better everyday word",
    ph: "Suggest a more common everyday Hindi word",
  },
  {
    value: "pronunciation",
    label: "Pronunciation",
    ph: "Describe what sounded wrong",
  },
  { value: "other", label: "Other feedback", ph: "Describe what you noticed" },
];

const GENDER_PICKS = [
  { label: "Masculine", value: "masculine" },
  { label: "Feminine", value: "feminine" },
  { label: "Both (m/f)", value: "m/f" },
] as const;

const MAX = { headword: 100, fix: 300, name: 50, email: 254 } as const;

const INITIAL_CONTACT = {
  loaded: false,
  saved: false,
  expanded: false,
  anonymous: false,
  name: "",
  email: "",
};

export type FeedbackSheetProps = (
  | {
      mode: "fix";
      entryId: string;
      headword: string;
      senseId: string;
      senseLabel?: string;
      hindiDisplay?: string;
      initialReason?: FixReason;
    }
  | { mode: "new_word"; initialHeadword?: string }
) & {
  visible: boolean;
  onClose: () => void;
  onSubmitted?: (result: SubmitFeedbackResult) => void;
  clientOpts?: FeedbackClientOptions;
  snapshotVersion?: number;
};

/** Keyboard-safe bottom-sheet modal for submitting word fixes or new-word requests. */
export function FeedbackSheet(props: FeedbackSheetProps) {
  const { visible, mode, onClose, onSubmitted, clientOpts, snapshotVersion } = props;
  const c = usePreferences().theme.colors;
  const insets = useSafeAreaInsets();
  const { version: ctxSnap } = useSnapshot();
  const snapshot = snapshotVersion ?? ctxSnap;
  const store = clientOpts?.store ?? localStore;

  const wordProp = mode === "fix" ? props.headword : (props.initialHeadword ?? "");
  const entryProp = mode === "fix" ? props.entryId : "";
  const senseProp = mode === "fix" ? props.senseId : "";
  const reasonProp = mode === "fix" ? (props.initialReason ?? "spelling") : "spelling";

  const [reason, setReason] = useState<FixReason>(reasonProp);
  const [headword, setHeadword] = useState(wordProp);
  const [fix, setFix] = useState("");
  const [contact, setContact] = useState(INITIAL_CONTACT);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [banner, setBanner] = useState<{
    tone: "danger" | "warn";
    title: string;
    body: string;
    canSave?: boolean;
  } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [viewState, setViewState] = useState<"form" | "sent" | "offline">("form");
  const [kbdVisible, setKbdVisible] = useState(false);
  const sessionRef = useRef(0);
  const clientRef = useRef("");

  useEffect(() => {
    if (!visible) {
      sessionRef.current += 1;
      // Reset outcome state on close so a reopen never renders the previous session's view.
      setBanner(null);
      setSubmitting(false);
      setViewState("form");
      return;
    }
    const sessionId = ++sessionRef.current;
    clientRef.current = generateClientRef();
    setReason(reasonProp);
    setHeadword(wordProp);
    setFix("");
    setContact(INITIAL_CONTACT);
    setErrors({});
    setBanner(null);
    setSubmitting(false);
    setViewState("form");
    void store
      .getProfile()
      .then((p) => {
        if (sessionRef.current !== sessionId) return;
        setContact({
          loaded: true,
          saved: Boolean(p.name.trim() || p.email.trim()),
          expanded: false,
          anonymous: false,
          name: p.name,
          email: p.email,
        });
      })
      .catch(() => {
        if (sessionRef.current !== sessionId) return;
        setContact({
          ...INITIAL_CONTACT,
          loaded: true,
        });
      });
    return () => {
      sessionRef.current += 1;
    };
  }, [visible, mode, store, entryProp, senseProp, reasonProp, wordProp]);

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
  const reasonMeta = FIX_REASONS.find((r) => r.value === reason) ?? FIX_REASONS[1];
  const effectiveReason: FeedbackReason = mode === "new_word" ? "new_word" : reason;

  const buildDraft = (): FeedbackDraft => ({
    entry_id: mode === "fix" ? props.entryId : null,
    headword: mode === "fix" ? props.headword : headword,
    sense_id: mode === "fix" ? props.senseId : null,
    reason: effectiveReason,
    fix: fix.trim() ? fix : null,
    name: contact.anonymous || !contact.name.trim() ? null : contact.name,
    email: contact.anonymous || !contact.email.trim() ? null : contact.email,
    snapshot,
    client_ref: clientRef.current || (clientRef.current = generateClientRef()),
  });

  const validate = (draft: FeedbackDraft): boolean => {
    const next: FieldErrors = {};
    if (mode === "new_word") {
      const w = headword.normalize("NFC").trim();
      if (!w || w.length > MAX.headword)
        next.headword = "Word must be between 1 and 100 characters.";
    }
    const f = fix.normalize("NFC").trim();
    if (f.length > MAX.fix) next.fix = "Details must be 300 characters or fewer.";
    else if (effectiveReason === "other" && !f) next.fix = "Please describe what needs fixing.";
    let expand = false;
    if (!contact.anonymous) {
      if (contact.name.trim() && !isValidProfileName(contact.name)) {
        next.name = "Name must be 50 characters or fewer and cannot contain links.";
        expand = true;
      }
      if (contact.email.trim() && !isValidProfileEmail(contact.email)) {
        next.email = "Enter a valid email address (254 characters or fewer).";
        expand = true;
      }
    }
    setErrors(next);
    if (expand) setContact((p) => ({ ...p, expanded: true }));
    if (Object.keys(next).length > 0) return false;
    const draftErrs = validateFeedbackDraft(draft);
    if (draftErrs.length > 0) {
      setBanner({
        tone: "danger",
        title: "Check your feedback details",
        body: draftErrs[0] ?? "Invalid feedback.",
      });
      return false;
    }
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
          title: "Too many suggestions right now.",
          body: `${res.message}${wait}`,
        });
      } else if (res.kind === "server_error" || res.kind === "in_progress") {
        setBanner({
          tone: "danger",
          title: "Couldn’t send feedback right now.",
          body: `${res.message} Your note is still here — try again, or save it to send later.`,
          canSave: true,
        });
      } else {
        setBanner({ tone: "danger", title: "Couldn’t send feedback", body: res.message });
      }
    } catch {
      if (sessionRef.current !== sessionId) return;
      setBanner({
        tone: "danger",
        title: "Couldn’t send feedback",
        body: "Could not save or send your feedback. Please try again.",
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
      setViewState("offline");
    } catch {
      if (sessionRef.current !== sessionId) return;
      setBanner({
        tone: "danger",
        title: "Couldn’t save feedback",
        body: "Could not save your feedback locally. Please try again.",
      });
    } finally {
      if (sessionRef.current === sessionId) setSubmitting(false);
    }
  };

  const renderInput = (o: {
    label: string;
    a11y: string;
    val: string;
    set: (v: string) => void;
    ph: string;
    max: number;
    multi?: boolean;
    count?: boolean;
    cap?: "none" | "sentences";
    kbd?: KeyboardTypeOptions;
    err?: string | undefined;
  }) => (
    <View style={s.gapXs}>
      <View style={s.row}>
        <Text style={[s.lbl, { color: c.text2 }]}>{o.label}</Text>
        {o.count ? (
          <Text style={[s.cnt, { color: c.text3 }]}>
            {o.val.length} / {o.max}
          </Text>
        ) : null}
      </View>
      <TextInput
        accessibilityLabel={o.a11y}
        autoCapitalize={o.cap}
        keyboardType={o.kbd}
        maxLength={o.max}
        multiline={o.multi}
        onChangeText={o.set}
        placeholder={o.ph}
        placeholderTextColor={c.text3}
        style={[
          o.multi ? s.area : s.inp,
          { color: c.text, backgroundColor: c.bg, borderColor: o.err ? c.danger : c.fieldBorder },
        ]}
        textAlignVertical={o.multi ? "top" : undefined}
        value={o.val}
      />
      {o.err ? <Text style={[s.err, { color: c.danger }]}>{o.err}</Text> : null}
    </View>
  );

  const renderChips = <T extends string>(
    label: string,
    opts: ReadonlyArray<{ value: T; label: string }>,
    sel: (v: T) => boolean,
    pick: (v: T) => void,
  ) => (
    <View style={s.gapXs}>
      <Text style={[s.lbl, { color: c.text2 }]}>{label}</Text>
      <View style={s.chips}>
        {opts.map((o) => {
          const active = sel(o.value);
          return (
            <Pressable
              key={o.value}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              onPress={() => pick(o.value)}
              style={[
                s.chip,
                {
                  backgroundColor: active ? c.primarySoft : c.surface2,
                  borderColor: active ? c.primary : c.border,
                },
              ]}
            >
              <Text style={[s.chipTxt, { color: active ? c.primary : c.text }]}>{o.label}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );

  const isSent = viewState === "sent";
  const toneColor = isSent ? c.ok : c.warn;
  const toneBg = isSent ? c.okSoft : c.warnSoft;
  const title = isSent
    ? "Feedback sent"
    : viewState === "offline"
      ? "Saved for later"
      : mode === "new_word"
        ? "Suggest a new word"
        : "Suggest a fix";
  const summary = contact.anonymous
    ? "Sending anonymously"
    : [contact.name.trim(), contact.email.trim()].filter(Boolean).join(" · ");
  const submitLabel = submitting ? "Sending…" : banner?.canSave ? "Try again" : "Send feedback";

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={handleRequestClose}>
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : "height"}
        style={s.overlay}
      >
        <Pressable accessibilityLabel="Dismiss feedback" onPress={onClose} style={s.scrim} />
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
                <Icon name="close" size={18} color={c.text2} />
              </Pressable>
            </View>
            {viewState === "form" && (
              <View style={[s.pill, { backgroundColor: c.surface2, borderColor: c.border }]}>
                {mode === "fix" ? (
                  <>
                    <Text style={{ fontSize: 14, fontWeight: "700", color: c.text }}>
                      {props.headword}
                    </Text>
                    {props.senseLabel ? (
                      <Text style={{ fontSize: 13, color: c.text2 }}>· {props.senseLabel}</Text>
                    ) : null}
                    {props.hindiDisplay ? (
                      <Text
                        style={{
                          fontSize: 15,
                          fontFamily: FONT_FAMILIES.semiBold,
                          color: c.hindi,
                          lineHeight: devanagariLineHeight(15),
                        }}
                      >
                        · {props.hindiDisplay}
                      </Text>
                    ) : null}
                  </>
                ) : (
                  <Text style={{ fontSize: 13, color: c.text2 }}>
                    Requesting a word to add to Mool
                  </Text>
                )}
              </View>
            )}
          </View>

          <ScrollView
            bounces={false}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={s.scroll}
          >
            {viewState !== "form" ? (
              <View style={s.gapMd}>
                <View style={[s.statusPill, { backgroundColor: toneBg }]}>
                  <Text style={{ fontSize: 12, fontWeight: "700", color: toneColor }}>
                    {isSent ? "Received" : "Offline · Queued"}
                  </Text>
                </View>
                <View
                  accessibilityLiveRegion="polite"
                  style={[s.banner, { backgroundColor: toneBg, borderColor: toneColor }]}
                >
                  <Text style={[s.bannerTitle, { color: toneColor }]}>
                    {isSent ? "Thank you for helping improve Mool." : "You’re offline right now."}
                  </Text>
                  <Text style={[s.bannerBody, { color: c.text }]}>
                    {isSent
                      ? `A reviewer will check your suggestion for ${mode === "fix" ? props.headword : headword.trim() || "this word"}. Approved updates arrive automatically in a future dictionary update.`
                      : "Your feedback is saved on this phone and will send automatically next time you’re online."}
                  </Text>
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

                {mode === "fix" ? (
                  <>
                    {renderChips(
                      "What needs fixing?",
                      FIX_REASONS,
                      (v) => v === reason,
                      (v) => {
                        setReason(v);
                        setErrors((e) => ({ ...e, fix: undefined }));
                      },
                    )}
                    {reason === "gender" &&
                      renderChips(
                        "Quick pick",
                        GENDER_PICKS,
                        (v) => fix.trim().toLowerCase() === v,
                        (v) => {
                          setFix(v);
                          setErrors((e) => ({ ...e, fix: undefined }));
                        },
                      )}
                    {renderInput({
                      a11y: "Suggested fix",
                      count: true,
                      err: errors.fix,
                      label: reason === "other" ? "Details (required)" : "Suggested fix (optional)",
                      max: MAX.fix,
                      multi: true,
                      ph: reasonMeta?.ph ?? "Type the corrected spelling",
                      val: fix,
                      set: (v) => {
                        setFix(v);
                        if (errors.fix) setErrors((e) => ({ ...e, fix: undefined }));
                      },
                    })}
                  </>
                ) : (
                  <>
                    {renderInput({
                      a11y: "Word",
                      cap: "none",
                      count: true,
                      err: errors.headword,
                      label: "Word",
                      max: MAX.headword,
                      ph: "e.g. stethoscope",
                      val: headword,
                      set: (v) => {
                        setHeadword(v);
                        if (errors.headword) setErrors((e) => ({ ...e, headword: undefined }));
                      },
                    })}
                    {renderInput({
                      a11y: "Hindi / note",
                      count: true,
                      err: errors.fix,
                      label: "Suggested Hindi or note (optional)",
                      max: MAX.fix,
                      multi: true,
                      ph: "e.g. आला or how you use this word",
                      val: fix,
                      set: (v) => {
                        setFix(v);
                        if (errors.fix) setErrors((e) => ({ ...e, fix: undefined }));
                      },
                    })}
                  </>
                )}

                <View
                  style={[s.contactBox, { backgroundColor: c.surface2, borderColor: c.border }]}
                >
                  {contact.loaded && contact.saved ? (
                    <>
                      <View style={s.row}>
                        <View style={s.flex1}>
                          <Text style={[s.contactMeta, { color: c.text }]}>
                            {summary || "Sending anonymously"}
                          </Text>
                          <Text style={[s.contactSub, { color: c.text2 }]}>
                            {contact.anonymous
                              ? "Your Settings name and email won’t be included"
                              : "From Settings · credited if accepted"}
                          </Text>
                        </View>
                        <Pressable
                          accessibilityRole="button"
                          onPress={() => setContact((p) => ({ ...p, expanded: !p.expanded }))}
                        >
                          <Text style={[s.lbl, { color: c.primary }]}>
                            {contact.expanded ? "Hide" : "Edit"}
                          </Text>
                        </Pressable>
                      </View>
                      <View style={[s.anonRow, { borderTopColor: c.hairline }]}>
                        <Text style={{ fontSize: 13, color: c.text }}>Send anonymously</Text>
                        <Switch
                          accessibilityLabel="Send anonymously"
                          trackColor={{ false: c.border, true: c.primarySoft }}
                          thumbColor={
                            Platform.OS === "android"
                              ? contact.anonymous
                                ? c.primary
                                : c.surface
                              : undefined
                          }
                          onValueChange={(v) => setContact((p) => ({ ...p, anonymous: v }))}
                          value={contact.anonymous}
                        />
                      </View>
                    </>
                  ) : (
                    <Pressable
                      accessibilityLabel="Add name or email"
                      accessibilityRole="button"
                      onPress={() => setContact((p) => ({ ...p, expanded: !p.expanded }))}
                      style={s.row}
                    >
                      <View style={s.flex1}>
                        <Text style={[s.contactMeta, { color: c.text }]}>
                          Add name or email (optional)
                        </Text>
                        <Text style={[s.contactSub, { color: c.text2 }]}>
                          {summary
                            ? `Sending as ${summary}`
                            : "Not set in Settings · sending anonymously"}
                        </Text>
                      </View>
                      <Icon
                        name={contact.expanded ? "expand-more" : "chevron-right"}
                        size={20}
                        color={c.text2}
                      />
                    </Pressable>
                  )}

                  {contact.expanded && (
                    <View style={s.gapSm}>
                      {renderInput({
                        a11y: "Name",
                        err: errors.name,
                        label: "Name (optional)",
                        max: MAX.name,
                        ph: "Your name",
                        val: contact.name,
                        set: (v) => {
                          setContact((p) => ({ ...p, name: v }));
                          if (errors.name) setErrors((e) => ({ ...e, name: undefined }));
                        },
                      })}
                      {renderInput({
                        a11y: "Email",
                        cap: "none",
                        err: errors.email,
                        kbd: "email-address",
                        label: "Email (optional)",
                        max: MAX.email,
                        ph: "you@example.com",
                        val: contact.email,
                        set: (v) => {
                          setContact((p) => ({ ...p, email: v }));
                          if (errors.email) setErrors((e) => ({ ...e, email: undefined }));
                        },
                      })}
                    </View>
                  )}

                  <Text style={[s.note, { color: c.text3 }]}>
                    Stays on this phone. Sent only with feedback you choose to send.
                  </Text>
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
  flex1: { flex: 1, paddingRight: SPACING.sm },
  title: { fontSize: 18, fontWeight: "700" },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: RADII.pill,
    alignItems: "center",
    justifyContent: "center",
  },
  pill: {
    marginTop: SPACING.sm,
    borderRadius: RADII.sm,
    borderWidth: 1,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.xs + 2,
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: SPACING.xs,
  },
  scroll: {
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.sm,
    paddingBottom: SPACING.md,
    gap: SPACING.md,
  },
  gapXs: { gap: SPACING.xs },
  gapSm: { gap: SPACING.sm, paddingTop: SPACING.xs },
  gapMd: { gap: SPACING.md },
  lbl: { fontSize: 13, fontWeight: "600" },
  cnt: { fontSize: 12 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: SPACING.xs + 2 },
  chip: {
    borderWidth: 1,
    borderRadius: RADII.pill,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.xs + 2,
  },
  chipTxt: { fontSize: 13, fontWeight: "600" },
  inp: {
    borderWidth: 1,
    borderRadius: RADII.sm,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm + 2,
    fontSize: 15,
  },
  area: {
    borderWidth: 1,
    borderRadius: RADII.sm,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm + 2,
    fontSize: 15,
    minHeight: 84,
  },
  err: { fontSize: 12, fontWeight: "500" },
  contactBox: { borderWidth: 1, borderRadius: RADII.md, padding: SPACING.md, gap: SPACING.sm },
  contactMeta: { fontSize: 13, fontWeight: "600" },
  contactSub: { fontSize: 12, marginTop: 2 },
  anonRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderTopWidth: 1,
    paddingTop: SPACING.sm,
  },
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

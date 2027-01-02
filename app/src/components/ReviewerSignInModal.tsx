import { useEffect, useState } from "react";
import {
  Keyboard,
  type KeyboardEvent,
  type LayoutChangeEvent,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import {
  adminBootstrap,
  redeemInviteCode,
  type RelayClientOptions,
  type ReviewerSession,
} from "../review/reviewerAuth";
import { usePreferences } from "../theme/PreferencesContext";
import { Icon } from "./Icon";

export interface ReviewerSignInModalProps {
  visible: boolean;
  onClose: () => void;
  onSignedIn: (session: ReviewerSession) => void;
  relayOpts?: RelayClientOptions | undefined;
}

type Mode = "invite" | "admin";

/** Bottom-sheet modal for redeeming a one-time reviewer invite code or bootstrapping an admin device. */
export function ReviewerSignInModal({
  visible,
  onClose,
  onSignedIn,
  relayOpts,
}: ReviewerSignInModalProps) {
  const { theme } = usePreferences();
  const c = theme.colors;

  const [mode, setMode] = useState<Mode>("invite");
  const [code, setCode] = useState("");
  const [handle, setHandle] = useState("");
  const [secret, setSecret] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isInputError, setIsInputError] = useState(false);
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const [keyboardVisible, setKeyboardVisible] = useState(false);
  // Tallest overlay height seen while open vs. the current one. On Android the modal window is
  // often already resized above the IME; that shrink must not be subtracted a second time.
  const [fullOverlayHeight, setFullOverlayHeight] = useState(0);
  const [overlayHeight, setOverlayHeight] = useState(0);

  useEffect(() => {
    if (!visible) {
      setSecret("");
      setError(null);
      setIsInputError(false);
      setSubmitting(false);
      setKeyboardHeight(0);
      setKeyboardVisible(false);
      setFullOverlayHeight(0);
      setOverlayHeight(0);
    }
  }, [visible]);

  useEffect(() => {
    if (!visible) return;
    const onShow = (event: KeyboardEvent) => {
      setKeyboardVisible(true);
      setKeyboardHeight(event.endCoordinates?.height ?? 0);
    };
    const onHide = () => {
      setKeyboardVisible(false);
      setKeyboardHeight(0);
    };
    const subs = [
      Keyboard.addListener("keyboardWillShow", onShow),
      Keyboard.addListener("keyboardDidShow", onShow),
      Keyboard.addListener("keyboardWillHide", onHide),
      Keyboard.addListener("keyboardDidHide", onHide),
    ];
    return () => {
      for (const sub of subs) {
        sub.remove();
      }
    };
  }, [visible]);

  const handleRequestClose = () => {
    if (keyboardVisible) {
      Keyboard.dismiss();
      return;
    }
    onClose();
  };

  const handleOverlayLayout = (event: LayoutChangeEvent) => {
    const { height } = event.nativeEvent.layout;
    setOverlayHeight(height);
    setFullOverlayHeight((prev) => Math.max(prev, height));
  };
  const windowResizedBy = Math.max(0, fullOverlayHeight - overlayHeight);
  const keyboardInset = Math.max(0, keyboardHeight - windowResizedBy);

  const switchMode = (next: Mode) => {
    setMode(next);
    setSecret("");
    setError(null);
    setIsInputError(false);
  };

  const handleRedeem = async () => {
    if (submitting || code.trim().length === 0) return;
    setSubmitting(true);
    setError(null);
    setIsInputError(false);
    const res = await redeemInviteCode(code, relayOpts);
    setSubmitting(false);
    if (res.ok) {
      setCode("");
      onSignedIn(res.session);
      return;
    }
    setError(res.message);
    setIsInputError(res.kind !== "offline");
  };

  const handleAdminEnroll = async () => {
    if (submitting || handle.trim().length === 0 || secret.length === 0) return;
    setSubmitting(true);
    setError(null);
    setIsInputError(false);
    const submittedSecret = secret;
    const res = await adminBootstrap(handle, submittedSecret, relayOpts);
    setSubmitting(false);
    if (res.ok) {
      setSecret("");
      setHandle("");
      onSignedIn(res.session);
      return;
    }
    setError(res.message);
    setIsInputError(res.kind !== "offline");
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={handleRequestClose}>
      <View
        onLayout={handleOverlayLayout}
        style={[s.overlay, keyboardInset > 0 ? { paddingBottom: keyboardInset } : null]}
      >
        <Pressable accessibilityLabel="Dismiss sign-in" onPress={onClose} style={s.scrim} />
        <View
          accessibilityViewIsModal
          style={[s.sheet, { backgroundColor: c.surface, borderColor: c.border }]}
        >
          <ScrollView
            bounces={false}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            contentContainerStyle={s.sheetContent}
          >
            <View style={[s.grab, { backgroundColor: c.border }]} />
            <View style={s.hdr}>
              <Text accessibilityRole="header" style={[s.title, { color: c.text }]}>
                {mode === "invite" ? "Reviewer sign-in" : "Admin setup"}
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Close"
                onPress={onClose}
                style={s.closeBtn}
              >
                <Icon name="close" size={18} color={c.text2} />
              </Pressable>
            </View>

            {mode === "invite" ? (
              <>
                <Text style={[s.sub, { color: c.text2 }]}>
                  Enter the one-time invite code shared with you. No GitHub or other account is
                  needed.
                </Text>
                <View style={s.field}>
                  <Text style={[s.label, { color: c.text }]}>Invite code</Text>
                  <TextInput
                    value={code}
                    onChangeText={(v) => {
                      setCode(v);
                      if (error) {
                        setError(null);
                        setIsInputError(false);
                      }
                    }}
                    placeholder="MOOL-XXXX-XXXX-XXXX"
                    placeholderTextColor={c.text3}
                    autoCapitalize="characters"
                    autoCorrect={false}
                    spellCheck={false}
                    accessibilityLabel="Invite code"
                    style={[
                      s.input,
                      s.mono,
                      {
                        color: c.text,
                        backgroundColor: c.bg,
                        borderColor: isInputError ? c.danger : c.fieldBorder,
                      },
                    ]}
                  />
                  {error ? (
                    <Text accessibilityLiveRegion="polite" style={[s.err, { color: c.danger }]}>
                      {error}
                    </Text>
                  ) : null}
                  <Text style={[s.hint, { color: c.text2 }]}>
                    Codes expire after 72 hours and work once. Spaces and hyphens are optional.
                  </Text>
                </View>

                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ disabled: submitting || code.trim().length === 0 }}
                  disabled={submitting || code.trim().length === 0}
                  onPress={() => void handleRedeem()}
                  style={[
                    s.primaryBtn,
                    {
                      backgroundColor: c.primary,
                      opacity: submitting || code.trim().length === 0 ? 0.55 : 1,
                    },
                  ]}
                >
                  <Text style={[s.primaryBtnText, { color: c.onPrimary }]}>
                    {submitting ? "Signing in…" : error ? "Try again" : "Sign in"}
                  </Text>
                </Pressable>

                <Pressable
                  accessibilityRole="button"
                  onPress={() => switchMode("admin")}
                  style={s.subtleBtn}
                >
                  <Text style={[s.subtleBtnText, { color: c.text2 }]}>Admin setup</Text>
                </Pressable>
              </>
            ) : (
              <>
                <Text style={[s.sub, { color: c.text2 }]}>
                  One-time enrollment for an active admin listed in data/experts.json.
                </Text>
                <View style={s.field}>
                  <Text style={[s.label, { color: c.text }]}>Admin handle</Text>
                  <TextInput
                    value={handle}
                    onChangeText={(v) => {
                      setHandle(v);
                      if (error) {
                        setError(null);
                        setIsInputError(false);
                      }
                    }}
                    placeholder="e.g. admin-handle"
                    placeholderTextColor={c.text3}
                    autoCapitalize="none"
                    autoCorrect={false}
                    accessibilityLabel="Admin handle"
                    style={[
                      s.input,
                      { color: c.text, backgroundColor: c.bg, borderColor: c.fieldBorder },
                    ]}
                  />
                </View>
                <View style={s.field}>
                  <Text style={[s.label, { color: c.text }]}>Bootstrap secret</Text>
                  <TextInput
                    value={secret}
                    onChangeText={(v) => {
                      setSecret(v);
                      if (error) {
                        setError(null);
                        setIsInputError(false);
                      }
                    }}
                    placeholder="Paste ADMIN_BOOTSTRAP_SECRET"
                    placeholderTextColor={c.text3}
                    secureTextEntry
                    autoCapitalize="none"
                    autoCorrect={false}
                    accessibilityLabel="Bootstrap secret"
                    style={[
                      s.input,
                      s.mono,
                      {
                        color: c.text,
                        backgroundColor: c.bg,
                        borderColor: isInputError ? c.danger : c.fieldBorder,
                      },
                    ]}
                  />
                  {error ? (
                    <Text accessibilityLiveRegion="polite" style={[s.err, { color: c.danger }]}>
                      {error}
                    </Text>
                  ) : null}
                  <Text style={[s.hint, { color: c.text2 }]}>
                    Used once and immediately discarded. Only a revocable device token is stored on
                    this phone.
                  </Text>
                </View>

                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{
                    disabled: submitting || handle.trim().length === 0 || secret.length === 0,
                  }}
                  disabled={submitting || handle.trim().length === 0 || secret.length === 0}
                  onPress={() => void handleAdminEnroll()}
                  style={[
                    s.primaryBtn,
                    {
                      backgroundColor: c.primary,
                      opacity:
                        submitting || handle.trim().length === 0 || secret.length === 0 ? 0.55 : 1,
                    },
                  ]}
                >
                  <Text style={[s.primaryBtnText, { color: c.onPrimary }]}>
                    {submitting ? "Enrolling…" : "Enroll this device"}
                  </Text>
                </Pressable>

                <Pressable
                  accessibilityRole="button"
                  onPress={() => switchMode("invite")}
                  style={s.subtleBtn}
                >
                  <Text style={[s.subtleBtnText, { color: c.text2 }]}>Back to invite code</Text>
                </Pressable>
              </>
            )}
          </ScrollView>
        </View>
      </View>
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
    backgroundColor: "rgba(0,0,0,0.45)",
  },
  sheet: {
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    borderTopWidth: 1,
    maxHeight: "100%",
  },
  sheetContent: {
    padding: 16,
    paddingBottom: 24,
    gap: 12,
  },
  grab: { width: 36, height: 4, borderRadius: 2, alignSelf: "center", marginBottom: 4 },
  hdr: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  title: { fontSize: 18, fontWeight: "700" },
  closeBtn: { minWidth: 36, minHeight: 36, alignItems: "center", justifyContent: "center" },
  sub: { fontSize: 14, lineHeight: 20 },
  field: { gap: 6 },
  label: { fontSize: 14, fontWeight: "600" },
  input: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    minHeight: 44,
    fontSize: 15,
  },
  mono: { fontFamily: "monospace", letterSpacing: 0.5 },
  err: { fontSize: 13, lineHeight: 18 },
  hint: { fontSize: 12, lineHeight: 17 },
  primaryBtn: {
    minHeight: 48,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 16,
  },
  primaryBtnText: { fontSize: 15, fontWeight: "700" },
  subtleBtn: { alignSelf: "center", paddingVertical: 8, paddingHorizontal: 12 },
  subtleBtnText: { fontSize: 14, fontWeight: "600" },
});

import { useFocusEffect, useRouter } from "expo-router";
import * as Speech from "expo-speech";
import { lazy, Suspense, useCallback, useEffect, useState, type ReactNode } from "react";
import {
  Alert,
  KeyboardAvoidingView,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import appPkg from "../../package.json";
import { BUNDLED_CLIPS } from "../audio/clipRegistry";
import { getVoiceClipPolicy } from "../audio/voiceConfig";
import { openVoiceSettings } from "../audio/voiceSettings";
import { flushFeedbackQueue } from "../feedback/feedbackApi";
import {
  consumeAccessEndedNoticePending,
  loadReviewerSession,
  signOutReviewer,
  verifyReviewerSession,
  type RelayClientOptions,
  type ReviewerSession,
} from "../review/reviewerAuth";
import { useSnapshot } from "../snapshot/SnapshotContext";
import {
  isValidProfileEmail,
  isValidProfileName,
  localStore,
  type FeedbackReason,
  type LocalStore,
  type QueuedFeedbackItem,
} from "../store/localStore";
import { usePreferences } from "../theme/PreferencesContext";
import {
  devanagariLineHeight,
  FONT_FAMILIES,
  HINDI_TEXT_SCALES,
  type HindiTextSize,
  type MoolTheme,
  type ThemePreference,
} from "../theme/tokens";
import { ContentColumn } from "./ContentColumn";
import { Icon } from "./Icon";
import { ReviewerSignInModal } from "./ReviewerSignInModal";

const ProblemSheet = lazy(() =>
  import("./ProblemSheet").then((m) => ({ default: m.ProblemSheet })),
);

const PRIVACY_POLICY_URL = "https://caldvik.com/products/mool/privacy";
const CC_BY_SA_URL = "https://creativecommons.org/licenses/by-sa/4.0/";
const APACHE_2_URL = "https://www.apache.org/licenses/LICENSE-2.0";

const THEME_OPTIONS: readonly { value: ThemePreference; label: string }[] = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

const HINDI_SIZE_OPTIONS: readonly { value: HindiTextSize; label: string }[] = [
  { value: "normal", label: "Normal" },
  { value: "large", label: "Large" },
  { value: "extra_large", label: "Extra Large" },
];

const FEEDBACK_REASON_LABELS: Record<FeedbackReason, string> = {
  wrong_word: "Wrong Hindi word",
  spelling: "Spelling fix",
  gender: "Gender fix",
  example: "Example sentence",
  better_word: "Better word",
  pronunciation: "Pronunciation",
  new_word: "Suggest new word",
  other: "Other",
  app_problem: "App problem",
};

function formatQueuedAt(ts: number): string {
  try {
    return new Date(ts).toLocaleString(undefined, {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
}

type RowProps = {
  title: string;
  sub?: string;
  onPress?: () => void;
  tone?: "danger" | "primary";
  end?: ReactNode;
  top?: boolean;
  accessibilityState?: { expanded?: boolean };
  c: Colors;
};

type Colors = MoolTheme["colors"];

function Row({ title, sub, onPress, tone, end, top, accessibilityState, c }: RowProps) {
  const color = tone === "danger" ? c.danger : tone === "primary" ? c.primary : c.text;
  const style = [s.row, top && { borderTopWidth: 1, borderTopColor: c.hairline }];
  const body = (
    <>
      <View style={s.f1}>
        <Text style={[s.rt, { color }]}>{title}</Text>
        {sub ? <Text style={[s.sub, { color: c.text2 }]}>{sub}</Text> : null}
      </View>
      {end}
    </>
  );
  return onPress ? (
    <Pressable
      accessibilityRole="button"
      accessibilityState={accessibilityState}
      onPress={onPress}
      style={style}
    >
      {body}
    </Pressable>
  ) : (
    <View style={style}>{body}</View>
  );
}

/** Settings tab: theme, reading/Hindi voice notice, dictionary offline state, history, profile, reviewer auth. */
export function SettingsScreen({
  store = localStore,
  relayOpts,
}: {
  store?: LocalStore;
  relayOpts?: RelayClientOptions | undefined;
}) {
  const {
    theme,
    themePreference,
    hindiTextSize = "normal",
    hindiScale,
    showTransliteration,
    useVoiceClips,
    setThemePreference,
    setHindiTextSize,
    setShowTransliteration,
    setUseVoiceClips,
  } = usePreferences();
  const safeHindiScale = hindiScale ?? HINDI_TEXT_SCALES[hindiTextSize] ?? 1;
  const fonts = theme.fonts ?? FONT_FAMILIES;
  const c = theme.colors;
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { version, entries, checkForUpdates } = useSnapshot();
  const [updateStatus, setUpdateStatus] = useState<string | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [keepHistory, setKeepHistory] = useState(true);
  const [voiceNotice, setVoiceNotice] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [licencesOpen, setLicencesOpen] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [reviewerSession, setReviewerSession] = useState<ReviewerSession | null>(null);
  const [signInOpen, setSignInOpen] = useState(false);
  const [problemOpen, setProblemOpen] = useState(false);
  const [accessEndedNotice, setAccessEndedNotice] = useState(false);
  const [feedbackQueue, setFeedbackQueue] = useState<QueuedFeedbackItem[]>([]);
  const [sendingQueue, setSendingQueue] = useState(false);
  const [queueStatus, setQueueStatus] = useState<string | null>(null);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      void store.getFeedbackQueue().then((q) => {
        if (!active) return;
        setFeedbackQueue(q);
        setQueueStatus(null);
      });
      if (consumeAccessEndedNoticePending()) {
        setAccessEndedNotice(true);
      }
      void loadReviewerSession().then((cached) => {
        if (active && cached) setReviewerSession(cached);
      });
      void verifyReviewerSession(relayOpts).then((res) => {
        if (!active) return;
        if (res.status === "active" || res.status === "offline") {
          setReviewerSession(res.session);
        } else if (res.status === "revoked") {
          setReviewerSession(null);
          setAccessEndedNotice(true);
        } else {
          setReviewerSession(null);
        }
      });
      return () => {
        active = false;
      };
    }, [relayOpts, store]),
  );

  useEffect(() => {
    let active = true;
    void store.getKeepHistory().then((v) => active && setKeepHistory(v));
    void store.getProfile().then((p) => {
      if (!active) return;
      setName(p.name);
      setEmail(p.email);
    });
    let timer: ReturnType<typeof setTimeout> | null = null;
    const probe = (retried: boolean) => {
      Speech.getAvailableVoicesAsync().then(
        (voices) => {
          if (!active || voices.some((v) => v.language.toLowerCase().startsWith("hi"))) return;
          if (voices.length === 0 && !retried) {
            timer = setTimeout(() => probe(true), 2000);
            return;
          }
          void store.hasSeenHindiVoiceNotice().then((seen) => {
            if (!active || seen) return;
            setVoiceNotice(true);
            void store.markHindiVoiceNoticeSeen();
          });
        },
        () => {},
      );
    };
    probe(false);
    return () => {
      active = false;
      if (timer) clearTimeout(timer);
    };
  }, [store]);

  const updateProfile = (nextName: string, nextEmail: string) => {
    setName(nextName);
    setEmail(nextEmail);
    void store.setProfile({
      name: isValidProfileName(nextName) ? nextName : "",
      email: isValidProfileEmail(nextEmail) ? nextEmail : "",
    });
  };
  const profileErrs = [
    !isValidProfileName(name) && "Name must be 50 characters or fewer without URLs.",
    !isValidProfileEmail(email) && "Enter a valid email address or leave it blank.",
  ].filter((e): e is string => Boolean(e));

  const showVoiceClipsSetting =
    getVoiceClipPolicy() !== "none" && Object.keys(BUNDLED_CLIPS).length > 0;
  const box = [s.box, { backgroundColor: c.surface, borderColor: c.hairline }];
  const div = { borderTopWidth: 1, borderTopColor: c.hairline };
  const chevron = <Icon name="chevron-right" size={20} color={c.text2} />;
  const isIOS = Platform.OS === "ios";
  const previewPx = Math.round(28 * safeHindiScale);
  const onSendQueueNow = () => {
    if (sendingQueue) return;
    setSendingQueue(true);
    setQueueStatus("Sending…");
    void flushFeedbackQueue(relayOpts ? { ...relayOpts, store } : { store })
      .then(async (res) => {
        const q = await store.getFeedbackQueue();
        setFeedbackQueue(q);
        if (q.length === 0 || res.remaining === 0) setQueueStatus(null);
        else setQueueStatus("Still offline — couldn’t send queued feedback.");
      })
      .catch(() => setQueueStatus("Couldn’t send queued feedback."))
      .finally(() => setSendingQueue(false));
  };
  const onClearQueue = () => {
    if (sendingQueue) return;
    Alert.alert("Clear queued feedback?", "This removes unsent feedback from this phone.", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Clear",
        style: "destructive",
        onPress: () => {
          if (sendingQueue) return;
          setFeedbackQueue([]);
          setQueueStatus(null);
          void store.clearFeedbackQueue();
        },
      },
    ]);
  };
  const onOpenVoiceSettings = () => {
    void openVoiceSettings();
  };
  const onCheckUpdates = () => {
    if (checkingUpdate) return;
    setCheckingUpdate(true);
    setUpdateStatus("Checking…");
    void checkForUpdates()
      .then((r) => {
        if (r.status === "updated")
          setUpdateStatus(`Updated to version ${r.version} (${r.entryCount} words).`);
        else if (r.status === "up-to-date") setUpdateStatus(`Up to date (version ${r.version}).`);
        else if (r.status === "offline") setUpdateStatus("Offline — couldn’t check for updates.");
        else if (r.status === "failed") setUpdateStatus("Update check failed. Try again later.");
      })
      .catch(() => setUpdateStatus("Update check failed. Try again later."))
      .finally(() => setCheckingUpdate(false));
  };
  return (
    <View style={[s.f1, { backgroundColor: c.bg }]}>
      <ContentColumn style={s.f1}>
        <View style={s.hdr}>
          <Text accessibilityRole="header" style={[s.title, { color: c.text }]}>
            Settings
          </Text>
        </View>
        <KeyboardAvoidingView
          behavior={isIOS ? "padding" : "height"}
          keyboardVerticalOffset={insets.top}
          style={s.f1}
        >
          <ScrollView contentContainerStyle={s.content} keyboardShouldPersistTaps="handled">
            <Text accessibilityRole="header" style={[s.sec, { color: c.text2 }]}>
              Appearance
            </Text>
            <View
              accessibilityRole="tablist"
              accessibilityLabel="Theme"
              style={[s.seg, { borderColor: c.fieldBorder, backgroundColor: c.surface }]}
            >
              {THEME_OPTIONS.map(({ value, label }) => {
                const selected = themePreference === value;
                return (
                  <Pressable
                    key={value}
                    accessibilityRole="tab"
                    accessibilityLabel={label}
                    accessibilityState={{ selected }}
                    onPress={() => setThemePreference(value)}
                    style={[s.segBtn, selected && { backgroundColor: c.primarySoft }]}
                  >
                    <Text style={[s.rt, { color: selected ? c.primary : c.text2, fontSize: 13 }]}>
                      {label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <Text accessibilityRole="header" style={[s.sec, { color: c.text2 }]}>
              Reading
            </Text>
            <View style={box}>
              <Row
                c={c}
                title="Show roman transliteration"
                sub="e.g. chikitsaalay under चिकित्सालय"
                end={
                  <Switch
                    accessibilityLabel="Show roman transliteration"
                    trackColor={{ false: c.border, true: c.primarySoft }}
                    thumbColor={
                      Platform.OS === "android"
                        ? showTransliteration
                          ? c.primary
                          : c.surface
                        : undefined
                    }
                    value={showTransliteration}
                    onValueChange={setShowTransliteration}
                  />
                }
              />
              <View style={[s.rowCol, div]}>
                <View>
                  <Text style={[s.rt, { color: c.text }]}>Hindi text size</Text>
                  <Text style={[s.sub, { color: c.text2 }]}>
                    Adjusts Devanagari script size across Mool
                  </Text>
                </View>
                <View
                  accessibilityRole="tablist"
                  accessibilityLabel="Hindi text size"
                  style={[s.segFull, { borderColor: c.fieldBorder, backgroundColor: c.surface }]}
                >
                  {HINDI_SIZE_OPTIONS.map(({ value, label }) => {
                    const selected = hindiTextSize === value;
                    return (
                      <Pressable
                        key={value}
                        accessibilityRole="tab"
                        accessibilityLabel={label}
                        accessibilityState={{ selected }}
                        onPress={() => setHindiTextSize(value)}
                        style={[s.segBtn, s.f1, selected && { backgroundColor: c.primarySoft }]}
                      >
                        <Text
                          style={[
                            s.rt,
                            {
                              color: selected ? c.primary : c.text2,
                              fontSize: 13,
                              textAlign: "center",
                            },
                          ]}
                        >
                          {label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
                <View style={[s.previewWell, { backgroundColor: c.surface2 }]}>
                  <Text
                    accessibilityLanguage="hi-IN"
                    style={{
                      fontFamily: fonts.bold,
                      color: c.hindi,
                      fontSize: previewPx,
                      lineHeight: (theme.devanagariLineHeight ?? devanagariLineHeight)(previewPx),
                      includeFontPadding: true,
                      flexShrink: 1,
                    }}
                  >
                    चिकित्सालय
                  </Text>
                  <Text style={{ fontSize: 12, color: c.text2 }}>
                    {`${previewPx}px (${safeHindiScale.toFixed(1)}×)`}
                  </Text>
                </View>
              </View>
              {showVoiceClipsSetting && (
                <Row
                  c={c}
                  top
                  title="Natural voice clips"
                  sub="Play recorded Hindi clips when available"
                  end={
                    <Switch
                      accessibilityLabel="Natural voice clips"
                      trackColor={{ false: c.border, true: c.primarySoft }}
                      thumbColor={
                        Platform.OS === "android"
                          ? useVoiceClips
                            ? c.primary
                            : c.surface
                          : undefined
                      }
                      value={useVoiceClips}
                      onValueChange={setUseVoiceClips}
                    />
                  }
                />
              )}
              <Row
                c={c}
                top
                title="Hindi voice"
                sub={
                  isIOS
                    ? "Add one in Settings › Accessibility › Spoken Content › Voices"
                    : "Uses your phone’s Hindi voice · works offline"
                }
                onPress={onOpenVoiceSettings}
                end={chevron}
              />
            </View>
            {voiceNotice && (
              <Pressable
                accessibilityRole="button"
                accessibilityLiveRegion="polite"
                onPress={onOpenVoiceSettings}
                style={[s.notice, { backgroundColor: c.warnSoft, borderColor: c.warn }]}
              >
                <Text style={{ color: c.text, fontSize: 13 }}>
                  {isIOS
                    ? "Hindi voice: not installed — open Settings › Accessibility › Spoken Content"
                    : "Hindi voice: not installed — open phone settings"}
                </Text>
              </Pressable>
            )}

            <Text accessibilityRole="header" style={[s.sec, { color: c.text2 }]}>
              Dictionary
            </Text>
            <View style={box}>
              <Row
                c={c}
                title={`Version ${version} · ${entries.length} words`}
                sub="Offline dictionary ready. Everything works offline."
              />
              <Row
                c={c}
                top
                tone="primary"
                title="Check for updates"
                sub={updateStatus ?? "Checks GitHub Releases for new words"}
                onPress={onCheckUpdates}
              />
            </View>

            <Text accessibilityRole="header" style={[s.sec, { color: c.text2 }]}>
              History &amp; saved words
            </Text>
            <View style={box}>
              <Row
                c={c}
                title="Keep search history"
                end={
                  <Switch
                    accessibilityLabel="Keep search history"
                    trackColor={{ false: c.border, true: c.primarySoft }}
                    thumbColor={
                      Platform.OS === "android" ? (keepHistory ? c.primary : c.surface) : undefined
                    }
                    value={keepHistory}
                    onValueChange={(v) => (setKeepHistory(v), void store.setKeepHistory(v))}
                  />
                }
              />
              <Row
                c={c}
                top
                tone="danger"
                title="Clear search history"
                onPress={() =>
                  Alert.alert(
                    "Clear search history?",
                    "This removes recent searches from this phone.",
                    [
                      { text: "Cancel", style: "cancel" },
                      {
                        text: "Clear",
                        style: "destructive",
                        onPress: () => void store.clearRecents(),
                      },
                    ],
                  )
                }
              />
            </View>

            <Text accessibilityRole="header" style={[s.sec, { color: c.text2 }]}>
              Your profile (optional)
            </Text>
            <View style={box}>
              <View style={s.field}>
                <Text style={[s.rt, { color: c.text }]}>Name</Text>
                <TextInput
                  value={name}
                  onChangeText={(v) => updateProfile(v, email)}
                  placeholder="Shown as credit if a change is accepted"
                  placeholderTextColor={c.text3}
                  textContentType="name"
                  autoComplete="name"
                  maxLength={50}
                  accessibilityLabel="Name"
                  style={[s.input, { color: c.text, borderColor: c.fieldBorder }]}
                />
              </View>
              <View style={[s.field, div]}>
                <Text style={[s.rt, { color: c.text }]}>Email</Text>
                <TextInput
                  value={email}
                  onChangeText={(v) => updateProfile(name, v)}
                  placeholder="Never published"
                  placeholderTextColor={c.text3}
                  textContentType="emailAddress"
                  autoComplete="email"
                  keyboardType="email-address"
                  autoCapitalize="none"
                  maxLength={254}
                  accessibilityLabel="Email"
                  style={[s.input, { color: c.text, borderColor: c.fieldBorder }]}
                />
              </View>
              {(name.length > 0 || email.length > 0) && (
                <Row
                  c={c}
                  top
                  tone="danger"
                  title="Clear profile"
                  onPress={() => (setName(""), setEmail(""), void store.clearProfile())}
                />
              )}
            </View>
            {profileErrs.map((e) => (
              <Text key={e} style={{ color: c.danger, fontSize: 13 }}>
                {e}
              </Text>
            ))}
            <Text style={{ color: c.text2, fontSize: 13 }}>
              Stays on this phone. Sent only with feedback you choose to send.
            </Text>

            {accessEndedNotice && !reviewerSession ? (
              <View
                accessibilityLiveRegion="polite"
                style={[s.noticeRow, { backgroundColor: c.warnSoft, borderColor: c.warn }]}
              >
                <Text style={[s.f1, { color: c.text, fontSize: 13 }]}>
                  <Text style={{ fontWeight: "700" }}>Reviewer access has ended. </Text>
                  Your device token was cleared. Ask an admin for a new invite code to sign in
                  again.
                </Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Dismiss notice"
                  onPress={() => setAccessEndedNotice(false)}
                  style={s.dismissBtn}
                >
                  <Icon name="close" size={18} color={c.text2} />
                </Pressable>
              </View>
            ) : null}

            {reviewerSession ? (
              <>
                <Text accessibilityRole="header" style={[s.sec, { color: c.text2 }]}>
                  Reviewer
                </Text>
                <View style={box}>
                  <Row
                    c={c}
                    title={`Signed in as ${reviewerSession.display_name}`}
                    sub={`@${reviewerSession.handle} · ${reviewerSession.role === "admin" ? "Admin" : "Reviewer"}`}
                  />
                  <Row
                    c={c}
                    top
                    title="Review feedback"
                    sub="Approve or edit reader suggestions"
                    onPress={() => router.push("/review")}
                    end={chevron}
                  />
                  {reviewerSession.role === "admin" ? (
                    <Row
                      c={c}
                      top
                      title="Manage reviewers"
                      sub="Invite codes & enrolled devices"
                      onPress={() => router.push("/manage-reviewers")}
                      end={chevron}
                    />
                  ) : null}
                  <Row
                    c={c}
                    top
                    tone="danger"
                    title="Sign out of reviewing"
                    onPress={() => {
                      const msg =
                        reviewerSession.role === "admin"
                          ? "This revokes this device’s admin token. If this is your only enrolled admin device, you will need a new bootstrap secret or CLI recovery to sign back in."
                          : "This revokes reviewing access on this phone. You will need a new invite code to sign back in.";
                      Alert.alert("Sign out of reviewing?", msg, [
                        { text: "Cancel", style: "cancel" },
                        {
                          text: "Sign out",
                          style: "destructive",
                          onPress: () => {
                            void signOutReviewer(relayOpts).then(() => setReviewerSession(null));
                          },
                        },
                      ]);
                    }}
                  />
                </View>
              </>
            ) : null}

            <Text accessibilityRole="header" style={[s.sec, { color: c.text2 }]}>
              About
            </Text>
            <View style={box}>
              <Row
                c={c}
                title="About Mool & attribution"
                sub={`v${appPkg.version} · open source`}
                onPress={() => setAboutOpen((open) => !open)}
                accessibilityState={{ expanded: aboutOpen }}
                end={
                  <Icon
                    name={aboutOpen ? "expand-more" : "chevron-right"}
                    size={20}
                    color={c.text2}
                  />
                }
              />
              {aboutOpen && (
                <View style={[s.aboutPanel, div]}>
                  <Text style={[s.aboutText, { color: c.text2 }]}>Mool by Caldvik</Text>
                  <Text style={[s.aboutText, { color: c.text2 }]}>
                    Initial entries are AI-drafted and checked automatically for Devanagari
                    formatting and grammar rules. Corrections are reviewed by invited reviewers and
                    update automatically. Words marked CSTT standard are attested by the Commission
                    for Scientific and Technical Terminology.
                  </Text>
                  <Text style={[s.aboutText, { color: c.text2 }]}>
                    With heartfelt thanks to the Commission for Scientific and Technical Terminology
                    (CSTT), Ministry of Education, Government of India, and the Center for Indian
                    Language Technology (CFILT), IIT Bombay (Hindi WordNet / IndoWordNet), for their
                    generous blessing to use their terminology as reference helpers to promote
                    accurate Hindi. Neither institution endorses Mool’s entries. Also built with
                    Wiktionary / Kaikki.org and NGSL / wordfreq (CC BY-SA 4.0).
                  </Text>
                </View>
              )}
              <Row
                c={c}
                top
                title="Licences"
                sub="CC BY-SA 4.0 · Apache-2.0"
                onPress={() => setLicencesOpen((open) => !open)}
                accessibilityState={{ expanded: licencesOpen }}
                end={
                  <Icon
                    name={licencesOpen ? "expand-more" : "chevron-right"}
                    size={20}
                    color={c.text2}
                  />
                }
              />
              {licencesOpen && (
                <View style={[s.aboutPanel, div]}>
                  <Text style={[s.aboutText, { color: c.text2 }]}>
                    Dictionary data and bundled snapshots are licensed under the Creative Commons
                    Attribution-ShareAlike 4.0 International Public License (CC BY-SA 4.0).
                  </Text>
                  <Text style={[s.aboutText, { color: c.text2 }]}>
                    App source code is licensed under the Apache License, Version 2.0 (see LICENSE
                    and NOTICE in the repository).
                  </Text>
                  <Pressable
                    accessibilityRole="link"
                    onPress={() => void Linking.openURL(CC_BY_SA_URL).catch(() => {})}
                    style={s.linkBtn}
                  >
                    <Text style={[s.rt, { color: c.primary }]}>View CC BY-SA 4.0 licence</Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="link"
                    onPress={() => void Linking.openURL(APACHE_2_URL).catch(() => {})}
                    style={s.linkBtn}
                  >
                    <Text style={[s.rt, { color: c.primary }]}>View Apache-2.0 licence</Text>
                  </Pressable>
                </View>
              )}
              <Row
                c={c}
                top
                title="Report a problem"
                sub="Tell us if something in the app isn’t working"
                onPress={() => setProblemOpen(true)}
                end={chevron}
              />
              <Row
                c={c}
                top
                title="Privacy policy"
                sub="How Mool handles your data"
                end={chevron}
                onPress={() => void Linking.openURL(PRIVACY_POLICY_URL).catch(() => {})}
              />
              {!reviewerSession ? (
                <Row
                  c={c}
                  top
                  title="Reviewer sign-in"
                  sub="Have an invite code?"
                  onPress={() => setSignInOpen(true)}
                  end={chevron}
                />
              ) : null}
            </View>
            {feedbackQueue.length > 0 && (
              <View style={box}>
                <View style={s.row}>
                  <View style={s.f1}>
                    <Text style={[s.rt, { color: c.text }]}>Queued feedback</Text>
                    <Text style={[s.sub, { color: c.text2 }]}>
                      {`${feedbackQueue.length} ${feedbackQueue.length === 1 ? "item" : "items"} waiting for connection`}
                    </Text>
                  </View>
                  <View style={[s.pill, { backgroundColor: c.warnSoft }]}>
                    <Text style={[s.pillText, { color: c.warn }]}>
                      {`${feedbackQueue.length} pending`}
                    </Text>
                  </View>
                </View>
                {feedbackQueue.map((item) => (
                  <View key={item.payload.client_ref} style={[s.fbRow, div]}>
                    <View style={s.fbTop}>
                      <Text style={[s.fbTitle, { color: c.text }]}>
                        {`“${item.payload.headword}” · ${FEEDBACK_REASON_LABELS[item.payload.reason] ?? item.payload.reason}`}
                      </Text>
                      <View style={[s.pill, { backgroundColor: c.warnSoft }]}>
                        <Text style={[s.pillText, { color: c.warn }]}>Pending</Text>
                      </View>
                    </View>
                    <Text style={{ fontSize: 12, color: c.text2 }}>
                      {`Queued offline · ${formatQueuedAt(item.queuedAt)}`}
                    </Text>
                  </View>
                ))}
                <View style={[s.fbActionsRow, div]}>
                  <View style={s.fbActions}>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Send queued feedback now"
                      onPress={onSendQueueNow}
                      style={s.linkBtn}
                    >
                      <Text style={[s.rt, { color: c.primary, fontSize: 13 }]}>
                        {sendingQueue ? "Sending…" : "Send now"}
                      </Text>
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Clear queued feedback"
                      accessibilityState={{ disabled: sendingQueue }}
                      disabled={sendingQueue}
                      onPress={onClearQueue}
                      style={[s.linkBtn, sendingQueue && { opacity: 0.4 }]}
                    >
                      <Text style={[s.rt, { color: c.danger, fontSize: 13 }]}>Clear queue</Text>
                    </Pressable>
                  </View>
                  {queueStatus ? (
                    <Text style={{ fontSize: 12, color: c.text2 }}>{queueStatus}</Text>
                  ) : null}
                </View>
              </View>
            )}
            <Text style={{ color: c.text2, fontSize: 13, textAlign: "center", marginTop: 6 }}>
              No account. No ads. No tracking.
            </Text>
          </ScrollView>
        </KeyboardAvoidingView>
      </ContentColumn>
      {problemOpen ? (
        <Suspense fallback={null}>
          <ProblemSheet
            visible={problemOpen}
            onClose={() => {
              setProblemOpen(false);
              void store.getFeedbackQueue().then((q) => {
                setFeedbackQueue(q);
                setQueueStatus(null);
              });
            }}
            clientOpts={relayOpts ? { ...relayOpts, store } : { store }}
          />
        </Suspense>
      ) : null}
      {signInOpen ? (
        <ReviewerSignInModal
          visible={signInOpen}
          onClose={() => setSignInOpen(false)}
          onSignedIn={(session) => {
            setReviewerSession(session);
            setAccessEndedNotice(false);
            setSignInOpen(false);
          }}
          relayOpts={relayOpts}
        />
      ) : null}
    </View>
  );
}

const s = StyleSheet.create({
  f1: { flex: 1 },
  hdr: { paddingHorizontal: 16, paddingTop: 14, paddingBottom: 8 },
  title: { fontSize: 28, fontWeight: "700" },
  content: { padding: 16, paddingTop: 4, gap: 10 },
  sec: { fontSize: 13, fontWeight: "600", marginTop: 6 },
  box: { borderWidth: 1, borderRadius: 12, overflow: "hidden" },
  seg: {
    flexDirection: "row",
    borderWidth: 1,
    borderRadius: 10,
    alignSelf: "flex-start",
    overflow: "hidden",
  },
  segFull: { flexDirection: "row", borderWidth: 1, borderRadius: 10, overflow: "hidden" },
  segBtn: { paddingHorizontal: 14, minHeight: 44, justifyContent: "center" },
  row: { flexDirection: "row", alignItems: "center", padding: 14, minHeight: 48, gap: 12 },
  rowCol: { padding: 14, gap: 8 },
  previewWell: {
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
  pill: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999 },
  pillText: { fontSize: 11, fontWeight: "700" },
  fbRow: { paddingHorizontal: 14, paddingVertical: 12, gap: 4 },
  fbTop: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 },
  fbTitle: { fontSize: 14, fontWeight: "700", flex: 1 },
  fbActionsRow: { paddingHorizontal: 14, paddingVertical: 10, gap: 6 },
  fbActions: { flexDirection: "row", gap: 16 },
  linkBtn: { minHeight: 44, justifyContent: "center" },
  rt: { fontSize: 15, fontWeight: "600" },
  sub: { fontSize: 13, marginTop: 2 },
  field: { padding: 14, gap: 6 },
  input: { borderWidth: 1, borderRadius: 8, paddingHorizontal: 10, minHeight: 44, fontSize: 15 },
  notice: { borderWidth: 1, borderRadius: 12, padding: 12 },
  noticeRow: {
    flexDirection: "row",
    alignItems: "center",
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    gap: 8,
  },
  dismissBtn: { minWidth: 44, minHeight: 44, alignItems: "center", justifyContent: "center" },
  aboutPanel: { padding: 14, gap: 8 },
  aboutText: { fontSize: 13, lineHeight: 19 },
});

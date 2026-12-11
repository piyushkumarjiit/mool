import * as Speech from "expo-speech";
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  Alert,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
  useColorScheme,
} from "react-native";
import { useSnapshot } from "../snapshot/SnapshotContext";
import {
  isValidProfileEmail,
  isValidProfileName,
  localStore,
  type LocalStore,
} from "../store/localStore";
import { getTheme, resolveThemeMode, type ThemePreference } from "../theme/tokens";

type RowProps = {
  title: string;
  sub?: string;
  onPress?: () => void;
  tone?: "danger" | "primary";
  end?: ReactNode;
  top?: boolean;
  c: Colors;
};

type Colors = ReturnType<typeof getTheme>["colors"];

function Row({ title, sub, onPress, tone, end, top, c }: RowProps) {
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
    <Pressable onPress={onPress} style={style}>
      {body}
    </Pressable>
  ) : (
    <View style={style}>{body}</View>
  );
}

/** Settings tab: theme, reading/Hindi voice notice, dictionary offline state, history, local profile. */
export function SettingsScreen({ store = localStore }: { store?: LocalStore }) {
  const sys = useColorScheme();
  const [themePref, setThemePref] = useState<ThemePreference>("system");
  const c = getTheme(resolveThemeMode(themePref, sys)).colors;
  const { version, entries } = useSnapshot();
  const [showTranslit, setShowTranslit] = useState(true);
  const [keepHistory, setKeepHistory] = useState(true);
  const [voiceNotice, setVoiceNotice] = useState(false);
  const [offlineMsg, setOfflineMsg] = useState(
    "Offline dictionary ready. Everything works offline.",
  );
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [profileErr, setProfileErr] = useState<string | null>(null);
  const nameRef = useRef<{ focus: () => void } | null>(null);

  useEffect(() => {
    let active = true;
    void store.getThemePreference().then((p) => active && setThemePref(p));
    void store.getShowTranslit().then((v) => active && setShowTranslit(v));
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
    if (!isValidProfileName(nextName))
      return setProfileErr("Name must be 50 characters or fewer without URLs.");
    if (!isValidProfileEmail(nextEmail))
      return setProfileErr("Enter a valid email address or leave it blank.");
    setProfileErr(null);
    void store.setProfile({ name: nextName, email: nextEmail });
  };

  const box = [s.box, { backgroundColor: c.surface, borderColor: c.hairline }];
  const div = { borderTopWidth: 1, borderTopColor: c.hairline };
  const chevron = <Text style={{ color: c.text3, fontSize: 18 }}>›</Text>;
  const onOpenSettings = () => void Linking.openSettings();
  return (
    <View style={[s.f1, { backgroundColor: c.bg }]}>
      <View style={s.hdr}>
        <Text accessibilityRole="header" style={[s.title, { color: c.text }]}>
          Settings
        </Text>
      </View>
      <ScrollView contentContainerStyle={s.content}>
        <Text style={[s.sec, { color: c.text2 }]}>Appearance</Text>
        <View style={[s.seg, { backgroundColor: c.surface2 }]} accessibilityRole="tablist">
          {(
            [
              ["system", "System"],
              ["light", "Light"],
              ["dark", "Dark"],
            ] as const
          ).map(([k, lbl]) => (
            <Pressable
              key={k}
              accessibilityRole="tab"
              accessibilityState={{ selected: themePref === k }}
              onPress={() => (setThemePref(k), void store.setThemePreference(k))}
              style={[s.segBtn, themePref === k && { backgroundColor: c.surface }]}
            >
              <Text
                style={{
                  color: themePref === k ? c.text : c.text2,
                  fontWeight: "600",
                  fontSize: 13,
                }}
              >
                {lbl}
              </Text>
            </Pressable>
          ))}
        </View>

        <Text style={[s.sec, { color: c.text2 }]}>Reading</Text>
        <View style={box}>
          <Row
            c={c}
            title="Show roman transliteration"
            sub="e.g. chikitsaalay under चिकित्सालय"
            end={
              <Switch
                accessibilityLabel="Show roman transliteration"
                value={showTranslit}
                onValueChange={(v) => (setShowTranslit(v), void store.setShowTranslit(v))}
              />
            }
          />
          <Row c={c} top title="Text size" sub="Follows your phone’s text size" />
          <Row
            c={c}
            top
            title="Hindi voice"
            sub="Uses your phone’s Hindi voice · works offline"
            onPress={onOpenSettings}
            end={chevron}
          />
        </View>
        {voiceNotice && (
          <Pressable
            accessibilityLiveRegion="polite"
            onPress={onOpenSettings}
            style={[s.notice, { backgroundColor: c.warnSoft, borderColor: c.warn }]}
          >
            <Text style={{ color: c.text, fontSize: 13 }}>
              Hindi voice: not installed — open phone settings
            </Text>
          </Pressable>
        )}

        <Text style={[s.sec, { color: c.text2 }]}>Dictionary</Text>
        <View style={box}>
          <Row c={c} title={`Version ${version} · ${entries.length} words`} sub={offlineMsg} />
          <Row
            c={c}
            top
            tone="primary"
            title="Check for updates"
            onPress={() =>
              setOfflineMsg("Couldn’t check for updates — you’re offline. Everything still works.")
            }
          />
        </View>

        <Text style={[s.sec, { color: c.text2 }]}>History &amp; saved words</Text>
        <View style={box}>
          <Row
            c={c}
            title="Keep search history"
            end={
              <Switch
                accessibilityLabel="Keep search history"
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
                  { text: "Clear", style: "destructive", onPress: () => void store.clearRecents() },
                ],
              )
            }
          />
        </View>

        <Text style={[s.sec, { color: c.text2 }]}>Your profile (optional)</Text>
        <View style={box}>
          <View style={s.field}>
            <Text style={[s.rt, { color: c.text }]}>Name</Text>
            <TextInput
              ref={(r) => {
                nameRef.current = r;
              }}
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
              accessibilityLabel="Email"
              style={[s.input, { color: c.text, borderColor: c.fieldBorder }]}
            />
          </View>
          <Row
            c={c}
            top
            tone="primary"
            title="Fill from my phone"
            onPress={() => nameRef.current?.focus()}
          />
          {(name.length > 0 || email.length > 0) && (
            <Row
              c={c}
              c={c}
              top
              tone="danger"
              title="Clear profile"
              onPress={() => (
                setName(""),
                setEmail(""),
                setProfileErr(null),
                void store.clearProfile()
              )}
            />
          )}
        </View>
        {profileErr && <Text style={{ color: c.danger, fontSize: 13 }}>{profileErr}</Text>}
        <Text style={{ color: c.text2, fontSize: 13 }}>
          Stays on this phone. Sent only with feedback you choose to send.
        </Text>

        <Text style={[s.sec, { color: c.text2 }]}>About</Text>
        <View style={box}>
          <Row c={c} title="About Mool & attribution" sub="v0.1 · open source" />
          <Row c={c} top title="Licences" sub="CC BY-SA 4.0 · Apache-2.0" />
        </View>
        <Text style={{ color: c.text2, fontSize: 13, textAlign: "center", marginTop: 6 }}>
          No account. No ads. No tracking.
        </Text>
      </ScrollView>
    </View>
  );
}

const s = StyleSheet.create({
  f1: { flex: 1 },
  hdr: { paddingHorizontal: 16, paddingTop: 14, paddingBottom: 8 },
  title: { fontSize: 28, fontWeight: "700" },
  content: { padding: 16, paddingTop: 4, gap: 10 },
  sec: { fontSize: 13, fontWeight: "600", marginTop: 6 },
  seg: { flexDirection: "row", borderRadius: 10, padding: 3, gap: 3 },
  segBtn: {
    flex: 1,
    minHeight: 36,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  box: { borderWidth: 1, borderRadius: 12, overflow: "hidden" },
  row: { flexDirection: "row", alignItems: "center", padding: 14, minHeight: 48, gap: 12 },
  rt: { fontSize: 15, fontWeight: "600" },
  sub: { fontSize: 13, marginTop: 2 },
  field: { padding: 14, gap: 6 },
  input: { borderWidth: 1, borderRadius: 8, paddingHorizontal: 10, minHeight: 40, fontSize: 15 },
  notice: { borderWidth: 1, borderRadius: 12, padding: 12 },
});

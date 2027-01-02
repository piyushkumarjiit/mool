import * as Clipboard from "expo-clipboard";
import { useRouter } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import {
  Alert,
  Linking,
  Modal,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  View,
} from "react-native";
import {
  countActiveAdminDevices,
  createAdminInvite,
  fetchAdminReviewers,
  formatExpiresIn,
  formatInviteShareMessage,
  formatLastActive,
  loadReviewerSession,
  revokeAdminDevice,
  revokeAdminInvite,
  type CreatedInvite,
  type EnrolledDevice,
  type ManagedReviewer,
  type PendingInvite,
  type RelayClientOptions,
  type ReviewerSession,
} from "../review/reviewerAuth";
import { usePreferences } from "../theme/PreferencesContext";
import { Icon } from "./Icon";

export const ADD_REVIEWER_WORKFLOW_URL =
  "https://github.com/piyushkumarjiit/mool/actions/workflows/add-reviewer.yml";

export interface ManageReviewersScreenProps {
  initialSession?: ReviewerSession | null;
  relayOpts?: RelayClientOptions | undefined;
}

/** Admin-only screen for listing active reviewers, generating 72h invite codes, and revoking devices/invites. */
export function ManageReviewersScreen({ initialSession, relayOpts }: ManageReviewersScreenProps) {
  const { theme } = usePreferences();
  const c = theme.colors;
  const router = useRouter();

  const [session, setSession] = useState<ReviewerSession | null>(initialSession ?? null);
  const [reviewers, setReviewers] = useState<ManagedReviewer[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [creatingFor, setCreatingFor] = useState<string | null>(null);
  const [createdInvite, setCreatedInvite] = useState<{
    displayName: string;
    invite: CreatedInvite;
  } | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 2200);
    return () => clearTimeout(t);
  }, [toast]);

  const leaveOnAuthLoss = useCallback(
    (res: { kind: string; message: string }) => {
      if (res.kind !== "revoked" && res.kind !== "not_admin") return false;
      if (res.kind === "not_admin") Alert.alert(res.message);
      router.back();
      return true;
    },
    [router],
  );

  const loadList = useCallback(
    async (activeSession: ReviewerSession, notifyRefreshed = false) => {
      setLoading(true);
      setLoadError(null);
      const res = await fetchAdminReviewers(activeSession.device_token, relayOpts);
      setLoading(false);
      if (res.ok) {
        setReviewers(res.reviewers);
        if (notifyRefreshed) showToast("Refreshed reviewer list");
        return;
      }
      if (leaveOnAuthLoss(res)) return;
      setLoadError("Couldn’t load reviewers. Check your connection and tap Refresh.");
    },
    [relayOpts, leaveOnAuthLoss, showToast],
  );

  useEffect(() => {
    let active = true;
    const init = async () => {
      const s = initialSession !== undefined ? initialSession : await loadReviewerSession();
      if (!active) return;
      if (!s || s.role !== "admin") {
        setSession(null);
        setLoading(false);
        return;
      }
      setSession(s);
      await loadList(s);
    };
    void init();
    return () => {
      active = false;
    };
  }, [initialSession, loadList]);

  const handleGenerateInvite = async (reviewer: ManagedReviewer) => {
    if (!session || creatingFor) return;
    setCreatingFor(reviewer.handle);
    setActionError(null);
    const res = await createAdminInvite(session.device_token, reviewer.handle, relayOpts);
    setCreatingFor(null);
    if (res.ok) {
      setCreatedInvite({ displayName: reviewer.display_name, invite: res.invite });
      await loadList(session);
      return;
    }
    if (leaveOnAuthLoss(res)) return;
    setActionError(res.message);
  };

  const performRevokeDevice = async (device: EnrolledDevice) => {
    if (!session) return;
    setActionError(null);
    const res = await revokeAdminDevice(session.device_token, device.id, relayOpts);
    if (res.ok) {
      await loadList(session);
      return;
    }
    if (leaveOnAuthLoss(res)) return;
    setActionError(res.message);
  };

  const confirmRevokeDevice = (reviewer: ManagedReviewer, device: EnrolledDevice) => {
    Alert.alert(
      `Revoke ${reviewer.display_name}’s ${device.label}?`,
      "This device will lose reviewer access immediately. You can generate a new invite code later.",
      [
        { text: "Cancel", style: "cancel" },
        { text: "Revoke", style: "destructive", onPress: () => void performRevokeDevice(device) },
      ],
    );
  };

  const performRevokeInvite = async (invite: PendingInvite) => {
    if (!session) return;
    setActionError(null);
    const res = await revokeAdminInvite(session.device_token, invite.id, relayOpts);
    if (res.ok) {
      await loadList(session);
      return;
    }
    if (leaveOnAuthLoss(res)) return;
    setActionError(res.message);
  };

  const confirmRevokeInvite = (reviewer: ManagedReviewer, invite: PendingInvite) => {
    Alert.alert(
      `Revoke ${reviewer.display_name}’s invite?`,
      "This unused invite code will stop working immediately.",
      [
        { text: "Cancel", style: "cancel" },
        { text: "Revoke", style: "destructive", onPress: () => void performRevokeInvite(invite) },
      ],
    );
  };

  const activeAdminDeviceCount = countActiveAdminDevices(reviewers);
  const totalDevices = reviewers.reduce((sum, r) => sum + r.devices.length, 0);
  const totalInvites = reviewers.reduce((sum, r) => sum + r.pending_invites.length, 0);

  return (
    <View style={[s.f1, { backgroundColor: c.bg }]}>
      <View style={[s.hdr, { borderBottomColor: c.hairline }]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Back"
          onPress={() => router.back()}
          style={s.backBtn}
        >
          <Icon name="back" size={20} color={c.text} />
        </Pressable>
        <Text accessibilityRole="header" style={[s.hdrTitle, { color: c.text }]}>
          Manage reviewers
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Refresh reviewers"
          disabled={!session || loading}
          onPress={() => session && void loadList(session, true)}
          style={s.refreshBtn}
        >
          <Text style={{ color: c.primary, fontSize: 14, fontWeight: "600" }}>
            {loading ? "Loading…" : "Refresh"}
          </Text>
        </Pressable>
      </View>

      {!session || session.role !== "admin" ? (
        <View style={s.centerMsg}>
          <Text style={{ color: c.text2, fontSize: 15 }}>Admin access required.</Text>
        </View>
      ) : (
        <ScrollView contentContainerStyle={s.content}>
          {actionError ? (
            <View
              accessibilityLiveRegion="polite"
              style={[s.notice, { backgroundColor: c.warnSoft, borderColor: c.danger }]}
            >
              <Text style={[s.f1, { color: c.text, fontSize: 13 }]}>{actionError}</Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Dismiss"
                onPress={() => setActionError(null)}
                style={s.dismissBtn}
              >
                <Icon name="close" size={18} color={c.text2} />
              </Pressable>
            </View>
          ) : null}

          {loadError ? (
            <View
              accessibilityLiveRegion="polite"
              style={[s.notice, { backgroundColor: c.warnSoft, borderColor: c.warn }]}
            >
              <Text style={[s.f1, { color: c.text, fontSize: 13 }]}>{loadError}</Text>
            </View>
          ) : null}

          <Text style={[s.summary, { color: c.text2 }]}>
            {`${reviewers.length} active ${reviewers.length === 1 ? "reviewer" : "reviewers"} · ${totalDevices} enrolled ${totalDevices === 1 ? "device" : "devices"} · ${totalInvites} pending ${totalInvites === 1 ? "invite" : "invites"}`}
          </Text>

          {reviewers.map((r) => {
            const isAdmin = r.role === "admin";
            return (
              <View
                key={r.handle}
                accessibilityLabel={r.display_name}
                style={[s.card, { backgroundColor: c.surface, borderColor: c.hairline }]}
              >
                <View style={s.cardHead}>
                  <View style={s.f1}>
                    <View style={s.nameRow}>
                      <Text style={[s.name, { color: c.text }]}>{r.display_name}</Text>
                      <View
                        style={[s.chip, { backgroundColor: isAdmin ? c.primarySoft : c.surface2 }]}
                      >
                        <Text style={[s.chipText, { color: isAdmin ? c.primary : c.text2 }]}>
                          {isAdmin ? "Admin" : "Reviewer"}
                        </Text>
                      </View>
                    </View>
                    <Text style={[s.handle, { color: c.text2 }]}>{`@${r.handle}`}</Text>
                  </View>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Generate code for ${r.display_name}`}
                    disabled={creatingFor === r.handle}
                    onPress={() => void handleGenerateInvite(r)}
                    style={[
                      s.genBtn,
                      {
                        backgroundColor: c.surface2,
                        borderColor: c.border,
                        opacity: creatingFor === r.handle ? 0.6 : 1,
                      },
                    ]}
                  >
                    <Text style={[s.genBtnText, { color: c.text }]}>
                      {creatingFor === r.handle ? "Creating…" : "Generate code"}
                    </Text>
                  </Pressable>
                </View>

                {r.devices.length > 0 ? (
                  <>
                    <Text style={[s.subhead, { color: c.text2 }]}>Enrolled devices</Text>
                    {r.devices.map((d) => {
                      const isSelf = d.id === session.device_id;
                      const isSoleAdmin =
                        isAdmin && d.role === "admin" && activeAdminDeviceCount <= 1;
                      const platLabel =
                        d.platform === "ios"
                          ? "iOS"
                          : d.platform === "android"
                            ? "Android"
                            : "Other";
                      return (
                        <View key={d.id}>
                          <View style={[s.itemRow, { borderTopColor: c.hairline }]}>
                            <View style={s.f1}>
                              <View style={s.nameRow}>
                                <Text style={[s.itemTitle, { color: c.text }]}>{d.label}</Text>
                                {isSelf ? (
                                  <View style={[s.chip, { backgroundColor: c.primarySoft }]}>
                                    <Text style={[s.chipText, { color: c.primary }]}>
                                      This device
                                    </Text>
                                  </View>
                                ) : null}
                              </View>
                              <Text style={[s.itemSub, { color: c.text2 }]}>
                                {`${platLabel} · ${formatLastActive(d.last_used_at)}`}
                              </Text>
                            </View>
                            <Pressable
                              accessibilityRole="button"
                              accessibilityLabel={`Revoke ${r.display_name}’s ${d.label}`}
                              accessibilityState={{ disabled: isSoleAdmin }}
                              disabled={isSoleAdmin}
                              onPress={() => confirmRevokeDevice(r, d)}
                              style={s.revokeBtn}
                            >
                              <Text
                                style={[s.revokeText, { color: isSoleAdmin ? c.text3 : c.danger }]}
                              >
                                Revoke
                              </Text>
                            </Pressable>
                          </View>
                          {isSoleAdmin ? (
                            <Text style={[s.lockoutNote, { color: c.text2 }]}>
                              Sole active admin device — enroll another admin device before
                              revoking.
                            </Text>
                          ) : null}
                        </View>
                      );
                    })}
                  </>
                ) : null}

                {r.pending_invites.length > 0 ? (
                  <>
                    <Text style={[s.subhead, { color: c.text2 }]}>Pending invites</Text>
                    {r.pending_invites.map((inv) => (
                      <View key={inv.id} style={[s.itemRow, { borderTopColor: c.hairline }]}>
                        <View style={s.f1}>
                          <Text style={[s.itemTitle, { color: c.text }]}>One-time invite</Text>
                          <Text style={[s.itemSub, { color: c.text2 }]}>
                            {`${formatExpiresIn(inv.expires_at)} · Code shown only once`}
                          </Text>
                        </View>
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={`Revoke ${r.display_name}’s invite`}
                          onPress={() => confirmRevokeInvite(r, inv)}
                          style={s.revokeBtn}
                        >
                          <Text style={[s.revokeText, { color: c.danger }]}>Revoke</Text>
                        </Pressable>
                      </View>
                    ))}
                  </>
                ) : null}

                {r.devices.length === 0 && r.pending_invites.length === 0 ? (
                  <Text style={[s.emptyRow, { color: c.text2 }]}>No enrolled devices yet.</Text>
                ) : null}
              </View>
            );
          })}

          <View style={s.footerBox}>
            <Text style={[s.footnote, { color: c.text2 }]}>
              Add reviewers to data/experts.json first. Newly merged reviewers may take a few
              minutes to appear after tapping Refresh.
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Add reviewer on GitHub"
              onPress={() => {
                void Linking.openURL(ADD_REVIEWER_WORKFLOW_URL);
              }}
              style={[s.addReviewerBtn, { borderColor: c.border, backgroundColor: c.surface }]}
            >
              <Text style={[s.addReviewerText, { color: c.primary }]}>
                Add reviewer on GitHub ↗
              </Text>
            </Pressable>
          </View>
        </ScrollView>
      )}

      <Modal
        visible={createdInvite !== null}
        transparent
        animationType="slide"
        onRequestClose={() => setCreatedInvite(null)}
      >
        {createdInvite ? (
          <View style={s.overlay}>
            <Pressable
              accessibilityLabel="Dismiss invite sheet"
              onPress={() => setCreatedInvite(null)}
              style={s.scrim}
            />
            <View
              accessibilityViewIsModal
              style={[s.sheet, { backgroundColor: c.surface, borderColor: c.border }]}
            >
              <View style={[s.grab, { backgroundColor: c.border }]} />
              <View style={s.sheetHdr}>
                <Text accessibilityRole="header" style={[s.sheetTitle, { color: c.text }]}>
                  {`Invite code for ${createdInvite.displayName}`}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Close"
                  onPress={() => setCreatedInvite(null)}
                  style={s.dismissBtn}
                >
                  <Icon name="close" size={18} color={c.text2} />
                </Pressable>
              </View>
              <Text style={[s.sheetSub, { color: c.text2 }]}>
                {`Share this code with @${createdInvite.invite.reviewer_handle} (e.g. on WhatsApp). They enter it in Settings → About → Reviewer sign-in.`}
              </Text>
              <View style={[s.codeBox, { backgroundColor: c.surface2, borderColor: c.border }]}>
                <Text selectable style={[s.codeText, { color: c.text }]}>
                  {createdInvite.invite.code}
                </Text>
              </View>
              <Text style={[s.codeHint, { color: c.text2 }]}>
                Expires in 72 hours · Works once · Shown only now
              </Text>
              <View style={s.sheetRow}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Share code"
                  onPress={() => {
                    void Share.share({
                      message: formatInviteShareMessage(
                        createdInvite.displayName,
                        createdInvite.invite.code,
                      ),
                    });
                  }}
                  style={[s.sheetPrimaryBtn, { backgroundColor: c.primary }]}
                >
                  <Text style={[s.sheetBtnText, { color: c.onPrimary }]}>Share code</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Copy"
                  onPress={() => {
                    void Clipboard.setStringAsync(createdInvite.invite.code).then(() =>
                      showToast(`Copied ${createdInvite.invite.code}`),
                    );
                  }}
                  style={[
                    s.sheetSecondaryBtn,
                    { backgroundColor: c.surface2, borderColor: c.border },
                  ]}
                >
                  <Text style={[s.sheetBtnText, { color: c.text }]}>Copy</Text>
                </Pressable>
              </View>
              <Pressable
                accessibilityRole="button"
                onPress={() => setCreatedInvite(null)}
                style={s.doneBtn}
              >
                <Text style={{ color: c.text2, fontSize: 14, fontWeight: "600" }}>Done</Text>
              </Pressable>
            </View>
          </View>
        ) : null}
      </Modal>

      {toast ? (
        <View accessibilityLiveRegion="polite" style={[s.toast, { backgroundColor: c.text }]}>
          <Text style={{ color: c.bg, fontSize: 13, fontWeight: "600" }}>{toast}</Text>
        </View>
      ) : null}
    </View>
  );
}

const s = StyleSheet.create({
  f1: { flex: 1 },
  hdr: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderBottomWidth: 1,
    gap: 8,
  },
  backBtn: { minWidth: 40, minHeight: 40, alignItems: "center", justifyContent: "center" },
  backTxt: { fontSize: 20, fontWeight: "600" },
  hdrTitle: { flex: 1, fontSize: 18, fontWeight: "700" },
  refreshBtn: { paddingHorizontal: 10, paddingVertical: 8 },
  centerMsg: { flex: 1, alignItems: "center", justifyContent: "center", padding: 24 },
  content: { padding: 16, gap: 12 },
  notice: {
    flexDirection: "row",
    alignItems: "center",
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    gap: 8,
  },
  dismissBtn: { minWidth: 32, minHeight: 32, alignItems: "center", justifyContent: "center" },
  summary: { fontSize: 13 },
  card: { borderWidth: 1, borderRadius: 12, padding: 14, gap: 8 },
  cardHead: { flexDirection: "row", alignItems: "center", gap: 10 },
  nameRow: { flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" },
  name: { fontSize: 16, fontWeight: "700" },
  handle: { fontSize: 13, marginTop: 2 },
  chip: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999 },
  chipText: { fontSize: 11, fontWeight: "700" },
  genBtn: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
    minHeight: 36,
    justifyContent: "center",
  },
  genBtnText: { fontSize: 13, fontWeight: "600" },
  subhead: { fontSize: 12, fontWeight: "600", marginTop: 4 },
  itemRow: {
    flexDirection: "row",
    alignItems: "center",
    borderTopWidth: 1,
    paddingTop: 8,
    marginTop: 4,
    gap: 8,
  },
  itemTitle: { fontSize: 14, fontWeight: "600" },
  itemSub: { fontSize: 12, marginTop: 2 },
  revokeBtn: { paddingHorizontal: 8, paddingVertical: 6, minHeight: 36, justifyContent: "center" },
  revokeText: { fontSize: 13, fontWeight: "600" },
  lockoutNote: { fontSize: 12, marginTop: 4, lineHeight: 17 },
  emptyRow: { fontSize: 13, paddingTop: 4 },
  footerBox: { gap: 10, marginTop: 4 },
  footnote: { fontSize: 12, lineHeight: 18 },
  addReviewerBtn: {
    alignSelf: "flex-start",
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    minHeight: 38,
    justifyContent: "center",
  },
  addReviewerText: { fontSize: 13, fontWeight: "600" },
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
    padding: 16,
    paddingBottom: 24,
    gap: 12,
  },
  grab: { width: 36, height: 4, borderRadius: 2, alignSelf: "center", marginBottom: 4 },
  sheetHdr: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  sheetTitle: { fontSize: 18, fontWeight: "700", flex: 1 },
  sheetSub: { fontSize: 14, lineHeight: 20 },
  codeBox: {
    borderWidth: 1,
    borderRadius: 12,
    paddingVertical: 14,
    paddingHorizontal: 12,
    alignItems: "center",
  },
  codeText: { fontFamily: "monospace", fontSize: 18, fontWeight: "700", letterSpacing: 1 },
  codeHint: { fontSize: 12, textAlign: "center" },
  sheetRow: { flexDirection: "row", gap: 10 },
  sheetPrimaryBtn: {
    flex: 1,
    minHeight: 46,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  sheetSecondaryBtn: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 18,
    minHeight: 46,
    alignItems: "center",
    justifyContent: "center",
  },
  sheetBtnText: { fontSize: 15, fontWeight: "700" },
  doneBtn: { alignSelf: "center", paddingVertical: 8, paddingHorizontal: 14 },
  toast: {
    position: "absolute",
    bottom: 24,
    alignSelf: "center",
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 999,
  },
});

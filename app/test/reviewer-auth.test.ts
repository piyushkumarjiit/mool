import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createLocalStore, MemoryStorage } from "../src/store/localStore.js";
import { LIGHT_COLORS } from "../src/theme/tokens.js";
import {
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
  getFakeSecureStoreSnapshot,
  getLastFakeSecureStoreOptions,
  resetFakeSecureStore,
} from "./fakeSecureStore.js";

const slots: unknown[] = [];
const cleanups: Array<() => void> = [];
let cursor = 0;
const resetHooks = () => {
  while (cleanups.length) cleanups.pop()?.();
  slots.length = 0;
};

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  return {
    ...actual,
    useState: (init: unknown) => {
      const i = cursor++;
      if (!(i in slots)) slots[i] = typeof init === "function" ? (init as () => unknown)() : init;
      return [
        slots[i],
        (n: unknown) =>
          (slots[i] = typeof n === "function" ? (n as (p: unknown) => unknown)(slots[i]) : n),
      ];
    },
    useRef: (init: unknown) => (slots[cursor++] ??= { current: init }) as { current: unknown },
    useCallback: <T extends (...args: never[]) => unknown>(fn: T) => fn,
    useEffect: (effect: () => unknown) => {
      const cleanup = effect();
      if (typeof cleanup === "function") cleanups.push(cleanup as () => void);
    },
  };
});

const {
  asyncSetMock,
  pushMock,
  backMock,
  shareMock,
  clipboardMock,
  alertMock,
  openUrlMock,
  pressables,
} = vi.hoisted(() => ({
  asyncSetMock: vi.fn(async () => {}),
  pushMock: vi.fn(),
  backMock: vi.fn(),
  shareMock: vi.fn(async () => ({ action: "sharedAction" })),
  clipboardMock: vi.fn(async () => true),
  alertMock: vi.fn(),
  openUrlMock: vi.fn(async () => {}),
  pressables: [] as Array<{
    label: string;
    text: string;
    disabled?: boolean | undefined;
    onPress?: (() => void) | undefined;
  }>,
}));

vi.mock("@react-native-async-storage/async-storage", () => ({
  default: {
    getItem: async () => null,
    setItem: asyncSetMock,
    removeItem: async () => {},
  },
}));
vi.mock("expo-speech", () => ({
  getAvailableVoicesAsync: async () => [{ identifier: "hi", name: "Lekha", language: "hi-IN" }],
  speak: vi.fn(),
  stop: vi.fn(async () => {}),
}));
vi.mock("expo-clipboard", () => ({ setStringAsync: clipboardMock }));
vi.mock("expo-router", () => ({
  useRouter: () => ({ push: pushMock, back: backMock }),
  useFocusEffect: (effect: () => unknown) => effect(),
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
vi.mock("react-native", () => {
  const textOf = (node: ReactNode): string => {
    if (node == null || typeof node === "boolean") return "";
    if (typeof node === "string" || typeof node === "number") return String(node);
    if (Array.isArray(node)) return node.map(textOf).join(" ");
    if (typeof node === "object" && "props" in node) {
      return textOf((node as { props?: { children?: ReactNode } }).props?.children);
    }
    return "";
  };
  return {
    AccessibilityInfo: {
      isReduceMotionEnabled: async () => false,
      addEventListener: () => ({ remove: () => {} }),
    },
    Alert: { alert: alertMock },
    AppState: { addEventListener: () => ({ remove: () => {} }) },
    BackHandler: { addEventListener: () => ({ remove: () => {} }) },
    Image: (p: { accessibilityLabel?: string }) =>
      createElement("img", { alt: p.accessibilityLabel ?? "" }),
    PixelRatio: { getFontScale: () => 1 },
    Keyboard: {
      addListener: () => ({ remove: () => {} }),
      dismiss: vi.fn(),
    },
    Linking: {
      openSettings: vi.fn(async () => {}),
      sendIntent: vi.fn(async () => {}),
      openURL: openUrlMock,
    },
    Modal: (p: { visible?: boolean; children?: ReactNode }) =>
      p.visible ? createElement("div", { "data-modal": "true" }, p.children) : null,
    Platform: { OS: "ios" },
    Pressable: (p: {
      accessibilityLabel?: string;
      disabled?: boolean;
      onPress?: () => void;
      children?: ReactNode;
    }) => {
      const text = textOf(p.children).trim();
      pressables.push({
        label: p.accessibilityLabel ?? text,
        text,
        disabled: p.disabled,
        onPress: p.onPress,
      });
      return createElement(
        "button",
        { "aria-label": p.accessibilityLabel, disabled: p.disabled },
        p.children,
      );
    },
    KeyboardAvoidingView: (p: { children?: ReactNode }) => createElement("div", null, p.children),
    ScrollView: (p: { children?: ReactNode }) => createElement("div", null, p.children),
    Share: { share: shareMock },
    StyleSheet: {
      create: <T extends Record<string, unknown>>(styles: T) => styles,
      absoluteFillObject: {},
    },
    Switch: (p: { accessibilityLabel?: string; value?: boolean }) =>
      createElement("input", {
        type: "checkbox",
        "aria-label": p.accessibilityLabel,
        checked: p.value,
        readOnly: true,
      }),
    Text: (p: { children?: ReactNode }) => createElement("span", null, p.children),
    TextInput: (p: { value?: string; placeholder?: string; accessibilityLabel?: string }) =>
      createElement("input", {
        value: p.value ?? "",
        placeholder: p.placeholder,
        "aria-label": p.accessibilityLabel,
        readOnly: true,
      }),
    View: (p: { children?: ReactNode }) => createElement("div", null, p.children),
  };
});

vi.mock("../src/snapshot/SnapshotContext.js", () => ({
  useSnapshot: () => ({
    version: 12,
    entries: [{ entry_id: "e1" }],
    checkForUpdates: async () => ({ status: "up-to-date", version: 12, notModified: true }),
  }),
}));

vi.mock("../src/theme/PreferencesContext.js", () => ({
  usePreferences: () => ({
    theme: { mode: "light" as const, colors: LIGHT_COLORS },
    themePreference: "light" as const,
    showTransliteration: true,
    setThemePreference: vi.fn(),
    setShowTransliteration: vi.fn(),
  }),
}));

import { ManageReviewersScreen } from "../src/components/ManageReviewersScreen.js";
import { ReviewerSignInModal } from "../src/components/ReviewerSignInModal.js";
import { SettingsScreen } from "../src/components/SettingsScreen.js";
import {
  adminBootstrap,
  countActiveAdminDevices,
  createAdminInvite,
  fetchAdminReviewers,
  formatInviteShareMessage,
  loadReviewerSession,
  normalizeInviteCode,
  redeemInviteCode,
  REVIEWER_SESSION_KEY,
  revokeAdminDevice,
  revokeAdminInvite,
  saveReviewerSession,
  signOutReviewer,
  verifyReviewerSession,
  type ManagedReviewer,
  type ReviewerSession,
} from "../src/review/reviewerAuth.js";

const flush = () => new Promise<void>((r) => setTimeout(r, 0));

const ADMIN_SESSION: ReviewerSession = {
  device_token: "mool_rev_admin_tok",
  device_id: "dev_admin_1",
  handle: "piyush",
  display_name: "Piyush K.",
  role: "admin",
};

const REVIEWER_SESSION: ReviewerSession = {
  device_token: "mool_rev_sunita_tok",
  device_id: "dev_sunita_1",
  handle: "sunita",
  display_name: "Sunita K.",
  role: "reviewer",
};

function jsonRes(body: unknown, status = 200, headers?: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

describe("reviewerAuth (PR 20a)", () => {
  beforeEach(() => {
    resetFakeSecureStore();
    asyncSetMock.mockClear();
    pushMock.mockClear();
    backMock.mockClear();
    shareMock.mockClear();
    clipboardMock.mockClear();
    alertMock.mockClear();
    openUrlMock.mockClear();
    resetHooks();
  });

  it("normalizes Crockford Base32 invite codes and rejects invalid ones", () => {
    expect(normalizeInviteCode("mool-7k9p-2x4m-q8rt")).toBe("7K9P2X4MQ8RT");
    expect(normalizeInviteCode("  o i l 9 2 x 4 m q 8 r t  ")).toBe("01192X4MQ8RT");
    expect(normalizeInviteCode("7K9P2X4MQ8RU")).toBeNull(); // U is not in Crockford Base32
    expect(normalizeInviteCode("SHORT")).toBeNull();
  });

  it("stores redeemed device_token ONLY in expo-secure-store and never AsyncStorage", async () => {
    const fetchFn = vi.fn(async () => jsonRes(REVIEWER_SESSION, 200)) as unknown as typeof fetch;
    const res = await redeemInviteCode("MOOL-7K9P-2X4M-Q8RT", {
      relayUrl: "https://relay.example",
      fetchFn,
    });
    expect(res).toEqual({ ok: true, session: REVIEWER_SESSION });
    expect(asyncSetMock).not.toHaveBeenCalled();
    const snap = getFakeSecureStoreSnapshot();
    expect(Object.keys(snap)).toEqual([REVIEWER_SESSION_KEY]);
    expect(JSON.parse(snap[REVIEWER_SESSION_KEY]!)).toEqual(REVIEWER_SESSION);
    expect(getLastFakeSecureStoreOptions()).toEqual({
      keychainAccessible: AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
    });
  });

  it("saveReviewerSession sets AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY and formatInviteShareMessage uses Settings → About", async () => {
    await saveReviewerSession(REVIEWER_SESSION);
    expect(getLastFakeSecureStoreOptions()).toEqual({
      keychainAccessible: AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
    });
    expect(formatInviteShareMessage("Sunita K.", "MOOL-7K9P-2X4M-Q8RT")).toContain(
      "Settings → About → Reviewer sign-in",
    );
  });

  it("discards bootstrap_secret immediately after adminBootstrap", async () => {
    const fetchFn = vi.fn(async () => jsonRes(ADMIN_SESSION, 200)) as unknown as typeof fetch;
    const secret = "super-secret-bootstrap-value";
    const res = await adminBootstrap("piyush", secret, {
      relayUrl: "https://relay.example",
      fetchFn,
    });
    expect(res).toEqual({ ok: true, session: ADMIN_SESSION });
    expect(asyncSetMock).not.toHaveBeenCalled();
    const snapJson = JSON.stringify(getFakeSecureStoreSnapshot());
    expect(snapJson).not.toContain(secret);
  });

  it("returns uniform 401 message and formats 429 Retry-After into minutes", async () => {
    const r401 = await redeemInviteCode("MOOL-7K9P-2X4M-Q8RT", {
      fetchFn: vi.fn(async () => jsonRes({ error: "Invalid" }, 401)) as unknown as typeof fetch,
    });
    expect(r401).toEqual({
      ok: false,
      kind: "invalid_code",
      message: "Invalid or expired invite code. Check the code or ask an admin for a new one.",
    });

    const r429 = await redeemInviteCode("MOOL-7K9P-2X4M-Q8RT", {
      fetchFn: vi.fn(async () =>
        jsonRes({ error: "Rate limited" }, 429, { "Retry-After": "2700" }),
      ) as unknown as typeof fetch,
    });
    expect(r429).toEqual({
      ok: false,
      kind: "rate_limited",
      retryAfterSec: 2700,
      message: "Too many sign-in attempts. Please wait 45 minutes and try again.",
    });
  });

  it("auto-clears SecureStore when GET /v1/auth/me returns 401 or 403, but preserves offline", async () => {
    await saveReviewerSession(REVIEWER_SESSION);
    const offline = await verifyReviewerSession({
      fetchFn: vi.fn(async () => {
        throw new Error("network");
      }) as unknown as typeof fetch,
    });
    expect(offline.status).toBe("offline");
    expect(await loadReviewerSession()).toEqual(REVIEWER_SESSION);

    const revoked = await verifyReviewerSession({
      fetchFn: vi.fn(async () =>
        jsonRes({ error: "Unauthorized" }, 401),
      ) as unknown as typeof fetch,
    });
    expect(revoked.status).toBe("revoked");
    expect(await loadReviewerSession()).toBeNull();
  });

  it("admin endpoints keep the reviewer session on 403 Forbidden but clear it when access has ended", async () => {
    const forbidden = vi.fn(async () =>
      jsonRes({ error: "Forbidden" }, 403),
    ) as unknown as typeof fetch;
    const opts = { relayUrl: "https://relay.example", fetchFn: forbidden };
    await saveReviewerSession(ADMIN_SESSION);
    const calls = [
      () => fetchAdminReviewers(ADMIN_SESSION.device_token, opts),
      () => createAdminInvite(ADMIN_SESSION.device_token, "sunita", opts),
      () => revokeAdminDevice(ADMIN_SESSION.device_token, "dev_x", opts),
      () => revokeAdminInvite(ADMIN_SESSION.device_token, "inv_x", opts),
    ];
    for (const call of calls) {
      const res = await call();
      expect(res).toMatchObject({ ok: false, kind: "not_admin" });
      expect(await loadReviewerSession()).toEqual(ADMIN_SESSION);
    }

    const ended = vi.fn(async () =>
      jsonRes({ error: "Reviewer access has ended." }, 403),
    ) as unknown as typeof fetch;
    const endedOpts = { relayUrl: "https://relay.example", fetchFn: ended };
    const endedCalls = [
      () => fetchAdminReviewers(ADMIN_SESSION.device_token, endedOpts),
      () => createAdminInvite(ADMIN_SESSION.device_token, "sunita", endedOpts),
      () => revokeAdminDevice(ADMIN_SESSION.device_token, "dev_x", endedOpts),
      () => revokeAdminInvite(ADMIN_SESSION.device_token, "inv_x", endedOpts),
    ];
    for (const call of endedCalls) {
      await saveReviewerSession(ADMIN_SESSION);
      const res = await call();
      expect(res).toMatchObject({ ok: false, kind: "revoked" });
      expect(await loadReviewerSession()).toEqual(ADMIN_SESSION);
      expect((await verifyReviewerSession(endedOpts)).status).toBe("revoked");
      expect(await loadReviewerSession()).toBeNull();
    }
  });

  it("defaults to the deployed relay when EXPO_PUBLIC_RELAY_URL is unset", async () => {
    expect(process.env.EXPO_PUBLIC_RELAY_URL).toBeUndefined();
    await saveReviewerSession(REVIEWER_SESSION);
    const fetchFn = vi.fn(async () => jsonRes(REVIEWER_SESSION, 200)) as unknown as typeof fetch;
    await verifyReviewerSession({ fetchFn });
    expect(fetchFn).toHaveBeenCalledWith(
      "https://mool-relay.piyush-followup.workers.dev/v1/auth/me",
      expect.anything(),
    );
  });

  it("signOutReviewer calls POST /v1/auth/logout and clears SecureStore", async () => {
    await saveReviewerSession(REVIEWER_SESSION);
    const fetchFn = vi.fn(async () => jsonRes({ ok: true }, 200)) as unknown as typeof fetch;
    await signOutReviewer({ relayUrl: "https://relay.example", fetchFn });
    expect(fetchFn).toHaveBeenCalledWith(
      "https://relay.example/v1/auth/logout",
      expect.objectContaining({
        method: "POST",
        headers: { Authorization: `Bearer ${REVIEWER_SESSION.device_token}` },
      }),
    );
    expect(await loadReviewerSession()).toBeNull();
  });
});

describe("PR 20a UI screens", () => {
  beforeEach(() => {
    resetFakeSecureStore();
    pushMock.mockClear();
    backMock.mockClear();
    shareMock.mockClear();
    clipboardMock.mockClear();
    alertMock.mockClear();
    openUrlMock.mockClear();
    resetHooks();
  });

  const renderSettings = (relayFetch?: typeof fetch) => {
    pressables.length = 0;
    cursor = 0;
    const store = createLocalStore(new MemoryStorage());
    return renderToStaticMarkup(
      createElement(SettingsScreen, {
        store,
        ...(relayFetch
          ? { relayOpts: { relayUrl: "https://relay.example", fetchFn: relayFetch } }
          : {}),
      }),
    );
  };

  it("SettingsScreen shows quiet Reviewer sign-in when signed out and hides Reviewer group", async () => {
    const html = renderSettings();
    await flush();
    expect(html).toContain("Reviewer sign-in");
    expect(html).toContain("Have an invite code?");
    expect(html).not.toContain("Manage reviewers");
    expect(html).not.toContain("Sign out of reviewing");
  });

  it("SettingsScreen shows Reviewer group for non-admin without Manage reviewers", async () => {
    await saveReviewerSession(REVIEWER_SESSION);
    const fetchFn = vi.fn(async () => jsonRes(REVIEWER_SESSION, 200)) as unknown as typeof fetch;
    renderSettings(fetchFn);
    await flush();
    const html = renderSettings(fetchFn);
    expect(html).toContain("Signed in as Sunita K.");
    expect(html).toContain("@sunita · Reviewer");
    expect(html).toContain("Review feedback");
    expect(html).toContain("Sign out of reviewing");
    expect(html).not.toContain("Manage reviewers");
    expect(html).not.toContain("Reviewer sign-in");
  });

  it("SettingsScreen shows Manage reviewers for admin and routes to /manage-reviewers", async () => {
    await saveReviewerSession(ADMIN_SESSION);
    const fetchFn = vi.fn(async () => jsonRes(ADMIN_SESSION, 200)) as unknown as typeof fetch;
    renderSettings(fetchFn);
    await flush();
    const html = renderSettings(fetchFn);
    expect(html).toContain("Manage reviewers");
    expect(html).toContain("@piyush · Admin");
    pressables.find((p) => p.text.includes("Manage reviewers"))?.onPress?.();
    expect(pushMock).toHaveBeenCalledWith("/manage-reviewers");
  });

  it("SettingsScreen shows Reviewer access has ended notice when /v1/auth/me returns 401", async () => {
    await saveReviewerSession(REVIEWER_SESSION);
    const fetchFn = vi.fn(async () =>
      jsonRes({ error: "Unauthorized" }, 401),
    ) as unknown as typeof fetch;
    renderSettings(fetchFn);
    await flush();
    const html = renderSettings(fetchFn);
    expect(html).toContain("Reviewer access has ended.");
    expect(html).toContain("Reviewer sign-in");
    expect(await loadReviewerSession()).toBeNull();
  });

  it("ManageReviewersScreen returns to Settings with the access-ended notice when the relay returns 401", async () => {
    await saveReviewerSession(ADMIN_SESSION);
    const fetchFn = vi.fn(async () =>
      jsonRes({ error: "Unauthorized" }, 401),
    ) as unknown as typeof fetch;
    pressables.length = 0;
    cursor = 0;
    renderToStaticMarkup(
      createElement(ManageReviewersScreen, {
        initialSession: ADMIN_SESSION,
        relayOpts: { relayUrl: "https://relay.example", fetchFn },
      }),
    );
    await flush();
    expect(backMock).toHaveBeenCalled();
    expect(alertMock).not.toHaveBeenCalled();

    resetHooks();
    renderSettings(fetchFn);
    await flush();
    const html = renderSettings(fetchFn);
    expect(html).toContain("Reviewer access has ended.");
    expect(html).toContain("Reviewer sign-in");
    expect(await loadReviewerSession()).toBeNull();
  });

  it("ManageReviewersScreen tells a demoted admin that admin access is required before going back", async () => {
    await saveReviewerSession(ADMIN_SESSION);
    const fetchFn = vi.fn(async () =>
      jsonRes({ error: "Forbidden" }, 403),
    ) as unknown as typeof fetch;
    pressables.length = 0;
    cursor = 0;
    renderToStaticMarkup(
      createElement(ManageReviewersScreen, {
        initialSession: ADMIN_SESSION,
        relayOpts: { relayUrl: "https://relay.example", fetchFn },
      }),
    );
    await flush();
    expect(alertMock).toHaveBeenCalledWith("Admin access required.");
    expect(backMock).toHaveBeenCalled();
    expect(await loadReviewerSession()).toEqual(ADMIN_SESSION);
  });

  it("ReviewerSignInModal switches between invite code and Admin setup", () => {
    pressables.length = 0;
    cursor = 0;
    const htmlInvite = renderToStaticMarkup(
      createElement(ReviewerSignInModal, {
        visible: true,
        onClose: vi.fn(),
        onSignedIn: vi.fn(),
      }),
    );
    expect(htmlInvite).toContain("Reviewer sign-in");
    expect(htmlInvite).toContain("MOOL-XXXX-XXXX-XXXX");
    expect(htmlInvite).toContain("Admin setup");

    pressables.find((p) => p.label === "Admin setup")?.onPress?.();
    pressables.length = 0;
    cursor = 0;
    const htmlAdmin = renderToStaticMarkup(
      createElement(ReviewerSignInModal, {
        visible: true,
        onClose: vi.fn(),
        onSignedIn: vi.fn(),
      }),
    );
    expect(htmlAdmin).toContain("Admin setup");
    expect(htmlAdmin).toContain("Admin handle");
    expect(htmlAdmin).toContain("Bootstrap secret");
    expect(htmlAdmin).toContain("Enroll this device");
  });

  it("ManageReviewersScreen enforces sole-admin guard, invites with Share/Copy, and revokes with confirmation", async () => {
    const reviewers: ManagedReviewer[] = [
      {
        handle: "piyush",
        display_name: "Piyush K.",
        role: "admin",
        devices: [
          {
            id: "dev_admin_1",
            reviewer_handle: "piyush",
            role: "admin",
            platform: "ios",
            label: "iPhone",
            created_at: 1000,
            last_used_at: 2000,
          },
        ],
        pending_invites: [],
      },
      {
        handle: "sunita",
        display_name: "Sunita K.",
        role: "reviewer",
        devices: [
          {
            id: "dev_sunita_1",
            reviewer_handle: "sunita",
            role: "reviewer",
            platform: "android",
            label: "Android",
            created_at: 1000,
            last_used_at: 1500,
          },
        ],
        pending_invites: [
          {
            id: "inv_1",
            reviewer_handle: "sunita",
            role: "reviewer",
            created_at: 1000,
            expires_at: Math.floor(Date.now() / 1000) + 68 * 3600,
          },
        ],
      },
    ];
    expect(countActiveAdminDevices(reviewers)).toBe(1);

    const fetchFn = vi.fn(async (url: string) => {
      if (url.endsWith("/v1/admin/reviewers")) return jsonRes({ reviewers }, 200);
      if (url.endsWith("/v1/admin/invites")) {
        return jsonRes(
          {
            id: "inv_new",
            code: "MOOL-7K9P-2X4M-Q8RT",
            reviewer_handle: "sunita",
            role: "reviewer",
            expires_at: Math.floor(Date.now() / 1000) + 72 * 3600,
          },
          201,
        );
      }
      return jsonRes({ revoked: true }, 200);
    }) as unknown as typeof fetch;

    const renderManage = () => {
      pressables.length = 0;
      cursor = 0;
      return renderToStaticMarkup(
        createElement(ManageReviewersScreen, {
          initialSession: ADMIN_SESSION,
          relayOpts: { relayUrl: "https://relay.example", fetchFn },
        }),
      );
    };

    renderManage();
    await flush();
    const html = renderManage();
    expect(html).toContain("Manage reviewers");
    expect(html).toContain("Piyush K.");
    expect(html).toContain("This device");
    expect(html).toContain(
      "Sole active admin device — enroll another admin device before revoking.",
    );
    expect(html).toContain("Sunita K.");
    expect(html).toContain("One-time invite");

    const soleRevoke = pressables.find((p) => p.label === "Revoke Piyush K.’s iPhone");
    expect(soleRevoke?.disabled).toBe(true);

    const sunitaRevoke = pressables.find((p) => p.label === "Revoke Sunita K.’s Android");
    expect(sunitaRevoke?.disabled).toBeFalsy();
    sunitaRevoke?.onPress?.();
    expect(alertMock).toHaveBeenCalledWith(
      "Revoke Sunita K.’s Android?",
      expect.any(String),
      expect.any(Array),
    );

    pressables.find((p) => p.label === "Generate code for Sunita K.")?.onPress?.();
    await flush();
    const htmlWithSheet = renderManage();
    expect(htmlWithSheet).toContain("Invite code for Sunita K.");
    expect(htmlWithSheet).toContain("MOOL-7K9P-2X4M-Q8RT");

    pressables.find((p) => p.label === "Share code")?.onPress?.();
    expect(shareMock).toHaveBeenCalledWith({
      message: expect.stringContaining("MOOL-7K9P-2X4M-Q8RT"),
    });

    pressables.find((p) => p.label === "Copy")?.onPress?.();
    expect(clipboardMock).toHaveBeenCalledWith("MOOL-7K9P-2X4M-Q8RT");

    expect(html).toContain("Add reviewer on GitHub");
    pressables.find((p) => p.label === "Add reviewer on GitHub")?.onPress?.();
    expect(openUrlMock).toHaveBeenCalledWith(
      "https://github.com/piyushkumarjiit/mool/actions/workflows/add-reviewer.yml",
    );
  });

  it("SettingsScreen asks for confirmation before signing out (admin vs reviewer copy)", async () => {
    for (const session of [ADMIN_SESSION, REVIEWER_SESSION]) {
      resetFakeSecureStore();
      alertMock.mockClear();
      resetHooks();
      await saveReviewerSession(session);
      const fetchFn = vi.fn(async (input: URL | RequestInfo) => {
        const url = typeof input === "string" ? input : String(input);
        if (url.endsWith("/v1/auth/me")) return jsonRes(session, 200);
        return jsonRes({ ok: true }, 200);
      }) as unknown as typeof fetch;

      renderSettings(fetchFn);
      await flush();
      renderSettings(fetchFn);

      pressables.find((p) => p.text.includes("Sign out of reviewing"))?.onPress?.();

      expect(alertMock).toHaveBeenCalledTimes(1);
      const [title, message, buttons] = alertMock.mock.calls[0] as [
        string,
        string,
        Array<{ text: string; style?: string; onPress?: () => void }>,
      ];
      expect(title).toBe("Sign out of reviewing?");
      if (session.role === "admin") {
        expect(message).toContain("admin token");
      } else {
        expect(message).toContain("invite code");
      }
      expect(
        (fetchFn as unknown as ReturnType<typeof vi.fn>).mock.calls.some(([u]) =>
          String(u).endsWith("/v1/auth/logout"),
        ),
      ).toBe(false);

      const confirmBtn = buttons.find((b) => b.style === "destructive" && b.text === "Sign out");
      expect(confirmBtn).toBeDefined();
      confirmBtn?.onPress?.();
      await flush();

      expect(
        (fetchFn as unknown as ReturnType<typeof vi.fn>).mock.calls.some(([u]) =>
          String(u).endsWith("/v1/auth/logout"),
        ),
      ).toBe(true);
      expect(await loadReviewerSession()).toBeNull();
    }
  });
});

import type { Entry } from "@mool/schema";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LIGHT_COLORS } from "../src/theme/tokens.js";
import { getFakeSecureStoreSnapshot, resetFakeSecureStore } from "./fakeSecureStore.js";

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
  pushMock,
  backMock,
  pressables,
  textInputs,
  a11yActionHandlers,
  checkForUpdatesMock,
  snapshotEntriesRef,
  kavProps,
} = vi.hoisted(() => ({
  kavProps: [] as Array<{
    behavior?: string | undefined;
    keyboardVerticalOffset?: number | undefined;
  }>,
  a11yActionHandlers: [] as Array<(e: { nativeEvent: { actionName: string } }) => void>,
  textInputs: [] as Array<{ label: string; onChangeText?: ((t: string) => void) | undefined }>,
  pushMock: vi.fn(),
  backMock: vi.fn(),
  pressables: [] as Array<{
    label: string;
    text: string;
    disabled?: boolean | undefined;
    onPress?: (() => void) | undefined;
  }>,
  checkForUpdatesMock: vi.fn(async () => ({ status: "up_to_date" as const })),
  snapshotEntriesRef: { current: [] as Entry[] },
}));

vi.mock("@react-native-async-storage/async-storage", () => ({
  default: {
    getItem: async () => null,
    setItem: async () => {},
    removeItem: async () => {},
  },
}));
vi.mock("expo-speech", () => ({
  getAvailableVoicesAsync: async () => [],
  speak: vi.fn(),
  stop: vi.fn(async () => {}),
}));
vi.mock("expo-router", () => ({
  useRouter: () => ({ push: pushMock, back: backMock }),
  useFocusEffect: (effect: () => unknown) => effect(),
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
    Alert: { alert: vi.fn() },
    AppState: { addEventListener: () => ({ remove: () => {} }) },
    BackHandler: { addEventListener: () => ({ remove: () => {} }) },
    Image: (p: { accessibilityLabel?: string }) =>
      createElement("img", { alt: p.accessibilityLabel ?? "" }),
    PixelRatio: { getFontScale: () => 1 },
    KeyboardAvoidingView: (p: {
      behavior?: string;
      keyboardVerticalOffset?: number;
      children?: ReactNode;
    }) => {
      kavProps.push({ behavior: p.behavior, keyboardVerticalOffset: p.keyboardVerticalOffset });
      return createElement("div", null, p.children);
    },
    Linking: { openSettings: vi.fn(async () => {}), sendIntent: vi.fn(async () => {}) },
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
        { "aria-label": p.accessibilityLabel ?? text, disabled: p.disabled },
        p.children,
      );
    },
    ScrollView: (p: { children?: ReactNode }) => createElement("div", null, p.children),
    StyleSheet: { create: <T>(x: T) => x, hairlineWidth: 1 },
    Switch: (p: { value?: boolean; accessibilityLabel?: string }) =>
      createElement("input", {
        type: "checkbox",
        checked: Boolean(p.value),
        "aria-label": p.accessibilityLabel,
      }),
    Text: (p: { accessibilityRole?: string; children?: ReactNode }) =>
      createElement(
        p.accessibilityRole === "header" ? "h1" : "span",
        p.accessibilityRole
          ? { role: p.accessibilityRole === "header" ? "heading" : p.accessibilityRole }
          : null,
        p.children,
      ),
    TextInput: (p: {
      value?: string;
      accessibilityLabel?: string;
      onChangeText?: (t: string) => void;
    }) => {
      textInputs.push({ label: p.accessibilityLabel ?? "", onChangeText: p.onChangeText });
      return createElement("input", { value: p.value ?? "", "aria-label": p.accessibilityLabel });
    },
    View: (p: {
      children?: ReactNode;
      accessibilityActions?: Array<{ name: string; label: string }>;
      onAccessibilityAction?: (e: { nativeEvent: { actionName: string } }) => void;
    }) => {
      if (p.onAccessibilityAction) a11yActionHandlers.push(p.onAccessibilityAction);
      return createElement(
        "div",
        p.accessibilityActions
          ? { "data-a11y-actions": JSON.stringify(p.accessibilityActions) }
          : null,
        p.children,
      );
    },
  };
});

// Status-bar inset used by the root stack's `paddingTop: insets.top` (128px on the CI emulator).
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 128, right: 0, bottom: 0, left: 0 }),
}));

vi.mock("../src/theme/PreferencesContext.js", () => ({
  usePreferences: () => ({
    theme: {
      mode: "light",
      colors: LIGHT_COLORS,
      fonts: {
        regular: "NotoSansDevanagari-Regular",
        semiBold: "NotoSansDevanagari-SemiBold",
        bold: "NotoSansDevanagari-Bold",
      },
      spacing: { xs: 4, sm: 8, md: 12, lg: 16, xl: 20 },
      radii: { sm: 8, md: 12, lg: 16, pill: 999 },
      devanagariLineHeight: (n: number) => Math.round(n * 1.55 * 100) / 100,
    },
    hydrated: true,
    themePreference: "system",
    setThemePreference: vi.fn(),
  }),
}));

vi.mock("../src/snapshot/SnapshotContext.js", () => ({
  useSnapshot: () => ({
    version: 5,
    entries: snapshotEntriesRef.current,
    index: { entries: snapshotEntriesRef.current, byId: new Map(), search: () => [] },
    checkForUpdates: checkForUpdatesMock,
    checkForUpdatesIfDue: checkForUpdatesMock,
  }),
}));

import { ReviewScreen } from "../src/components/ReviewScreen.js";
import { SettingsScreen } from "../src/components/SettingsScreen.js";
import {
  buildMoolAcceptV1,
  levenshteinDistance,
  mapFeedbackToPatch,
} from "../src/review/patchMapper.js";
import {
  fetchFeedbackContact,
  fetchReviewQueue,
  submitReviewAccept,
  submitReviewReject,
  type ReviewFeedbackPayload,
} from "../src/review/reviewApi.js";
import {
  REVIEWER_SESSION_KEY,
  saveReviewerSession,
  type ReviewerSession,
} from "../src/review/reviewerAuth.js";

function sampleEntry(overrides?: Partial<Entry>): Entry {
  return {
    schema_version: 1,
    entry_id: "book",
    headword: "book",
    headword_norm: "book",
    tier: 1,
    freq_rank: 10,
    is_archived: false,
    published_revision: {
      revision_id: "rev_book_1",
      revision_number: 1,
      parent_revision_id: null,
      content_sha256: "a".repeat(64),
      licence_spdx: "CC-BY-SA-4.0",
      author_type: "ai_seed",
      author_handle: null,
      author_model: "test-model",
      reviewer_handle: null,
      self_approval_basis: null,
      review_status: "ai_draft",
      change_summary: "Initial draft",
      review_notes: null,
      created_at: "2026-12-01T00:00:00Z",
      reviewed_at: null,
      provenance: [{ source_type: "ai_seed", source_ref: "seed-v1", licence_spdx: "CC-BY-SA-4.0" }],
      payload: {
        schema_version: 1,
        headword: "book",
        senses: [
          {
            sense_id: "s1",
            sense_order: 1,
            pos: "noun",
            english_gloss: "a bound volume",
            formal_hindi: {
              devanagari: "पुस्तका",
              transliteration_simple: "pustak",
              gender: "m",
            },
            alt_formal_hindi: [],
            also_heard: [
              { devanagari: "किताब", roman: "kitaab", kind: "everyday", note: "common" },
            ],
            example: {
              hindi_devanagari: "यह अच्छी है।",
              hindi_transliteration_simple: "yah achchhi hai.",
              english: "This is good.",
            },
            usage_note: "Common noun.",
          },
        ],
      },
    },
    revision_history: [],
    ...overrides,
  };
}

function sampleFeedback(overrides?: Partial<ReviewFeedbackPayload>): ReviewFeedbackPayload {
  return {
    v: 1,
    feedback_id: "feedback:fb-1",
    entry_id: "book",
    headword: "book",
    sense_id: "s1",
    reason: "spelling",
    fix: "पुस्तक",
    name: "Asha",
    has_email: false,
    snapshot: 5,
    ...overrides,
  };
}

const TEST_SESSION: ReviewerSession = {
  device_token: "tok_secret_123",
  device_id: "dev_1",
  handle: "sunita",
  display_name: "Sunita",
  role: "reviewer",
};

const flush = () => new Promise<void>((r) => setTimeout(r, 0));

function renderReview(
  props: Parameters<typeof ReviewScreen>[0] = { initialSession: TEST_SESSION },
) {
  cursor = 0;
  pressables.length = 0;
  textInputs.length = 0;
  a11yActionHandlers.length = 0;
  return renderToStaticMarkup(createElement(ReviewScreen, props));
}

function renderSettings() {
  cursor = 0;
  pressables.length = 0;
  return renderToStaticMarkup(
    createElement(SettingsScreen, { relayOpts: { relayUrl: "https://relay.test" } }),
  );
}

describe("patchMapper (PR 20b)", () => {
  it("computes Levenshtein distance over Unicode code points", () => {
    expect(levenshteinDistance("पुस्तका", "पुस्तक")).toBe(1);
    expect(levenshteinDistance("किताब", "किताबें")).toBe(2);
    expect(levenshteinDistance("किताब", "पुस्तक")).toBeGreaterThan(2);
  });

  it("maps gender fixes to 1-tap Accept passing @mool/lint and builds MoolAcceptV1", () => {
    const entry = sampleEntry();
    const fb = sampleFeedback({ reason: "gender", fix: "f" });
    const res = mapFeedbackToPatch(fb, entry, { snapshotVersion: 5 });
    expect(res.mode).toBe("one_tap");
    if (res.mode === "one_tap") {
      expect(res.kind).toBe("gender");
      expect(res.patchedPayload.senses[0]?.formal_hindi.gender).toBe("f");
      expect(res.diffs).toEqual([
        { field: "Gender", path: "formal_hindi.gender", before: "m", after: "f" },
      ]);
      expect(res.lint.ok).toBe(true);
      const accept = buildMoolAcceptV1({
        kind: "edit",
        feedback: fb,
        entry,
        patchedPayload: res.patchedPayload,
      });
      expect(accept.ok).toBe(true);
      if (accept.ok && accept.accept.action === "accept") {
        expect(accept.accept.base_revision_id).toBe("rev_book_1");
        expect(accept.accept.credit_name).toBe("Asha");
      }
    }
  });

  it("falls back to edit_required when gender patch fails @mool/lint on a non-noun", () => {
    const entry = sampleEntry();
    entry.published_revision.payload.senses[0]!.pos = "verb";
    entry.published_revision.payload.senses[0]!.formal_hindi.gender = null;
    const res = mapFeedbackToPatch(sampleFeedback({ reason: "gender", fix: "f" }), entry);
    expect(res.mode).toBe("edit_required");
  });

  it("maps single-match pure Devanagari spelling (<= 2 edits) to 1-tap Accept", () => {
    const entry = sampleEntry();
    const res = mapFeedbackToPatch(sampleFeedback({ reason: "spelling", fix: "पुस्तक" }), entry);
    expect(res.mode).toBe("one_tap");
    if (res.mode === "one_tap") {
      expect(res.diffs[0]).toMatchObject({
        field: "Formal Hindi",
        before: "पुस्तका",
        after: "पुस्तक",
      });
      expect(res.lint.ok).toBe(true);
    }
  });

  it("falls back to edit_required for 0 matches, >1 matches, or free-text spelling", () => {
    const entry = sampleEntry();
    // 0 matches (>2 edits)
    expect(
      mapFeedbackToPatch(sampleFeedback({ reason: "spelling", fix: "ग्रंथालय" }), entry).mode,
    ).toBe("edit_required");

    // >1 matches (put पुस्तका in example sentence too)
    const multiEntry = sampleEntry();
    multiEntry.published_revision.payload.senses[0]!.example.hindi_devanagari = "यह पुस्तका है।";
    expect(
      mapFeedbackToPatch(sampleFeedback({ reason: "spelling", fix: "पुस्तक" }), multiEntry).mode,
    ).toBe("edit_required");

    // Free-text (non-Devanagari)
    expect(
      mapFeedbackToPatch(sampleFeedback({ reason: "spelling", fix: "use पुस्तक instead" }), entry)
        .mode,
    ).toBe("edit_required");
  });

  it("does not 1-tap rewrite an inflected example token when the fix is already present", () => {
    const entry = sampleEntry();
    const sense = entry.published_revision.payload.senses[0]!;
    sense.formal_hindi.devanagari = "कमरा";
    sense.example.hindi_devanagari = "वह कमरे में है।";
    const res = mapFeedbackToPatch(sampleFeedback({ reason: "spelling", fix: "कमरा" }), entry);
    expect(res.mode).toBe("edit_required");
  });

  it("keeps 1-tap for a whole-field typo when the example already uses the correct spelling", () => {
    const entry = sampleEntry();
    entry.published_revision.payload.senses[0]!.example.hindi_devanagari = "यह पुस्तक अच्छी है।";
    const res = mapFeedbackToPatch(sampleFeedback({ reason: "spelling", fix: "पुस्तक" }), entry);
    expect(res.mode).toBe("one_tap");
    if (res.mode === "one_tap") {
      expect(res.diffs).toEqual([
        {
          field: "Formal Hindi",
          path: "formal_hindi.devanagari",
          before: "पुस्तका",
          after: "पुस्तक",
        },
      ]);
      expect(res.unchangedTranslit).toBe("pustak");
    }
  });

  it("reports the paired transliteration left unchanged by a 1-tap spelling fix", () => {
    const entry = sampleEntry();
    const sense = entry.published_revision.payload.senses[0]!;
    sense.formal_hindi.devanagari = "पुस्तक";
    sense.also_heard = [{ devanagari: "किताभ", roman: "kitaabh", kind: "everyday", note: "" }];
    const res = mapFeedbackToPatch(sampleFeedback({ reason: "spelling", fix: "किताब" }), entry);
    expect(res.mode).toBe("one_tap");
    if (res.mode === "one_tap") {
      expect(res.diffs.map((d) => d.path)).toEqual(["also_heard[0].devanagari"]);
      expect(res.unchangedTranslit).toBe("kitaabh");
    }
  });

  it("maps new_word to 1-tap queue add and free-text reasons to edit_required", () => {
    const nw = mapFeedbackToPatch(
      sampleFeedback({
        reason: "new_word",
        entry_id: null,
        sense_id: null,
        headword: "chai",
        fix: null,
      }),
      null,
    );
    expect(nw.mode).toBe("one_tap_new_word");
    const built = buildMoolAcceptV1({
      kind: "new_word",
      feedback: sampleFeedback({
        reason: "new_word",
        entry_id: null,
        sense_id: null,
        headword: "chai",
        name: "https://spam.example.com",
      }),
    });
    expect(built.ok).toBe(true);
    if (built.ok && built.accept.action === "accept_new_word") {
      expect(built.accept.credit_name).toBeNull();
    }

    const entry = sampleEntry();
    for (const reason of ["wrong_word", "better_word", "example", "other"] as const) {
      expect(mapFeedbackToPatch(sampleFeedback({ reason, fix: "something" }), entry).mode).toBe(
        "edit_required",
      );
    }
  });

  it("returns needs_refresh when snapshot is stale or entry/sense is missing", () => {
    const entry = sampleEntry();
    expect(
      mapFeedbackToPatch(sampleFeedback({ snapshot: 10 }), entry, { snapshotVersion: 5 }).mode,
    ).toBe("needs_refresh");
    expect(mapFeedbackToPatch(sampleFeedback(), null, { snapshotVersion: 5 }).mode).toBe(
      "needs_refresh",
    );
    expect(
      mapFeedbackToPatch(sampleFeedback({ sense_id: "missing" }), entry, { snapshotVersion: 5 })
        .mode,
    ).toBe("needs_refresh");
  });
});

describe("reviewApi (PR 20b)", () => {
  beforeEach(() => {
    resetFakeSecureStore();
  });

  it("revokes local SecureStore session on 401/403 across review endpoints", async () => {
    await saveReviewerSession(TEST_SESSION);
    expect(getFakeSecureStoreSnapshot()[REVIEWER_SESSION_KEY]).toBeTruthy();

    const fetch401 = vi.fn(
      async () => new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401 }),
    );
    const res = await fetchReviewQueue(TEST_SESSION.device_token, {
      relayUrl: "https://relay.test",
      fetchFn: fetch401,
    });
    expect(res).toMatchObject({ ok: false, kind: "revoked" });
    expect(getFakeSecureStoreSnapshot()[REVIEWER_SESSION_KEY]).toBeUndefined();

    await saveReviewerSession(TEST_SESSION);
    const fetch403 = vi.fn(
      async () => new Response(JSON.stringify({ error: "Forbidden" }), { status: 403 }),
    );
    const r2 = await submitReviewReject(TEST_SESSION.device_token, 1, "feedback:fb-1", {
      relayUrl: "https://relay.test",
      fetchFn: fetch403,
    });
    expect(r2).toMatchObject({ ok: false, kind: "revoked" });
    expect(getFakeSecureStoreSnapshot()[REVIEWER_SESSION_KEY]).toBeUndefined();
  });

  it("submits accept, reject, and contact requests with Bearer token", async () => {
    const entry = sampleEntry();
    const built = buildMoolAcceptV1({
      kind: "edit",
      feedback: sampleFeedback(),
      entry,
      patchedPayload: entry.published_revision.payload,
    });
    expect(built.ok).toBe(true);
    if (!built.ok) return;

    const fetchFn = vi.fn(async (input: URL | RequestInfo) => {
      const url = typeof input === "string" ? input : String(input);
      if (url.endsWith("/v1/review/accept")) {
        return new Response(
          JSON.stringify({
            ok: true,
            issue_number: 42,
            feedback_id: "feedback:fb-1",
            attested_at: "2026-12-15T00:00:00Z",
          }),
          { status: 200 },
        );
      }
      if (url.endsWith("/v1/feedback/feedback%3Afb-1/contact")) {
        return new Response(JSON.stringify({ email: "asha@example.com" }), { status: 200 });
      }
      return new Response(JSON.stringify({ error: "Not found" }), { status: 404 });
    });

    const acc = await submitReviewAccept(TEST_SESSION.device_token, 42, built.accept, {
      relayUrl: "https://relay.test",
      fetchFn,
    });
    expect(acc).toMatchObject({ ok: true, issue_number: 42 });

    const contact = await fetchFeedbackContact(TEST_SESSION.device_token, "feedback:fb-1", {
      relayUrl: "https://relay.test",
      fetchFn,
    });
    expect(contact).toEqual({ ok: true, email: "asha@example.com" });
  });
});

describe("ReviewScreen & SettingsScreen (PR 20b)", () => {
  beforeEach(() => {
    resetHooks();
    resetFakeSecureStore();
    pushMock.mockReset();
    backMock.mockReset();
    checkForUpdatesMock.mockClear();
    snapshotEntriesRef.current = [sampleEntry()];
  });

  it("re-enables Review feedback row in SettingsScreen when signed in and routes to /review", async () => {
    await saveReviewerSession(TEST_SESSION);
    const fetchFn = vi.fn(
      async () =>
        new Response(
          JSON.stringify({ handle: "sunita", display_name: "Sunita", role: "reviewer" }),
          {
            status: 200,
          },
        ),
    );
    cursor = 0;
    pressables.length = 0;
    renderToStaticMarkup(
      createElement(SettingsScreen, { relayOpts: { relayUrl: "https://relay.test", fetchFn } }),
    );
    await flush();
    await flush();
    cursor = 0;
    pressables.length = 0;
    const html = renderToStaticMarkup(
      createElement(SettingsScreen, { relayOpts: { relayUrl: "https://relay.test", fetchFn } }),
    );
    expect(html).toContain("Review feedback");
    const row = pressables.find((p) => p.text.includes("Review feedback"));
    expect(row).toBeDefined();
    row?.onPress?.();
    expect(pushMock).toHaveBeenCalledWith("/review");

    resetHooks();
    resetFakeSecureStore();
    const signedOutHtml = renderSettings();
    expect(signedOutHtml).not.toContain("Review feedback");
  });

  it("renders headword as primary heading, escapes <script> inertly, and fetches contact only on tap", async () => {
    const fetchFn = vi.fn(async (input: URL | RequestInfo) => {
      const url = typeof input === "string" ? input : String(input);
      if (url.endsWith("/v1/review/queue")) {
        return new Response(
          JSON.stringify({
            items: [
              {
                issue_number: 7,
                created_at: "2026-12-15T00:00:00Z",
                feedback: sampleFeedback({
                  fix: "<script>alert(1)</script>पुस्तक",
                  name: "<script>evil()</script>Asha",
                  has_email: true,
                }),
              },
              {
                issue_number: 8,
                created_at: "2026-12-15T00:01:00Z",
                feedback: sampleFeedback({
                  feedback_id: "feedback:fb-2",
                  headword: "water",
                  reason: "new_word",
                  entry_id: null,
                  sense_id: null,
                  fix: null,
                  has_email: false,
                }),
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.includes("/contact")) {
        return new Response(JSON.stringify({ email: "reader@example.com" }), { status: 200 });
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });

    renderReview({
      initialSession: TEST_SESSION,
      relayOpts: { relayUrl: "https://relay.test", fetchFn },
    });
    await flush();
    await flush();
    const html = renderReview({
      initialSession: TEST_SESSION,
      relayOpts: { relayUrl: "https://relay.test", fetchFn },
    });

    // Headword is primary screen-reader heading
    expect(html).toContain('<h1 role="heading">book</h1>');
    // <script> renders inert as escaped text, never raw <script>
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    // Contact email NOT fetched automatically on queue load
    expect(fetchFn.mock.calls.some(([u]) => String(u).includes("/contact"))).toBe(false);
    // Custom skip a11y action is registered
    expect(html).toContain("Skip suggestion");

    // Tap "Contact sender" -> fetches contact email
    const contactBtn = pressables.find((p) => p.label === "Contact sender");
    expect(contactBtn).toBeDefined();
    contactBtn?.onPress?.();
    await flush();
    const htmlAfterContact = renderReview({
      initialSession: TEST_SESSION,
      relayOpts: { relayUrl: "https://relay.test", fetchFn },
    });
    expect(fetchFn.mock.calls.some(([u]) => String(u).includes("/contact"))).toBe(true);
    expect(htmlAfterContact).toContain("reader@example.com");

    // Tap "Skip" -> moves to item #2 ("water")
    const skipBtn = pressables.find((p) => p.label === "Skip");
    skipBtn?.onPress?.();
    const htmlAfterSkip = renderReview({
      initialSession: TEST_SESSION,
      relayOpts: { relayUrl: "https://relay.test", fetchFn },
    });
    expect(htmlAfterSkip).toContain('<h1 role="heading">water</h1>');
  });

  it("revokes session and navigates back on 401, and prompts refresh on stale snapshot", async () => {
    await saveReviewerSession(TEST_SESSION);
    const fetch401 = vi.fn(
      async () => new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401 }),
    );
    renderReview({
      initialSession: TEST_SESSION,
      relayOpts: { relayUrl: "https://relay.test", fetchFn: fetch401 },
    });
    await flush();
    expect(backMock).toHaveBeenCalled();
    expect(getFakeSecureStoreSnapshot()[REVIEWER_SESSION_KEY]).toBeUndefined();

    resetHooks();
    const fetchStale = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            items: [
              {
                issue_number: 9,
                created_at: "2026-12-15T00:00:00Z",
                feedback: sampleFeedback({ snapshot: 99 }),
              },
            ],
          }),
          { status: 200 },
        ),
    );
    renderReview({
      initialSession: TEST_SESSION,
      relayOpts: { relayUrl: "https://relay.test", fetchFn: fetchStale },
    });
    await flush();
    const staleHtml = renderReview({
      initialSession: TEST_SESSION,
      relayOpts: { relayUrl: "https://relay.test", fetchFn: fetchStale },
    });
    expect(staleHtml).toContain("Refresh dictionary");
    const refreshBtn = pressables.find((p) => p.label === "Refresh dictionary");
    refreshBtn?.onPress?.();
    await flush();
    expect(checkForUpdatesMock).toHaveBeenCalled();
  });

  it("keeps items from a refresh that lands while a reject is in flight", async () => {
    const item = (n: number, headword: string) => ({
      issue_number: n,
      created_at: "2026-12-15T00:00:00Z",
      feedback: sampleFeedback({
        feedback_id: `feedback:fb-${n}`,
        headword,
        reason: "new_word",
        entry_id: null,
        sense_id: null,
        fix: null,
      }),
    });
    let serverItems = [item(7, "apple"), item(8, "water")];
    let releaseReject: (() => void) | undefined;
    const fetchFn = vi.fn(async (input: URL | RequestInfo) => {
      const url = typeof input === "string" ? input : String(input);
      if (url.endsWith("/v1/review/queue")) {
        return new Response(JSON.stringify({ items: serverItems }), { status: 200 });
      }
      if (url.endsWith("/v1/review/reject")) {
        await new Promise<void>((r) => (releaseReject = r));
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });
    const props = {
      initialSession: TEST_SESSION,
      relayOpts: { relayUrl: "https://relay.test", fetchFn },
    };
    renderReview(props);
    await flush();
    expect(renderReview(props)).toContain("1 of 2");

    pressables.find((p) => p.label === "Reject")?.onPress?.();
    await flush();
    serverItems = [item(7, "apple"), item(8, "water"), item(9, "tree")];
    renderReview(props);
    pressables.find((p) => p.label === "Refresh queue")?.onPress?.();
    await flush();
    expect(renderReview(props)).toContain("1 of 3");

    await flush();
    await flush();
    releaseReject?.();
    await flush();
    await flush();
    const html = renderReview(props);
    expect(html).toContain("1 of 2");
    expect(html).toContain('<h1 role="heading">water</h1>');

    pressables.find((p) => p.label === "Skip")?.onPress?.();
    const afterSkip = renderReview(props);
    expect(afterSkip).toContain("2 of 2");
    expect(afterSkip).toContain('<h1 role="heading">tree</h1>');
  });

  it("lands on the next item after removing one reached by skipping past the end", async () => {
    const item = (n: number, headword: string) => ({
      issue_number: n,
      created_at: "2026-12-15T00:00:00Z",
      feedback: sampleFeedback({
        feedback_id: `feedback:fb-${n}`,
        headword,
        reason: "new_word",
        entry_id: null,
        sense_id: null,
        fix: null,
      }),
    });
    let queueCalls = 0;
    const fetchFn = vi.fn(async (input: URL | RequestInfo) => {
      const url = typeof input === "string" ? input : String(input);
      if (url.endsWith("/v1/review/queue")) {
        queueCalls += 1;
        if (queueCalls > 1) return new Promise<Response>(() => {});
        const items = [item(1, "apple"), item(2, "banana"), item(3, "cherry")];
        return new Response(JSON.stringify({ items }), { status: 200 });
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });
    const props = {
      initialSession: TEST_SESSION,
      relayOpts: { relayUrl: "https://relay.test", fetchFn },
    };
    renderReview(props);
    await flush();
    renderReview(props);
    for (let i = 0; i < 3; i++) {
      pressables.find((p) => p.label === "Skip")?.onPress?.();
      renderReview(props);
    }
    expect(renderReview(props)).toContain('<h1 role="heading">apple</h1>');

    pressables.find((p) => p.label === "Reject")?.onPress?.();
    await flush();
    await flush();
    const html = renderReview(props);
    expect(html).toContain("1 of 2");
    expect(html).toContain('<h1 role="heading">banana</h1>');
  });

  it("ignores the screen-reader skip action while a review submit is in flight", async () => {
    const item = (n: number, headword: string) => ({
      issue_number: n,
      created_at: "2026-12-15T00:00:00Z",
      feedback: sampleFeedback({
        feedback_id: `feedback:fb-${n}`,
        headword,
        reason: "new_word",
        entry_id: null,
        sense_id: null,
        fix: null,
      }),
    });
    let queueCalls = 0;
    let releaseReject: (() => void) | undefined;
    const fetchFn = vi.fn(async (input: URL | RequestInfo) => {
      const url = typeof input === "string" ? input : String(input);
      if (url.endsWith("/v1/review/queue")) {
        queueCalls += 1;
        if (queueCalls > 1) return new Promise<Response>(() => {});
        const items = [item(1, "apple"), item(2, "banana"), item(3, "cherry")];
        return new Response(JSON.stringify({ items }), { status: 200 });
      }
      if (url.endsWith("/v1/review/reject")) {
        await new Promise<void>((r) => (releaseReject = r));
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });
    const props = {
      initialSession: TEST_SESSION,
      relayOpts: { relayUrl: "https://relay.test", fetchFn },
    };
    renderReview(props);
    await flush();
    renderReview(props);
    pressables.find((p) => p.label === "Reject")?.onPress?.();
    await flush();
    renderReview(props);
    expect(a11yActionHandlers.length).toBeGreaterThan(0);
    a11yActionHandlers.forEach((h) => h({ nativeEvent: { actionName: "skip" } }));
    renderReview(props);

    releaseReject?.();
    await flush();
    await flush();
    const html = renderReview(props);
    expect(html).toContain("1 of 2");
    expect(html).toContain('<h1 role="heading">banana</h1>');
  });

  it("drops a contact email that arrives after the reviewer moved to another suggestion", async () => {
    const item = (n: number, headword: string) => ({
      issue_number: n,
      created_at: "2026-12-15T00:00:00Z",
      feedback: sampleFeedback({
        feedback_id: `feedback:fb-${n}`,
        headword,
        reason: "new_word",
        entry_id: null,
        sense_id: null,
        fix: null,
        has_email: true,
      }),
    });
    let queueCalls = 0;
    let releaseContact: (() => void) | undefined;
    const fetchFn = vi.fn(async (input: URL | RequestInfo) => {
      const url = typeof input === "string" ? input : String(input);
      if (url.endsWith("/v1/review/queue")) {
        queueCalls += 1;
        if (queueCalls > 1) return new Promise<Response>(() => {});
        const items = [item(1, "apple"), item(2, "banana")];
        return new Response(JSON.stringify({ items }), { status: 200 });
      }
      if (url.includes("/contact")) {
        await new Promise<void>((r) => (releaseContact = r));
        return new Response(JSON.stringify({ email: "apple-sender@example.com" }), {
          status: 200,
        });
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });
    const props = {
      initialSession: TEST_SESSION,
      relayOpts: { relayUrl: "https://relay.test", fetchFn },
    };
    renderReview(props);
    await flush();
    renderReview(props);
    pressables.find((p) => p.label === "Contact sender")?.onPress?.();
    await flush();
    renderReview(props);
    pressables.find((p) => p.label === "Skip")?.onPress?.();
    const onB = renderReview(props);
    expect(onB).toContain('<h1 role="heading">banana</h1>');
    expect(onB).not.toContain("Loading email");

    releaseContact?.();
    await flush();
    await flush();
    const html = renderReview(props);
    expect(html).toContain('<h1 role="heading">banana</h1>');
    expect(html).not.toContain("apple-sender@example.com");
    expect(html).toContain("Contact sender");
  });

  it("shows the unchanged transliteration beside a 1-tap spelling diff", async () => {
    let queueCalls = 0;
    const fetchFn = vi.fn(async () => {
      queueCalls += 1;
      if (queueCalls > 1) return new Promise<Response>(() => {});
      return new Response(
        JSON.stringify({
          items: [
            { issue_number: 4, created_at: "2026-12-15T00:00:00Z", feedback: sampleFeedback() },
          ],
        }),
        { status: 200 },
      );
    });
    const props = {
      initialSession: TEST_SESSION,
      relayOpts: { relayUrl: "https://relay.test", fetchFn },
    };
    renderReview(props);
    await flush();
    const html = renderReview(props);
    expect(html).toContain("Before / After");
    expect(html).toContain("Transliteration (unchanged): pustak");
  });

  it("lets the editor set noun gender and example companion fields before accepting", async () => {
    let queueCalls = 0;
    let acceptBody: unknown = null;
    const fetchFn = vi.fn(async (input: URL | RequestInfo, init?: RequestInit) => {
      const url = typeof input === "string" ? input : String(input);
      if (url.endsWith("/v1/review/queue")) {
        queueCalls += 1;
        if (queueCalls > 1) return new Promise<Response>(() => {});
        return new Response(
          JSON.stringify({
            items: [
              {
                issue_number: 5,
                created_at: "2026-12-15T00:00:00Z",
                feedback: sampleFeedback({ reason: "gender", fix: "pullinga" }),
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.endsWith("/v1/review/accept")) acceptBody = JSON.parse(String(init?.body));
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });
    const props = {
      initialSession: TEST_SESSION,
      relayOpts: { relayUrl: "https://relay.test", fetchFn },
    };
    renderReview(props);
    await flush();
    renderReview(props);
    pressables.find((p) => p.label === "Edit and accept")?.onPress?.();
    const editorHtml = renderReview(props);
    expect(editorHtml).toContain('aria-label="Gender Feminine"');

    pressables.find((p) => p.label === "Gender Feminine")?.onPress?.();
    renderReview(props);
    textInputs
      .find((t) => t.label === "Example sentence transliteration")
      ?.onChangeText?.("yah bahut achchhi hai.");
    renderReview(props);
    textInputs
      .find((t) => t.label === "Example sentence English")
      ?.onChangeText?.("This is very good.");
    renderReview(props);
    textInputs.find((t) => t.label === "Usage note")?.onChangeText?.("Formal register.");
    renderReview(props);

    pressables.find((p) => p.label === "Save and accept")?.onPress?.();
    await flush();
    await flush();
    const sense = (
      acceptBody as {
        accept: { patched_payload: { senses: Array<Record<string, unknown>> } };
      }
    ).accept.patched_payload.senses[0]!;
    expect(sense["formal_hindi"]).toMatchObject({ gender: "f" });
    expect(sense["example"]).toMatchObject({
      hindi_transliteration_simple: "yah bahut achchhi hai.",
      english: "This is very good.",
    });
    expect(sense["usage_note"]).toBe("Formal register.");
  });

  it("shows the queue load error instead of the empty state when the relay fails", async () => {
    await saveReviewerSession(TEST_SESSION);
    const fetch500 = vi.fn(
      async () => new Response(JSON.stringify({ error: "boom" }), { status: 500 }),
    );
    const props = {
      initialSession: TEST_SESSION,
      relayOpts: { relayUrl: "https://relay.test", fetchFn: fetch500 },
    };
    renderReview(props);
    await flush();
    const html = renderReview(props);
    expect(html).toContain("load the review queue");
    expect(html).not.toContain("All caught up");
  });

  it("shows access-ended notice in SettingsScreen after ReviewScreen bounces back on 401/403 and clears once", async () => {
    await saveReviewerSession(TEST_SESSION);
    const fetch401 = vi.fn(
      async () => new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401 }),
    );
    renderReview({
      initialSession: TEST_SESSION,
      relayOpts: { relayUrl: "https://relay.test", fetchFn: fetch401 },
    });
    await flush();
    expect(backMock).toHaveBeenCalled();
    expect(getFakeSecureStoreSnapshot()[REVIEWER_SESSION_KEY]).toBeUndefined();

    resetHooks();
    const html1 = renderSettings();
    await flush();
    const html1After = renderSettings();
    expect(html1 + html1After).toContain("Reviewer access has ended.");

    resetHooks();
    const html2 = renderSettings();
    await flush();
    const html2After = renderSettings();
    expect(html2 + html2After).not.toContain("Reviewer access has ended.");
  });

  it("edit_required card renders target sense context before tapping Edit", async () => {
    const fetchFn = vi.fn(async (input: URL | RequestInfo) => {
      const url = typeof input === "string" ? input : String(input);
      if (url.endsWith("/v1/review/queue")) {
        return new Response(
          JSON.stringify({
            items: [
              {
                issue_number: 11,
                created_at: "2026-12-15T00:00:00Z",
                feedback: sampleFeedback({
                  reason: "better_word",
                  fix: "ग्रंथ",
                }),
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });
    const props = {
      initialSession: TEST_SESSION,
      relayOpts: { relayUrl: "https://relay.test", fetchFn },
    };
    renderReview(props);
    await flush();
    const html = renderReview(props);
    expect(html).toContain("s1 · noun");
    expect(html).toContain("a bound volume");
    expect(html).toContain("पुस्तका");
  });

  it("disables Save and accept when unchanged and shows non-blocking lint warnings when changed", async () => {
    const fetchFn = vi.fn(async (input: URL | RequestInfo) => {
      const url = typeof input === "string" ? input : String(input);
      if (url.endsWith("/v1/review/queue")) {
        return new Response(
          JSON.stringify({
            items: [
              {
                issue_number: 12,
                created_at: "2026-12-15T00:00:00Z",
                feedback: sampleFeedback({
                  reason: "better_word",
                  fix: "ग्रंथ",
                }),
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });
    const props = {
      initialSession: TEST_SESSION,
      relayOpts: { relayUrl: "https://relay.test", fetchFn },
    };
    renderReview(props);
    await flush();
    renderReview(props);

    pressables.find((p) => p.label === "Edit and accept")?.onPress?.();
    const unchangedHtml = renderReview(props);
    expect(unchangedHtml).toContain("Make a change to enable Save");
    expect(pressables.find((p) => p.label === "Save and accept")?.disabled).toBe(true);

    // Change formal Devanagari to a valid word that does not appear in the example sentence,
    // triggering a non-blocking stem-check warning while enabling Save & accept.
    textInputs.find((t) => t.label === "Formal Hindi Devanagari")?.onChangeText?.("पुस्तक");
    const changedHtml = renderReview(props);
    expect(changedHtml).toContain("Example does not contain formal stem");
    expect(pressables.find((p) => p.label === "Save and accept")?.disabled).toBe(false);
  });
  it("offsets the edit form's keyboard avoidance by the root stack's top inset", async () => {
    // RN KeyboardAvoidingView compares its parent-relative frame with the screen-space
    // keyboard frame; keyboardVerticalOffset must be the parent's distance from the screen
    // top, which the root stack sets to insets.top. Without it, Save and accept stays
    // hidden under the keyboard by the status-bar height.
    const fetchFn = vi.fn(async (input: URL | RequestInfo) => {
      const url = typeof input === "string" ? input : String(input);
      if (url.endsWith("/v1/review/queue")) {
        return new Response(
          JSON.stringify({
            items: [
              {
                issue_number: 12,
                created_at: "2026-12-15T00:00:00Z",
                feedback: sampleFeedback({ reason: "better_word", fix: "ग्रंथ" }),
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });
    const props = {
      initialSession: TEST_SESSION,
      relayOpts: { relayUrl: "https://relay.test", fetchFn },
    };
    renderReview(props);
    await flush();
    renderReview(props);
    pressables.find((p) => p.label === "Edit and accept")?.onPress?.();
    kavProps.length = 0;
    renderReview(props);

    expect(pressables.some((p) => p.label === "Save and accept")).toBe(true);
    expect(kavProps.at(-1)?.keyboardVerticalOffset).toBe(128);
  });
});

import type { Entry } from "@mool/schema";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LIGHT_COLORS } from "../src/theme/tokens.js";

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

const { pressables, snapshotEntriesRef, insetsRef } = vi.hoisted(() => ({
  pressables: [] as Array<{ label: string; onPress?: (() => void) | undefined }>,
  snapshotEntriesRef: { current: [] as Entry[] },
  insetsRef: { current: { top: 0, right: 0, bottom: 0, left: 0 } },
}));

vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => insetsRef.current,
}));

vi.mock("expo-router", () => ({
  useRouter: () => ({ push: vi.fn(), back: vi.fn() }),
}));

vi.mock("react-native", () => ({
  AccessibilityInfo: {
    isReduceMotionEnabled: async () => false,
    addEventListener: () => ({ remove: () => {} }),
  },
  AppState: { addEventListener: () => ({ remove: () => {} }) },
  BackHandler: { addEventListener: () => ({ remove: () => {} }) },
  Image: (p: { accessibilityLabel?: string }) =>
    createElement("img", { alt: p.accessibilityLabel ?? "" }),
  PixelRatio: { getFontScale: () => 1 },
  KeyboardAvoidingView: (p: { children?: ReactNode }) =>
    createElement("section", { "data-kav": "true" }, p.children),
  Platform: { OS: "android" },
  Pressable: (p: { accessibilityLabel?: string; onPress?: () => void; children?: ReactNode }) => {
    const label = p.accessibilityLabel ?? "";
    pressables.push({ label, onPress: p.onPress });
    return createElement("button", { "aria-label": label }, p.children);
  },
  ScrollView: (p: { children?: ReactNode }) =>
    createElement("main", { "data-scroll": "true" }, p.children),
  StyleSheet: { create: <T>(x: T) => x, hairlineWidth: 1 },
  Text: (p: { children?: ReactNode }) => createElement("span", null, p.children),
  TextInput: (p: { value?: string; accessibilityLabel?: string }) =>
    createElement("input", { value: p.value ?? "", "aria-label": p.accessibilityLabel }),
  View: (p: { style?: unknown; children?: ReactNode }) => {
    const styles = Array.isArray(p.style) ? p.style : [p.style];
    let paddingBottom: number | undefined;
    for (const st of styles) {
      if (st && typeof st === "object" && "paddingBottom" in st) {
        const pb = (st as { paddingBottom?: unknown }).paddingBottom;
        if (typeof pb === "number") paddingBottom = pb;
      }
    }
    return createElement(
      "div",
      paddingBottom !== undefined ? { "data-padding-bottom": String(paddingBottom) } : null,
      p.children,
    );
  },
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
      devanagariLineHeight: (n: number) => Math.round(n * 1.55 * 100) / 100,
    },
  }),
}));

vi.mock("../src/snapshot/SnapshotContext.js", () => ({
  useSnapshot: () => ({
    version: 5,
    entries: snapshotEntriesRef.current,
    index: { entries: snapshotEntriesRef.current, byId: new Map(), search: () => [] },
    checkForUpdates: vi.fn(async () => ({ status: "up_to_date" as const })),
    checkForUpdatesIfDue: vi.fn(async () => ({ status: "up_to_date" as const })),
  }),
}));

import { ReviewScreen } from "../src/components/ReviewScreen.js";

const SAMPLE_ENTRY: Entry = {
  schema_version: 1,
  entry_id: "water",
  headword: "water",
  headword_norm: "water",
  tier: 1,
  freq_rank: 10,
  is_archived: false,
  published_revision: {
    revision_id: "rev_water_1",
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
      headword: "water",
      senses: [
        {
          sense_id: "s1",
          sense_order: 1,
          pos: "noun",
          english_gloss: "clear liquid",
          formal_hindi: {
            devanagari: "पानी",
            transliteration_simple: "paani",
            gender: "m",
          },
          alt_formal_hindi: [],
          also_heard: [],
          example: {
            hindi_devanagari: "एक गिलास पानी दीजिए।",
            hindi_transliteration_simple: "ek gilaas paani diijiye.",
            english: "Please give a glass of water.",
          },
          usage_note: "",
        },
      ],
    },
  },
  revision_history: [],
};

function renderReview(props: Parameters<typeof ReviewScreen>[0]): string {
  cursor = 0;
  pressables.length = 0;
  return renderToStaticMarkup(createElement(ReviewScreen, props));
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("ReviewScreen sticky action footer", () => {
  beforeEach(() => {
    resetHooks();
    snapshotEntriesRef.current = [SAMPLE_ENTRY];
    insetsRef.current = { top: 0, right: 0, bottom: 0, left: 0 };
  });

  it("renders Save and accept outside ScrollView inside KeyboardAvoidingView while editing", async () => {
    const fetchFn = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            items: [
              {
                issue_number: 5,
                created_at: "2026-12-15T00:00:00Z",
                feedback: {
                  v: 1,
                  feedback_id: "feedback:fb-1",
                  entry_id: "water",
                  sense_id: "s1",
                  headword: "water",
                  reason: "other",
                  fix: "Add usage note.",
                  snapshot: 5,
                  has_email: false,
                  name: null,
                },
              },
            ],
          }),
          { status: 200 },
        ),
    );

    const props = {
      initialSession: {
        device_token: "tok_secret",
        device_id: "dev_1",
        handle: "asha",
        display_name: "Asha",
        role: "reviewer" as const,
      },
      relayOpts: { relayUrl: "https://relay.test", fetchFn },
    };

    renderReview(props);
    await flush();
    renderReview(props);

    pressables.find((p) => p.label === "Edit and accept")?.onPress?.();
    const html = renderReview(props);

    const kavStart = html.indexOf('<section data-kav="true">');
    const kavEnd = html.lastIndexOf("</section>");
    const scrollStart = html.indexOf('<main data-scroll="true">');
    const scrollEnd = html.indexOf("</main>");
    const usageIdx = html.indexOf('aria-label="Usage note"');
    const saveIdx = html.indexOf('aria-label="Save and accept"');

    expect(kavStart).toBeGreaterThan(-1);
    expect(scrollStart).toBeGreaterThan(kavStart);
    expect(usageIdx).toBeGreaterThan(scrollStart);
    expect(usageIdx).toBeLessThan(scrollEnd);
    expect(saveIdx).toBeGreaterThan(scrollEnd);
    expect(saveIdx).toBeLessThan(kavEnd);

    insetsRef.current = { top: 0, right: 0, bottom: 34, left: 0 };
    const insetHtml = renderReview(props);
    expect(insetHtml).toContain('data-padding-bottom="34"');
  });
});

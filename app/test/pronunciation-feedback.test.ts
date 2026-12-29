import { describe, expect, it, vi } from "vitest";

vi.mock("react-native", () => ({
  Platform: { OS: "android" },
}));
vi.mock("@react-native-async-storage/async-storage", () => ({
  default: { getItem: async () => null, setItem: async () => {}, removeItem: async () => {} },
}));

import { buildFeedbackPayload, validateFeedbackDraft } from "../src/feedback/feedbackApi.js";
import { mapFeedbackToPatch } from "../src/review/patchMapper.js";
import { fetchReviewQueue } from "../src/review/reviewApi.js";
import { loadBundledSnapshot } from "../src/snapshot/loader.js";

describe("pronunciation feedback reason in app", () => {
  it("validates and builds pronunciation feedback payloads", () => {
    const draft = {
      entry_id: "water",
      headword: "water",
      sense_id: "s1",
      reason: "pronunciation" as const,
      fix: "Sounds clipped at the end",
      snapshot: 1,
      client_ref: "00000000-0000-4000-8000-000000000001",
    };
    expect(validateFeedbackDraft(draft)).toEqual([]);
    const payload = buildFeedbackPayload(draft);
    expect(payload.reason).toBe("pronunciation");
    expect(payload.entry_id).toBe("water");
    expect(payload.sense_id).toBe("s1");
  });

  it("parses pronunciation items in fetchReviewQueue and maps them for manual review", async () => {
    const res = await fetchReviewQueue("tok", {
      relayUrl: "https://relay.example",
      fetchFn: async () =>
        new Response(
          JSON.stringify({
            items: [
              {
                issue_number: 42,
                created_at: "2026-12-29T00:00:00Z",
                feedback: {
                  v: 1,
                  feedback_id: "fb-1",
                  entry_id: "water",
                  headword: "water",
                  sense_id: "s1",
                  reason: "pronunciation",
                  fix: "Schwa sounded off",
                  name: null,
                  has_email: false,
                },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.items).toHaveLength(1);
    expect(res.items[0]?.feedback.reason).toBe("pronunciation");

    const { entries } = loadBundledSnapshot();
    const water = entries.find((e) => e.entry_id === "water") ?? entries[0]!;
    const mapped = mapFeedbackToPatch(
      {
        ...res.items[0]!.feedback,
        entry_id: water.entry_id,
        headword: water.headword,
        sense_id: water.published_revision.payload.senses[0]!.sense_id,
      },
      water,
    );
    expect(mapped.mode).toBe("edit_required");
    if (mapped.mode === "edit_required") {
      expect(mapped.kind).toBe("pronunciation");
    }
  });
});

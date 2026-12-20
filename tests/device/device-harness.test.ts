import type { AddressInfo } from "node:net";
import { describe, expect, it } from "vitest";
import {
  assertKeyboardBounds,
  parseUiNodes,
  parseWindowInsets,
  parseWmSize,
} from "./check-keyboard-bounds.mjs";
import { createMockRelayServer } from "./mock-relay.mjs";

describe("check-keyboard-bounds", () => {
  it("parses wm size preferring Override size", () => {
    expect(parseWmSize("Physical size: 1080x2400\n")).toEqual({ width: 1080, height: 2400 });
    expect(parseWmSize("Physical size: 1080x2400\nOverride size: 720x1600\n")).toEqual({
      width: 720,
      height: 1600,
    });
  });

  it("parses Android 14 InsetsSource IME and status bar bounds", () => {
    const dump = `
      InsetsSource: {a1 mType=statusBars mFrame=[0,0][1080,72] mVisible=true mFlags=[]}
      InsetsSource: {b2 mType=ime mFrame=[0,1360][1080,2400] mVisible=true mFlags=[]}
    `;
    expect(parseWindowInsets(dump)).toEqual({
      ime: { visible: true, top: 1360, bottom: 2400 },
      statusBottom: 72,
    });
  });

  it("parses Android 14 InsetsSource#dump id/type/frame lines from dumpsys window displays", () => {
    // Format from AOSP InsetsSource#dump (API 34): "InsetsSource id=<hex> type=<Type> frame=... visible=...".
    const dump = `
      InsetsSource id=3a5b0001 type=statusBars frame=[0,0][1080,128] visible=true flags=
      InsetsSource id=3a5b0005 type=mandatorySystemGestures frame=[0,0][1080,162] visible=true flags=
      InsetsSource id=3 type=ime frame=[0,1515][1080,2400] visibleFrame=[0,1515][1080,2400] visible=true flags=
    `;
    expect(parseWindowInsets(dump)).toEqual({
      ime: { visible: true, top: 1515, bottom: 2400 },
      statusBottom: 128,
    });
  });

  it("passes when input and required CTA are above imeTop and below statusBottom", () => {
    const xml = `<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>
      <hierarchy rotation="0">
        <node class="android.widget.EditText" content-desc="Invite code" text="" focused="true" bounds="[48,900][1032,1020]" />
        <node class="android.view.ViewGroup" content-desc="Sign in" text="Sign in" focused="false" bounds="[48,1100][1032,1220]" />
      </hierarchy>`;
    const nodes = parseUiNodes(xml);
    const res = assertKeyboardBounds({
      screenHeight: 2400,
      ime: { visible: true, top: 1360, bottom: 2400 },
      statusBottom: 72,
      nodes,
      inputLabel: "Invite code",
      ctaLabel: "Sign in",
      requireCta: true,
    });
    expect(res.imeTop).toBe(1360);
    expect(res.ctaBounds).toEqual({ left: 48, top: 1100, right: 1032, bottom: 1220 });
  });

  it("prefers visible non-empty IME entry over later hidden or empty entries", () => {
    const dump = `
      InsetsSource: {a1 mType=statusBars mFrame=[0,0][1080,72] mVisible=true mFlags=[]}
      InsetsSource: {b2 mType=ime mFrame=[0,1360][1080,2400] mVisible=true mFlags=[]}
      InsetsSource: {c3 mType=ime mFrame=[0,0][0,0] mVisible=false mFlags=[]}
    `;
    expect(parseWindowInsets(dump)).toEqual({
      ime: { visible: true, top: 1360, bottom: 2400 },
      statusBottom: 72,
    });
  });

  it("rejects zero-height IME frame as not visible", () => {
    const nodes = parseUiNodes(
      `<hierarchy><node class="android.widget.EditText" content-desc="Name" focused="true" bounds="[48,400][1032,520]" /></hierarchy>`,
    );
    expect(() =>
      assertKeyboardBounds({
        screenHeight: 2400,
        ime: { visible: true, top: 0, bottom: 0 },
        statusBottom: 72,
        nodes,
        inputLabel: "Name",
      }),
    ).toThrow(/not visible/i);
  });

  it("fails when soft keyboard is not visible", () => {
    const nodes = parseUiNodes(
      `<hierarchy><node class="android.widget.EditText" content-desc="Name" focused="true" bounds="[48,400][1032,520]" /></hierarchy>`,
    );
    expect(() =>
      assertKeyboardBounds({
        screenHeight: 2400,
        ime: { visible: false, top: 2400, bottom: 2400 },
        statusBottom: 72,
        nodes,
        inputLabel: "Name",
      }),
    ).toThrow(/not visible/i);
  });

  it("fails when primary CTA is covered by the soft keyboard", () => {
    const xml = `<hierarchy>
      <node class="android.widget.EditText" content-desc="Invite code" focused="true" bounds="[48,1150][1032,1270]" />
      <node class="android.view.ViewGroup" content-desc="Sign in" text="Sign in" focused="false" bounds="[48,1400][1032,1520]" />
    </hierarchy>`;
    const nodes = parseUiNodes(xml);
    expect(() =>
      assertKeyboardBounds({
        screenHeight: 2400,
        ime: { visible: true, top: 1360, bottom: 2400 },
        statusBottom: 72,
        nodes,
        inputLabel: "Invite code",
        ctaLabel: "Sign in",
        requireCta: true,
      }),
    ).toThrow(/covered by IME/i);
  });
});

describe("mock-relay", () => {
  it("serves deterministic auth, review, and feedback responses", async () => {
    const server = createMockRelayServer();
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const { port } = server.address() as AddressInfo;
    const base = `http://127.0.0.1:${port}`;
    try {
      const health = await fetch(`${base}/health`);
      expect(health.status).toBe(200);

      const redeem = await fetch(`${base}/v1/auth/redeem`, { method: "POST", body: "{}" });
      expect(redeem.status).toBe(200);
      expect(await redeem.json()).toMatchObject({ handle: "asha", role: "reviewer" });

      const fb = await fetch(`${base}/v1/feedback`, { method: "POST", body: "{}" });
      expect(fb.status).toBe(202);
      expect(await fb.json()).toMatchObject({ id: "feedback:mock-1" });

      const queue = await fetch(`${base}/v1/review/queue`);
      expect(queue.status).toBe(200);
      expect((await queue.json()).items).toHaveLength(2);

      const logout = await fetch(`${base}/v1/auth/logout`, { method: "POST" });
      expect(logout.status).toBe(200);
      expect(await logout.json()).toEqual({ ok: true });
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});

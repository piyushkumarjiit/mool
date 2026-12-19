import { describe, expect, it } from "vitest";
import { parseUiNodes } from "./check-keyboard-bounds.mjs";
import { findSystemDialogDismissTarget } from "./run-flows.mjs";

describe("run-flows system dialog dismissal", () => {
  it("finds the Close app button on a Pixel Launcher ANR dialog", () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<hierarchy rotation="0">
  <node text="Pixel Launcher isn't responding" resource-id="android:id/alertTitle" class="android.widget.TextView" bounds="[100,900][980,980]" />
  <node text="Close app" resource-id="android:id/aerr_close" class="android.widget.Button" bounds="[120,1020][960,1140]" />
  <node text="Wait" resource-id="android:id/aerr_wait" class="android.widget.Button" bounds="[120,1150][960,1270]" />
</hierarchy>`;
    const target = findSystemDialogDismissTarget(parseUiNodes(xml));
    expect(target).toEqual({
      x: 540,
      y: 1080,
      reason: "android:id/aerr_close",
    });
  });

  it("returns null when no system error dialog is present", () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<hierarchy rotation="0">
  <node text="Word of the day" resource-id="" class="android.widget.TextView" bounds="[40,200][500,260]" />
  <node text="Search English or Hindi" resource-id="" class="android.widget.EditText" bounds="[40,300][1040,420]" />
</hierarchy>`;
    expect(findSystemDialogDismissTarget(parseUiNodes(xml))).toBeNull();
  });
});

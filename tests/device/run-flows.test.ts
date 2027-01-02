import { describe, expect, it, vi } from "vitest";
import { parseUiNodes } from "./check-keyboard-bounds.mjs";
import {
  APP_ID,
  captureFailureDiagnostics,
  findSystemDialogDismissTarget,
  relaunchCleanApp,
  runFlowWithRetry,
} from "./run-flows.mjs";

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

describe("runFlowWithRetry", () => {
  const spec = {
    file: "settings.yaml",
    flow: "settings",
    step: "name",
    input: "Name",
  };

  it("runs once and cleans debug output when the first attempt passes", () => {
    const calls: Array<{ cmd: string; args: string[] }> = [];
    const logs: string[] = [];
    const rm = vi.fn();
    const relaunch = vi.fn();
    const captureDiagnostics = vi.fn();

    const result = runFlowWithRetry(spec, {
      artifactsDir: "/tmp/artifacts",
      flowsDir: "/tmp/flows",
      checker: "/tmp/check.mjs",
      exec: (cmd: string, args: string[]) => {
        calls.push({ cmd, args });
        return "";
      },
      mkdir: vi.fn(),
      rm,
      log: (msg: string) => logs.push(msg),
      dismiss: vi.fn(),
      relaunch,
      captureDiagnostics,
    });

    expect(result).toEqual({ attempts: 1 });
    expect(relaunch).not.toHaveBeenCalled();
    expect(captureDiagnostics).not.toHaveBeenCalled();
    expect(rm).toHaveBeenCalledTimes(1);
    expect(calls[0]).toEqual({
      cmd: "maestro",
      args: [
        "test",
        "--debug-output",
        "/tmp/artifacts/maestro-debug/settings-attempt-1",
        "--flatten-debug-output",
        "/tmp/flows/settings.yaml",
      ],
    });
    expect(calls[1]?.cmd).toBe(process.execPath);
    expect(calls[1]?.args).toEqual([
      "/tmp/check.mjs",
      "--flow",
      "settings",
      "--step",
      "name",
      "--input",
      "Name",
    ]);
    expect(logs[0]).toContain("attempt 1/3");
  });

  it("captures diagnostics, force-stops app, and retries on transient Maestro failure", () => {
    let maestroCalls = 0;
    const logs: string[] = [];
    const rm = vi.fn();
    const relaunch = vi.fn();
    const captureDiagnostics = vi.fn();

    const result = runFlowWithRetry(spec, {
      maxAttempts: 3,
      artifactsDir: "/tmp/artifacts",
      flowsDir: "/tmp/flows",
      checker: "/tmp/check.mjs",
      exec: (cmd: string) => {
        if (cmd === "maestro") {
          maestroCalls += 1;
          if (maestroCalls === 1) {
            throw new Error("scrollUntilVisible timed out");
          }
        }
        return "";
      },
      mkdir: vi.fn(),
      rm,
      log: (msg: string) => logs.push(msg),
      dismiss: vi.fn(),
      relaunch,
      captureDiagnostics,
    });

    expect(result).toEqual({ attempts: 2 });
    expect(captureDiagnostics).toHaveBeenCalledTimes(1);
    expect(captureDiagnostics).toHaveBeenCalledWith("settings", 1, expect.any(Object));
    expect(relaunch).toHaveBeenCalledTimes(1);
    // Attempt 1 debug dir is preserved; attempt 2 debug dir is cleaned up on pass.
    expect(rm).toHaveBeenCalledTimes(1);
    expect(rm).toHaveBeenCalledWith("/tmp/artifacts/maestro-debug/settings-attempt-2", {
      recursive: true,
      force: true,
    });
    expect(logs.some((l) => l.includes("failed on attempt 1/3"))).toBe(true);
    expect(logs.some((l) => l.includes("Retrying Maestro flow: settings.yaml (attempt 2/3)"))).toBe(
      true,
    );
  });

  it("fails after exhausting all retry attempts", () => {
    const captureDiagnostics = vi.fn();
    const relaunch = vi.fn();
    const logs: string[] = [];

    expect(() =>
      runFlowWithRetry(
        { file: "all-words.yaml", flow: "all-words" },
        {
          maxAttempts: 3,
          artifactsDir: "/tmp/artifacts",
          flowsDir: "/tmp/flows",
          exec: () => {
            throw new Error("persistent failure");
          },
          mkdir: vi.fn(),
          rm: vi.fn(),
          log: (msg: string) => logs.push(msg),
          dismiss: vi.fn(),
          relaunch,
          captureDiagnostics,
        },
      ),
    ).toThrow("persistent failure");

    expect(captureDiagnostics).toHaveBeenCalledTimes(3);
    expect(relaunch).toHaveBeenCalledTimes(2);
    expect(logs.some((l) => l.includes("failed after 3 attempts"))).toBe(true);
  });

  it("does not retry when check-keyboard-bounds fails, but still captures diagnostics", () => {
    const captureDiagnostics = vi.fn();
    const relaunch = vi.fn();

    expect(() =>
      runFlowWithRetry(spec, {
        maxAttempts: 3,
        artifactsDir: "/tmp/artifacts",
        flowsDir: "/tmp/flows",
        checker: "/tmp/check.mjs",
        exec: (cmd: string) => {
          if (cmd === process.execPath) {
            throw new Error("CTA covered by IME");
          }
          return "";
        },
        mkdir: vi.fn(),
        rm: vi.fn(),
        log: vi.fn(),
        dismiss: vi.fn(),
        relaunch,
        captureDiagnostics,
      }),
    ).toThrow("CTA covered by IME");

    expect(captureDiagnostics).toHaveBeenCalledTimes(1);
    expect(relaunch).not.toHaveBeenCalled();
  });
});

describe("relaunchCleanApp and captureFailureDiagnostics", () => {
  it("force-stops the app and dismisses system dialogs on relaunch", () => {
    const adbCalls: string[][] = [];
    const dismiss = vi.fn();

    relaunchCleanApp({
      exec: (_cmd: string, args: string[]) => {
        adbCalls.push(args);
        return "";
      },
      dismiss,
    });

    expect(adbCalls).toContainEqual(["shell", "am", "force-stop", APP_ID]);
    expect(dismiss).toHaveBeenCalledTimes(1);
  });

  it("writes screenshot, UI hierarchy, and logcat on failure", () => {
    const written = new Map<string, unknown>();
    captureFailureDiagnostics("review-edit", 2, {
      artifactsDir: "/tmp/artifacts",
      mkdir: vi.fn(),
      writeFile: (path: string, data: unknown) => {
        written.set(path, data);
      },
      exec: (_cmd: string, args: string[]) => {
        if (args[1] === "screencap") return Buffer.from([0x89, 0x50, 0x4e, 0x47]);
        if (args[1] === "uiautomator")
          return 'UI hierchary dumped\n<?xml version="1.0"?><hierarchy />';
        if (args[0] === "logcat") return "01-01 00:00:00.000 I/Test: line";
        return "";
      },
    });

    expect(written.get("/tmp/artifacts/failure-review-edit-attempt-2.png")).toBeInstanceOf(Buffer);
    expect(written.get("/tmp/artifacts/failure-screencap.png")).toBeInstanceOf(Buffer);
    expect(written.get("/tmp/artifacts/failure-review-edit-attempt-2-hierarchy.xml")).toBe(
      '<?xml version="1.0"?><hierarchy />',
    );
    expect(written.get("/tmp/artifacts/failure-review-edit-attempt-2-logcat.txt")).toBe(
      "01-01 00:00:00.000 I/Test: line",
    );
  });
});

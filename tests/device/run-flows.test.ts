import { describe, expect, it, vi } from "vitest";
import { parseUiNodes } from "./check-keyboard-bounds.mjs";
import {
  APP_ID,
  captureFailureDiagnostics,
  ensureImeVisible,
  findInputTapTarget,
  findSystemDialogDismissTarget,
  isImeShown,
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
      ensureIme: vi.fn(() => ({ attempts: 1, target: { x: 500, y: 360 } })),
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
      ensureIme: vi.fn(() => ({ attempts: 1, target: { x: 500, y: 360 } })),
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
        ensureIme: vi.fn(() => ({ attempts: 1, target: { x: 500, y: 360 } })),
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

describe("ensureImeVisible before check-keyboard-bounds", () => {
  const hindiNoteHierarchy = `UI hierchary dumped to: /dev/tty
<?xml version="1.0" encoding="UTF-8"?>
<hierarchy rotation="0">
  <node text="" content-desc="Hindi / note" class="android.widget.EditText" focused="false" bounds="[48,900][1032,1020]" />
  <node text="Send feedback" content-desc="Send feedback" class="android.view.ViewGroup" focused="false" bounds="[48,1100][1032,1220]" />
</hierarchy>`;

  it("parses mInputShown from dumpsys input_method", () => {
    expect(isImeShown("mShowRequested=true mInputShown=true")).toBe(true);
    expect(isImeShown("mShowRequested=false mInputShown=false")).toBe(false);
    expect(isImeShown("")).toBe(false);
    expect(isImeShown(null)).toBe(false);
  });

  it("finds center coordinates of the target input node", () => {
    const nodes = parseUiNodes(hindiNoteHierarchy);
    expect(findInputTapTarget(nodes, "Hindi / note")).toEqual({ x: 540, y: 960 });
    expect(findInputTapTarget(nodes, "Missing")).toBeNull();
  });

  it("taps the target input and polls until mInputShown=true", () => {
    const adbCalls: string[][] = [];
    let dumpsysPolls = 0;
    let time = 0;

    const res = ensureImeVisible(
      { flow: "feedback-sheet", step: "hindi-note", input: "Hindi / note" },
      {
        maxAttempts: 3,
        pollTimeoutMs: 1000,
        pollIntervalMs: 250,
        now: () => time,
        sleep: (ms: number) => {
          time += ms;
        },
        log: vi.fn(),
        exec: (_cmd: string, args: string[]) => {
          adbCalls.push(args);
          if (args[1] === "uiautomator") return hindiNoteHierarchy;
          if (args[1] === "dumpsys" && args[2] === "input_method") {
            dumpsysPolls += 1;
            return dumpsysPolls >= 2 ? "mInputShown=true" : "mInputShown=false";
          }
          return "";
        },
      },
    );

    expect(res).toEqual({ attempts: 1, target: { x: 540, y: 960 } });
    expect(adbCalls).toContainEqual(["shell", "input", "tap", "540", "960"]);
    expect(dumpsysPolls).toBe(2);
  });

  it("retries the focus tap a bounded number of times until IME becomes visible", () => {
    let tapCount = 0;
    let time = 0;
    const logs: string[] = [];

    const res = ensureImeVisible(
      { flow: "word-and-search-feedback", step: "hindi-note", input: "Hindi / note" },
      {
        maxAttempts: 3,
        pollTimeoutMs: 500,
        pollIntervalMs: 250,
        now: () => time,
        sleep: (ms: number) => {
          time += ms;
        },
        log: (msg: string) => logs.push(msg),
        exec: (_cmd: string, args: string[]) => {
          if (args[1] === "uiautomator") return hindiNoteHierarchy;
          if (args[1] === "input" && args[2] === "tap") {
            tapCount += 1;
            return "";
          }
          if (args[1] === "dumpsys" && args[2] === "input_method") {
            return tapCount >= 2 ? "mInputShown=true" : "mInputShown=false";
          }
          return "";
        },
      },
    );

    expect(res.attempts).toBe(2);
    expect(tapCount).toBe(2);
    expect(logs.some((l) => l.includes("retrying focus tap"))).toBe(true);
  });

  it("fails with a clear message if IME never becomes visible after bounded retries", () => {
    let tapCount = 0;
    let time = 0;

    expect(() =>
      ensureImeVisible(
        { flow: "feedback-sheet", step: "hindi-note", input: "Hindi / note" },
        {
          maxAttempts: 2,
          pollTimeoutMs: 500,
          pollIntervalMs: 250,
          now: () => time,
          sleep: (ms: number) => {
            time += ms;
          },
          log: vi.fn(),
          exec: (_cmd: string, args: string[]) => {
            if (args[1] === "uiautomator") return hindiNoteHierarchy;
            if (args[1] === "input" && args[2] === "tap") {
              tapCount += 1;
              return "";
            }
            if (args[1] === "dumpsys" && args[2] === "input_method") {
              return "mInputShown=false";
            }
            return "";
          },
        },
      ),
    ).toThrow(
      /did not become visible.*feedback-sheet\/hindi-note.*2 focus tap\(s\).*"Hindi \/ note"/,
    );

    expect(tapCount).toBe(2);
  });

  it("fails with a clear message if target input cannot be found", () => {
    let time = 0;
    expect(() =>
      ensureImeVisible(
        { flow: "feedback-sheet", step: "hindi-note", input: "Hindi / note" },
        {
          maxAttempts: 2,
          pollIntervalMs: 100,
          now: () => time,
          sleep: (ms: number) => {
            time += ms;
          },
          log: vi.fn(),
          exec: (_cmd: string, args: string[]) => {
            if (args[1] === "uiautomator") return '<?xml version="1.0"?><hierarchy />';
            return "";
          },
        },
      ),
    ).toThrow(/Could not find input "Hindi \/ note" for feedback-sheet\/hindi-note/);
  });

  it("runs ensureIme before check-keyboard-bounds and captures diagnostics if ensureIme fails", () => {
    const order: string[] = [];
    const captureDiagnostics = vi.fn();

    runFlowWithRetry(
      {
        file: "feedback-sheet.yaml",
        flow: "feedback-sheet",
        step: "hindi-note",
        input: "Hindi / note",
      },
      {
        artifactsDir: "/tmp/artifacts",
        flowsDir: "/tmp/flows",
        checker: "/tmp/check.mjs",
        exec: (cmd: string) => {
          order.push(cmd);
          return "";
        },
        mkdir: vi.fn(),
        rm: vi.fn(),
        log: vi.fn(),
        dismiss: vi.fn(),
        relaunch: vi.fn(),
        ensureIme: () => {
          order.push("ensureIme");
          return { attempts: 1, target: { x: 540, y: 960 } };
        },
        captureDiagnostics,
      },
    );

    expect(order).toEqual(["maestro", "ensureIme", process.execPath]);
    expect(captureDiagnostics).not.toHaveBeenCalled();

    const failDiagnostics = vi.fn();
    expect(() =>
      runFlowWithRetry(
        {
          file: "feedback-sheet.yaml",
          flow: "feedback-sheet",
          step: "hindi-note",
          input: "Hindi / note",
        },
        {
          artifactsDir: "/tmp/artifacts",
          flowsDir: "/tmp/flows",
          checker: "/tmp/check.mjs",
          exec: () => "",
          mkdir: vi.fn(),
          rm: vi.fn(),
          log: vi.fn(),
          dismiss: vi.fn(),
          relaunch: vi.fn(),
          ensureIme: () => {
            throw new Error("[ensure-ime] Soft keyboard (IME) did not become visible");
          },
          captureDiagnostics: failDiagnostics,
        },
      ),
    ).toThrow(/did not become visible/);

    expect(failDiagnostics).toHaveBeenCalledTimes(1);
  });
});

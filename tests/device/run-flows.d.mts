import type { UiNode } from "./check-keyboard-bounds.mjs";

export const APP_ID: string;
export const MAX_FLOW_ATTEMPTS: number;

export function findSystemDialogDismissTarget(
  nodes: UiNode[],
): { x: number; y: number; reason: string } | null;

export type ExecFn = (cmd: string, args: string[], options?: unknown) => unknown;

export function captureFailureDiagnostics(
  flowName: string,
  attempt: number,
  options?: {
    artifactsDir?: string;
    exec?: ExecFn;
    mkdir?: (path: string, opts?: unknown) => unknown;
    writeFile?: (path: string, data: string | Buffer) => unknown;
  },
): void;

export function relaunchCleanApp(options?: {
  exec?: ExecFn;
  dismiss?: (exec?: ExecFn) => void;
}): void;

export function runFlowWithRetry(
  spec: {
    file: string;
    flow: string;
    step?: string;
    input?: string;
    cta?: string;
    requireCta?: boolean;
  },
  options?: {
    maxAttempts?: number;
    artifactsDir?: string;
    flowsDir?: string;
    checker?: string;
    exec?: ExecFn;
    mkdir?: (path: string, opts?: unknown) => unknown;
    rm?: (path: string, opts?: unknown) => unknown;
    log?: (msg: string) => void;
    dismiss?: (exec?: ExecFn) => void;
    relaunch?: (opts?: { exec?: ExecFn; dismiss?: (exec?: ExecFn) => void }) => void;
    captureDiagnostics?: (
      flowName: string,
      attempt: number,
      opts?: { artifactsDir?: string; exec?: ExecFn; mkdir?: unknown },
    ) => void;
  },
): { attempts: number };

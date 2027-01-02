import type { UiNode } from "./check-keyboard-bounds.mjs";

export const APP_ID: string;
export const MAX_FLOW_ATTEMPTS: number;
export const MAX_IME_TAP_ATTEMPTS: number;
export const IME_POLL_TIMEOUT_MS: number;
export const IME_POLL_INTERVAL_MS: number;

export function isImeShown(dumpsysInputMethodOutput: string | null | undefined): boolean;

export function findInputTapTarget(
  nodes: UiNode[],
  inputLabel?: string,
): { x: number; y: number } | null;

export function ensureImeVisible(
  spec: { flow: string; step?: string; input: string },
  options?: {
    maxAttempts?: number;
    pollTimeoutMs?: number;
    pollIntervalMs?: number;
    exec?: ExecFn;
    now?: () => number;
    sleep?: (ms: number) => void;
    log?: (msg: string) => void;
  },
): { attempts: number; target: { x: number; y: number } };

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
    ensureIme?: (
      spec: { flow: string; step?: string; input: string },
      opts?: { exec?: ExecFn; log?: (msg: string) => void },
    ) => { attempts: number; target: { x: number; y: number } };
    captureDiagnostics?: (
      flowName: string,
      attempt: number,
      opts?: { artifactsDir?: string; exec?: ExecFn; mkdir?: unknown },
    ) => void;
  },
): { attempts: number };

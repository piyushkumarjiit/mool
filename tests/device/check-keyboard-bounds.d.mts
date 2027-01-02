export interface Bounds {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface UiNode {
  text: string;
  contentDesc: string;
  resourceId: string;
  className: string;
  focused: boolean;
  bounds: Bounds;
}

export interface ImeInfo {
  visible: boolean;
  top: number;
  bottom: number;
}

export function parseWmSize(output: string): { width: number; height: number };
export function parseWindowInsets(dumpsysOutput: string): {
  ime: ImeInfo | null;
  statusBottom: number;
};
export function parseUiNodes(xml: string): UiNode[];
export function findInputNode(nodes: UiNode[], inputLabel?: string): UiNode | null;
export function assertKeyboardBounds(opts: {
  screenHeight: number;
  ime: ImeInfo | null;
  statusBottom: number;
  nodes: UiNode[];
  inputLabel?: string;
  ctaLabel?: string;
  requireCta?: boolean;
}): {
  imeTop: number;
  statusBottom: number;
  screenHeight: number;
  inputBounds: Bounds;
  ctaBounds: Bounds | null;
};
export function waitForKeyboardBounds<R, T>(opts: {
  read: () => R;
  check: (reading: R) => T;
  now: () => number;
  sleep: (ms: number) => void;
  timeoutMs?: number;
  intervalMs?: number;
}): { ok: boolean; reading: R; result?: T; error?: unknown };

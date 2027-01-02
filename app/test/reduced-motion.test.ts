import { beforeEach, describe, expect, it, vi } from "vitest";

type ChangeListener = (enabled: boolean) => void;

const hookState = vi.hoisted(() => ({
  state: undefined as boolean | undefined,
  effects: [] as Array<() => void | (() => void)>,
  cleanups: [] as Array<() => void>,
  isReduceMotionEnabled: undefined as (() => Promise<boolean>) | undefined,
  addEventListener: undefined as
    ((event: string, listener: ChangeListener) => { remove: () => void }) | undefined,
  listeners: new Set<ChangeListener>(),
  removeMock: vi.fn(),
}));

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  return {
    ...actual,
    useState: (initial: boolean) => {
      if (hookState.state === undefined) hookState.state = initial;
      const setState = (next: boolean) => {
        hookState.state = next;
      };
      return [hookState.state, setState] as const;
    },
    useEffect: (effect: () => void | (() => void)) => {
      hookState.effects.push(effect);
    },
  };
});

vi.mock("react-native", () => ({
  AccessibilityInfo: {
    get isReduceMotionEnabled() {
      return hookState.isReduceMotionEnabled;
    },
    get addEventListener() {
      return hookState.addEventListener;
    },
  },
}));

import { useReducedMotion } from "../src/hooks/useReducedMotion.js";

function flushEffects() {
  while (hookState.effects.length > 0) {
    const cleanup = hookState.effects.shift()?.();
    if (typeof cleanup === "function") hookState.cleanups.push(cleanup);
  }
}

function runCleanups() {
  while (hookState.cleanups.length > 0) {
    hookState.cleanups.pop()?.();
  }
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("useReducedMotion (G14)", () => {
  beforeEach(() => {
    runCleanups();
    hookState.state = undefined;
    hookState.effects = [];
    hookState.cleanups = [];
    hookState.listeners.clear();
    hookState.removeMock = vi.fn();
    hookState.isReduceMotionEnabled = async () => false;
    hookState.addEventListener = (event, listener) => {
      if (event !== "reduceMotionChanged") {
        throw new Error(`Unexpected AccessibilityInfo event: ${event}`);
      }
      hookState.listeners.add(listener);
      return {
        remove: () => {
          hookState.listeners.delete(listener);
          hookState.removeMock();
        },
      };
    };
  });

  it("defaults to false and resolves initial Reduce Motion preference asynchronously", async () => {
    hookState.isReduceMotionEnabled = async () => true;
    expect(useReducedMotion()).toBe(false);
    flushEffects();
    await tick();
    expect(useReducedMotion()).toBe(true);
  });

  it("updates on reduceMotionChanged events and cleans up on unmount", async () => {
    expect(useReducedMotion()).toBe(false);
    flushEffects();
    await tick();

    for (const listener of hookState.listeners) listener(true);
    expect(useReducedMotion()).toBe(true);

    for (const listener of hookState.listeners) listener(false);
    expect(useReducedMotion()).toBe(false);

    runCleanups();
    expect(hookState.removeMock).toHaveBeenCalledTimes(1);
    expect(hookState.listeners.size).toBe(0);
  });

  it("ignores late resolution after unmount", async () => {
    let resolveQuery: ((v: boolean) => void) | undefined;
    hookState.isReduceMotionEnabled = () =>
      new Promise<boolean>((resolve) => {
        resolveQuery = resolve;
      });
    expect(useReducedMotion()).toBe(false);
    flushEffects();
    runCleanups();
    resolveQuery?.(true);
    await tick();
    expect(useReducedMotion()).toBe(false);
  });

  it("does not let initial query overwrite a newer reduceMotionChanged event", async () => {
    let resolveQuery: ((v: boolean) => void) | undefined;
    hookState.isReduceMotionEnabled = () =>
      new Promise<boolean>((resolve) => {
        resolveQuery = resolve;
      });
    expect(useReducedMotion()).toBe(false);
    flushEffects();

    for (const listener of hookState.listeners) listener(true);
    expect(useReducedMotion()).toBe(true);

    resolveQuery?.(false);
    await tick();
    expect(useReducedMotion()).toBe(true);
  });

  it("stays false when AccessibilityInfo APIs are missing or reject", async () => {
    hookState.isReduceMotionEnabled = async () => {
      throw new Error("unavailable");
    };
    hookState.addEventListener = undefined;
    expect(useReducedMotion()).toBe(false);
    flushEffects();
    await tick();
    expect(useReducedMotion()).toBe(false);

    hookState.isReduceMotionEnabled = undefined;
    expect(useReducedMotion()).toBe(false);
    flushEffects();
    await tick();
    expect(useReducedMotion()).toBe(false);
  });
});

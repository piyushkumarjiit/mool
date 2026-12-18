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

type KeyboardListener = (event: { endCoordinates: { height: number } }) => void;

const {
  keyboardListeners,
  keyboardDismissMock,
  modalPropsHistory,
  viewStyles,
  scrollViewPropsHistory,
  pressables,
} = vi.hoisted(() => ({
  keyboardListeners: new Map<
    string,
    Set<(event: { endCoordinates: { height: number } }) => void>
  >(),
  keyboardDismissMock: vi.fn(),
  modalPropsHistory: [] as Array<{
    visible?: boolean | undefined;
    onRequestClose?: (() => void) | undefined;
  }>,
  viewStyles: [] as Array<unknown>,
  scrollViewPropsHistory: [] as Array<{ keyboardShouldPersistTaps?: string | undefined }>,
  pressables: [] as Array<{
    label: string;
    onPress?: (() => void) | undefined;
  }>,
}));

const emitKeyboard = (eventName: string, height = 320) => {
  const listeners = keyboardListeners.get(eventName);
  if (!listeners) return;
  for (const cb of listeners) {
    cb({ endCoordinates: { height } });
  }
};

vi.mock("react-native", () => {
  const textOf = (node: ReactNode): string => {
    if (node == null || typeof node === "boolean") return "";
    if (typeof node === "string" || typeof node === "number") return String(node);
    if (Array.isArray(node)) return node.map(textOf).join(" ");
    if (typeof node === "object" && "props" in node) {
      return textOf((node as { props?: { children?: ReactNode } }).props?.children);
    }
    return "";
  };
  return {
    Keyboard: {
      addListener: (eventName: string, cb: KeyboardListener) => {
        let set = keyboardListeners.get(eventName);
        if (!set) {
          set = new Set();
          keyboardListeners.set(eventName, set);
        }
        set.add(cb);
        return {
          remove: () => {
            set?.delete(cb);
          },
        };
      },
      dismiss: keyboardDismissMock,
    },
    Modal: (p: { visible?: boolean; onRequestClose?: () => void; children?: ReactNode }) => {
      modalPropsHistory.push({ visible: p.visible, onRequestClose: p.onRequestClose });
      return p.visible ? createElement("div", { "data-modal": "true" }, p.children) : null;
    },
    Platform: { OS: "android" },
    Pressable: (p: {
      accessibilityLabel?: string;
      disabled?: boolean;
      onPress?: () => void;
      children?: ReactNode;
    }) => {
      const text = textOf(p.children).trim();
      pressables.push({
        label: p.accessibilityLabel ?? text,
        onPress: p.onPress,
      });
      return createElement(
        "button",
        { "aria-label": p.accessibilityLabel, disabled: p.disabled },
        p.children,
      );
    },
    ScrollView: (p: { keyboardShouldPersistTaps?: string; children?: ReactNode }) => {
      scrollViewPropsHistory.push({ keyboardShouldPersistTaps: p.keyboardShouldPersistTaps });
      return createElement("div", { "data-scrollview": "true" }, p.children);
    },
    StyleSheet: {
      create: <T extends Record<string, unknown>>(styles: T) => styles,
    },
    Text: (p: { children?: ReactNode }) => createElement("span", null, p.children),
    TextInput: (p: { value?: string; placeholder?: string; accessibilityLabel?: string }) =>
      createElement("input", {
        value: p.value ?? "",
        placeholder: p.placeholder,
        "aria-label": p.accessibilityLabel,
        readOnly: true,
      }),
    View: (p: { style?: unknown; children?: ReactNode }) => {
      viewStyles.push(p.style);
      return createElement("div", null, p.children);
    },
  };
});

vi.mock("../src/theme/PreferencesContext.js", () => ({
  usePreferences: () => ({
    theme: { mode: "light" as const, colors: LIGHT_COLORS },
  }),
}));

vi.mock("../src/review/reviewerAuth.js", () => ({
  adminBootstrap: vi.fn(),
  redeemInviteCode: vi.fn(),
}));

import { ReviewerSignInModal } from "../src/components/ReviewerSignInModal.js";

const flattenPaddingBottom = (styles: Array<unknown>): number[] => {
  const result: number[] = [];
  for (const st of styles) {
    const parts = Array.isArray(st) ? st : [st];
    for (const part of parts) {
      if (part && typeof part === "object" && "paddingBottom" in part) {
        const val = (part as { paddingBottom?: unknown }).paddingBottom;
        if (typeof val === "number") result.push(val);
      }
    }
  }
  return result;
};

const renderModal = (onClose: () => void) => {
  cursor = 0;
  modalPropsHistory.length = 0;
  viewStyles.length = 0;
  scrollViewPropsHistory.length = 0;
  pressables.length = 0;
  return renderToStaticMarkup(
    createElement(ReviewerSignInModal, {
      visible: true,
      onClose,
      onSignedIn: vi.fn(),
    }),
  );
};

describe("ReviewerSignInModal keyboard handling", () => {
  beforeEach(() => {
    resetHooks();
    keyboardListeners.clear();
    keyboardDismissMock.mockClear();
  });

  it("offsets sheet layout when keyboard shows and resets when keyboard hides in invite and admin modes", () => {
    const onClose = vi.fn();
    renderModal(onClose);
    expect(flattenPaddingBottom(viewStyles)).not.toContain(320);
    expect(scrollViewPropsHistory[0]?.keyboardShouldPersistTaps).toBe("handled");

    emitKeyboard("keyboardDidShow", 320);
    renderModal(onClose);
    expect(flattenPaddingBottom(viewStyles)).toContain(320);

    // Switch to Admin setup mode while keyboard is visible; offset remains active.
    pressables.find((p) => p.label === "Admin setup")?.onPress?.();
    const adminHtml = renderModal(onClose);
    expect(adminHtml).toContain("Admin setup");
    expect(flattenPaddingBottom(viewStyles)).toContain(320);

    emitKeyboard("keyboardDidHide", 0);
    renderModal(onClose);
    expect(flattenPaddingBottom(viewStyles)).not.toContain(320);
  });

  it("back press with keyboard visible dismisses keyboard without calling onClose, and closes when keyboard is hidden", () => {
    const onClose = vi.fn();
    renderModal(onClose);

    emitKeyboard("keyboardDidShow", 280);
    renderModal(onClose);

    modalPropsHistory[0]?.onRequestClose?.();
    expect(keyboardDismissMock).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();

    // Close button and scrim still close the sheet even while keyboard is visible.
    pressables.find((p) => p.label === "Close")?.onPress?.();
    expect(onClose).toHaveBeenCalledTimes(1);
    pressables.find((p) => p.label === "Dismiss sign-in")?.onPress?.();
    expect(onClose).toHaveBeenCalledTimes(2);

    // Once keyboard is hidden, back press closes the sheet.
    emitKeyboard("keyboardDidHide", 0);
    renderModal(onClose);
    modalPropsHistory[0]?.onRequestClose?.();
    expect(onClose).toHaveBeenCalledTimes(3);
  });
});

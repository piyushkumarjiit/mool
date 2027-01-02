import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getTheme } from "../src/theme/tokens.js";

interface CapturedIconProps {
  sf?: unknown;
  md?: unknown;
  src?: unknown;
  drawable?: unknown;
}

interface CapturedNativeTabsProps {
  backgroundColor?: unknown;
  tintColor?: unknown;
  indicatorColor?: unknown;
  rippleColor?: unknown;
  children?: ReactNode;
}

const capturedIcons: CapturedIconProps[] = [];
const capturedNativeTabs: CapturedNativeTabsProps[] = [];

vi.mock("../src/theme/PreferencesContext.js", () => ({
  usePreferences: () => ({ theme: getTheme("light") }),
}));

vi.mock("expo-router/native-tabs", () => {
  const TriggerImpl = (p: { children?: ReactNode }) => createElement("div", null, p.children);
  const Trigger = Object.assign(TriggerImpl, {
    Icon: (p: CapturedIconProps) => {
      capturedIcons.push(p);
      return createElement("span", { "data-icon": "true" });
    },
    Label: (p: { children?: ReactNode }) => createElement("span", null, p.children),
  });
  const NativeTabs = Object.assign(
    (p: CapturedNativeTabsProps) => {
      capturedNativeTabs.push(p);
      return createElement("nav", null, p.children);
    },
    { Trigger },
  );
  return { NativeTabs };
});

import TabsLayout from "../src/app/(tabs)/_layout.js";

describe("TabsLayout icons", () => {
  beforeEach(() => {
    capturedIcons.length = 0;
    capturedNativeTabs.length = 0;
  });

  it("avoids md icons (which crash Android without expo-symbols) and provides src assets with sf for iOS", () => {
    renderToStaticMarkup(createElement(TabsLayout));
    expect(capturedIcons).toHaveLength(3);
    for (const icon of capturedIcons) {
      expect(icon.md).toBeUndefined();
      expect(icon.src).toBeDefined();
      expect(icon.sf).toBeDefined();
    }
  });

  it("themes the Android active indicator pill and ripple with primarySoft", () => {
    const light = getTheme("light");
    renderToStaticMarkup(createElement(TabsLayout));
    expect(capturedNativeTabs).toHaveLength(1);
    expect(capturedNativeTabs[0]?.indicatorColor).toBe(light.colors.primarySoft);
    expect(capturedNativeTabs[0]?.rippleColor).toBe(light.colors.primarySoft);
  });
});

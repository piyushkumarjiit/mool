import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

interface CapturedImageProps {
  source?: unknown;
  style?: unknown;
  resizeMode?: string;
  accessible?: boolean;
  accessibilityRole?: string;
  accessibilityLabel?: string;
  accessibilityElementsHidden?: boolean;
  importantForAccessibility?: string;
}

interface CapturedViewProps {
  style?: unknown;
}

const capturedImages: CapturedImageProps[] = [];
const capturedViews: CapturedViewProps[] = [];

vi.mock("react-native", () => ({
  Image: (p: CapturedImageProps) => {
    capturedImages.push(p);
    return createElement("img", {
      alt: p.accessibilityLabel ?? "",
      role: p.accessibilityRole,
    });
  },
  View: (p: CapturedViewProps & { children?: React.ReactNode }) => {
    capturedViews.push(p);
    return createElement("div", null, p.children);
  },
  StyleSheet: { create: <T extends Record<string, unknown>>(s: T) => s },
}));

import { CONTENT_COLUMN_MAX_WIDTH, ContentColumn } from "../src/components/ContentColumn.js";
import { ICON_NAMES, ICON_SOURCES, Icon } from "../src/components/Icon.js";

const ICONS_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "../assets/icons");

function readPngDimensions(filePath: string): { width: number; height: number; colorType: number } {
  const buf = readFileSync(filePath);
  // PNG signature (8 bytes) + IHDR length (4) + "IHDR" (4) + width (4) + height (4) + bitDepth (1) + colorType (1)
  expect(
    buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  ).toBe(true);
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
    colorType: buf[25] ?? -1,
  };
}

function flattenStyle(style: unknown): Record<string, unknown> {
  if (!style) return {};
  if (Array.isArray(style)) {
    return Object.assign({}, ...style.map((entry) => flattenStyle(entry)));
  }
  return typeof style === "object" ? (style as Record<string, unknown>) : {};
}

describe("Icon assets and component (G10)", () => {
  beforeEach(() => {
    capturedImages.length = 0;
    capturedViews.length = 0;
  });

  it("bundles 1x/2x/3x RGBA PNG assets for every icon name", () => {
    expect(ICON_NAMES).toHaveLength(18);
    const expectedAssets = [
      "search",
      "bookmark",
      "bookmark-filled",
      "settings",
      "volume",
      "voice-off",
      "stop",
      "copy",
      "share",
      "back",
      "close",
      "chevron-right",
      "expand-more",
      "history",
      "book",
      "edit",
      "refresh",
      "info",
    ];
    for (const base of expectedAssets) {
      for (const [suffix, size] of [
        ["", 24],
        ["@2x", 48],
        ["@3x", 72],
      ] as const) {
        const filePath = resolve(ICONS_DIR, `${base}${suffix}.png`);
        expect(existsSync(filePath), `missing ${base}${suffix}.png`).toBe(true);
        const info = readPngDimensions(filePath);
        expect(info).toEqual({ width: size, height: size, colorType: 6 });
      }
    }
    expect(ICON_SOURCES.bookmark).not.toBe(ICON_SOURCES["bookmark-outline"]);
  });

  it("renders decorative icons hidden from screen readers by default with size and tintColor", () => {
    renderToStaticMarkup(createElement(Icon, { name: "volume", size: 22, color: "#0b6b4f" }));
    expect(capturedImages).toHaveLength(1);
    const img = capturedImages[0]!;
    expect(img.source).toBe(ICON_SOURCES.volume);
    expect(img.resizeMode).toBe("contain");
    expect(img.accessible).toBe(false);
    expect(img.accessibilityElementsHidden).toBe(true);
    expect(img.importantForAccessibility).toBe("no");
    expect(flattenStyle(img.style)).toEqual({ width: 22, height: 22, tintColor: "#0b6b4f" });
  });

  it("exposes labelled icons as accessible images", () => {
    renderToStaticMarkup(
      createElement(Icon, { name: "info", accessibilityLabel: "About formal Hindi" }),
    );
    expect(capturedImages).toHaveLength(1);
    const img = capturedImages[0]!;
    expect(img.accessible).toBe(true);
    expect(img.accessibilityRole).toBe("image");
    expect(img.accessibilityLabel).toBe("About formal Hindi");
    expect(flattenStyle(img.style)).toEqual({ width: 20, height: 20 });
  });
});

describe("ContentColumn (G20-lite)", () => {
  beforeEach(() => {
    capturedViews.length = 0;
  });

  it("centers a 640dp max-width column and merges caller styles", () => {
    expect(CONTENT_COLUMN_MAX_WIDTH).toBe(640);
    renderToStaticMarkup(
      createElement(
        ContentColumn,
        { style: { flex: 1 } },
        createElement("span", null, "reader content"),
      ),
    );
    expect(capturedViews).toHaveLength(1);
    expect(flattenStyle(capturedViews[0]!.style)).toEqual({
      width: "100%",
      maxWidth: 640,
      alignSelf: "center",
      flex: 1,
    });
  });
});

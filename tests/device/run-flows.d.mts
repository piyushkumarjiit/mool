import type { UiNode } from "./check-keyboard-bounds.mjs";

export function findSystemDialogDismissTarget(
  nodes: UiNode[],
): { x: number; y: number; reason: string } | null;

import { useEffect, useState } from "react";
import { AccessibilityInfo } from "react-native";

/**
 * Subscribe to the OS Reduce Motion accessibility setting.
 * Defaults to false on SSR and when native AccessibilityInfo APIs are unavailable.
 */
export function useReducedMotion(): boolean {
  const [reducedMotion, setReducedMotion] = useState(false);

  useEffect(() => {
    let active = true;
    let receivedEvent = false;

    const subscription =
      typeof AccessibilityInfo?.addEventListener === "function"
        ? AccessibilityInfo.addEventListener("reduceMotionChanged", (enabled) => {
            if (active && typeof enabled === "boolean") {
              receivedEvent = true;
              setReducedMotion(enabled);
            }
          })
        : undefined;

    if (typeof AccessibilityInfo?.isReduceMotionEnabled === "function") {
      Promise.resolve(AccessibilityInfo.isReduceMotionEnabled())
        .then((enabled) => {
          if (active && !receivedEvent && typeof enabled === "boolean") {
            setReducedMotion(enabled);
          }
        })
        .catch(() => {});
    }

    return () => {
      active = false;
      subscription?.remove?.();
    };
  }, []);

  return reducedMotion;
}

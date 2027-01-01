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

    const query = AccessibilityInfo?.isReduceMotionEnabled;
    if (typeof query === "function") {
      Promise.resolve(query())
        .then((enabled) => {
          if (active && typeof enabled === "boolean") {
            setReducedMotion(enabled);
          }
        })
        .catch(() => {});
    }

    const addListener = AccessibilityInfo?.addEventListener;
    const subscription =
      typeof addListener === "function"
        ? addListener("reduceMotionChanged", (enabled) => {
            if (active && typeof enabled === "boolean") {
              setReducedMotion(enabled);
            }
          })
        : undefined;

    return () => {
      active = false;
      subscription?.remove?.();
    };
  }, []);

  return reducedMotion;
}

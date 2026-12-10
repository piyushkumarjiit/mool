import { createContext, useContext, useState, type ReactNode } from "react";
import { loadBundledSnapshot, type BundledSnapshot } from "./loader";

const SnapshotContext = createContext<BundledSnapshot | null>(null);

/** Hydrates the bundled offline snapshot once and shares it with every screen. */
export function SnapshotProvider({ children }: { children: ReactNode }) {
  const [snapshot] = useState(loadBundledSnapshot);
  return <SnapshotContext.Provider value={snapshot}>{children}</SnapshotContext.Provider>;
}

export function useSnapshot(): BundledSnapshot {
  const snapshot = useContext(SnapshotContext);
  if (!snapshot) throw new Error("useSnapshot must be used inside SnapshotProvider");
  return snapshot;
}

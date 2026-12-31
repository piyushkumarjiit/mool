import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { LazySearchIndex } from "@mool/search-core";
import type { KeyValueStorage } from "../store/localStore";
import { loadBundledSnapshot, type BundledSnapshot } from "./loader";
import { checkForSnapshotUpdate, loadStoredSnapshot, type SyncResult } from "./otaSync";

export interface SnapshotContextValue extends BundledSnapshot {
  checkForUpdates: () => Promise<SyncResult>;
  checkForUpdatesIfDue: () => Promise<SyncResult>;
}

const SnapshotContext = createContext<SnapshotContextValue | null>(null);

export interface SnapshotProviderProps {
  children: ReactNode;
  storage?: KeyValueStorage;
  fetchFn?: typeof fetch;
  /** Defer building the search index until after the first frame renders. */
  lazyIndex?: boolean;
}

/** Hydrates the bundled snapshot immediately and swaps in verified OTA updates atomically. */
export function SnapshotProvider({
  children,
  storage,
  fetchFn,
  lazyIndex = false,
}: SnapshotProviderProps) {
  const [snapshot, setSnapshot] = useState(() => loadBundledSnapshot({ lazyIndex }));
  const versionRef = useRef(snapshot.version);
  versionRef.current = snapshot.version;
  const hydratedRef = useRef(false);
  const queueRef = useRef<Promise<unknown>>(Promise.resolve());

  useEffect(() => {
    const idx = snapshot.index;
    if (!lazyIndex || !("warm" in idx)) return;
    const timer = setTimeout(() => {
      (idx as LazySearchIndex).warm();
    }, 0);
    return () => clearTimeout(timer);
  }, [snapshot.index, lazyIndex]);

  const syncOnce = useCallback(
    async (force: boolean): Promise<SyncResult> => {
      if (!hydratedRef.current) {
        hydratedRef.current = true;
        const stored = await loadStoredSnapshot({ minVersion: versionRef.current });
        if (stored && stored.version > versionRef.current) {
          versionRef.current = stored.version;
          setSnapshot(stored);
        }
      }
      const res = await checkForSnapshotUpdate({
        ...(storage ? { storage } : {}),
        ...(fetchFn ? { fetchFn } : {}),
        force,
        currentVersion: versionRef.current,
      });
      if (res.status === "updated") {
        versionRef.current = res.snapshot.version;
        setSnapshot(res.snapshot);
      }
      return res;
    },
    [storage, fetchFn],
  );

  const runSync = useCallback(
    (force: boolean): Promise<SyncResult> => {
      const run = () => syncOnce(force);
      const next = queueRef.current.then(run, run);
      queueRef.current = next;
      return next;
    },
    [syncOnce],
  );

  const checkForUpdates = useCallback(() => runSync(true), [runSync]);
  const checkForUpdatesIfDue = useCallback(() => runSync(false), [runSync]);

  return (
    <SnapshotContext.Provider value={{ ...snapshot, checkForUpdates, checkForUpdatesIfDue }}>
      {children}
    </SnapshotContext.Provider>
  );
}

export function useSnapshot(): SnapshotContextValue {
  const snapshot = useContext(SnapshotContext);
  if (!snapshot) throw new Error("useSnapshot must be used inside SnapshotProvider");
  return snapshot;
}

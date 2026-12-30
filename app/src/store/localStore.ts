import AsyncStorage from "@react-native-async-storage/async-storage";
import type { HindiTextSize, ThemePreference } from "../theme/tokens";

export interface KeyValueStorage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}

const KEYS = {
  saved: "mool:saved:v1",
  recents: "mool:recents:v1",
  theme: "mool:theme:v1",
  hindiTextSize: "mool:hindiTextSize:v1",
  showTransliteration: "mool:showTransliteration:v1",
  legendTipSeen: "mool:legendTipSeen:v1",
  hindiVoiceNoticeSeen: "mool:hindiVoiceNoticeSeen:v1",
  useVoiceClips: "mool:useVoiceClips:v1",
  keepHistory: "mool:keepHistory:v1",
  profile: "mool:profile:v1",
  feedbackQueue: "mool:feedbackQueue:v1",
} as const;
const MAX_RECENTS = 50;
const MAX_FEEDBACK_QUEUE = 20;

export type FeedbackReason =
  | "wrong_word"
  | "spelling"
  | "gender"
  | "example"
  | "better_word"
  | "pronunciation"
  | "new_word"
  | "other"
  | "app_problem";

export interface FeedbackPayload {
  v: 1;
  entry_id: string | null;
  headword: string;
  sense_id: string | null;
  reason: FeedbackReason;
  fix: string | null;
  name: string | null;
  email: string | null;
  app: string;
  snapshot: number;
  platform: "ios" | "android";
  client_ref: string;
}

export interface QueuedFeedbackItem {
  payload: FeedbackPayload;
  queuedAt: number;
}

export interface LocalProfile {
  name: string;
  email: string;
}

const URL_RE = /(?::\/\/|www\.|\b[a-z0-9-]+\.(?:com|org|net|io|in|co|dev|app|xyz|me)\b)/i;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Validate optional profile name: <= 50 chars and no URLs. */
export function isValidProfileName(name: string): boolean {
  const trimmed = name.trim();
  return trimmed.length <= 50 && !URL_RE.test(trimmed);
}

/** Validate optional profile email: empty or <= 254 chars in basic user@domain.tld format. */
export function isValidProfileEmail(email: string): boolean {
  const trimmed = email.trim();
  return trimmed.length === 0 || (trimmed.length <= 254 && EMAIL_RE.test(trimmed));
}

/** In-memory KeyValueStorage for unit tests and non-RN environments. */
export class MemoryStorage implements KeyValueStorage {
  private readonly map = new Map<string, string>();
  getItem = async (key: string) => this.map.get(key) ?? null;
  setItem = async (key: string, value: string) => {
    this.map.set(key, value);
  };
  removeItem = async (key: string) => {
    this.map.delete(key);
  };
}

async function readList(storage: KeyValueStorage, key: string): Promise<string[]> {
  const raw = await storage.getItem(key);
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

async function writeList(storage: KeyValueStorage, key: string, ids: string[]): Promise<void> {
  await storage.setItem(key, JSON.stringify(ids));
}

function isQueuedFeedbackItem(v: unknown): v is QueuedFeedbackItem {
  if (!v || typeof v !== "object" || Array.isArray(v)) return false;
  const o = v as Record<string, unknown>;
  if (typeof o.queuedAt !== "number" || !o.payload || typeof o.payload !== "object") return false;
  const p = o.payload as Record<string, unknown>;
  return (
    p.v === 1 &&
    typeof p.headword === "string" &&
    typeof p.reason === "string" &&
    typeof p.client_ref === "string" &&
    p.client_ref.length > 0
  );
}

async function readFeedbackQueue(storage: KeyValueStorage): Promise<QueuedFeedbackItem[]> {
  const raw = await storage.getItem(KEYS.feedbackQueue);
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter(isQueuedFeedbackItem) : [];
  } catch {
    return [];
  }
}

async function insertAt(
  storage: KeyValueStorage,
  key: string,
  entryId: string,
  index: number,
  max = Infinity,
): Promise<string[]> {
  const rest = (await readList(storage, key)).filter((id) => id !== entryId);
  rest.splice(Math.min(Math.max(index, 0), rest.length), 0, entryId);
  const next = rest.slice(0, max);
  await writeList(storage, key, next);
  return next;
}

export interface LocalStore {
  getSavedIds(): Promise<string[]>;
  isSaved(entryId: string): Promise<boolean>;
  saveWord(entryId: string): Promise<string[]>;
  removeSavedWord(entryId: string): Promise<string[]>;
  restoreSavedWord(entryId: string, index: number): Promise<string[]>;
  getRecents(): Promise<string[]>;
  addRecent(entryId: string): Promise<string[]>;
  removeRecent(entryId: string): Promise<string[]>;
  restoreRecent(entryId: string, index: number): Promise<string[]>;
  clearRecents(): Promise<void>;
  getKeepHistory(): Promise<boolean>;
  setKeepHistory(keep: boolean): Promise<void>;
  getProfile(): Promise<LocalProfile>;
  setProfile(profile: LocalProfile): Promise<void>;
  clearProfile(): Promise<void>;
  getThemePreference(): Promise<ThemePreference>;
  setThemePreference(pref: ThemePreference): Promise<void>;
  getHindiTextSize(): Promise<HindiTextSize>;
  setHindiTextSize(size: HindiTextSize): Promise<void>;
  getShowTransliteration(): Promise<boolean>;
  setShowTransliteration(show: boolean): Promise<void>;
  getUseVoiceClips(): Promise<boolean>;
  setUseVoiceClips(enabled: boolean): Promise<void>;
  hasSeenLegendTip(): Promise<boolean>;
  markLegendTipSeen(): Promise<void>;
  hasSeenHindiVoiceNotice(): Promise<boolean>;
  markHindiVoiceNoticeSeen(): Promise<void>;
  getFeedbackQueue(): Promise<QueuedFeedbackItem[]>;
  enqueueFeedback(item: QueuedFeedbackItem): Promise<QueuedFeedbackItem[]>;
  removeFeedbackFromQueue(clientRef: string): Promise<QueuedFeedbackItem[]>;
  clearFeedbackQueue(): Promise<void>;
}

/** Create a local store backed by AsyncStorage (or an injected KeyValueStorage). */
export function createLocalStore(storage: KeyValueStorage = AsyncStorage): LocalStore {
  const getKeepHistory = async () => (await storage.getItem(KEYS.keepHistory)) !== "0";
  return {
    getSavedIds: () => readList(storage, KEYS.saved),
    isSaved: async (entryId) => (await readList(storage, KEYS.saved)).includes(entryId),
    saveWord: async (entryId) => {
      const next = [
        entryId,
        ...(await readList(storage, KEYS.saved)).filter((id) => id !== entryId),
      ];
      await storage.setItem(KEYS.saved, JSON.stringify(next));
      return next;
    },
    removeSavedWord: async (entryId) => {
      const next = (await readList(storage, KEYS.saved)).filter((id) => id !== entryId);
      await writeList(storage, KEYS.saved, next);
      return next;
    },
    restoreSavedWord: (entryId, index) => insertAt(storage, KEYS.saved, entryId, index),
    getRecents: () => readList(storage, KEYS.recents),
    addRecent: async (entryId) => {
      const current = await readList(storage, KEYS.recents);
      if (!(await getKeepHistory())) return current;
      const next = [entryId, ...current.filter((id) => id !== entryId)].slice(0, MAX_RECENTS);
      await writeList(storage, KEYS.recents, next);
      return next;
    },
    removeRecent: async (entryId) => {
      const next = (await readList(storage, KEYS.recents)).filter((id) => id !== entryId);
      await writeList(storage, KEYS.recents, next);
      return next;
    },
    restoreRecent: (entryId, index) => insertAt(storage, KEYS.recents, entryId, index, MAX_RECENTS),
    clearRecents: () => storage.removeItem(KEYS.recents),
    getKeepHistory,
    setKeepHistory: (keep) => storage.setItem(KEYS.keepHistory, keep ? "1" : "0"),
    getProfile: async () => {
      const raw = await storage.getItem(KEYS.profile);
      if (!raw) return { name: "", email: "" };
      try {
        const p = JSON.parse(raw) as Partial<LocalProfile>;
        return {
          name: typeof p.name === "string" ? p.name : "",
          email: typeof p.email === "string" ? p.email : "",
        };
      } catch {
        return { name: "", email: "" };
      }
    },
    setProfile: (profile) =>
      storage.setItem(
        KEYS.profile,
        JSON.stringify({ name: profile.name.trim(), email: profile.email.trim() }),
      ),
    clearProfile: () => storage.removeItem(KEYS.profile),
    getThemePreference: async () => {
      const raw = await storage.getItem(KEYS.theme);
      return raw === "light" || raw === "dark" || raw === "system" ? raw : "system";
    },
    setThemePreference: (pref) => storage.setItem(KEYS.theme, pref),
    getHindiTextSize: async () => {
      const raw = await storage.getItem(KEYS.hindiTextSize);
      return raw === "normal" || raw === "large" || raw === "extra_large" ? raw : "normal";
    },
    setHindiTextSize: (size) => storage.setItem(KEYS.hindiTextSize, size),
    getShowTransliteration: async () => (await storage.getItem(KEYS.showTransliteration)) !== "0",
    setShowTransliteration: (show) => storage.setItem(KEYS.showTransliteration, show ? "1" : "0"),
    getUseVoiceClips: async () => (await storage.getItem(KEYS.useVoiceClips)) !== "0",
    setUseVoiceClips: (enabled) => storage.setItem(KEYS.useVoiceClips, enabled ? "1" : "0"),
    hasSeenLegendTip: async () => (await storage.getItem(KEYS.legendTipSeen)) === "1",
    markLegendTipSeen: () => storage.setItem(KEYS.legendTipSeen, "1"),
    hasSeenHindiVoiceNotice: async () => (await storage.getItem(KEYS.hindiVoiceNoticeSeen)) === "1",
    markHindiVoiceNoticeSeen: () => storage.setItem(KEYS.hindiVoiceNoticeSeen, "1"),
    getFeedbackQueue: () => readFeedbackQueue(storage),
    enqueueFeedback: async (item) => {
      const rest = (await readFeedbackQueue(storage)).filter(
        (existing) => existing.payload.client_ref !== item.payload.client_ref,
      );
      const next = [...rest, item].slice(-MAX_FEEDBACK_QUEUE);
      await storage.setItem(KEYS.feedbackQueue, JSON.stringify(next));
      return next;
    },
    removeFeedbackFromQueue: async (clientRef) => {
      const next = (await readFeedbackQueue(storage)).filter(
        (item) => item.payload.client_ref !== clientRef,
      );
      if (next.length === 0) {
        await storage.removeItem(KEYS.feedbackQueue);
      } else {
        await storage.setItem(KEYS.feedbackQueue, JSON.stringify(next));
      }
      return next;
    },
    clearFeedbackQueue: () => storage.removeItem(KEYS.feedbackQueue),
  };
}

export const localStore = createLocalStore();

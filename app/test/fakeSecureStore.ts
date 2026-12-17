export const AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY = 1;

const store = new Map<string, string>();
let lastOptions: Record<string, unknown> | undefined;

export function resetFakeSecureStore(): void {
  store.clear();
  lastOptions = undefined;
}

export function getLastFakeSecureStoreOptions(): Record<string, unknown> | undefined {
  return lastOptions;
}

export function getFakeSecureStoreSnapshot(): Record<string, string> {
  return Object.fromEntries(store.entries());
}

export async function getItemAsync(key: string): Promise<string | null> {
  return store.get(key) ?? null;
}

export async function setItemAsync(
  key: string,
  value: string,
  options?: Record<string, unknown>,
): Promise<void> {
  lastOptions = options;
  store.set(key, value);
}

export async function deleteItemAsync(key: string): Promise<void> {
  store.delete(key);
}

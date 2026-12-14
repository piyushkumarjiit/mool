const store = new Map<string, string>();

export function resetFakeSecureStore(): void {
  store.clear();
}

export function getFakeSecureStoreSnapshot(): Record<string, string> {
  return Object.fromEntries(store.entries());
}

export async function getItemAsync(key: string): Promise<string | null> {
  return store.get(key) ?? null;
}

export async function setItemAsync(key: string, value: string): Promise<void> {
  store.set(key, value);
}

export async function deleteItemAsync(key: string): Promise<void> {
  store.delete(key);
}

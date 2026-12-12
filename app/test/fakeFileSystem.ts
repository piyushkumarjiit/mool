export const files = new Map<string, string>();
export const fsFaults = { failWrites: false };

export class File {
  uri: string;
  constructor(...parts: (string | { uri: string })[]) {
    this.uri = parts.map((p) => (typeof p === "string" ? p : p.uri)).join("/");
  }
  get exists() {
    return files.has(this.uri);
  }
  create(opts?: { overwrite?: boolean }) {
    if (this.exists && !opts?.overwrite) throw new Error(`File exists: ${this.uri}`);
    files.set(this.uri, "");
  }
  async text() {
    const text = files.get(this.uri);
    if (text === undefined) throw new Error(`No such file: ${this.uri}`);
    return text;
  }
  async write(content: string) {
    if (fsFaults.failWrites) throw new Error("ENOSPC: no space left on device");
    files.set(this.uri, content);
  }
  async move(dest: File, opts?: { overwrite?: boolean }) {
    if (dest.exists && !opts?.overwrite) throw new Error(`File exists: ${dest.uri}`);
    files.set(dest.uri, await this.text());
    files.delete(this.uri);
    this.uri = dest.uri;
  }
}

export const Paths = { document: { uri: "file:///document" } };

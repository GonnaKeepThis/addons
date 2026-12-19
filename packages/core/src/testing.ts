import type { Capture } from "./capture";
import type { UnreadableRecord } from "./migrate";
import type { StorageProvider } from "./storage";

/** In-memory storage provider for tests. */
export class MemoryStorage implements StorageProvider {
  readonly id = "memory";
  readonly files = new Map<string, Blob>();
  readonly captures = new Map<string, Capture>();
  /** Records the tests pretend this version cannot read. */
  readonly unreadable: UnreadableRecord[] = [];

  async putFile(contentHash: string, file: Blob) {
    this.files.set(contentHash, file);
  }
  async getFile(contentHash: string) {
    return this.files.get(contentHash);
  }
  async deleteFile(contentHash: string) {
    this.files.delete(contentHash);
  }
  async putCapture(capture: Capture) {
    this.captures.set(capture.id, capture);
  }
  async getCapture(id: string) {
    return this.captures.get(id);
  }
  async listCaptures() {
    return [...this.captures.values()];
  }
  async deleteCapture(id: string) {
    this.captures.delete(id);
  }
  async capturesWithHash(contentHash: string) {
    return [...this.captures.values()].filter((c) => c.contentHash === contentHash);
  }
  async listUnreadable() {
    return [...this.unreadable];
  }
}

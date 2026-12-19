/**
 * What the product needs from the place it runs in. Today that is a browser
 * extension (web-extension.ts); later a desktop window will implement the
 * same contract. Nothing here names a browser API, so code written against
 * it does not care which shell it is in.
 *
 * Kept small on purpose: a call lands here when a ported feature or shared
 * screen needs it, not before.
 */

export type Unsubscribe = () => void;

export interface StorageChange {
  oldValue?: unknown;
  newValue?: unknown;
}

/** A small key-value store of plain JSON values. */
export interface KeyValueStore {
  get(keys: string | string[] | null): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
  remove(keys: string | string[]): Promise<void>;
  /**
   * Reads `keys`, lets `change` say what to write and writes it, with no other
   * write of this storage in between, from this page or any other part of the
   * product. Use it for every read-change-write: a get then a set loses what
   * someone else wrote meanwhile. `change` returns the items to write
   * (undefined: nothing) and must not wait on anything. Resolves to the
   * stored values after the write.
   */
  update(keys: string | readonly string[], change: (current: Record<string, unknown>) => Record<string, unknown> | undefined): Promise<Record<string, unknown>>;
}

/** This device's settings and small state (browser.storage.local in the extension). */
export interface PlatformStorage extends KeyValueStore {
  /** Calls back when any of `keys` changes (any key, when null). */
  watch(keys: readonly string[] | null, listener: (changes: Record<string, StorageChange>) => void): Unsubscribe;
}

export interface Messages {
  /** To the background part (the extension's worker). */
  send<T = unknown>(message: unknown): Promise<T>;
}

export interface AccessQuery {
  origins?: string[];
  /** Named capabilities ("downloads"). */
  permissions?: string[];
}

export interface Permissions {
  has(query: AccessQuery): Promise<boolean>;
  /**
   * Asks the person. Call it synchronously inside a click: a shell may refuse
   * a request that does not come straight from one. With `dataConsent`, also
   * asks to send website content off the device where the shell has such a
   * consent (Firefox); a list names the data categories to ask about instead.
   */
  request(query: AccessQuery & { dataConsent?: boolean | readonly string[] }): Promise<boolean>;
  /** Whether sending website content off the device is allowed (true where the shell has no such consent). */
  hasDataConsent(): Promise<boolean>;
  onAdded(listener: () => void): Unsubscribe;
  /** Gives access back, e.g. when a site is turned off. */
  remove(query: AccessQuery): Promise<boolean>;
  /** Access taken away, here or from the browser's own settings. */
  onRemoved(listener: () => void): Unsubscribe;
}

export interface Pages {
  /** The address of one of the product's own pages ("/options.html#folder"). */
  url(path: string): string;
  /** Opens a page of the product, or any address, in a new tab or window. */
  open(pathOrUrl: string): Promise<void>;
  openSettings(): Promise<void>;
  /** The page the person is looking at, where the shell can know it. */
  current(): Promise<{ url?: string } | undefined>;
}

export interface CommandBinding {
  name?: string;
  shortcut?: string;
}

export interface Commands {
  all(): Promise<CommandBinding[]>;
  /** Only where the shell lets code change shortcuts (Firefox). Chrome lets only the person do it. */
  update?(detail: { name: string; shortcut: string }): Promise<void>;
  reset?(name: string): Promise<void>;
  /** The shell's own page for changing shortcuts. */
  openSettings(): Promise<void>;
  /** Whether openSettings() can open that page (old Firefox can't; the person goes there by hand). */
  canOpenSettings(): boolean;
}

/** The slice of a downloads feature the folder copy uses (the same in Firefox and Chrome). */
export interface DownloadsApi {
  download(options: { url: string; filename: string; conflictAction?: "overwrite" | "uniquify"; saveAs?: boolean }): Promise<number>;
  search(query: { id: number } | { filenameRegex: string; orderBy?: string[]; limit?: number; exists?: boolean }): Promise<Array<{ id: number; state?: string; exists?: boolean; error?: string; filename?: string; bytesReceived?: number }>>;
  removeFile(id: number): Promise<void>;
  erase(query: { id: number }): Promise<unknown>;
  cancel?(id: number): Promise<void>;
  onChanged: {
    addListener(listener: (delta: DownloadDelta) => void): void;
    removeListener(listener: (delta: DownloadDelta) => void): void;
  };
  /** Chrome 105+, with the downloads.ui permission. */
  setUiOptions?(options: { enabled: boolean }): Promise<void>;
}

export interface DownloadDelta {
  id: number;
  state?: { current?: string };
  error?: { current?: string };
}

export interface Files {
  /** Undefined until the person allows downloads. */
  downloads(): DownloadsApi | undefined;
  /** Shows one written file in Finder or Explorer. Fails when the file or the permission is gone. */
  show(downloadId: number): Promise<void>;
  /** Opens the Downloads folder. */
  showDownloads(): void;
}

export interface System {
  /** "mac", "win", "linux", "android", …; "" when unknown. */
  os(): Promise<string>;
  /** The product's version. */
  version(): string;
  /** The toolbar button's settings object, for "is it pinned?" (lib/first-steps.ts isOnToolbar); undefined where there is none. */
  toolbarButton(): unknown;
  /** Shortcuts each command suggests, as the manifest declares them. */
  suggestedKeys(): Record<string, { suggested_key?: Record<string, string> }>;
  /** "development" for an unpacked or temporary install, "normal" from a store or a signed file; undefined when unknown. */
  installType(): Promise<string | undefined>;
}

export interface Platform {
  readonly shell: "web-extension" | "memory";
  /** The engine family, where behaviour differs. */
  readonly family: "firefox" | "chromium";
  readonly storage: PlatformStorage;
  readonly messages: Messages;
  readonly permissions: Permissions;
  readonly pages: Pages;
  readonly commands: Commands;
  readonly files: Files;
  readonly system: System;
}

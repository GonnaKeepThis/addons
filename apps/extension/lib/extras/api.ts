/**
 * The public modules a build's extras may import (lib/extras/types.ts). One
 * list, so a change here is a change of the contract, and anything else may
 * change freely.
 *
 * Nothing listed here may read `extras` while it loads: the extras module
 * imports this one, so at that moment its export may not exist yet. That is
 * why the feature registry (lib/features/index.ts) is not here; its pieces
 * (define.ts) are.
 */
export type * from "./types";
export * from "../platform";
export * from "../remote-settings";
export * from "../problem";
export * from "../features/define";
export * from "../features/stored";
export * from "../router";
export * from "../storage";
export { TERMS } from "../../ui/copy";

// Sync: the line, the devices, the steps around a sync.
export { ago, leavesTo, providerName, syncLineView, type SyncLineView } from "../sync-line";
export { holdingSync, summarize } from "../sync-runner";
export { type DeviceRow, noteSecrets, openRemote, thisDevice } from "../devices";
export { SETTINGS_SYNC_KEY } from "../settings-sync-key";
export { syncNow } from "../sync-now";
export { FOLDER_FILES_KEY, FOLDER_KEY, FOLDER_RECORDS_KEY, parseFolderSettings } from "../folder-mirror";
export { hasAccess, requestAccess } from "../permissions";
export { isParked, isStoreBuild, unparkedByName } from "../parked";
export { browserName } from "../browser-name";
export { keepAlarm } from "../alarms";
export { findLink } from "../device-link";

// The usage diary on this device (it records nothing while parked).
export { record } from "../diary";

// The picker's scopes: what it searches, per site and where it starts.
export { forgetSiteScopes, type PickerScopes, SCOPE_ALL, SCOPE_KEY, SCOPE_MINE, scopeMemory, setStartScope, sitesWithOwnScope, startScope } from "../picker/scopes";

// The library page's shelves (other libraries beside the own one).
export { shelfHref } from "../../entrypoints/library/shelf";
export { ADDED_WORDS, addedByTail } from "../../ui/added-words";

// Pieces of the pages.
export { Leaves, Tabs } from "../../ui/components";
export { Icon, type IconName } from "../../ui/icons";
export { backdropProps, useLayer } from "../../ui/layers";
export { formatDate, formatDateTime, shortDay, timeAgo } from "../../ui/time";
export { type Check, Checks, NavRow } from "../../entrypoints/options/sheet-parts";
export { StatusLine } from "../../entrypoints/options/StatusLine";

// The AI settings, which an extras' AI connection lays its choice over (ExtraAi).
export { AI_SETTINGS_KEY, aiWatch, LEGACY_PICTURE_KEY, loadAiSettings, readAi, storedAi, updateAiSettings } from "../ai-settings";
export { namesLine } from "../ai-core/reads-words";
export type { EnrichStatusResponse } from "../messages";

import { LocalStorageProvider } from "@gonnakeepthis/storage-local";
import { MemoryObjectStore } from "@gonnakeepthis/sync";
import { z } from "zod";
import { TERMS } from "../../ui/copy";
import { defineFeature } from "../features/define";
import { scopeMemory } from "../picker/scopes";
import type { Extras, ExtrasManifest } from "./types";

/**
 * Fills every hook, so a build with it typechecks and bundles every place
 * that reads one (tools/tiers aliases #gk-extras here once per check). Never
 * shipped and never loaded by a test: what it does is beside the point.
 */
const store = new MemoryObjectStore();

const feature = defineFeature({
  id: "fixture",
  title: TERMS.sync,
  icon: "cloud",
  section: "sync",
  stores: [{ key: "gonnakeepthis:fixture", sync: "this-device" }],
  here: async () => ({}),
  requires: () => [],
  readiness: () => ({ state: "off", line: "Off" }),
  leaves: () => ({ text: "Nothing leaves this device." }),
  syncRows: () => [],
  commands: [],
  e2e: [],
});
const shown = { shown: async () => false, watch: ["gonnakeepthis:fixture"] };

export const extras: Extras = {
  sync: {
    presets: [
      {
        id: "fixture",
        store: () => store,
        origin: () => "https://fixture.invalid/*",
        missing: () => [],
        providerName: () => "the fixture",
        leavesTo: () => "the fixture",
        consent: ["personallyIdentifyingInfo"],
        requires: () => [],
        devices: {
          read: async () => () => ({ fact: () => undefined, actions: () => [], waiting: [] }),
          remove: async () => undefined,
          removed: { now: "Gone.", done: "gone" },
        },
      },
    ],
    fields: { fixture: z.looseObject({ note: z.string().catch("").default("") }).catch({ note: "" }) },
    afterSync: async () => undefined,
    lineKeys: [],
    line: () => undefined,
    readiness: () => undefined,
    onFailure: async (error, _s, ctx) => {
      if (error instanceof RangeError) {
        await ctx.forgetThisDevice();
        return { do: "show", message: "Forgotten." };
      }
      return error instanceof SyntaxError ? { do: "wait", minutes: 10, message: "Waiting." } : undefined;
    },
  },
  errors: {
    explain: (error) => (error instanceof RangeError ? { message: error.message } : undefined),
    passesByItself: () => undefined,
    isUnreachable: () => undefined,
    refOf: () => undefined,
  },
  features: {
    list: [feature],
    rows: [{ id: "fixture", title: TERMS.sync, feature, group: "extras", offNote: "nothing", hashes: ["fixture-old"], shown, opensFrom: () => false, sheet: () => null }],
  },
  ui: {
    slots: {
      "sync.page": () => null,
      "sync.choices": () => null,
      "sync.bucket.top": () => null,
      "sync.bucket.rows": () => null,
      "sync.card": () => null,
      "needs.extra": () => null,
      "library.shelf.note": () => null,
      "library.shelf.actions": () => null,
      "library.page": () => null,
      "popup.top": () => null,
      "finder.end": () => null,
      "help.top": () => null,
    },
    showsSyncPage: () => false,
    syncTabLabel: "Storage",
    pasted: () => undefined,
  },
  shelves: {
    list: async () => [],
    library: () => {
      throw new Error("The fixture has no shelves.");
    },
    shown,
    changed: () => undefined,
    refresh: async () => undefined,
    adders: async () => ({ named: false, lines: () => undefined, name: () => undefined, title: () => undefined }),
    addersWatch: [],
    add: async () => "missing",
    keep: async () => "missing",
    diary: { add: "fixture-add", keep: "fixture-keep" },
    picker: () => ({ library: new LocalStorageProvider(), scopes: { shelves: async () => [], captures: async () => ({ captures: [], shelvesOf: new Map() }), ...scopeMemory() } }),
  },
  ai: {
    choiceKeys: [],
    connection: {
      name: "The fixture's AI",
      leavesTo: "the fixture",
      keeps: "Kept nowhere.",
      heldBack: "Not sent: marked.",
      keys: ["gonnakeepthis:fixture"],
      lay: (s) => s,
      writes: () => ({}),
      migrate: () => undefined,
      here: () => undefined,
      absent: { why: "it isn't here", fact: "not here" },
      pictures: { models: [], defaults: {} },
      reader: "fixture",
      limits: { describe: 1000 },
      refresh: async () => undefined,
      says: () => undefined,
      failed: async () => undefined,
      syncRow: { ids: [], label: "Nothing" },
      words: { option: "The fixture's AI", about: () => "", lead: "", sends: "" },
    },
    cards: { Offer: () => null, Ask: () => null, Meter: () => null, Actions: () => null, Absent: () => null },
  },
  background: {
    start: (ctx) => {
      ctx.addRoutes({});
      ctx.onAlarm("gonnakeepthis:fixture", () => undefined);
      void ctx.sync;
    },
    uninstallUrl: "https://example.org/removed",
  },
  help: {
    sendReport: async () => ({ ok: false, why: "The fixture sends nothing." }),
    secrets: () => [],
    line: { watch: [], read: async () => undefined },
  },
  terms: {},
};

export const manifest: ExtrasManifest = () => ({});

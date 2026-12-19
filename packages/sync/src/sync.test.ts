import { LocalStorageProvider } from "@gonnakeepthis/storage-local";
import { IDBFactory, IDBKeyRange } from "fake-indexeddb";
import { IndexedDbSyncBaseStore } from "./indexeddb";
import { syncSuite } from "./sync-suite";

// The add-on's own store: IndexedDB.
syncSuite([
  {
    name: "browser",
    make(name) {
      const idb = new IDBFactory();
      return { local: new LocalStorageProvider({ name, indexedDB: idb, IDBKeyRange }), base: new IndexedDbSyncBaseStore({ name: `${name}-sync`, indexedDB: idb, IDBKeyRange }) };
    },
  },
]);

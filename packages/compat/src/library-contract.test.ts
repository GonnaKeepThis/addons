import { LocalStorageProvider } from "@gonnakeepthis/storage-local";
import { IDBFactory, IDBKeyRange } from "fake-indexeddb";
import { libraryContract } from "./library-contract";

let n = 0;

libraryContract("IndexedDB (the add-on)", async () => {
  const indexedDB = new IDBFactory();
  const name = `contract-${n++}`;
  return { open: (onChange) => new LocalStorageProvider({ name, indexedDB, IDBKeyRange, ...(onChange ? { onChange } : {}) }) };
});

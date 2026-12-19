import { describe, expect, it } from "vitest";
import { type Command, matchCommands } from "./commands";

const list: Command[] = [
  { id: "import", label: "Import pictures", group: "Do", keywords: "upload add files folder zip" },
  { id: "sync", label: "Turn on sync", group: "Settings", keywords: "bucket storage r2 backup" },
  { id: "folder", label: "Folder copy", group: "Settings", keywords: "files finder downloads" },
];

describe("matchCommands", () => {
  it("shows everything for an empty query", () => {
    expect(matchCommands(list, " ").map((c) => c.id)).toEqual(["import", "sync", "folder"]);
  });
  it("needs every word, by word start, label first", () => {
    expect(matchCommands(list, "buck").map((c) => c.id)).toEqual(["sync"]);
    expect(matchCommands(list, "fol").map((c) => c.id)).toEqual(["folder", "import"]);
    expect(matchCommands(list, "turn sync").map((c) => c.id)).toEqual(["sync"]);
    expect(matchCommands(list, "ync")).toEqual([]);
  });
});

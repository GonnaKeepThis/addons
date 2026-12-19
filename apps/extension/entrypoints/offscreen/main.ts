import { folderUrlHere, isFolderUrlRequest } from "@/lib/folder-mirror";
import { toFrames } from "@/lib/frames";
import { isGifVideoRequest, isOwnModelRequest, isReadTextRequest, isVideoFramesRequest } from "@/lib/messages";
import { ownModelHere } from "@/lib/own-model-chrome";
import { gifVideoHere } from "@/lib/picker/gif-video";
import { getStorage } from "@/lib/storage";
import { readHere } from "@/lib/text-reader";

let reading: Promise<number> | undefined;

// Chrome only: decodes saved videos and samples animations for the service
// worker, which has neither a DOM nor ImageDecoder; turns a GIF into a short
// video for chats that would make it still (no VideoEncoder there); and reads the words on
// kept pictures for search, in a Web Worker the service worker cannot start;
// and runs the browser's own model, which a page always has where the browser does;
// and makes the blob: URLs the folder copy downloads its files from.
browser.runtime.onMessage.addListener((message: unknown) => {
  if (isOwnModelRequest(message)) return ownModelHere(message);
  if (isFolderUrlRequest(message)) return folderUrlHere(message, (hash) => getStorage().getFile(hash));
  if (isReadTextRequest(message)) {
    reading ??= readHere(message.limit).finally(() => (reading = undefined));
    return reading;
  }
  if (isGifVideoRequest(message)) return gifVideoHere(message.data);
  if (!isVideoFramesRequest(message)) return undefined;
  return (async () => {
    const storage = getStorage();
    const file = await storage.getFile(message.contentHash);
    const capture = (await storage.capturesWithHash(message.contentHash))[0];
    if (!file || !capture) return [];
    return toFrames(file, capture);
  })();
});

import { api } from "./api";
import { Documents } from "./documents";
import { isRemote } from "./remote-id";

// The one store of open documents and their drafts. It lives outside App, so when App fails the error screen
// can still list each draft and save it through the same `Documents.save`.
// A document on another machine is read from the Sidelit host there and never saved: Documents.save refuses it,
// and so does `api.save` for any remote identity.
export const documents: Documents = new Documents({
  read: async (path) => {
    if (!isRemote(path)) return api.read(path);
    const known = documents.get(path)?.disk;
    // Null when the text is still the version last read.
    return (await api.remoteRead(path, known?.hash)) ?? known ?? (await api.remoteRead(path))!;
  },
  save: (path, expected, text) => api.save(path, expected, text),
});

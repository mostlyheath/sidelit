import { api } from "./api";
import { Documents } from "./documents";

// The one store of open documents and their drafts. It lives outside App, so when App fails the error screen
// can still list each draft and save it through the same `Documents.save`.
export const documents = new Documents(api);

import config from "../../config.ts";
import { DiskDocumentStore } from "./disk.ts";
import { SupabaseDocumentStore } from "./supabase.ts";
import type { DocumentStore } from "./types.ts";

export type { DocumentStore } from "./types.ts";
export { isDocumentName, contentTypeOf } from "./types.ts";

/** The one place that decides which store the app uses; everything else asks `documents` and stays unaware. */
function choose(): DocumentStore {
    const { provider, supabase } = config.documents;
    if (provider === "supabase") return new SupabaseDocumentStore(supabase);
    return new DiskDocumentStore(config.uploadDir);
}

export const documents: DocumentStore = choose();

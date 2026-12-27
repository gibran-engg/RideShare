/**
 * Where uploaded documents (a driver's licence, RC and insurance) live.
 *
 * The app needs exactly two things from storage: keep these bytes under this name, and give them back. Everything else
 * (a folder on disk, a Supabase bucket) is a detail behind this interface, so the code that checks and serves documents
 * never learns where they are, and a new place is one new class.
 */
export interface DocumentStore {
    /** Keep `bytes` under `name`. Names are random and never reused, so this never overwrites. */
    put(name: string, bytes: Buffer): Promise<void>;
    /** The bytes stored under `name`, or null when there is nothing there. */
    get(name: string): Promise<Buffer | null>;
}

/** What a stored name looks like: a random UUID plus the extension of a type we keep (photos are stored as WebP; jpg and png are older files). */
const NAME = /^[0-9a-f-]{36}\.(jpg|png|webp|pdf)$/;

export function isDocumentName(name: string): boolean {
    return NAME.test(name);
}

/** Every store checks names itself, so a bad one (say "../x") can't reach a path or a URL whichever store is in use. */
export function assertDocumentName(name: string): void {
    if (!isDocumentName(name)) throw new Error("Not a document name.");
}

const CONTENT_TYPES: Record<string, string> = { jpg: "image/jpeg", png: "image/png", webp: "image/webp", pdf: "application/pdf" };

export function contentTypeOf(name: string): string {
    return CONTENT_TYPES[name.slice(name.lastIndexOf(".") + 1)] ?? "application/octet-stream";
}

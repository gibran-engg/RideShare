import { assertDocumentName, contentTypeOf, isDocumentName, type DocumentStore } from "./types.ts";

export interface SupabaseStorageSettings {
    /** The project address, e.g. https://abc.supabase.co */
    url: string;
    /** The secret (server-only) key. It can read and write every bucket, so it never leaves the server. */
    secretKey: string;
    /** A private bucket: nothing in it is reachable without this key. */
    bucket: string;
    /** For tests: replaces the global fetch. */
    fetch?: typeof fetch;
}

const TIMEOUT_MS = 15_000;
const MAX_BYTES = 8 * 1024 * 1024;

/**
 * Documents in a private Supabase Storage bucket, over its REST API (no extra library). The files outlive a deploy
 * or restart of this server, which a folder on a free host does not. The bucket is created on first use if missing.
 */
export class SupabaseDocumentStore implements DocumentStore {
    private readonly settings: SupabaseStorageSettings;
    private readonly http: typeof fetch;

    constructor(settings: SupabaseStorageSettings) {
        this.settings = { ...settings, url: settings.url.replace(/\/+$/, "") };
        this.http = settings.fetch ?? fetch;
    }

    async put(name: string, bytes: Buffer): Promise<void> {
        assertDocumentName(name);
        let response = await this.upload(name, bytes);
        if (await this.bucketIsMissing(response)) {
            await this.createBucket();
            response = await this.upload(name, bytes);
        }
        if (!response.ok) throw new Error(`Document storage refused the upload (HTTP ${response.status}).`);
    }

    async get(name: string): Promise<Buffer | null> {
        if (!isDocumentName(name)) return null;
        const response = await this.request(`/object/authenticated/${this.settings.bucket}/${name}`);
        if (response.ok) return Buffer.from(await response.arrayBuffer());
        // Storage reports a missing file as 404, or as 400 with "statusCode":"404" in the body.
        if (response.status === 404 || (await response.text()).includes('"404"')) return null;
        throw new Error(`Document storage could not read a file (HTTP ${response.status}).`);
    }

    private upload(name: string, bytes: Buffer): Promise<Response> {
        return this.request(`/object/${this.settings.bucket}/${name}`, {
            method: "POST",
            // Never replace an existing file: names are random, so a clash means something is wrong.
            headers: { "content-type": contentTypeOf(name), "x-upsert": "false" },
            body: new Uint8Array(bytes)
        });
    }

    private async bucketIsMissing(response: Response): Promise<boolean> {
        if (response.ok) return false;
        return (await response.clone().text()).toLowerCase().includes("bucket not found");
    }

    private async createBucket(): Promise<void> {
        const { bucket } = this.settings;
        const response = await this.request("/bucket", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ id: bucket, name: bucket, public: false, file_size_limit: MAX_BYTES })
        });
        // 409: someone created it in the meantime, which is just as good.
        if (!response.ok && response.status !== 409) throw new Error(`Could not create the document bucket (HTTP ${response.status}).`);
    }

    private request(route: string, init: RequestInit = {}): Promise<Response> {
        const { url, secretKey } = this.settings;
        // The new-style secret keys (sb_secret_...) are not JWTs and go in `apikey` only; the older service_role key is a JWT.
        const authorization = secretKey.startsWith("eyJ") ? { authorization: `Bearer ${secretKey}` } : {};
        return this.http(`${url}/storage/v1${route}`, {
            ...init,
            headers: { apikey: secretKey, ...authorization, ...init.headers },
            signal: AbortSignal.timeout(TIMEOUT_MS)
        });
    }
}

import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { DiskDocumentStore } from "../../src/services/storage/disk.ts";
import { SupabaseDocumentStore } from "../../src/services/storage/supabase.ts";
import type { DocumentStore } from "../../src/services/storage/types.ts";

const newName = () => `${crypto.randomUUID()}.pdf`;
const BYTES = Buffer.from("%PDF-1.4 a tiny document");

/** The behaviour every store must have, whatever it keeps the bytes in. */
async function behavesLikeADocumentStore(store: DocumentStore): Promise<void> {
    const name = newName();
    assert.equal(await store.get(name), null, "nothing there yet");
    await store.put(name, BYTES);
    assert.deepEqual(await store.get(name), BYTES, "what went in comes out");
    await assert.rejects(store.put(name, Buffer.from("other")), "a name is never overwritten");
    assert.deepEqual(await store.get(name), BYTES, "and the first copy is untouched");
    for (const bad of ["../secret.pdf", "x.pdf", `${crypto.randomUUID()}.exe`, ""]) {
        await assert.rejects(store.put(bad, BYTES), `put refuses ${JSON.stringify(bad)}`);
        assert.equal(await store.get(bad), null, `get finds nothing for ${JSON.stringify(bad)}`);
    }
}

await test("disk store: keeps, returns and protects documents", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rideshare-docs-"));
    try {
        await behavesLikeADocumentStore(new DiskDocumentStore(path.join(dir, "not-yet-created")));
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

interface Seen {
    method: string;
    url: string;
    apikey?: string;
    authorization?: string;
    contentType?: string;
}

/** A stand-in for the parts of Supabase Storage's REST API the store uses. */
async function fakeSupabaseStorage(key: string) {
    const buckets = new Set<string>();
    const objects = new Map<string, Buffer>();
    const seen: Seen[] = [];
    const json = (res: http.ServerResponse, status: number, body: object) => {
        res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
    };
    const server = http.createServer(async (req, res) => {
        const chunks: Buffer[] = [];
        for await (const chunk of req) chunks.push(chunk as Buffer);
        const body = Buffer.concat(chunks);
        const apikey = req.headers.apikey as string | undefined;
        seen.push({
            method: req.method!,
            url: req.url!,
            apikey,
            authorization: req.headers.authorization,
            contentType: req.headers["content-type"]
        });
        if (apikey !== key) return json(res, 401, { message: "Invalid API key" });
        const url = req.url!.replace("/storage/v1", "");
        if (req.method === "POST" && url === "/bucket") {
            const { id } = JSON.parse(body.toString()) as { id: string };
            if (buckets.has(id)) return json(res, 409, { error: "Duplicate" });
            buckets.add(id);
            return json(res, 200, { name: id });
        }
        const upload = req.method === "POST" && url.match(/^\/object\/([^/]+)\/(.+)$/);
        if (upload) {
            if (!buckets.has(upload[1]!))
                return json(res, 404, { statusCode: "404", error: "Bucket not found", message: "Bucket not found" });
            if (objects.has(url)) return json(res, 400, { statusCode: "409", error: "Duplicate", message: "The resource already exists" });
            objects.set(url, body);
            return json(res, 200, { Key: url });
        }
        const read = req.method === "GET" && url.match(/^\/object\/authenticated\/([^/]+)\/(.+)$/);
        if (read) {
            const file = objects.get(`/object/${read[1]}/${read[2]}`);
            // The real service answers a missing file with 400 and "statusCode":"404" in the body.
            if (!file) return json(res, 400, { statusCode: "404", error: "not_found", message: "Object not found" });
            return void res.writeHead(200).end(file);
        }
        json(res, 500, { message: "unexpected request" });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    return { url, seen, buckets, close: () => server.close() };
}

await test("supabase store: keeps, returns and protects documents (the bucket is created on first use)", async () => {
    const key = "sb_secret_test";
    const fake = await fakeSupabaseStorage(key);
    try {
        const store = new SupabaseDocumentStore({ url: `${fake.url}/`, secretKey: key, bucket: "driver-documents" });
        assert.equal(fake.buckets.size, 0);
        await behavesLikeADocumentStore(store);
        assert.deepEqual([...fake.buckets], ["driver-documents"], "the missing bucket was created, privately, once");
        const upload = fake.seen.find((r) => r.method === "POST" && r.url.includes("/object/"));
        assert.equal(upload?.contentType, "application/pdf", "the file's type is sent with it");
    } finally {
        fake.close();
    }
});

await test("supabase store: the secret key goes in `apikey`, and as a Bearer token only when it is a JWT", async () => {
    for (const [key, bearer] of [
        ["sb_secret_newstyle", false],
        ["eyJhbGciOi.old.jwt", true]
    ] as const) {
        const fake = await fakeSupabaseStorage(key);
        try {
            const store = new SupabaseDocumentStore({ url: fake.url, secretKey: key, bucket: "b" });
            await store.put(newName(), BYTES);
            const [first] = fake.seen;
            assert.equal(first?.apikey, key);
            assert.equal(first?.authorization, bearer ? `Bearer ${key}` : undefined);
        } finally {
            fake.close();
        }
    }
});

await test("supabase store: a wrong key fails loudly and never reveals the key in the error", async () => {
    const fake = await fakeSupabaseStorage("the-right-key");
    try {
        const store = new SupabaseDocumentStore({ url: fake.url, secretKey: "a-wrong-key", bucket: "b" });
        await assert.rejects(store.put(newName(), BYTES), (err: Error) => /401/.test(err.message) && !err.message.includes("a-wrong-key"));
        await assert.rejects(store.get(newName()), (err: Error) => /401/.test(err.message));
    } finally {
        fake.close();
    }
});

import fs from "node:fs/promises";
import path from "node:path";
import { assertDocumentName, isDocumentName, type DocumentStore } from "./types.ts";

/** Documents as files in one folder. Fine for development and a single machine with a disk that survives restarts. */
export class DiskDocumentStore implements DocumentStore {
    private readonly dir: string;

    constructor(dir: string) {
        this.dir = dir;
    }

    async put(name: string, bytes: Buffer): Promise<void> {
        assertDocumentName(name);
        await fs.mkdir(this.dir, { recursive: true });
        await fs.writeFile(path.join(this.dir, name), bytes, { flag: "wx" });
    }

    async get(name: string): Promise<Buffer | null> {
        if (!isDocumentName(name)) return null;
        try {
            return await fs.readFile(path.join(this.dir, name));
        } catch (err) {
            if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
            throw err;
        }
    }
}

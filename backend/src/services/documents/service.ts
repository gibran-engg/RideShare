import crypto from "node:crypto";
import config from "../../config.ts";
import { documents as documentStore, type DocumentStore } from "../storage/index.ts";
import { compressForStorage, type ImageSettings } from "./compress.ts";
import { ImageQualityChecker } from "./checks/image-quality.ts";
import { DuplicateChecker } from "./checks/duplicate.ts";
import { FormatChecker } from "./checks/format.ts";
import { PdfTextChecker } from "./checks/pdf-text.ts";
import { runCheckers } from "./checks/index.ts";
import * as repo from "./repository.ts";
import { DOCUMENT_KINDS, statusOf, type Claims, type DocumentChecker, type DocumentKind, type Subject } from "./types.ts";

export type { CheckRecord } from "./repository.ts";
export const forDriver = repo.forDriver;
export const flagCounts = repo.flagCounts;

/** A file the driver sent, already confirmed to be what it says it is (a JPG, PNG or PDF). */
export interface RawUpload {
    bytes: Buffer;
    mimetype: string;
}
export type Uploads = Partial<Record<DocumentKind, RawUpload | null | undefined>>;

/** What happened to one document: where it is now stored, and what the checks found. */
export type Processed = repo.CheckRecord;

/**
 * Takes the documents a driver uploads: checks the original, shrinks it, stores the small copy. It depends on a
 * store, a list of checkers and a size setting, all handed in, so each can change (or be faked in a test) alone.
 */
export class DocumentIntake {
    private readonly store: DocumentStore;
    private readonly checkers: DocumentChecker[];
    private readonly images: ImageSettings;

    constructor(store: DocumentStore, checkers: DocumentChecker[], images: ImageSettings) {
        this.store = store;
        this.checkers = checkers;
        this.images = images;
    }

    /** One document after another, so a 512 MB server never holds three decoded photos at once. */
    async process(driverId: number, uploads: Uploads, claims: Claims): Promise<Processed[]> {
        const present = DOCUMENT_KINDS.flatMap((kind) => {
            const upload = uploads[kind];
            return upload ? [{ kind, upload, sha256: crypto.createHash("sha256").update(upload.bytes).digest("hex") }] : [];
        });
        const hashes = Object.fromEntries(present.map((p) => [p.kind, p.sha256])) as Partial<Record<DocumentKind, string>>;

        const results: Processed[] = [];
        for (const { kind, upload, sha256 } of present) {
            const subject: Subject = { driverId, kind, bytes: upload.bytes, mimetype: upload.mimetype, sha256, siblings: hashes };
            const findings = await runCheckers(this.checkers, subject, claims);
            const small = await compressForStorage(upload.bytes, upload.mimetype, this.images);
            const docName = `${crypto.randomUUID()}${small.ext}`;
            await this.store.put(docName, small.bytes);
            results.push({
                kind,
                docName,
                sha256,
                originalBytes: upload.bytes.length,
                storedBytes: small.bytes.length,
                status: statusOf(findings),
                findings
            });
        }
        return results;
    }
}

/** Keep what the checks found, once the application itself has been accepted. */
export async function record(driverId: number, results: Processed[]): Promise<void> {
    for (const result of results) await repo.save(driverId, result);
}

/** The app's own intake: the configured store, the phase 1 checkers, and the configured photo size. */
export const intake = new DocumentIntake(
    documentStore,
    [new FormatChecker(), new DuplicateChecker(repo.findOtherDriverWithFile), new PdfTextChecker(), new ImageQualityChecker()],
    config.documents.images
);

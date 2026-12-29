import "../helpers/env.ts";
import test from "node:test";
import assert from "node:assert/strict";
import * as db from "../../src/db/index.ts";
import { buildPdf } from "../../src/dev/pdf.ts";
import * as drivers from "../../src/services/drivers/service.ts";
import { DuplicateChecker } from "../../src/services/documents/checks/duplicate.ts";
import { FormatChecker } from "../../src/services/documents/checks/format.ts";
import { ImageQualityChecker } from "../../src/services/documents/checks/image-quality.ts";
import { PdfTextChecker } from "../../src/services/documents/checks/pdf-text.ts";
import * as repo from "../../src/services/documents/repository.ts";
import * as documentService from "../../src/services/documents/service.ts";
import type { Claims } from "../../src/services/documents/types.ts";
import type { DocumentStore } from "../../src/services/storage/index.ts";
import * as users from "../../src/services/users/service.ts";
import { fakeCardPhoto } from "../helpers/images.ts";

/** Phase 1 document checks end to end through the service and the database, with the files kept in memory. */

await db.ready();

class MemoryStore implements DocumentStore {
    files = new Map<string, Buffer>();
    async put(name: string, bytes: Buffer): Promise<void> {
        this.files.set(name, bytes);
    }
    async get(name: string): Promise<Buffer | null> {
        return this.files.get(name) ?? null;
    }
}

const store = new MemoryStore();
const intake = new documentService.DocumentIntake(
    store,
    [new FormatChecker(), new DuplicateChecker(repo.findOtherDriverWithFile), new PdfTextChecker(), new ImageQualityChecker()],
    { maxEdge: 1400, quality: 45 }
);

let counter = 0;
const stamp = Date.now();
async function makeDriver(): Promise<{ id: number; name: string; claims: Claims }> {
    counter += 1;
    const email = `docs-${counter}-${stamp}@example.test`;
    const { user } = await users.findOrCreateFromIdentity({
        provider: "test",
        subject: email,
        email,
        emailVerified: true,
        name: `Doc Driver${counter === 1 ? "" : counter}`
    });
    await users.saveProfile(user.id, { name: user.name!, phone: `+9192000${String(counter).padStart(5, "0")}`, role: "driver" });
    const claims: Claims = {
        driverName: user.name!,
        licenseNumber: "MH0220200011111",
        licenseExpiry: "2099-01-01",
        vehiclePlate: `MH 02 AB ${1000 + counter}`,
        insuranceExpiry: "2099-01-01"
    };
    await drivers.submit(
        user.id,
        {
            licenseNumber: claims.licenseNumber,
            vehicleType: "car",
            vehicleMake: "Tata",
            vehicleModel: "Nexon",
            vehiclePlate: claims.vehiclePlate,
            vehicleYear: 2022,
            licenseExpiry: "2099-01-01",
            insuranceExpiry: "2099-01-01"
        },
        { licenseDoc: "x.pdf", rcDoc: "y.pdf", insuranceDoc: "z.pdf" }
    );
    return { id: user.id, name: user.name!, claims };
}

const pdfFor = (c: Claims, name: string, plate = c.vehiclePlate) => ({
    license: { bytes: buildPdf(["DRIVING LICENCE", c.licenseNumber, name, "Valid till 01-01-2099"]), mimetype: "application/pdf" },
    rc: { bytes: buildPdf(["REGISTRATION CERTIFICATE", plate]), mimetype: "application/pdf" },
    insurance: { bytes: buildPdf(["INSURANCE", plate, "Valid till 01/01/2099"]), mimetype: "application/pdf" }
});

await test("clean PDFs are matched, stored, and remembered; a resubmission replaces the old result", async () => {
    const d = await makeDriver();
    const processed = await intake.process(d.id, pdfFor(d.claims, d.name), d.claims);
    assert.deepEqual(
        processed.map((p) => p.status),
        ["matched", "matched", "matched"]
    );
    assert.equal(store.files.size >= 3, true);
    for (const p of processed) assert.ok(store.files.has(p.docName), "the document is in the store under the name we will record");
    await documentService.record(d.id, processed);

    const saved = await documentService.forDriver(d.id);
    assert.equal(saved.license?.status, "matched");
    assert.equal(saved.license?.docName, processed[0]!.docName);
    assert.ok(saved.license!.findings.some((f) => f.level === "match"));
    assert.deepEqual((await documentService.flagCounts([d.id])).get(d.id), { flagged: 0, matched: 3, total: 3 });

    // A resubmission with a wrong plate on the RC: only that kind is replaced.
    const again = await intake.process(d.id, { rc: pdfFor(d.claims, d.name, "KA 01 ZZ 9999").rc }, d.claims);
    await documentService.record(d.id, again);
    const after = await documentService.forDriver(d.id);
    assert.equal(after.rc?.status, "flagged");
    assert.notEqual(after.rc?.docName, saved.rc?.docName);
    assert.equal(after.license?.docName, saved.license?.docName, "the documents not re-uploaded are left as they were");
    assert.deepEqual((await documentService.flagCounts([d.id])).get(d.id), { flagged: 1, matched: 2, total: 3 });
});

await test("a file already used by another driver is flagged for the second driver only", async () => {
    const first = await makeDriver();
    const second = await makeDriver();
    const shared = buildPdf(["DRIVING LICENCE", first.claims.licenseNumber, "stolen"]);
    const one = await intake.process(first.id, { license: { bytes: shared, mimetype: "application/pdf" } }, first.claims);
    await documentService.record(first.id, one);
    assert.ok(!one[0]!.findings.some((f) => /also uploaded/.test(f.message)));

    const two = await intake.process(second.id, { license: { bytes: shared, mimetype: "application/pdf" } }, second.claims);
    assert.ok(two[0]!.findings.some((f) => f.level === "flag" && f.message.includes(`driver #${first.id}`)));
    assert.equal(two[0]!.status, "flagged");

    // The first driver uploading their own file again is not a duplicate of themselves.
    const again = await intake.process(first.id, { license: { bytes: shared, mimetype: "application/pdf" } }, first.claims);
    assert.ok(!again[0]!.findings.some((f) => /also uploaded/.test(f.message)));
});

await test("one file sent as two documents is flagged on both", async () => {
    const d = await makeDriver();
    const bytes = buildPdf(["DRIVING LICENCE", d.claims.licenseNumber]);
    const same = { bytes, mimetype: "application/pdf" };
    const processed = await intake.process(d.id, { license: same, rc: same }, d.claims);
    assert.ok(processed.find((p) => p.kind === "license")!.findings.some((f) => /same file as the RC/.test(f.message)));
    assert.ok(processed.find((p) => p.kind === "rc")!.findings.some((f) => /same file as the licence/.test(f.message)));
});

await test("photos are stored as small WebP, checked on the original, and never shown as matched", async () => {
    const d = await makeDriver();
    const photo = await fakeCardPhoto({ width: 2600, height: 1700 });
    const [result] = await intake.process(d.id, { license: { bytes: photo, mimetype: "image/jpeg" } }, d.claims);
    assert.match(result!.docName, /\.webp$/);
    assert.equal(result!.status, "unchecked");
    assert.equal(result!.originalBytes, photo.length);
    assert.equal(result!.storedBytes, store.files.get(result!.docName)!.length);
    assert.ok(result!.storedBytes < result!.originalBytes / 3);
});

await test("an unreadable photo is refused and nothing is stored for it", async () => {
    const d = await makeDriver();
    const before = store.files.size;
    const fake = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.from("not a jpeg")]);
    await assert.rejects(() => intake.process(d.id, { license: { bytes: fake, mimetype: "image/jpeg" } }, d.claims), /could not be read/);
    assert.equal(store.files.size, before);
});

await test("an application that will be refused is refused before any file is stored", async () => {
    const d = await makeDriver();
    const details = {
        licenseNumber: d.claims.licenseNumber,
        vehicleType: "car" as const,
        vehicleMake: "Tata",
        vehicleModel: "Nexon",
        vehiclePlate: d.claims.vehiclePlate,
        vehicleYear: 2022
    };
    await assert.rejects(
        () => drivers.canSubmit(d.id, { ...details, licenseExpiry: "2020-01-01", insuranceExpiry: "2099-01-01" }),
        /licence has expired/
    );
    await assert.rejects(
        () => drivers.canSubmit(d.id, { ...details, licenseExpiry: "2099-01-01", insuranceExpiry: "2020-01-01" }),
        /insurance has expired/
    );
    await drivers.canSubmit(d.id, { ...details, licenseExpiry: "2099-01-01", insuranceExpiry: "2099-01-01" });
    await db.run("UPDATE drivers SET verification_status = 'approved' WHERE user_id = ?", d.id);
    await assert.rejects(
        () => drivers.canSubmit(d.id, { ...details, licenseExpiry: "2099-01-01", insuranceExpiry: "2099-01-01" }),
        /already approved/
    );
});

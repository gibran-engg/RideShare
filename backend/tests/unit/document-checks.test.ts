import "../helpers/env.ts";
import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import sharp from "sharp";
import { buildPdf } from "../../src/dev/pdf.ts";
import { AppError } from "../../src/shared/errors.ts";
import { compressForStorage } from "../../src/services/documents/compress.ts";
import { DuplicateChecker } from "../../src/services/documents/checks/duplicate.ts";
import { FormatChecker } from "../../src/services/documents/checks/format.ts";
import { BLUR_THRESHOLD, ImageQualityChecker, sharpness } from "../../src/services/documents/checks/image-quality.ts";
import { PdfTextChecker } from "../../src/services/documents/checks/pdf-text.ts";
import { runCheckers } from "../../src/services/documents/checks/index.ts";
import { containsDate, containsId, nameInText, normalizeId } from "../../src/services/documents/normalize.ts";
import { statusOf, type Claims, type DocumentChecker, type Subject } from "../../src/services/documents/types.ts";
import { fakeCardPhoto } from "../helpers/images.ts";

const CLAIMS: Claims = {
    driverName: "Asha K Rider",
    licenseNumber: "MH-02 2020 0011111",
    licenseExpiry: "2027-03-15",
    vehiclePlate: "MH 02 AB 1234",
    insuranceExpiry: "2026-11-30"
};

const subject = (over: Partial<Subject>): Subject => ({
    driverId: 1,
    kind: "license",
    bytes: Buffer.alloc(0),
    mimetype: "application/pdf",
    sha256: "a".repeat(64),
    siblings: {},
    ...over
});

await test("ids are compared without spaces, dashes or case", () => {
    assert.equal(normalizeId("MH-02 2020 0011111"), "MH0220200011111");
    assert.ok(containsId("Licence No: mh02 2020-0011111 issued", "MH-02 2020 0011111"));
    assert.ok(!containsId("Licence No: MH02 2020 0011112", "MH-02 2020 0011111"));
    assert.ok(!containsId("anything AB1 anything", "AB1"), "a value too short to mean anything never matches");
});

await test("dates are found in the ways Indian documents write them", () => {
    for (const written of [
        "15/03/2027",
        "15-03-2027",
        "15.03.2027",
        "15 03 2027",
        "15/3/2027",
        "15 Mar 2027",
        "15-MAR-2027",
        "15 March 2027",
        "March 15, 2027",
        "2027-03-15"
    ]) {
        assert.ok(containsDate(`Valid till: ${written} (NT)`, "2027-03-15"), written);
    }
    for (const other of ["16/03/2027", "15/04/2027", "15/03/2028", "115/03/2027", "no date here"]) {
        assert.ok(!containsDate(other, "2027-03-15"), other);
    }
    assert.ok(!containsDate("15/03/2027", "not a date"));
});

await test("names: all parts, some parts, none, or nothing to look for", () => {
    assert.equal(nameInText("NAME: ASHA K RIDER", "Asha K Rider"), "match");
    assert.equal(nameInText("NAME: ASHA K PATIL", "Asha K Rider"), "partial");
    assert.equal(nameInText("NAME: SOMEONE ELSE", "Asha K Rider"), "none");
    assert.equal(nameInText("anything", "K"), null);
});

await test("a PDF's text is checked against what the driver typed", async () => {
    const checker = new PdfTextChecker();
    const good = buildPdf(["DRIVING LICENCE", "No: MH-02 2020 0011111", "Name: ASHA K RIDER", "Valid till 15-03-2027"]);
    const findings = await checker.check(subject({ bytes: good }), CLAIMS);
    assert.equal(statusOf(findings), "matched");
    assert.equal(findings.filter((f) => f.level === "match").length, 3);

    const wrong = buildPdf(["DRIVING LICENCE", "No: MH-02 2020 0099999", "Name: SOMEONE ELSE", "Valid till 15-03-2029"]);
    const flagged = await checker.check(subject({ bytes: wrong }), CLAIMS);
    assert.equal(statusOf(flagged), "flagged");
    assert.equal(flagged.filter((f) => f.level === "flag").length, 3);

    const insurance = buildPdf(["INSURANCE CERTIFICATE", "Vehicle MH02AB1234", "Period ends 30 Nov 2026"]);
    assert.equal(statusOf(await checker.check(subject({ kind: "insurance", bytes: insurance }), CLAIMS)), "matched");
    const rc = buildPdf(["REGISTRATION CERTIFICATE", "Reg no MH 02 AB 1234"]);
    assert.equal(statusOf(await checker.check(subject({ kind: "rc", bytes: rc }), CLAIMS)), "matched");
});

await test("a PDF with no text is reported as unchecked, not as good", async () => {
    const findings = await new PdfTextChecker().check(subject({ bytes: buildPdf([" "]) }), CLAIMS);
    assert.equal(statusOf(findings), "unchecked");
    assert.match(findings[0]!.message, /no readable text/);
    assert.deepEqual(await new PdfTextChecker().check(subject({ mimetype: "image/png" }), CLAIMS), [], "photos are not its job");
});

await test("the PDF checker leaves the original bytes untouched (they are stored afterwards)", async () => {
    const pdf = buildPdf(["No: MH-02 2020 0011111"]);
    const before = crypto.createHash("sha256").update(pdf).digest("hex");
    await new PdfTextChecker().check(subject({ bytes: pdf }), CLAIMS);
    assert.equal(crypto.createHash("sha256").update(pdf).digest("hex"), before);
    assert.ok(pdf.length > 0);
});

await test("formats: usual Indian licence numbers and plates pass quietly, odd ones are flagged", async () => {
    const check = (kind: Subject["kind"], over: Partial<Claims>) => new FormatChecker().check(subject({ kind }), { ...CLAIMS, ...over });
    assert.deepEqual(await check("license", {}), []);
    assert.equal((await check("license", { licenseNumber: "12345" }))[0]?.level, "flag");
    assert.deepEqual(await check("rc", {}), []);
    assert.deepEqual(await check("insurance", { vehiclePlate: "22 BH 1234 AA" }), []);
    assert.equal((await check("rc", { vehiclePlate: "hello" }))[0]?.level, "flag");
});

await test("duplicates: the same file used for two documents, or by another driver", async () => {
    const elsewhere = new DuplicateChecker(async (sha) => (sha === "b".repeat(64) ? { driverId: 9, name: "Another Driver" } : null));
    assert.deepEqual(await elsewhere.check(subject({ sha256: "a".repeat(64), siblings: { license: "a".repeat(64) } }), CLAIMS), []);
    const same = await elsewhere.check(
        subject({ kind: "rc", sha256: "a".repeat(64), siblings: { license: "a".repeat(64), rc: "a".repeat(64) } }),
        CLAIMS
    );
    assert.match(same[0]!.message, /same file as the licence/);
    const other = await elsewhere.check(subject({ sha256: "b".repeat(64), siblings: { license: "b".repeat(64) } }), CLAIMS);
    assert.match(other[0]!.message, /also uploaded by Another Driver \(driver #9\)/);
});

await test("photos: a sharp, big one is fine; a small or blurry one is flagged; none is ever 'matched'", async (t) => {
    const crisp = await fakeCardPhoto();
    const blurry = await fakeCardPhoto({ blur: 12 });
    const small = await fakeCardPhoto({ width: 500, height: 330 });
    const scores = { crisp: await sharpness(crisp), blurry: await sharpness(blurry) };
    t.diagnostic(`sharpness: crisp ${scores.crisp.toFixed(0)}, blurry ${scores.blurry.toFixed(0)}, threshold ${BLUR_THRESHOLD}`);
    const check = (bytes: Buffer) => new ImageQualityChecker().check(subject({ bytes, mimetype: "image/jpeg" }), CLAIMS);
    const good = await check(crisp);
    assert.deepEqual(
        good.map((f) => f.level),
        ["note"]
    );
    assert.equal(statusOf(good), "unchecked");
    assert.ok((await check(blurry)).some((f) => f.level === "flag" && /blurry/.test(f.message)));
    assert.ok((await check(small)).some((f) => f.level === "flag" && /small/.test(f.message)));
    assert.deepEqual(await new ImageQualityChecker().check(subject({ bytes: buildPdf(["x"]) }), CLAIMS), [], "PDFs are not its job");
});

await test("one failing checker never stops the others or the application", async () => {
    const broken: DocumentChecker = { name: "broken", check: () => Promise.reject(new Error("boom")) };
    const fine: DocumentChecker = { name: "fine", check: async () => [{ level: "match", message: "ok" }] };
    const findings = await runCheckers([broken, fine], subject({}), CLAIMS);
    assert.equal(findings.length, 2);
    assert.match(findings[0]!.message, /broken\) could not run/);
    assert.equal(findings[1]!.level, "match");
});

await test("compression: photos become small, upright, metadata-free WebP; PDFs are kept", async (t) => {
    const settings = { maxEdge: 1400, quality: 45 };
    const original = await fakeCardPhoto({ width: 3000, height: 2000, orientation: 6 });
    const small = await compressForStorage(original, "image/jpeg", settings);
    const meta = await sharp(small.bytes).metadata();
    t.diagnostic(
        `3000x2000 photo: ${(original.length / 1024).toFixed(0)} KB -> ${(small.bytes.length / 1024).toFixed(0)} KB (${meta.width}x${meta.height} ${meta.format})`
    );
    assert.equal(small.ext, ".webp");
    assert.equal(meta.format, "webp");
    assert.ok(small.bytes.length < original.length / 3, "at least three times smaller");
    assert.equal(Math.max(meta.width!, meta.height!), 1400, "longest side capped");
    assert.ok(meta.height! > meta.width!, "the camera's rotation was applied: a landscape file with orientation 6 is now portrait");
    assert.equal(meta.exif, undefined, "no camera metadata (GPS) survives");
    assert.equal(meta.orientation, undefined);

    const tiny = await compressForStorage(await fakeCardPhoto({ width: 800, height: 500 }), "image/jpeg", settings);
    assert.equal((await sharp(tiny.bytes).metadata()).width, 800, "a small photo is never enlarged");

    const pdf = buildPdf(["keep me"]);
    const kept = await compressForStorage(pdf, "application/pdf", settings);
    assert.equal(kept.ext, ".pdf");
    assert.equal(kept.bytes, pdf);
});

await test("compression: a file that only looks like an image is refused politely", async () => {
    const fake = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.from("not really a png")]);
    await assert.rejects(
        compressForStorage(fake, "image/png", { maxEdge: 1400, quality: 45 }),
        (err: unknown) => err instanceof AppError && err.code === "VALIDATION_FAILED"
    );
});

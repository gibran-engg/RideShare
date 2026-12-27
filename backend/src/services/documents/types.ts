export type DocumentKind = "license" | "rc" | "insurance";
export const DOCUMENT_KINDS: DocumentKind[] = ["license", "rc", "insurance"];

/** What the driver typed in the form: the claims the documents are checked against. */
export interface Claims {
    driverName: string;
    licenseNumber: string;
    /** YYYY-MM-DD */
    licenseExpiry: string;
    vehiclePlate: string;
    /** YYYY-MM-DD */
    insuranceExpiry: string;
}

/** One uploaded file, as the driver sent it (before compression). */
export interface Subject {
    driverId: number;
    kind: DocumentKind;
    bytes: Buffer;
    mimetype: string;
    sha256: string;
    /** The hashes of the other documents in the same submission, to spot one file uploaded as two documents. */
    siblings: Partial<Record<DocumentKind, string>>;
}

/**
 * match: the document contains what the driver claimed. flag: something an admin should look at.
 * note: information, not a verdict (for instance "this is a photo, its text was not read").
 */
export type Level = "match" | "flag" | "note";

export interface Finding {
    level: Level;
    message: string;
}

/** One automatic check. Checks are advisory: they help the admin, they never approve or reject anyone. */
export interface DocumentChecker {
    readonly name: string;
    check(subject: Subject, claims: Claims): Promise<Finding[]>;
}

/** flagged beats matched; a document nothing could be confirmed about is "unchecked", which is not the same as good. */
export type CheckStatus = "matched" | "flagged" | "unchecked";

export function statusOf(findings: Finding[]): CheckStatus {
    if (findings.some((f) => f.level === "flag")) return "flagged";
    return findings.some((f) => f.level === "match") ? "matched" : "unchecked";
}

/** What to look for in each kind of document. */
export type Expectation = { what: string; type: "id" | "date" | "name"; value: string };

export function expectationsFor(kind: DocumentKind, claims: Claims): Expectation[] {
    switch (kind) {
        case "license":
            return [
                { what: "licence number", type: "id", value: claims.licenseNumber },
                { what: "licence expiry date", type: "date", value: claims.licenseExpiry },
                { what: "driver's name", type: "name", value: claims.driverName }
            ];
        case "rc":
            return [{ what: "vehicle plate", type: "id", value: claims.vehiclePlate }];
        case "insurance":
            return [
                { what: "vehicle plate", type: "id", value: claims.vehiclePlate },
                { what: "insurance expiry date", type: "date", value: claims.insuranceExpiry }
            ];
    }
}

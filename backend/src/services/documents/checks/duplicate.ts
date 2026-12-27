import type { Claims, DocumentChecker, DocumentKind, Finding, Subject } from "../types.ts";

const LABEL: Record<DocumentKind, string> = { license: "licence", rc: "RC", insurance: "insurance" };

/** Where else this exact file was uploaded. Answers "has this file been used by another driver?". */
export type FindElsewhere = (sha256: string, driverId: number) => Promise<{ driverId: number; name: string } | null>;

/** The same file under two names, or reused from another driver's account, is a classic sign of a fake application. */
export class DuplicateChecker implements DocumentChecker {
    readonly name = "duplicate";
    private readonly findElsewhere: FindElsewhere;

    constructor(findElsewhere: FindElsewhere) {
        this.findElsewhere = findElsewhere;
    }

    async check(subject: Subject, _claims: Claims): Promise<Finding[]> {
        const findings: Finding[] = [];
        for (const [kind, hash] of Object.entries(subject.siblings) as [DocumentKind, string][]) {
            if (kind !== subject.kind && hash === subject.sha256) {
                findings.push({ level: "flag", message: `This is the same file as the ${LABEL[kind]} document.` });
            }
        }
        const other = await this.findElsewhere(subject.sha256, subject.driverId);
        if (other)
            findings.push({ level: "flag", message: `This exact file was also uploaded by ${other.name} (driver #${other.driverId}).` });
        return findings;
    }
}

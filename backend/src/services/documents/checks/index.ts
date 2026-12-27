import type { Claims, DocumentChecker, Finding, Subject } from "../types.ts";

/**
 * Runs every checker on one document. A checker that fails must never stop a driver from applying, so a crash becomes
 * a note the admin can see, and the other checks still run.
 */
export async function runCheckers(checkers: DocumentChecker[], subject: Subject, claims: Claims): Promise<Finding[]> {
    const findings: Finding[] = [];
    for (const checker of checkers) {
        try {
            findings.push(...(await checker.check(subject, claims)));
        } catch (err) {
            console.error(`Document check "${checker.name}" failed:`, (err as Error).message);
            findings.push({ level: "note", message: `An automatic check (${checker.name}) could not run on this file.` });
        }
    }
    return findings;
}

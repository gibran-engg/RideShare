import * as db from "../../db/index.ts";
import type { CheckStatus, DocumentKind, Finding } from "./types.ts";

export interface CheckRecord {
    kind: DocumentKind;
    docName: string;
    sha256: string;
    originalBytes: number;
    storedBytes: number;
    status: CheckStatus;
    findings: Finding[];
}

interface Row {
    kind: DocumentKind;
    doc_name: string;
    sha256: string;
    original_bytes: number;
    stored_bytes: number;
    status: CheckStatus;
    findings: string;
}

const fromRow = (row: Row): CheckRecord => ({
    kind: row.kind,
    docName: row.doc_name,
    sha256: row.sha256,
    originalBytes: row.original_bytes,
    storedBytes: row.stored_bytes,
    status: row.status,
    findings: JSON.parse(row.findings) as Finding[]
});

/** Keep the latest result for this driver's document of this kind. */
export async function save(driverId: number, record: CheckRecord): Promise<void> {
    await db.run(
        `INSERT INTO document_checks (driver_user_id, kind, doc_name, sha256, original_bytes, stored_bytes, status, findings)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (driver_user_id, kind) DO UPDATE SET doc_name = excluded.doc_name, sha256 = excluded.sha256,
             original_bytes = excluded.original_bytes, stored_bytes = excluded.stored_bytes, status = excluded.status,
             findings = excluded.findings, checked_at = datetime('now')`,
        driverId,
        record.kind,
        record.docName,
        record.sha256,
        record.originalBytes,
        record.storedBytes,
        record.status,
        JSON.stringify(record.findings)
    );
}

export async function forDriver(driverId: number): Promise<Partial<Record<DocumentKind, CheckRecord>>> {
    const rows = await db.all<Row>("SELECT * FROM document_checks WHERE driver_user_id = ?", driverId);
    return Object.fromEntries(rows.map((row) => [row.kind, fromRow(row)]));
}

/** For the pending list: how many documents of each driver were flagged. */
export async function flagCounts(driverIds: number[]): Promise<Map<number, { flagged: number; matched: number; total: number }>> {
    if (!driverIds.length) return new Map();
    const rows = await db.all<{ driver_user_id: number; status: CheckStatus; n: number }>(
        `SELECT driver_user_id, status, COUNT(*) AS n FROM document_checks
         WHERE driver_user_id IN (${driverIds.map(() => "?").join(", ")}) GROUP BY driver_user_id, status`,
        ...driverIds
    );
    const out = new Map<number, { flagged: number; matched: number; total: number }>();
    for (const row of rows) {
        const entry = out.get(row.driver_user_id) ?? { flagged: 0, matched: 0, total: 0 };
        entry.total += row.n;
        if (row.status === "flagged") entry.flagged += row.n;
        if (row.status === "matched") entry.matched += row.n;
        out.set(row.driver_user_id, entry);
    }
    return out;
}

/** Another driver who uploaded this exact file. */
export async function findOtherDriverWithFile(sha256: string, driverId: number): Promise<{ driverId: number; name: string } | null> {
    const row = await db.one<{ driver_user_id: number; name: string }>(
        `SELECT c.driver_user_id, u.name FROM document_checks c JOIN users u ON u.id = c.driver_user_id
         WHERE c.sha256 = ? AND c.driver_user_id <> ? LIMIT 1`,
        sha256,
        driverId
    );
    return row ? { driverId: row.driver_user_id, name: row.name } : null;
}

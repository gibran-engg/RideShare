import { normalizeId } from "../normalize.ts";
import type { Claims, DocumentChecker, Finding, Subject } from "../types.ts";

// The usual Indian formats. Older licences and unusual plates exist, so a miss is a flag for a human, never a refusal.
const LICENCE = /^[A-Z]{2}\d{2}(19|20)\d{2}\d{7}$/; // MH-02-2020-0011111
const PLATE = /^[A-Z]{2}\d{1,2}[A-Z]{0,3}\d{1,4}$/; // MH02AB1234
const BH_PLATE = /^\d{2}BH\d{4}[A-Z]{1,2}$/; // 22BH1234AA

export class FormatChecker implements DocumentChecker {
    readonly name = "format";

    async check(subject: Subject, claims: Claims): Promise<Finding[]> {
        if (subject.kind === "license") {
            if (LICENCE.test(normalizeId(claims.licenseNumber))) return [];
            return [
                {
                    level: "flag",
                    message: `The licence number (${claims.licenseNumber}) is not in the usual 15-character format. Older licences can differ.`
                }
            ];
        }
        const plate = normalizeId(claims.vehiclePlate);
        if (PLATE.test(plate) || BH_PLATE.test(plate)) return [];
        return [{ level: "flag", message: `The vehicle plate (${claims.vehiclePlate}) is not in a usual Indian format.` }];
    }
}

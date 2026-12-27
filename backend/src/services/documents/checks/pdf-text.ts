import { extractText } from "unpdf";
import { containsDate, containsId, nameInText } from "../normalize.ts";
import { expectationsFor, type Claims, type DocumentChecker, type Finding, type Subject } from "../types.ts";

/**
 * A PDF made by a computer (an insurance certificate, a DigiLocker download) carries its text, which can be read
 * exactly. This looks for what the driver typed. A scanned PDF has no text: that is reported, not guessed at.
 */
export class PdfTextChecker implements DocumentChecker {
    readonly name = "pdf-text";

    async check(subject: Subject, claims: Claims): Promise<Finding[]> {
        if (subject.mimetype !== "application/pdf") return [];
        // pdf.js takes ownership of the bytes it is given, so it gets a copy: the original is stored afterwards.
        const { text } = await extractText(new Uint8Array(subject.bytes), { mergePages: true });
        if (text.replace(/\s/g, "").length < 20) {
            return [
                {
                    level: "note",
                    message: "This PDF has no readable text (it is probably a scan), so nothing in it was checked. Look at it yourself."
                }
            ];
        }
        const findings: Finding[] = [];
        for (const { what, type, value } of expectationsFor(subject.kind, claims)) {
            if (type === "name") {
                const result = nameInText(text, value);
                if (result === "match") findings.push({ level: "match", message: `The ${what} is in the document.` });
                else if (result)
                    findings.push({
                        level: "flag",
                        message: `${result === "partial" ? "Only part of" : "Nothing like"} the ${what} (${value}) is in the document.`
                    });
                continue;
            }
            const found = type === "date" ? containsDate(text, value) : containsId(text, value);
            findings.push(
                found
                    ? { level: "match", message: `The ${what} (${value}) is in the document.` }
                    : { level: "flag", message: `The ${what} the driver typed (${value}) is not in the document.` }
            );
        }
        return findings;
    }
}

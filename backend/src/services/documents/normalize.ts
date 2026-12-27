/**
 * Looking for a known value inside a document's text. We never have to read an unknown value, only to ask whether
 * the one the driver typed is there, which is far easier and works even with rough text.
 */

/** Letters and digits only, upper case: "MH-02 2020 0011111" and "mh0220200011111" become the same. */
export function normalizeId(value: string): string {
    return value.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

export function containsId(text: string, id: string): boolean {
    const wanted = normalizeId(id);
    // Too short to be meaningful: matching "AB1" anywhere proves nothing.
    return wanted.length >= 4 && normalizeId(text).includes(wanted);
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const LONG_MONTHS = [
    "january",
    "february",
    "march",
    "april",
    "may",
    "june",
    "july",
    "august",
    "september",
    "october",
    "november",
    "december"
];

/** Does the text show this YYYY-MM-DD date in any of the ways Indian documents write dates? */
export function containsDate(text: string, iso: string): boolean {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
    if (!match) return false;
    const [, year, month, day] = match as unknown as [string, string, string, string];
    const d = String(Number(day));
    const m = String(Number(month));
    const sep = String.raw`\s*[/\-.\s]\s*`;
    const monthNames = `(?:${MONTHS[Number(month) - 1]}|${LONG_MONTHS[Number(month) - 1]})`;
    const patterns = [
        String.raw`\b0?${d}${sep}0?${m}${sep}${year}\b`, // 15/03/2027, 15-3-2027, 15.03.2027
        String.raw`\b${year}${sep}0?${m}${sep}0?${d}\b`, // 2027-03-15
        String.raw`\b0?${d}${sep}${monthNames}\.?[\s,\-/.]*${year}\b`, // 15 Mar 2027, 15-March-2027
        String.raw`\b${monthNames}\.?\s*0?${d},?\s*${year}\b` // March 15, 2027
    ];
    return patterns.some((pattern) => new RegExp(pattern, "i").test(text));
}

/** "match" when every name part of 3+ letters is in the text, "partial" when some are, "none", or null when there is nothing to look for. */
export function nameInText(text: string, name: string): "match" | "partial" | "none" | null {
    const parts = name
        .toLowerCase()
        .split(/[^a-z]+/)
        .filter((part) => part.length >= 3);
    if (!parts.length) return null;
    const lower = text.toLowerCase();
    const found = parts.filter((part) => lower.includes(part)).length;
    return found === parts.length ? "match" : found > 0 ? "partial" : "none";
}

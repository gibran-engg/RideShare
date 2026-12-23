/**
 * One line per event. In production each line is a JSON object (the hosting platform's log viewer can
 * filter on its fields: requestId, status, ms); while developing it is plain text and only the
 * interesting requests (errors, slow ones) are printed, so the terminal stays readable.
 */
type Level = "info" | "warn" | "error";

const json = process.env.NODE_ENV === "production" || process.env.LOG_FORMAT === "json";
// Tests stay quiet unless asked.
const quiet = process.env.NODE_ENV === "test" && !process.env.LOG_REQUESTS;

export function log(level: Level, message: string, fields: Record<string, unknown> = {}): void {
    if (quiet) return;
    const write = level === "error" ? console.error : level === "warn" ? console.warn : console.log;
    if (json) {
        write(JSON.stringify({ time: new Date().toISOString(), level, message, ...fields }));
    } else {
        const extra = Object.entries(fields)
            .map(([key, value]) => `${key}=${value}`)
            .join(" ");
        write(extra ? `${message} ${extra}` : message);
    }
}

/** Whether requests are logged one by one (production) or only when something is wrong or slow. */
export const logEveryRequest = json;

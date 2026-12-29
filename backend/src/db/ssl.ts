import fs from "node:fs";
import tls from "node:tls";

export interface SslSettings {
    /** Check who is on the other end (the certificate chain and the host name). On unless switched off. */
    verify: boolean;
    /** PEM files of extra certificate authorities to trust, on top of the ones Node already knows. */
    extraCaFiles: string[];
}

/** A database on this machine needs no TLS. */
export function isLocalDatabase(url: string): boolean {
    return /@(localhost|127\.0\.0\.1|\[::1\])[:/]/.test(url);
}

/**
 * How to connect to a database over the network. TLS does two jobs: it scrambles the traffic, and it proves the server is
 * who it says it is. Skipping the second (rejectUnauthorized: false) lets anyone on the path pose as the database and read
 * the password and the data. Supabase signs its certificates with its own authority, which Node does not know, so that
 * authority's root certificate is trusted *in addition to* Node's own list. Trusting only that root, not "anything", is
 * what keeps the check real.
 */
export function sslOptions(url: string, settings: SslSettings): tls.ConnectionOptions | undefined {
    if (isLocalDatabase(url)) return undefined;
    if (!settings.verify) return { rejectUnauthorized: false };
    return {
        rejectUnauthorized: true,
        // Giving `ca` replaces Node's built-in list, so that list goes back in: other hosts (public authorities) keep working.
        ca: [...tls.rootCertificates, ...settings.extraCaFiles.map(readCertificate)]
    };
}

function readCertificate(file: string): string {
    try {
        return fs.readFileSync(file, "utf8");
    } catch (err) {
        throw new Error(`Cannot read the database certificate file ${file}: ${(err as Error).message}`, { cause: err });
    }
}

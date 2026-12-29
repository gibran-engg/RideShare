import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import tls from "node:tls";
import type { AddressInfo } from "node:net";
import { isLocalDatabase, sslOptions } from "../../src/db/ssl.ts";

const REMOTE = "postgresql://user:pw@db.example.com:5432/postgres";

let hasOpenssl = true;
try {
    execFileSync("openssl", ["version"], { stdio: "ignore" });
} catch {
    hasOpenssl = false;
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rideshare-ssl-"));
const openssl = (...args: string[]) => execFileSync("openssl", args, { cwd: dir, stdio: "ignore" });

/** A certificate authority, and a server certificate for localhost that it signed. */
function makeAuthority(name: string) {
    openssl(
        "req",
        "-x509",
        "-newkey",
        "rsa:2048",
        "-nodes",
        "-keyout",
        `${name}.key`,
        "-out",
        `${name}.crt`,
        "-days",
        "2",
        "-subj",
        `/CN=${name}`,
        "-addext",
        "basicConstraints=critical,CA:TRUE",
        "-addext",
        "keyUsage=critical,keyCertSign,cRLSign"
    );
    openssl(
        "req",
        "-newkey",
        "rsa:2048",
        "-nodes",
        "-keyout",
        `${name}-server.key`,
        "-out",
        `${name}-server.csr`,
        "-subj",
        "/CN=localhost"
    );
    fs.writeFileSync(path.join(dir, `${name}.ext`), "subjectAltName=DNS:localhost,IP:127.0.0.1\nbasicConstraints=CA:FALSE\n");
    openssl(
        "x509",
        "-req",
        "-in",
        `${name}-server.csr`,
        "-CA",
        `${name}.crt`,
        "-CAkey",
        `${name}.key`,
        "-CAcreateserial",
        "-out",
        `${name}-server.crt`,
        "-days",
        "2",
        "-extfile",
        `${name}.ext`
    );
    return {
        ca: path.join(dir, `${name}.crt`),
        key: fs.readFileSync(path.join(dir, `${name}-server.key`)),
        cert: fs.readFileSync(path.join(dir, `${name}-server.crt`))
    };
}

/** Try to open a TLS connection the way the database driver would, to a server presenting `serverCert`. */
async function connect(
    options: tls.ConnectionOptions | undefined,
    server: { key: Buffer; cert: Buffer },
    servername = "localhost"
): Promise<"connected" | string> {
    const listener = tls.createServer({ key: server.key, cert: server.cert }, (socket) => socket.end());
    await new Promise<void>((resolve) => listener.listen(0, "127.0.0.1", resolve));
    try {
        return await new Promise((resolve) => {
            const socket = tls.connect({ host: "127.0.0.1", port: (listener.address() as AddressInfo).port, servername, ...options });
            socket.once("secureConnect", () => {
                socket.destroy();
                resolve("connected");
            });
            socket.once("error", (err) => resolve((err as NodeJS.ErrnoException).code ?? err.message));
        });
    } finally {
        listener.close();
    }
}

await test("a database on this machine uses no TLS", () => {
    for (const url of ["postgresql://u:p@localhost:5432/x", "postgresql://u:p@127.0.0.1/x", "postgresql://u:p@[::1]:5432/x"]) {
        assert.ok(isLocalDatabase(url));
        assert.equal(sslOptions(url, { verify: true, extraCaFiles: [] }), undefined);
    }
    assert.ok(!isLocalDatabase(REMOTE));
});

await test("verification can be switched off on purpose, and only on purpose", () => {
    assert.deepEqual(sslOptions(REMOTE, { verify: false, extraCaFiles: [] }), { rejectUnauthorized: false });
    const on = sslOptions(REMOTE, { verify: true, extraCaFiles: [] })!;
    assert.equal(on.rejectUnauthorized, true);
    assert.ok(Array.isArray(on.ca) && on.ca.length > 100, "Node's own list of authorities stays trusted, so ordinary hosts keep working");
});

await test("a missing certificate file is a clear start-up error, not a silent downgrade", () => {
    assert.throws(
        () => sslOptions(REMOTE, { verify: true, extraCaFiles: [path.join(dir, "nope.crt")] }),
        /Cannot read the database certificate file/
    );
});

await test("the Supabase root certificate in the repo is the one that was checked", () => {
    const pem = fs.readFileSync(new URL("../../certs/supabase-root-2021-ca.crt", import.meta.url), "utf8");
    const x509 = new crypto.X509Certificate(pem);
    assert.match(x509.subject, /O=Supabase Inc\nCN=Supabase Root 2021 CA$/);
    assert.equal(x509.issuer, x509.subject, "it is a root: it signed itself");
    assert.equal(x509.fingerprint256, "80:70:25:AD:50:D4:ED:21:9D:2C:9C:7D:29:9C:00:4F:82:4E:B0:0C:F7:F6:5A:FE:F6:07:D0:7B:72:E6:CA:FA");
    assert.ok(new Date(x509.validTo) > new Date(), "it has not expired (it runs out in April 2031: replace it before then)");
});

await test(
    "real handshakes: only a server signed by the trusted authority, under its own name, is accepted",
    { skip: !hasOpenssl && "openssl is not installed" },
    async () => {
        const trusted = makeAuthority("trusted");
        const stranger = makeAuthority("stranger");
        const pinned = sslOptions(REMOTE, { verify: true, extraCaFiles: [trusted.ca] });

        assert.equal(await connect(pinned, trusted), "connected", "signed by the authority we trust");
        assert.notEqual(
            await connect(pinned, stranger),
            "connected",
            "signed by an authority we never chose: refused (someone posing as the database)"
        );
        assert.notEqual(
            await connect(sslOptions(REMOTE, { verify: true, extraCaFiles: [] }), trusted),
            "connected",
            "an authority Node does not know, and we did not add: refused"
        );
        assert.equal(
            await connect(pinned, trusted, "other.example.com"),
            "ERR_TLS_CERT_ALTNAME_INVALID",
            "the right authority but the wrong name: refused"
        );
        assert.equal(
            await connect(sslOptions(REMOTE, { verify: false, extraCaFiles: [] }), stranger),
            "connected",
            "the opt-out really does trust anyone (that is why it is not the default)"
        );
    }
);

test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

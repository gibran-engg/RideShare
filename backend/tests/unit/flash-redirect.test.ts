import "../helpers/env.ts";
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import session from "express-session";
import { flash } from "../../src/shared/security.ts";

/** A session store whose writes take a while, like a database on another continent. */
class SlowStore extends session.MemoryStore {
    override set(sid: string, data: session.SessionData, callback?: (err?: unknown) => void): void {
        setTimeout(() => super.set(sid, data, callback), 150);
    }
}

await test("a flash message survives a redirect even when the session store is slow", async () => {
    const app = express();
    app.use(session({ secret: "test", resave: false, saveUninitialized: false, store: new SlowStore() }));
    app.use(flash);
    app.post("/approve", (req, res) => {
        req.flash!("success", "Driver approved");
        res.redirect("/drivers");
    });
    app.get("/drivers", (_req, res) => {
        res.send(`messages: ${JSON.stringify(res.locals.flash)}`);
    });
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
        // Like a browser: follow the redirect the moment its headers arrive.
        const first = await fetch(`${base}/approve`, { method: "POST", redirect: "manual" });
        const cookie = first.headers
            .getSetCookie()
            .map((c) => c.split(";")[0])
            .join("; ");
        assert.equal(first.status, 302);
        const page = await fetch(`${base}${first.headers.get("location")}`, { headers: { cookie } });
        assert.match(await page.text(), /Driver approved/);
    } finally {
        server.close();
    }
});

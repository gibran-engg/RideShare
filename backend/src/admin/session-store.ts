import session from "express-session";
import type { SessionData } from "express-session";
import config from "../config.ts";
import * as db from "../db/index.ts";

const DAY_MS = 24 * 60 * 60 * 1000;

type Callback = (err?: unknown, value?: SessionData | null) => void;

/** express-session store backed by the shared database. */
class DatabaseStore extends session.Store {
    private pruneTimer: NodeJS.Timeout;

    constructor() {
        super();
        this.pruneTimer = setInterval(() => void this.prune(), 15 * 60 * 1000);
        this.pruneTimer.unref();
    }

    private expiry(sess: SessionData): number {
        const expires = sess?.cookie?.expires;
        return expires ? new Date(expires).getTime() : Date.now() + DAY_MS;
    }

    override get(sid: string, callback: Callback): void {
        db.one<{ sess: string; expires: number }>("SELECT sess, expires FROM sessions WHERE sid = ?", sid).then(
            (row) => callback(null, !row || row.expires < Date.now() ? null : (JSON.parse(row.sess) as SessionData)),
            (err) => callback(err)
        );
    }

    override set(sid: string, sess: SessionData, callback: (err?: unknown) => void = () => {}): void {
        db.run(
            `INSERT INTO sessions (sid, sess, expires) VALUES (?, ?, ?)
             ON CONFLICT(sid) DO UPDATE SET sess = excluded.sess, expires = excluded.expires`,
            sid,
            JSON.stringify(sess),
            this.expiry(sess)
        ).then(
            () => callback(null),
            (err) => callback(err)
        );
    }

    override touch(sid: string, sess: SessionData, callback: (err?: unknown) => void = () => {}): void {
        db.run("UPDATE sessions SET expires = ? WHERE sid = ?", this.expiry(sess), sid).then(
            () => callback(null),
            (err) => callback(err)
        );
    }

    override destroy(sid: string, callback: (err?: unknown) => void = () => {}): void {
        db.run("DELETE FROM sessions WHERE sid = ?", sid).then(
            () => callback(null),
            (err) => callback(err)
        );
    }

    async prune(): Promise<void> {
        try {
            await db.run("DELETE FROM sessions WHERE expires < ?", Date.now());
        } catch (err) {
            console.error("Session prune failed:", (err as Error).message);
        }
    }
}

/**
 * Apps on localhost share cookies across ports, so each app must use its own cookie name.
 * SameSite=Lax still sends the cookie on the provider's top-level redirect back to the callback.
 */
export function sessionMiddleware(cookieName: string) {
    return session({
        name: cookieName,
        secret: config.sessionSecret,
        store: new DatabaseStore(),
        resave: false,
        saveUninitialized: false,
        rolling: true,
        cookie: {
            httpOnly: true,
            sameSite: "lax",
            // Only over HTTPS: a production build tried on http://localhost (docker run, npm start) would otherwise lose its session cookie and bounce the sign-in back to the login page.
            secure: config.isProduction && config.urls.admin.startsWith("https:"),
            maxAge: 7 * DAY_MS
        }
    });
}

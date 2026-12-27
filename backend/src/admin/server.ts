import type { NextFunction, Request, Response } from "express";
import { AppError } from "../shared/errors.ts";
import * as activity from "../services/activity/service.ts";
import * as auth from "../services/auth/oidc.ts";
import * as supabase from "../services/auth/supabase.ts";
import config from "../config.ts";
import { isMain } from "../shared/is-main.ts";
import * as security from "../shared/security.ts";
import * as users from "../services/users/service.ts";
import type { IdentityProfile } from "../services/users/service.ts";
import * as web from "./web-app.ts";
import router from "./routes.ts";

const app = web.createWebApp({
    name: "RideShare Admin",
    cookieName: "rideshare-admin.sid"
});

// Admin decisions (approvals, suspensions, refunds) appear on the affected user's timeline.
activity.startRecording();

/**
 * Who may use the admin app is decided in Auth0: the "admin" role, which reaches us in the signed ID
 * token. The session only lasts as long as that token, so removing the role in Auth0 takes effect at
 * the next sign-in at the latest; suspending the account here takes effect at once.
 */
app.use(async (req: Request, res: Response, next: NextFunction) => {
    const adminId = req.session.adminId;
    if (!adminId) return next();
    const user = await users.getById(adminId);
    if (!user || user.status !== "active" || !req.session.adminUntil || req.session.adminUntil <= Date.now()) {
        return req.session.destroy(() => res.redirect("/login"));
    }
    req.admin = user;
    res.locals.currentUser = user;
    res.locals.adminAccess = {
        provider: config.identity.provider,
        roles: req.session.adminRoles ?? ["admin"],
        until: req.session.adminUntil
    };
    next();
});

/** Lets a verified identity into the admin console, or throws why not. Runs on a freshly regenerated session. */
async function admit(req: Request, profile: IdentityProfile, expiresAt: number): Promise<void> {
    if (!profile.roles?.includes("admin")) {
        throw new AppError("FORBIDDEN", `${profile.email || "This account"} doesn't have the admin role.`);
    }
    const { user } = await users.signIn(profile, "admin");
    if (user.status !== "active") throw new AppError("FORBIDDEN", "This account is suspended.");
    req.session.adminId = user.id;
    req.session.adminUntil = expiresAt;
    req.session.adminRoles = [...profile.roles];
}

app.use(
    auth.createAuthRouter({
        appKey: "admin",
        baseUrl: config.urls.admin,
        async onSignIn(req, profile, { returnTo, expiresAt }) {
            await admit(req, profile, expiresAt);
            return returnTo || "/";
        }
    })
);

/**
 * Supabase has no hosted page to send admins to (and no confidential OIDC client for this site), so the login form
 * posts an email and password here; the token Supabase returns is verified like any API token and must carry the
 * admin role in app_metadata. Google is not offered for admins on purpose: one password-protected door to watch.
 */
app.post("/login", security.rateLimit({ windowMs: 10 * 60 * 1000, max: 10 }), async (req, res, next) => {
    if (config.identity.provider !== "supabase") return next();
    try {
        const { token, info } = await supabase.passwordSignIn(String(req.body?.email ?? "").trim(), String(req.body?.password ?? ""));
        const profile: IdentityProfile = {
            provider: "supabase",
            subject: token.subject,
            email: info.email ? info.email.toLowerCase() : null,
            emailVerified: info.email_verified === true,
            name: info.name || null,
            picture: info.picture || null,
            roles: token.roles
        };
        const returnTo = security.safeReturnTo(req.body?.returnTo, "/");
        await new Promise<void>((resolve, reject) => req.session.regenerate((err) => (err ? reject(err) : resolve())));
        await admit(req, profile, token.expiresAt);
        await new Promise<void>((resolve, reject) => req.session.save((err) => (err ? reject(err) : resolve())));
        res.redirect(returnTo);
    } catch (err) {
        if (err instanceof AppError && err.status < 500) {
            req.flash!("error", err.message);
            return res.redirect("/login");
        }
        next(err);
    }
});

app.get("/login", (req, res) => {
    if (req.admin) return res.redirect("/");
    res.render("login", {
        title: "Admin sign-in",
        bare: true,
        bodyClass: "auth-page",
        providers: auth.enabledProviders(),
        passwordLogin: config.identity.provider === "supabase",
        providerName: config.identity.provider === "supabase" ? "Supabase" : "Auth0",
        returnTo: security.safeReturnTo(req.query.returnTo, "")
    });
});

app.use((req, res, next) => {
    if (req.admin) return next();
    if (req.method === "GET") return res.redirect(`/login?returnTo=${encodeURIComponent(req.originalUrl)}`);
    res.redirect("/login");
});

app.use(router);

app.use(security.notFound);
app.use(security.errorHandler);

if (isMain(import.meta.url)) {
    web.listen(app, config.ports.admin, "RideShare Admin app");
}

export default app;

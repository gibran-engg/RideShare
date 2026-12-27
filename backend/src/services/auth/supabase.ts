import config from "../../config.ts";
import { AppError } from "../../shared/errors.ts";
import * as jwt from "./jwt.ts";
import type { AccessToken } from "./jwt.ts";

/** What Supabase's /auth/v1/user and password-login answers say about a person. */
export interface SupabaseUser {
    id?: string;
    email?: string;
    email_confirmed_at?: string | null;
    user_metadata?: Record<string, unknown>;
}

export interface UserInfo {
    sub?: string;
    email?: string;
    email_verified?: boolean;
    name?: string;
    picture?: string;
}

/** Supabase's "who is this token" answer, shaped like the OIDC userinfo the other providers give. */
export function fromSupabase(user: SupabaseUser): UserInfo {
    const meta = user.user_metadata ?? {};
    const text = (value: unknown) => (typeof value === "string" && value ? value : undefined);
    return {
        sub: user.id,
        email: user.email,
        // Set by Supabase only after the address was confirmed (a link in an email, or Google vouching for it).
        email_verified: Boolean(user.email_confirmed_at),
        name: text(meta.full_name) ?? text(meta.name),
        picture: text(meta.avatar_url) ?? text(meta.picture)
    };
}

/**
 * Email + password sign-in on the server's behalf, for the admin console (the web app talks to Supabase itself).
 * The access token that comes back is verified exactly like one sent to the API, so the roles in it are trustworthy.
 */
export async function passwordSignIn(email: string, password: string): Promise<{ token: AccessToken; info: UserInfo }> {
    if (!email || !password) throw new AppError("BAD_REQUEST", "Enter your email and password.");
    let res: Response;
    try {
        res = await fetch(`${config.identity.issuer}/token?grant_type=password`, {
            method: "POST",
            headers: { apikey: config.identity.appClientId, "content-type": "application/json" },
            body: JSON.stringify({ email, password }),
            signal: AbortSignal.timeout(8000)
        });
    } catch (err) {
        console.error("Supabase password sign-in unreachable:", (err as Error).message);
        throw new AppError("SERVICE_UNAVAILABLE", "Sign-in is unreachable right now. Please try again.");
    }
    if (res.status >= 500) throw new AppError("SERVICE_UNAVAILABLE", "Sign-in is unreachable right now. Please try again.");
    const body = (await res.json().catch(() => ({}))) as { access_token?: string; user?: SupabaseUser };
    if (!res.ok || !body.access_token) throw new AppError("UNAUTHENTICATED", "That email and password don't match.");
    const token = await jwt.verifyAccessToken(body.access_token);
    if (!token) throw new AppError("UNAUTHENTICATED", "That sign-in could not be verified.");
    return { token, info: fromSupabase(body.user ?? {}) };
}

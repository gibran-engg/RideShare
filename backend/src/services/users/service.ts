import config from "../../config.ts";
import * as db from "../../db/index.ts";
import { AppError } from "../../shared/errors.ts";
import { bus } from "../../shared/events.ts";
import * as driversRepo from "../drivers/repository.ts";
import * as repo from "./repository.ts";
import type { Role, UserRow, UserStatus } from "../../shared/types.ts";
import * as audit from "../audit/audit.ts";
import * as otp from "./otp.ts";

export const getById = repo.getById;
export const getByEmail = repo.getByEmail;
export const list = repo.list;

export async function getByIdentity(provider: string, subject: string): Promise<UserRow | null> {
    const identity = await repo.findIdentity(provider, subject);
    return identity ? repo.getById(identity.user_id) : null;
}

export interface IdentityProfile {
    provider: string;
    subject: string;
    email: string | null;
    emailVerified?: boolean;
    name?: string | null;
    picture?: string | null;
    /** Roles from the identity provider's token (admin, rider, driver). */
    roles?: readonly string[];
}

/**
 * Resolve the local account for an OAuth/OIDC sign-in.
 * 1. Known (provider, subject) -> that user.
 * 2. Otherwise a verified email links to an existing account with the same email.
 * 3. Otherwise a new account is created (onboarding happens next).
 * An unverified email can create an account but never take over an existing one.
 */
export async function findOrCreateFromIdentity(profile: IdentityProfile): Promise<{ user: UserRow; isNew: boolean }> {
    const { provider, subject, email, emailVerified, name = null, picture = null } = profile;
    if (!subject) throw new AppError("BAD_REQUEST", "The sign-in provider did not return an account id.");
    if (!email) throw new AppError("FORBIDDEN", "Your sign-in account needs an email address.");

    const attempt = () =>
        db.transaction(async () => {
            const identity = await repo.findIdentity(provider, subject);
            let userId: number;
            let isNew = false;

            if (identity) {
                userId = identity.user_id;
            } else {
                const existing = await repo.getByEmail(email);
                if (existing) {
                    if (emailVerified !== true) {
                        throw new AppError("FORBIDDEN", "Verify your email address with the sign-in service first (check your inbox).");
                    }
                    userId = existing.id;
                } else {
                    userId = await repo.insert(email, name, picture);
                    isNew = true;
                }
                await repo.linkIdentity(userId, provider, subject, email);
            }
            await repo.recordLogin(userId, name, picture);
            return { user: (await repo.getById(userId))!, isNew };
        });
    try {
        return await attempt();
    } catch (err) {
        // Two first sign-ins of the same person at once: the database refused the second copy. By now the first
        // has committed, so doing it again finds the account.
        if (db.isUniqueViolation(err)) return attempt();
        throw err;
    }
}

/** Sign-in from one of the apps: resolves the account and records the event. */
export async function signIn(profile: IdentityProfile, app: string): Promise<{ user: UserRow; isNew: boolean }> {
    const result = await findOrCreateFromIdentity(profile);
    await bus.emit("user.signed_in", { userId: result.user.id, provider: profile.provider, app, isNew: result.isNew });
    return result;
}

/**
 * Auth0 roles are the source of truth for rider/driver: when one is assigned, the account uses it
 * (onboarding then skips the choice). Without one, the user picks during onboarding.
 */
export async function applyRoles(user: UserRow, roles: readonly string[]): Promise<UserRow> {
    const appRoles = (["rider", "driver"] as const).filter((role) => roles.includes(role));
    if (appRoles.length !== 1 || user.role === appRoles[0]) return user;
    await repo.setRole(user.id, appRoles[0]!);
    return (await repo.getById(user.id))!;
}

/** The app throws its tokens away; JWTs can't be revoked here, they just expire. */
export async function signOut(userId: number): Promise<void> {
    await bus.emit("user.signed_out", { userId });
}

export type OnboardingStep = "profile" | "verify" | "driver" | "pending" | "rejected" | "ready";

/** Which onboarding step the app should show next. */
export async function onboardingStep(user: UserRow): Promise<OnboardingStep> {
    if (!user.role || !user.name || !user.phone) return "profile";
    if (config.phoneVerification && !user.phone_verified) return "verify";
    if (user.role === "rider") return "ready";
    const driver = await driversRepo.get(user.id);
    if (!driver) return "driver";
    if (driver.verification_status === "pending") return "pending";
    if (driver.verification_status === "rejected") return "rejected";
    return "ready";
}

export async function saveProfile(userId: number, profile: { name: string; phone: string; role: Role }): Promise<UserRow> {
    const user = await repo.getById(userId);
    if (!user) throw new AppError("NOT_FOUND", "User not found.");
    if (user.role && user.role !== profile.role) {
        throw new AppError("BAD_REQUEST", "Your account type can't be changed after it's chosen.");
    }
    await repo.saveProfile(userId, profile, user.phone !== profile.phone);
    const saved = (await repo.getById(userId))!;
    if (config.phoneVerification) {
        if (!saved.phone_verified) await otp.issue(userId, profile.phone);
    } else if (saved.role === "rider") {
        // No SMS step: a rider is finished as soon as the profile is saved.
        await repo.completeOnboarding(userId);
    }
    await bus.emit("user.profile_saved", { userId, role: profile.role });
    return saved;
}

export async function verifyPhone(user: UserRow, code: unknown): Promise<void> {
    const result = await otp.verify(user.id, user.phone, String(code ?? "").trim());
    if (!result.ok) throw new AppError("OTP_INVALID", result.reason);
    await repo.markPhoneVerified(user.id);
    if (user.role === "rider") await repo.completeOnboarding(user.id);
    await bus.emit("user.phone_verified", { userId: user.id });
}

export async function resendCode(user: UserRow): Promise<void> {
    if (!user.phone) throw new AppError("BAD_REQUEST", "Add your phone number first.");
    if (!(await otp.issue(user.id, user.phone))) {
        throw new AppError("RATE_LIMITED", "Please wait 30 seconds before asking for another code.");
    }
}

export const completeOnboarding = repo.completeOnboarding;
export const markPhoneVerified = repo.markPhoneVerified;

/**
 * Admin suspends or reinstates a user. A suspended user's still-valid JWTs stop working at once,
 * because every API request and live-update check loads the account and checks its status.
 */
export async function setStatus(userId: number, status: UserStatus, adminId: number): Promise<void> {
    if (!(await repo.setStatus(userId, status))) throw new AppError("NOT_FOUND", "User not found.");
    if (status === "suspended") await driversRepo.setOnline(userId, false);
    await audit.log(adminId, status === "suspended" ? "user.suspend" : "user.reinstate", "user", userId);
    await bus.emit("user.status_changed", { userId, status, actorId: adminId });
}

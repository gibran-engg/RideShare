import * as db from "../../db/index.ts";
import type { Role, UserListRow, UserRow, UserStatus } from "../../shared/types.ts";

export async function getById(id: number): Promise<UserRow | null> {
    return (await db.one<UserRow>("SELECT * FROM users WHERE id = ?", id)) ?? null;
}

export async function getByEmail(email: string): Promise<UserRow | null> {
    return (await db.one<UserRow>("SELECT * FROM users WHERE lower(email) = lower(?)", email)) ?? null;
}

export async function findIdentity(provider: string, subject: string): Promise<{ user_id: number } | null> {
    return (
        (await db.one<{ user_id: number }>("SELECT user_id FROM identities WHERE provider = ? AND subject = ?", provider, subject)) ?? null
    );
}

export function insert(email: string, name: string | null, picture: string | null): Promise<number> {
    return db.insert("INSERT INTO users (email, name, picture) VALUES (?, ?, ?)", email, name, picture);
}

export async function linkIdentity(userId: number, provider: string, subject: string, email: string): Promise<void> {
    await db.run("INSERT INTO identities (user_id, provider, subject, email) VALUES (?, ?, ?, ?)", userId, provider, subject, email);
}

export async function recordLogin(userId: number, name: string | null, picture: string | null): Promise<void> {
    await db.run(
        `UPDATE users SET last_login_at = datetime('now'),
                name = COALESCE(name, ?), picture = COALESCE(?, picture)
         WHERE id = ?`,
        name,
        picture,
        userId
    );
}

export async function saveProfile(
    userId: number,
    profile: { name: string; phone: string; role: Role },
    resetPhoneVerification: boolean
): Promise<void> {
    await db.run(
        `UPDATE users SET name = ?, phone = ?, role = ?,
                phone_verified = CASE WHEN ? = 1 THEN 0 ELSE phone_verified END,
                updated_at = datetime('now')
         WHERE id = ?`,
        profile.name,
        profile.phone,
        profile.role,
        resetPhoneVerification ? 1 : 0,
        userId
    );
}

export async function setRole(userId: number, role: Role): Promise<void> {
    await db.run("UPDATE users SET role = ?, updated_at = datetime('now') WHERE id = ?", role, userId);
}

export async function markPhoneVerified(userId: number): Promise<void> {
    await db.run("UPDATE users SET phone_verified = 1, updated_at = datetime('now') WHERE id = ?", userId);
}

export async function completeOnboarding(userId: number): Promise<void> {
    await db.run("UPDATE users SET onboarding_complete = 1, updated_at = datetime('now') WHERE id = ?", userId);
}

export async function setStatus(userId: number, status: UserStatus): Promise<boolean> {
    return (await db.run("UPDATE users SET status = ?, updated_at = datetime('now') WHERE id = ?", status, userId)) > 0;
}

export function list({ search = "", role = "" }: { search?: string; role?: Role | "" } = {}): Promise<UserListRow[]> {
    const like = `%${search}%`;
    return db.all<UserListRow>(
        `SELECT u.*, d.verification_status,
                (SELECT COUNT(*) FROM rides r WHERE r.rider_id = u.id OR r.driver_id = u.id) AS ride_count
         FROM users u LEFT JOIN drivers d ON d.user_id = u.id
         WHERE (? = '' OR u.name ILIKE ? OR u.email ILIKE ? OR u.phone ILIKE ?)
           AND (? = '' OR u.role = ?)
         ORDER BY u.id DESC LIMIT 200`,
        search,
        like,
        like,
        like,
        role,
        role
    );
}

// ---- Phone verification codes ----

export interface OtpRow {
    id: number;
    phone: string;
    code_hash: string;
    expires_at: number;
    attempts: number;
}

export async function lastOtpSentAt(userId: number): Promise<number | null> {
    const row = await db.one<{ created_at: number }>("SELECT created_at FROM otp_codes WHERE user_id = ? ORDER BY id DESC LIMIT 1", userId);
    return row?.created_at ?? null;
}

/** Invalidates earlier codes and stores the new one. */
export function replaceOtp(userId: number, phone: string, codeHash: string, expiresAt: number): Promise<void> {
    return db.transaction(async () => {
        await db.run("UPDATE otp_codes SET consumed = 1 WHERE user_id = ? AND consumed = 0", userId);
        await db.run(
            "INSERT INTO otp_codes (user_id, phone, code_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?)",
            userId,
            phone,
            codeHash,
            expiresAt,
            Date.now()
        );
    });
}

export async function currentOtp(userId: number): Promise<OtpRow | null> {
    return (await db.one<OtpRow>("SELECT * FROM otp_codes WHERE user_id = ? AND consumed = 0 ORDER BY id DESC LIMIT 1", userId)) ?? null;
}

export async function recordOtpFailure(id: number): Promise<void> {
    await db.run("UPDATE otp_codes SET attempts = attempts + 1 WHERE id = ?", id);
}

export async function consumeOtp(id: number): Promise<void> {
    await db.run("UPDATE otp_codes SET consumed = 1 WHERE id = ?", id);
}

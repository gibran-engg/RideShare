import config from "../../config.ts";
import { AppError } from "../../shared/errors.ts";
import { bus } from "../../shared/events.ts";
import * as repo from "./repository.ts";
import type { DriverSubmission } from "./repository.ts";
import type { DriverRow, Point, VerificationStatus } from "../../shared/types.ts";
import * as audit from "../audit/audit.ts";
import * as geo from "../places/service.ts";
import * as sms from "../notifications/sms.ts";

export type { DriverSubmission };
export const get = repo.get;
export const list = repo.list;

/** Today in India as YYYY-MM-DD, for comparing document expiry dates. */
function indiaToday(): string {
    return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
}

type Uploads = { licenseDoc?: string | null; rcDoc?: string | null; insuranceDoc?: string | null };

function assertSubmittable(existing: DriverRow | null, data: DriverSubmission): void {
    if (existing && existing.verification_status === "approved") {
        throw new AppError("CONFLICT", "Your driver profile is already approved.");
    }
    if (data.licenseExpiry <= indiaToday()) throw new AppError("VALIDATION_FAILED", "Your driving licence has expired. Renew it first.");
    if (data.insuranceExpiry <= indiaToday()) {
        throw new AppError("VALIDATION_FAILED", "Your vehicle insurance has expired. Renew it first.");
    }
}

/** The same refusals as `submit`, without saving anything: so uploaded files are not stored for an application that will be turned down. */
export async function canSubmit(userId: number, data: DriverSubmission): Promise<void> {
    assertSubmittable(await repo.get(userId), data);
}

/** Create or resubmit a driver's licence, vehicle, insurance and documents for verification. */
export async function submit(userId: number, data: DriverSubmission, docs: Uploads): Promise<DriverRow> {
    const existing = await repo.get(userId);
    assertSubmittable(existing, data);

    const licenseDoc = docs.licenseDoc || existing?.license_doc;
    const rcDoc = docs.rcDoc || existing?.rc_doc;
    const insuranceDoc = docs.insuranceDoc || existing?.insurance_doc;
    if (!licenseDoc || !rcDoc || !insuranceDoc) {
        throw new AppError("VALIDATION_FAILED", "Please upload your driving licence, vehicle RC and insurance.");
    }

    await repo.upsert(userId, data, { licenseDoc, rcDoc, insuranceDoc });
    await audit.log(userId, "driver.submit", "driver", userId);
    await bus.emit("driver.submitted", { userId });
    return (await repo.get(userId))!;
}

export async function requireApproved(userId: number): Promise<DriverRow> {
    const driver = await repo.get(userId);
    if (!driver || driver.verification_status !== "approved") {
        throw new AppError("DRIVER_NOT_APPROVED", "Your driver profile isn't approved yet.");
    }
    return driver;
}

/** Latest GPS position reported by the driver's phone or browser. */
// No car does this: a "teleport" between two reports means a faked GPS position. Not enforced in the demo,
// where drivers pick their position by hand.
const MAX_PLAUSIBLE_KMH = 250;
const JUMP_CHECK_WINDOW_MS = 10 * 60 * 1000;

function rejectImpossibleJump(driver: DriverRow | null, point: Point): void {
    if (config.demoMode || !config.isProduction) return;
    if (!driver || driver.lat == null || driver.lng == null || !driver.location_updated_at) return;
    const elapsedMs = Date.now() - Date.parse(`${driver.location_updated_at.replace(" ", "T")}Z`);
    if (!(elapsedMs >= 0) || elapsedMs > JUMP_CHECK_WINDOW_MS) return;
    const km = geo.haversineKm({ lat: driver.lat, lng: driver.lng }, point);
    const hours = Math.max(elapsedMs, 1000) / 3_600_000;
    if (km > 0.5 && km / hours > MAX_PLAUSIBLE_KMH)
        throw new AppError("VALIDATION_FAILED", "That location doesn't look right. Check your GPS.");
}

export async function setLocation(userId: number, point: Point): Promise<void> {
    await requireApproved(userId);
    if (!geo.isPoint(point)) throw new AppError("VALIDATION_FAILED", "Invalid location.");
    rejectImpossibleJump(await repo.get(userId), point);
    await repo.setLocation(userId, point.lat, point.lng);
    await bus.emit("driver.location_updated", { userId });
}

export const secondsOnlineToday = repo.secondsOnlineToday;

/** Online drivers within `radiusKm` of a point, nearest first: what a rider sees as "cabs nearby". */
export async function onlineNear(point: Point, radiusKm: number): Promise<(DriverRow & { distance_km: number })[]> {
    if (!geo.isPoint(point)) throw new AppError("VALIDATION_FAILED", "Invalid location.");
    return (await repo.onlineWithLocation(config.dispatch.driverFreshSeconds))
        .map((driver) => ({ ...driver, distance_km: Math.round(geo.haversineKm(point, { lat: driver.lat!, lng: driver.lng! }) * 10) / 10 }))
        .filter((driver) => driver.distance_km <= radiusKm)
        .sort((a, b) => a.distance_km - b.distance_km);
}

/** Online drivers who stopped reporting a position, so riders and requests no longer rely on them. */
export const staleOnlineIds = () => repo.staleOnlineIds(config.dispatch.driverFreshSeconds);

/** Takes a driver offline because their app went quiet (not their choice). */
export async function goOfflineStale(userId: number): Promise<void> {
    await repo.setOnline(userId, false);
    await bus.emit("driver.online_changed", { userId, online: false });
}

export async function setOnline(userId: number, online: boolean): Promise<DriverRow> {
    const driver = await requireApproved(userId);
    if (online && driver.lat == null) {
        throw new AppError("BAD_REQUEST", "Turn on location so riders can find you before going online.");
    }
    await repo.setOnline(userId, online);
    if (Boolean(driver.is_online) !== online) await bus.emit("driver.online_changed", { userId, online });
    return (await repo.get(userId))!;
}

export async function review(driverId: number, adminId: number, decision: VerificationStatus, reason: string | null = null): Promise<void> {
    const driver = await repo.get(driverId);
    if (!driver) throw new AppError("NOT_FOUND", "Driver not found.");
    if (decision !== "approved" && decision !== "rejected") throw new AppError("BAD_REQUEST", "Unknown decision.");
    if (decision === "rejected" && !reason) throw new AppError("VALIDATION_FAILED", "Please give a reason for rejecting.");

    const savedReason = decision === "rejected" ? reason : null;
    await repo.review(driverId, decision, savedReason, adminId);

    await sms.send({
        userId: driverId,
        phone: driver.phone,
        message:
            decision === "approved"
                ? "Your RideShare driver profile is approved. Go online to start receiving rides!"
                : `Your RideShare driver profile needs changes: ${reason}`
    });
    await audit.log(adminId, `driver.${decision === "approved" ? "approve" : "reject"}`, "driver", driverId, { reason });
    await bus.emit("driver.reviewed", { userId: driverId, decision, reason: savedReason, actorId: adminId });
}

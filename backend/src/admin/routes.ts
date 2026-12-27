import express from "express";
import type { Request } from "express";
import { AppError } from "../shared/errors.ts";
import * as activity from "../services/activity/service.ts";
import * as chat from "../services/chat/service.ts";
import * as ratings from "../services/ratings/service.ts";
import * as audit from "../services/audit/audit.ts";
import * as drivers from "../services/drivers/service.ts";
import * as payments from "../services/payments/service.ts";
import * as rideState from "../services/rides/state.ts";
import * as rides from "../services/rides/service.ts";
import * as sms from "../services/notifications/sms.ts";
import * as systemStatus from "../services/system/status.ts";
import * as db from "../db/index.ts";
import * as documentService from "../services/documents/service.ts";
import { documents, isDocumentName, contentTypeOf } from "../services/storage/index.ts";
import * as users from "../services/users/service.ts";
import type { RideStatus, VerificationStatus } from "../shared/types.ts";

const router = express.Router();

function id(req: Request): number {
    return Number.parseInt(String(req.params.id), 10) || 0;
}

function cursor(req: Request): number | null {
    return Number.parseInt(String(req.query.cursor || ""), 10) || null;
}

router.get("/", async (req, res) => {
    const [stats, trend, pending, activeRides, recent, readiness, api, databaseBytes, schemaVersion, engine] = await Promise.all([
        rides.stats(),
        rides.trend(7),
        drivers.list("pending"),
        Promise.all(rideState.ACTIVE_STATUSES.map((status) => rides.list({ status, limit: 20 }))),
        rides.list({ limit: 8 }),
        systemStatus.readiness(),
        systemStatus.read(),
        db.databaseBytes(),
        db.schemaVersion(),
        db.engineName()
    ]);
    res.render("dashboard", {
        title: "Overview",
        stats,
        trend,
        pending: pending.slice(0, 5),
        activeRides: activeRides.flatMap((page) => page.items),
        recent: recent.items,
        health: { ...readiness, api, now: Date.now(), databaseBytes, schemaVersion, engine }
    });
});

// ---- Driver verification ----

router.get("/drivers", async (req, res) => {
    const status = (["pending", "approved", "rejected"] as const).find((s) => s === req.query.status) ?? "";
    const list = await drivers.list(status as VerificationStatus | "");
    res.render("drivers", {
        title: "Drivers",
        status,
        drivers: list,
        checks: await documentService.flagCounts(list.map((d) => d.user_id))
    });
});

router.get("/drivers/:id", async (req, res) => {
    const driver = await drivers.get(id(req));
    if (!driver) throw new AppError("NOT_FOUND", "Driver not found.");
    res.render("driver", {
        title: driver.name,
        driver,
        trips: (await rides.historyFor(driver.user_id, "driver", { limit: 20 })).items,
        earnings: await rides.earnings(driver.user_id),
        checks: await documentService.forDriver(driver.user_id)
    });
});

router.post("/drivers/:id/approve", async (req, res) => {
    await drivers.review(id(req), req.admin!.id, "approved");
    req.flash!("success", "Driver approved and notified by SMS.");
    res.redirect("/drivers?status=pending");
});

router.post("/drivers/:id/reject", async (req, res) => {
    const reason = String(req.body.reason || "")
        .trim()
        .slice(0, 300);
    await drivers.review(id(req), req.admin!.id, "rejected", reason);
    req.flash!("success", "Driver asked to resubmit.");
    res.redirect("/drivers?status=pending");
});

/** Uploaded documents are only served to signed-in admins. */
router.get("/documents/:name", async (req, res) => {
    const name = String(req.params.name);
    const bytes = isDocumentName(name) ? await documents.get(name) : null;
    if (!bytes) throw new AppError("NOT_FOUND", "Document not found.");
    res.setHeader("Cache-Control", "private, no-store");
    res.type(contentTypeOf(name)).send(bytes);
});

// ---- Users ----

router.get("/users", async (req, res) => {
    const search = String(req.query.q || "")
        .trim()
        .slice(0, 80);
    const role = req.query.role === "rider" || req.query.role === "driver" ? req.query.role : "";
    res.render("users", { title: "Users", search, role, users: await users.list({ search, role }) });
});

const USER_TABS = ["rides", "trips", "payments", "activity"] as const;
type UserTab = (typeof USER_TABS)[number];

/** Everything about one user: profile, rides taken, trips made, payments and their activity timeline. */
router.get("/users/:id", async (req, res) => {
    const user = await users.getById(id(req));
    if (!user) throw new AppError("NOT_FOUND", "User not found.");
    const defaultTab: UserTab = user.role === "driver" ? "trips" : "rides";
    const tab = USER_TABS.find((t) => t === req.query.tab) ?? defaultTab;
    const page = { cursor: cursor(req), limit: 25 };

    const content =
        tab === "rides"
            ? await rides.historyFor(user.id, "rider", page)
            : tab === "trips"
              ? await rides.historyFor(user.id, "driver", page)
              : tab === "payments"
                ? await payments.forUser(user.id, user.role === "driver" ? "driver" : "rider", page)
                : await activity.listFor(user.id, page);

    res.render("user", {
        title: user.name || user.email,
        user,
        driver: user.role === "driver" ? await drivers.get(user.id) : null,
        tab,
        tabs: USER_TABS,
        items: content.items,
        nextCursor: content.nextCursor,
        riderSummary: await rides.riderSummary(user.id),
        rating: await ratings.summary(user.id),
        ratingsReceived: await ratings.received(user.id, 10),
        earnings: user.role === "driver" ? await rides.earnings(user.id) : null
    });
});

router.post("/users/:id/status", async (req, res) => {
    const status = req.body.status === "suspended" ? "suspended" : "active";
    if (id(req) === req.admin!.id) throw new AppError("BAD_REQUEST", "You can't suspend your own account.");
    await users.setStatus(id(req), status, req.admin!.id);
    req.flash!("success", status === "suspended" ? "User suspended and signed out." : "User reinstated.");
    res.redirect(req.body.back === "user" ? `/users/${id(req)}` : "/users");
});

// ---- Rides ----

const RIDE_STATUSES: RideStatus[] = ["requested", "accepted", "arrived", "in_progress", "completed", "cancelled"];

router.get("/rides", async (req, res) => {
    const status = RIDE_STATUSES.find((s) => s === req.query.status) ?? "";
    const result = await rides.list({ status, cursor: cursor(req), limit: 50 });
    res.render("rides", { title: "Rides", status, statuses: RIDE_STATUSES, rides: result.items, nextCursor: result.nextCursor });
});

router.get("/rides/:id", async (req, res) => {
    const ride = await rides.get(id(req));
    if (!ride) throw new AppError("NOT_FOUND", "Ride not found.");
    res.render("ride", {
        title: `Ride #${ride.id}`,
        ride,
        payment: await payments.ofRide(ride.id),
        messages: await chat.forRide(ride.id),
        ratings: await ratings.forRide(ride.id)
    });
});

router.post("/rides/:id/cancel", async (req, res) => {
    const reason =
        String(req.body.reason || "")
            .trim()
            .slice(0, 300) || "Cancelled by support";
    await rides.cancel(id(req), { by: "admin", userId: req.admin!.id, reason });
    req.flash!("success", "Ride cancelled. Rider and driver were notified.");
    res.redirect(`/rides/${id(req)}`);
});

// ---- Payments ----

router.get("/payments", async (req, res) => {
    const result = await payments.all({ cursor: cursor(req), limit: 50 });
    res.render("payments", { title: "Payments", payments: result.items, nextCursor: result.nextCursor, stats: await rides.stats() });
});

router.post("/payments/:id/refund", async (req, res) => {
    const reason =
        String(req.body.reason || "")
            .trim()
            .slice(0, 300) || "Refunded by support";
    const payment = await payments.refund(id(req), req.admin!.id, reason);
    req.flash!("success", "Payment marked as refunded.");
    res.redirect(`/rides/${payment.ride_id}`);
});

// ---- Logs ----

router.get("/messages", async (req, res) => {
    res.render("messages", { title: "SMS log", messages: await sms.recent(200) });
});

router.get("/audit", async (req, res) => {
    res.render("audit", { title: "Audit log", entries: await audit.recent(200) });
});

export default router;

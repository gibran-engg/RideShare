import config from "../../../config.ts";
import { z } from "zod";
import { AppError } from "../../../shared/errors.ts";
import * as drivers from "../../../services/drivers/service.ts";
import * as rides from "../../../services/rides/service.ts";
import * as users from "../../../services/users/service.ts";
import * as ratings from "../../../services/ratings/service.ts";
import * as security from "../../../shared/security.ts";
import { requireReady } from "../../core/auth.ts";
import { createModule } from "../../core/route.ts";
import { LatLng, Ok } from "../../core/schemas.ts";
import { Ride, toRide } from "../rides/schemas.ts";
import { me } from "../users/router.ts";
import { Me } from "../users/schemas.ts";
import * as documentService from "../../../services/documents/service.ts";
import { parseUpload, validateUpload } from "./documents.ts";
import { Driver, DriverBody, Earnings, toDriver } from "./schemas.ts";

const { router, add } = createModule();
const tags = ["Driver"];
const driverOnly = requireReady("driver");

add(
    {
        method: "post",
        path: "/onboarding/driver",
        summary: "Submit licence, vehicle and documents for approval",
        tags: ["Account"],
        bodyType: "multipart",
        before: [parseUpload],
        body: DriverBody,
        response: Me
    },
    async ({ user, body }, req) => {
        if (user.role !== "driver") throw new AppError("BAD_REQUEST", "Only drivers add a vehicle.");
        if (config.phoneVerification && !user.phone_verified) throw new AppError("BAD_REQUEST", "Verify your phone number first.");
        const files = (req.files || {}) as Record<string, Express.Multer.File[]>;
        const { licenseDoc: _l, rcDoc: _r, insuranceDoc: _i, ...data } = body;
        // Refuse an application that can't be accepted (expired papers, already approved) before touching any file.
        await drivers.canSubmit(user.id, data);
        // Every file is confirmed to be a real JPG, PNG or PDF before any is shrunk, checked or stored.
        const uploads = {
            license: validateUpload(files.licenseDoc?.[0], "The licence photo"),
            rc: validateUpload(files.rcDoc?.[0], "The RC photo"),
            insurance: validateUpload(files.insuranceDoc?.[0], "The insurance certificate")
        };
        const claims = {
            driverName: user.name ?? "",
            licenseNumber: data.licenseNumber,
            licenseExpiry: data.licenseExpiry,
            vehiclePlate: data.vehiclePlate,
            insuranceExpiry: data.insuranceExpiry
        };
        const processed = await documentService.intake.process(user.id, uploads, claims);
        const nameOf = (kind: "license" | "rc" | "insurance") => processed.find((p) => p.kind === kind)?.docName ?? null;
        await drivers.submit(user.id, data, { licenseDoc: nameOf("license"), rcDoc: nameOf("rc"), insuranceDoc: nameOf("insurance") });
        await documentService.record(user.id, processed);
        await users.completeOnboarding(user.id);
        return me(user.id);
    }
);

add(
    {
        method: "get",
        path: "/driver/requests",
        summary: "Requested rides near the driver, for their vehicle type",
        tags,
        before: [driverOnly],
        response: z.object({ rides: z.array(Ride) })
    },
    async ({ user }) => ({
        rides: await Promise.all((await rides.openRequestsFor(await drivers.get(user.id))).map((ride) => toRide(ride, user.id)))
    })
);

add(
    {
        method: "post",
        path: "/driver/location",
        summary: "Report the driver's GPS position",
        tags,
        before: [driverOnly, security.rateLimit({ windowMs: 60_000, max: 30 })],
        body: LatLng,
        response: Ok
    },
    async ({ user, body }) => {
        await drivers.setLocation(user.id, body);
        return { ok: true };
    }
);

add(
    {
        method: "post",
        path: "/driver/online",
        summary: "Go online or offline",
        tags,
        before: [driverOnly],
        body: z.object({ online: z.boolean().default(false) }),
        response: z.object({ driver: Driver }),
        errors: [409]
    },
    async ({ user, body }) => {
        if (!body.online && (await rides.activeForDriver(user.id)))
            throw new AppError("CONFLICT", "Finish your current ride before going offline.");
        return { driver: toDriver(await drivers.setOnline(user.id, body.online)) };
    }
);

add(
    {
        method: "get",
        path: "/driver/earnings",
        summary: "Today, this week and all time, plus hours online today and rating",
        tags,
        before: [driverOnly],
        response: z.object({
            earnings: Earnings,
            hoursOnlineToday: z.number(),
            rating: z.object({ average: z.number().nullable(), count: z.number() })
        })
    },
    async ({ user }) => ({
        earnings: await rides.earnings(user.id),
        hoursOnlineToday: Math.round((await drivers.secondsOnlineToday(user.id)) / 360) / 10,
        rating: await ratings.summary(user.id)
    })
);

export default router;

import { z } from "zod";
import config from "../../../config.ts";
import * as db from "../../../db/index.ts";
import * as fare from "../../../services/rides/fare.ts";
import * as rides from "../../../services/rides/service.ts";
import * as ratings from "../../../services/ratings/service.ts";
import * as systemStatus from "../../../services/system/status.ts";
import { createModule } from "../../core/route.ts";

/** Public endpoints: health check and the settings the apps need before sign-in. */
const { router, add } = createModule();
const tags = ["Meta"];

add(
    {
        method: "get",
        path: "/health",
        summary: "Liveness and database check",
        tags,
        auth: false,
        response: z.object({
            status: z.enum(["ok", "degraded"]),
            service: z.string(),
            database: z.string(),
            schemaVersion: z.number().nullable()
        })
    },
    async (input, req, res) => {
        let schemaVersion: number | null = null;
        try {
            schemaVersion = await db.schemaVersion();
        } catch {
            res.status(503);
            return { status: "degraded", service: "rideshare-api", database: "unavailable", schemaVersion };
        }
        return { status: "ok", service: "rideshare-api", database: "ok", schemaVersion };
    }
);

add(
    {
        method: "get",
        path: "/health/ready",
        summary: "Readiness: the database answers and the background sweeper is running",
        description:
            "/health says the process is up. This says it can do its job: the database works and the sweeper (which expires stuck requests and frees rides from vanished drivers) has run recently. 503 when not ready; a load balancer should hold traffic back.",
        tags,
        auth: false,
        response: z.object({
            status: z.enum(["ready", "not_ready"]),
            database: z.enum(["ok", "unavailable"]),
            sweeper: z.enum(["ok", "stale", "unknown"])
        }),
        errors: [503]
    },
    async (input, req, res) => {
        const { ready, database, sweeper } = await systemStatus.readiness();
        if (!ready) res.status(503);
        return { status: ready ? "ready" : "not_ready", database, sweeper };
    }
);

add(
    {
        method: "get",
        path: "/config",
        summary: "Public settings the apps need before sign-in",
        tags,
        auth: false,
        response: z.object({
            auth: z.object({
                provider: z.enum(["supabase", "auth0", "mock"]),
                issuer: z.string(),
                clientId: z.string(),
                audience: z.string()
            }),
            vehicles: z.array(z.object({ type: z.string(), label: z.string(), seats: z.number() })),
            paymentMethods: z.array(z.string()),
            adminUrl: z.string(),
            demoMode: z.boolean(),
            demoHint: z.string().nullable(),
            matchRadiusKm: z.number(),
            pricing: z.object({
                timeZone: z.string(),
                current: z.object({ segment: z.string(), label: z.string(), multiplier: z.number() }),
                segments: z.array(
                    z.object({ id: z.string(), label: z.string(), multiplier: z.number(), hours: z.array(z.array(z.number())) })
                )
            }),
            otpMinutes: z.number(),
            cancellationFee: z.number(),
            ratingTags: z.object({ rider: z.array(z.string()), driver: z.array(z.string()) }),
            map: z.object({ configured: z.boolean(), styleUrl: z.string().nullable(), tileUrl: z.string(), attribution: z.string() })
        })
    },
    () => ({
        // Where the app signs in (Authorization Code + PKCE) and which API its tokens are for.
        auth: {
            provider: config.identity.provider,
            issuer: config.identity.issuer,
            clientId: config.identity.appClientId,
            audience: config.identity.audience
        },
        vehicles: fare.VEHICLE_TYPES.map((type) => ({ type, label: fare.RATE_CARD[type].label, seats: fare.RATE_CARD[type].seats })),
        paymentMethods: config.payments.onlineEnabled ? ["cash", "card", "upi"] : ["cash"],
        adminUrl: config.urls.admin,
        demoMode: config.demoMode,
        demoHint: config.demoMode ? config.demo.hint : null,
        matchRadiusKm: rides.MATCH_RADIUS_KM,
        pricing: {
            timeZone: fare.PRICING_TIME_ZONE,
            current: (({ id, label, multiplier }) => ({ segment: id, label, multiplier }))(fare.segmentAt()),
            segments: Object.values(fare.PRICING_SEGMENTS).map(({ id, label, multiplier, hours }) => ({ id, label, multiplier, hours }))
        },
        otpMinutes: rides.OTP_TTL_MS / 60000,
        cancellationFee: rides.CANCELLATION_FEE,
        // Tags each side can pick when rating the other.
        ratingTags: { rider: ratings.RIDER_TAGS, driver: ratings.DRIVER_TAGS },
        // Map tile settings for the web app.
        map: {
            configured: config.map.configured,
            styleUrl: config.map.styleUrl,
            tileUrl: config.map.tileUrl,
            attribution: config.map.attribution
        }
    })
);

export default router;

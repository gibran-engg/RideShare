import * as db from "../../db/index.ts";
import type { RatingRow } from "../../shared/types.ts";

export interface NewRating {
    rideId: number;
    raterId: number;
    rateeId: number;
    stars: number;
    tags: string[];
    comment: string | null;
}

/** Returns false if this person already rated this ride. */
export async function insert(rating: NewRating): Promise<boolean> {
    const changed = await db.run(
        `INSERT INTO ride_ratings (ride_id, rater_id, ratee_id, stars, tags, comment) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(ride_id, rater_id) DO NOTHING`,
        rating.rideId,
        rating.raterId,
        rating.rateeId,
        rating.stars,
        JSON.stringify(rating.tags),
        rating.comment
    );
    return changed > 0;
}

export async function byRater(rideId: number, raterId: number): Promise<RatingRow | null> {
    return (await db.one<RatingRow>("SELECT * FROM ride_ratings WHERE ride_id = ? AND rater_id = ?", rideId, raterId)) ?? null;
}

export function forRide(rideId: number): Promise<RatingRow[]> {
    return db.all<RatingRow>("SELECT * FROM ride_ratings WHERE ride_id = ? ORDER BY id", rideId);
}

export async function summary(userId: number): Promise<{ average: number | null; count: number }> {
    const row = (await db.one<{ average: number | null; count: number }>(
        "SELECT AVG(stars) AS average, COUNT(*) AS count FROM ride_ratings WHERE ratee_id = ?",
        userId
    ))!;
    return { average: row.average == null ? null : Math.round(row.average * 10) / 10, count: row.count };
}

/** Ratings a user received, newest first (admin user page). */
export function received(userId: number, limit = 20): Promise<(RatingRow & { rater_name: string | null })[]> {
    return db.all<RatingRow & { rater_name: string | null }>(
        `SELECT rr.*, u.name AS rater_name FROM ride_ratings rr JOIN users u ON u.id = rr.rater_id
         WHERE rr.ratee_id = ? ORDER BY rr.id DESC LIMIT ?`,
        userId,
        limit
    );
}

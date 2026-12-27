import * as db from "../../db/index.ts";
import type { MessageRow } from "../../shared/types.ts";

export function insert(rideId: number, senderId: number, body: string): Promise<number> {
    return db.insert("INSERT INTO ride_messages (ride_id, sender_id, body) VALUES (?, ?, ?)", rideId, senderId, body);
}

export async function get(id: number): Promise<MessageRow | null> {
    return (await db.one<MessageRow>("SELECT * FROM ride_messages WHERE id = ?", id)) ?? null;
}

/** A ride's messages, oldest first; only those after `afterId` when given. */
export function forRide(rideId: number, afterId = 0): Promise<MessageRow[]> {
    return db.all<MessageRow>("SELECT * FROM ride_messages WHERE ride_id = ? AND id > ? ORDER BY id LIMIT 500", rideId, afterId);
}

/** Changes whenever a message is added to the ride (part of the live-update fingerprint). */
export async function lastId(rideId: number): Promise<number> {
    const row = (await db.one<{ id: number }>("SELECT COALESCE(MAX(id), 0) AS id FROM ride_messages WHERE ride_id = ?", rideId))!;
    return row.id;
}

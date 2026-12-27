import * as db from "../../db/index.ts";
import type { SavedPlaceRow } from "../../shared/types.ts";

export function list(userId: number): Promise<SavedPlaceRow[]> {
    return db.all<SavedPlaceRow>("SELECT * FROM saved_places WHERE user_id = ? ORDER BY id", userId);
}

export async function byLabel(userId: number, label: string): Promise<SavedPlaceRow | null> {
    return (await db.one<SavedPlaceRow>("SELECT * FROM saved_places WHERE user_id = ? AND label = ?", userId, label)) ?? null;
}

export async function upsert(userId: number, place: { label: string; name: string; lat: number; lng: number }): Promise<void> {
    await db.run(
        `INSERT INTO saved_places (user_id, label, name, lat, lng) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(user_id, label) DO UPDATE SET name = excluded.name, lat = excluded.lat, lng = excluded.lng`,
        userId,
        place.label,
        place.name,
        place.lat,
        place.lng
    );
}

export async function remove(userId: number, id: number): Promise<boolean> {
    return (await db.run("DELETE FROM saved_places WHERE id = ? AND user_id = ?", id, userId)) > 0;
}

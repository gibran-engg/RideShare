-- Round 8: indexes chosen from the query plans of the hot paths (tests/unit/query-plans.test.ts),
-- not from guesswork. An index makes reads faster and every write a little slower, so this adds
-- only what the plans showed was missing and removes two that were doing nothing.

-- Redundant: idx_rides_rider_history (rider_id, id) and idx_rides_driver_history (driver_id, id)
-- already answer every lookup these single-column ones could, and each write had to update both.
DROP INDEX IF EXISTS idx_rides_rider;
DROP INDEX IF EXISTS idx_rides_driver;

-- "Latest code for this user" when a phone number is verified or a code is re-sent: was a full table scan.
CREATE INDEX IF NOT EXISTS idx_otp_codes_user ON otp_codes(user_id, id);

-- The per-user message log (the SMS stand-in): was a full table scan.
CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, id);

-- Only drivers who are online matter to dispatch (the sweeper's stale check runs every few seconds,
-- and riders' "cabs nearby" asks for the fresh ones). A partial index stays as small as the online
-- crowd however many drivers have ever signed up, and costs nothing for offline drivers.
CREATE INDEX IF NOT EXISTS idx_drivers_online ON drivers(location_updated_at) WHERE is_online = 1;

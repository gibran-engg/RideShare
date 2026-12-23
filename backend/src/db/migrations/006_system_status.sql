-- Round 8: what the running API reports about itself (heartbeat, request counts, latency), written by the
-- API process and read by the readiness check and the admin dashboard, which may be a different process.
CREATE TABLE system_status (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at INTEGER NOT NULL
);

-- What the automatic checks found about each document a driver uploaded (one row per driver and kind; a resubmission
-- replaces it). The sha256 is of the file as uploaded, to notice the same file used by two drivers.
CREATE TABLE document_checks (
    driver_user_id INTEGER NOT NULL REFERENCES drivers(user_id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('license', 'rc', 'insurance')),
    doc_name TEXT NOT NULL,
    sha256 TEXT NOT NULL,
    original_bytes INTEGER NOT NULL,
    stored_bytes INTEGER NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('matched', 'flagged', 'unchecked')),
    findings TEXT NOT NULL,
    checked_at TEXT NOT NULL DEFAULT datetime('now'),
    PRIMARY KEY (driver_user_id, kind)
);

CREATE INDEX idx_document_checks_sha256 ON document_checks(sha256);

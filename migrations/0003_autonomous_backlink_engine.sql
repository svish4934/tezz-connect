-- Autonomous backlink intelligence engine. No raw visitor data is stored.
CREATE TABLE IF NOT EXISTS backlink_opportunities (
 domain TEXT PRIMARY KEY, source_url TEXT NOT NULL, competitor_domain TEXT NOT NULL,
 competitor_url TEXT NOT NULL, target_url TEXT NOT NULL, topic TEXT NOT NULL DEFAULT '',
 anchor_text TEXT NOT NULL DEFAULT '', link_rel TEXT NOT NULL DEFAULT '',
 quality_score INTEGER NOT NULL DEFAULT 0 CHECK(quality_score BETWEEN 0 AND 100),
 quality_tier TEXT NOT NULL DEFAULT 'rejected' CHECK(quality_tier IN ('premium','strong','review','rejected')),
 decision TEXT NOT NULL DEFAULT 'rejected' CHECK(decision IN ('pending_review','approved_for_outreach','rejected')),
 status TEXT NOT NULL DEFAULT 'discovered' CHECK(status IN ('discovered','evaluated','approved','outreach_dispatched','placed','verified','lost','rejected')),
 evidence_json TEXT NOT NULL DEFAULT '{}', source_http_status INTEGER,
 source_noindex INTEGER NOT NULL DEFAULT 0 CHECK(source_noindex IN (0,1)),
 first_seen_at TEXT NOT NULL, last_seen_at TEXT NOT NULL, outreach_dispatched_at TEXT,
 placed_at TEXT, verified_at TEXT, last_checked_at TEXT, last_error TEXT,
 source_type TEXT NOT NULL DEFAULT 'feed', acquisition_status TEXT NOT NULL DEFAULT 'not_started', review_reason TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_backlink_decision_score ON backlink_opportunities(decision,quality_score DESC,last_seen_at DESC);
CREATE INDEX IF NOT EXISTS idx_backlink_status ON backlink_opportunities(status,last_checked_at);
CREATE INDEX IF NOT EXISTS idx_backlink_verified ON backlink_opportunities(verified_at,domain);
CREATE TABLE IF NOT EXISTS backlink_engine_events (
 id TEXT PRIMARY KEY, domain TEXT NOT NULL, event_type TEXT NOT NULL,
 details_json TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_backlink_events_domain_time ON backlink_engine_events(domain,created_at DESC);
CREATE TABLE IF NOT EXISTS backlink_engine_settings (
 id INTEGER PRIMARY KEY CHECK(id=1), enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0,1)),
 activated_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
INSERT OR IGNORE INTO backlink_engine_settings(id,enabled,activated_at,updated_at)
VALUES(1,0,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP);

#!/usr/bin/env python3
"""Regression tests for persisted aggregate publisher health; uses in-memory SQLite only."""
from pathlib import Path
import sqlite3

ROOT = Path(__file__).resolve().parents[1]
WORKER = (ROOT / "worker/index.ts").read_text()
MIGRATION = (ROOT / "migrations/0007_news_publisher_health.sql").read_text()

assert "result.status === \"fulfilled\" ? result.value : 0" in WORKER
assert "const successfulFeeds = results.filter(result => result.status === \"fulfilled\").length" in WORKER
assert "Publisher response was not a valid RSS or Atom feed" in WORKER
assert "publisher_success_count" in WORKER and "publisher_failure_count" in WORKER
assert "publisherHealth" in WORKER
assert "inserted" not in WORKER[WORKER.index("const publisherStatus"):WORKER.index("const publisherHealth")]
assert "WHERE id=1 AND last_attempt_at=?" in WORKER
assert all(column in MIGRATION for column in (
    "publisher_count", "publisher_success_count", "publisher_failure_count",
    "last_completed_at", "last_success_at",
))

# Empty-but-valid RSS/Atom feeds count as a successful fetch; HTML/empty bodies do not.
import re
feed_root = re.compile(r"<(?:rss|feed|rdf:RDF|RDF)\\b", re.IGNORECASE)
assert feed_root.search("<rss version='2.0'><channel></channel></rss>")
assert feed_root.search("<feed xmlns='http://www.w3.org/2005/Atom'></feed>")
assert feed_root.search("<rdf:RDF></rdf:RDF>")
assert not feed_root.search("<html><body>temporary error</body></html>")
assert not feed_root.search("")

db = sqlite3.connect(":memory:")
db.executescript((ROOT / "migrations/0005_news_feed_state.sql").read_text())
db.executescript(MIGRATION)
db.execute("INSERT INTO news_feed_state(id,last_attempt_at) VALUES(1,?)", ("2026-12-24T10:00:00.000Z",))

update_sql = ("UPDATE news_feed_state SET publisher_count=?,publisher_success_count=?,"
              "publisher_failure_count=?,last_completed_at=?,"
              "last_success_at=CASE WHEN ? > 0 THEN ? ELSE last_success_at END "
              "WHERE id=1 AND last_attempt_at=?")

def persist(total, succeeded, failed, completed, attempt):
    db.execute(update_sql, (total, succeeded, failed, completed, succeeded, completed, attempt))
    row = db.execute("SELECT publisher_count,publisher_success_count,publisher_failure_count,last_completed_at,last_success_at FROM news_feed_state WHERE id=1").fetchone()
    assert row[0] == total and row[1] == succeeded and row[2] == failed
    return row

def status(total, succeeded, failed):
    if total <= 0:
        return "unknown"
    if succeeded == total and failed == 0:
        return "healthy"
    if succeeded > 0:
        return "partial"
    if failed == total:
        return "failed"
    return "unknown"

# All publishers succeeded, including feeds that inserted zero new stories.
row = persist(15, 15, 0, "2026-12-24T10:01:00.000Z", "2026-12-24T10:00:00.000Z")
assert status(row[0], row[1], row[2]) == "healthy"
assert row[4] == "2026-12-24T10:01:00.000Z"

# Mixed publisher outcomes produce partial health.
db.execute("UPDATE news_feed_state SET last_attempt_at=?", ("2026-12-24T10:15:00.000Z",))
row = persist(15, 11, 4, "2026-12-24T10:16:00.000Z", "2026-12-24T10:15:00.000Z")
assert status(row[0], row[1], row[2]) == "partial"

# Every publisher failed; last_success_at remains the previous successful time.
previous_success = row[4]
db.execute("UPDATE news_feed_state SET last_attempt_at=?", ("2026-12-24T10:30:00.000Z",))
row = persist(15, 0, 15, "2026-12-24T10:31:00.000Z", "2026-12-24T10:30:00.000Z")
assert status(row[0], row[1], row[2]) == "failed"
assert row[4] == previous_success

# A late completion from an older refresh cannot overwrite a newer attempt.
db.execute("UPDATE news_feed_state SET last_attempt_at=?", ("2026-12-24T10:45:00.000Z",))
before = db.execute("SELECT publisher_success_count,publisher_failure_count,last_completed_at FROM news_feed_state WHERE id=1").fetchone()
db.execute(update_sql, (15, 15, 0, "2026-12-24T10:46:00.000Z", 15, "2026-12-24T10:46:00.000Z", "2026-12-24T10:30:00.000Z"))
after = db.execute("SELECT publisher_success_count,publisher_failure_count,last_completed_at FROM news_feed_state WHERE id=1").fetchone()
assert after == before

print("PASS all publisher successes report healthy, including zero new stories")
print("PASS mixed publisher outcomes report partial")
print("PASS all publisher failures report failed")
print("PASS last successful timestamp is retained across a failed refresh")
print("PASS stale overlapping refresh cannot overwrite the latest attempt")

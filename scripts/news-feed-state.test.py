#!/usr/bin/env python3
"""Regression test for the Live News shared refresh-attempt lock.

Uses only Python's in-memory SQLite database; it never contacts publishers or Cloudflare.
"""
from pathlib import Path
import sqlite3
import re

root = Path(__file__).resolve().parents[1]
worker = (root / "worker/index.ts").read_text()
migration = (root / "migrations/0005_news_feed_state.sql").read_text()

refresh_sql = "INSERT INTO news_feed_state (id,last_attempt_at) VALUES (1,?) ON CONFLICT(id) DO UPDATE SET last_attempt_at=excluded.last_attempt_at"
lock_sql = "INSERT INTO news_feed_state (id,last_attempt_at) VALUES (1,?) ON CONFLICT(id) DO UPDATE SET last_attempt_at=excluded.last_attempt_at WHERE news_feed_state.last_attempt_at < ? RETURNING id"

for sql, label in ((refresh_sql, "scheduled refresh state update"), (lock_sql, "conditional bootstrap lock")):
    if sql not in worker:
        raise AssertionError(f"Worker implementation is missing expected SQL: {label}")

if "SELECT last_attempt_at FROM news_feed_state WHERE id=1" not in worker:
    raise AssertionError("News API no longer reads the shared refresh-attempt timestamp")
if 'controller.cron === "*/15 * * * *"' not in worker:
    raise AssertionError("15-minute cron handler is missing")
if 'controller.cron !== "17 3 * * *"' not in worker:
    raise AssertionError("Daily maintenance/backlink schedule guard is missing")

db = sqlite3.connect(":memory:")
db.executescript(migration)

# First bootstrap wins and writes the shared lock timestamp.
cutoff = "2026-12-24T10:00:00.000Z"
attempt = "2026-12-24T10:11:00.000Z"
winner = db.execute(lock_sql, (attempt, cutoff)).fetchall()
assert winner == [(1,)], f"Expected first bootstrap to acquire lock, got {winner}"

# A simultaneous/nearby second bootstrap cannot acquire the same 10-minute lock.
loser = db.execute(lock_sql, ("2026-12-24T10:11:01.000Z", "2026-12-24T10:01:01.000Z")).fetchall()
assert loser == [], f"Expected concurrent bootstrap to be blocked, got {loser}"

# A later stale window permits a new bootstrap.
later = db.execute(lock_sql, ("2026-12-24T10:22:00.000Z", "2026-12-24T10:12:00.000Z")).fetchall()
assert later == [(1,)], f"Expected stale lock to be reacquired, got {later}"

# Scheduled refresh updates state even when no news rows are inserted.
db.execute(refresh_sql, ("2026-12-24T10:30:00.000Z",))
stored = db.execute("SELECT last_attempt_at FROM news_feed_state WHERE id=1").fetchone()[0]
assert stored == "2026-12-24T10:30:00.000Z", f"Unexpected stored attempt timestamp: {stored}"

print("PASS migration creates shared refresh state")
print("PASS first bootstrap acquires lock")
print("PASS concurrent bootstrap is blocked")
print("PASS stale bootstrap lock can be reacquired")
print("PASS scheduled refresh records attempts even without new headlines")
print("PASS 15-minute news cron and daily maintenance guards remain separate")

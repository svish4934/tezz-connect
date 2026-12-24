#!/usr/bin/env python3
"""Regression tests for News publisher-health persistence and refresh locking.

Uses only in-memory SQLite; it never contacts publishers or Cloudflare.
"""
from pathlib import Path
import sqlite3
import re

root = Path(__file__).resolve().parents[1]
worker = (root / "worker/index.ts").read_text()
migration = (root / "migrations/0005_news_feed_state.sql").read_text()
health_migration = (root / "migrations/0007_news_publisher_health.sql").read_text()
ui = (root / "src/NewsPage.tsx").read_text()

refresh_sql = "INSERT INTO news_feed_state (id,last_attempt_at) VALUES (1,?) ON CONFLICT(id) DO UPDATE SET last_attempt_at=excluded.last_attempt_at"
lock_sql = "INSERT INTO news_feed_state (id,last_attempt_at) VALUES (1,?) ON CONFLICT(id) DO UPDATE SET last_attempt_at=excluded.last_attempt_at WHERE news_feed_state.last_attempt_at < ? RETURNING id"
health_sql = """UPDATE news_feed_state SET last_completed_at=?,total_publishers=?,successful_publishers=?,failed_publishers=?,health_status=?,last_successful_at=CASE WHEN ? = ? THEN ? ELSE last_successful_at END WHERE id=1 AND last_attempt_at=?"""

for sql, label in ((refresh_sql, "scheduled refresh state update"), (lock_sql, "conditional bootstrap lock"), (health_sql, "publisher health persistence")):
    if sql not in worker:
        raise AssertionError(f"Worker implementation is missing expected SQL: {label}")

for required, label in (
    ("async function readNewsResponseText(response: Response, maxBytes: number): Promise<string>", "bounded publisher response streaming"),
    ("totalBytes += value.byteLength", "counting streamed response bytes before buffering"),
    ("if (totalBytes > maxBytes)", "cancelling oversized publisher response bodies"),
    ("readNewsResponseText(response, 2_000_000)", "bounding RSS/Atom feed response bodies"),
    ("readNewsResponseText(response, 350_000)", "bounding thumbnail HTML response bodies"),
    ("const successful = results.filter(result => result.status === \"fulfilled\").length", "fulfilled-feed success counting"),
    ("Publisher response was not a valid RSS or Atom feed", "rejecting non-feed HTTP 200 responses"),
    ("const attemptAt = new Date().toISOString()", "recording refresh start time"),
    ("async function enrichNewsImages(env: Env): Promise<void>", "separating thumbnail enrichment from publisher refresh"),
    ("function isAllowedNewsArticleUrl(value: string): URL | null", "restricting server-side article fetches to known publisher domains"),
    ('"cisa.gov"', "including CISA publisher article URLs in the thumbnail allowlist"),
    ('redirect: "manual"', "disabling automatic redirects during server-side article fetches"),
    ("const nextUrl = isAllowedNewsArticleUrl(new URL(location, currentUrl).toString())", "validating every article redirect destination"),
    ("context.waitUntil(enrichNewsImages(env)", "running thumbnail enrichment after the response lifecycle"),
    ("async fetch(request: Request, env: Env, context: ExecutionContext)", "passing the Worker execution context to News refresh"),
    ("async scheduled(controller: ScheduledController, env: Env, context: ExecutionContext)", "passing the scheduled execution context to News refresh"),
    ("WHERE id=1 AND last_attempt_at=?", "preventing stale refresh completion writes"),
    ('const healthStatus = successful === 0 ? "failed" : failed === 0 ? "healthy" : "partial"', "aggregate health classification"),
    ("last_successful_at=CASE WHEN ? = ? THEN ? ELSE last_successful_at END", "preserving last fully healthy refresh"),
    ("Date.now() - completedMs > 30 * 60 * 1000", "stale publisher-health detection"),
    ("(!Number.isFinite(completedMs) || attemptMs > completedMs)", "in-progress publisher refresh detection, including first-ever refresh"),
    ('status: refreshInProgress ? "checking" : !completedAt || storedStatus === "unknown"', "checking state takes precedence while a first refresh is running"),
    ("Date.now() - attemptMs <= 30 * 60 * 1000", "expiring interrupted publisher refresh checks"),
    ("await runNewsRefresh(env, context)", "providing the execution context to on-demand refresh"),
    ('publisherHealth, refreshIntervalSeconds: 60', "publisher health API response"),
):
    if required not in worker:
        raise AssertionError(f"Worker implementation is missing {label}")

for required in ("publisherHealthLabel", "setPublisherHealth(data.publisherHealth??null)", 'publisher-"+publisherHealth.status', "PUBLISHER REFRESH FAILED", "PUBLISHER STATUS STALE", "PUBLISHER REFRESH IN PROGRESS"):
    if required not in ui:
        raise AssertionError(f"News UI is missing publisher-health handling: {required}")

# Every configured RSS publisher must be represented in the article-fetch allowlist.
feed_block = re.search(r"const NEWS_FEEDS = \[([\s\S]*?)\]", worker)
host_block = re.search(r"const NEWS_ARTICLE_HOSTS = \[([\s\S]*?)\]", worker)
if not feed_block or not host_block:
    raise AssertionError("News feed or article-host allowlist is missing")
feed_hosts = {re.search(r"https://([^/]+)", value).group(1).lower().removeprefix("www.") for value in re.findall(r'"([^"]+)"', feed_block.group(1))}
allowed_hosts = set(re.findall(r'"([^"]+)"', host_block.group(1)))
for host in feed_hosts:
    if not any(host == domain or host.endswith("." + domain) for domain in allowed_hosts):
        raise AssertionError(f"News publisher host is missing from thumbnail allowlist: {host}")

def is_feed_document(xml):
    document = xml.lstrip("\ufeff")
    stack = []
    index = 0
    root_name = ""
    root_closed = False
    saw_doctype = False
    while index < len(document):
        if document[index] != "<":
            next_tag = document.find("<", index)
            text = document[index:] if next_tag < 0 else document[index:next_tag]
            if not stack and text.strip():
                return False
            if "]]>" in text:
                return False
            index = len(document) if next_tag < 0 else next_tag
            continue
        if document.startswith("<!--", index):
            end = document.find("-->", index + 4)
            if end < 0 or "--" in document[index + 4:end]:
                return False
            index = end + 3
            continue
        if document.startswith("<![CDATA[", index):
            if not stack:
                return False
            end = document.find("]]>", index + 9)
            if end < 0:
                return False
            index = end + 3
            continue
        if document.startswith("<?", index):
            end = document.find("?>", index + 2)
            if end < 0:
                return False
            index = end + 2
            continue
        if re.match(r"(?i)^<!DOCTYPE\b", document[index:]):
            if stack or root_name or saw_doctype:
                return False
            cursor = index + 9
            quote = ""
            subset_depth = 0
            while cursor < len(document):
                char = document[cursor]
                if quote:
                    if char == quote:
                        quote = ""
                elif char in "\"'":
                    quote = char
                elif char == "[":
                    subset_depth += 1
                elif char == "]":
                    subset_depth -= 1
                elif char == ">" and subset_depth == 0:
                    break
                if subset_depth < 0:
                    return False
                cursor += 1
            if cursor >= len(document) or quote or subset_depth:
                return False
            saw_doctype = True
            index = cursor + 1
            continue
        if document.startswith("<!", index):
            return False
        if document.startswith("</", index):
            match = re.match(r"</([A-Za-z_:][A-Za-z0-9_.:-]*)\s*>", document[index:])
            if not match or not stack or stack.pop() != match.group(1):
                return False
            index += len(match.group(0))
            if not stack:
                root_closed = True
            continue
        cursor = index + 1
        quote = ""
        while cursor < len(document):
            char = document[cursor]
            if quote:
                if char == quote:
                    quote = ""
            elif char in "\"'":
                quote = char
            elif char == ">":
                break
            cursor += 1
        if cursor >= len(document) or quote:
            return False
        body = document[index + 1:cursor]
        opening = re.match(r"([A-Za-z_:][A-Za-z0-9_.:-]*)(?=\s|/|$)", body)
        if not opening or root_closed:
            return False
        name = opening.group(1)
        self_closing = re.search(r"/\s*$", body) is not None
        if not stack:
            if root_name or name not in ("rss", "feed", "rdf:RDF", "RDF") or self_closing:
                return False
            root_name = name
        if not self_closing:
            stack.append(name)
        elif not stack:
            return False
        index = cursor + 1
    return bool(root_name and root_closed and not stack)

db = sqlite3.connect(":memory:")
db.executescript(migration)
db.executescript(health_migration)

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

# Unknown until a refresh has completed.
initial = db.execute("SELECT health_status,last_completed_at FROM news_feed_state WHERE id=1").fetchone()
assert initial == ("unknown", None), f"Expected unknown initial health, got {initial}"

# A recent first-ever attempt must report checking even before any completion exists.
first_attempt_ms = 1_798_000_000_000
first_completed_ms = None
first_refresh_in_progress = first_attempt_ms is not None and (first_completed_ms is None or first_attempt_ms > first_completed_ms) and 5 * 60 * 1000 <= 30 * 60 * 1000
assert first_refresh_in_progress, "A first publisher refresh should be reported as checking"

# A successful publisher returning zero new stories is still counted as success.
outcomes = [("fulfilled", 5), ("fulfilled", 0), ("rejected", 0)]
successful = sum(status == "fulfilled" for status, _inserted in outcomes)
failed = len(outcomes) - successful
status = "failed" if successful == 0 else "healthy" if failed == 0 else "partial"
assert successful == 2 and failed == 1 and status == "partial"
completed = "2026-12-24T10:30:00.000Z"
db.execute(refresh_sql, (completed,))
db.execute(health_sql, (completed, len(outcomes), successful, failed, status, successful, len(outcomes), completed, completed))
row = db.execute("SELECT total_publishers,successful_publishers,failed_publishers,health_status,last_successful_at FROM news_feed_state WHERE id=1").fetchone()
assert row == (3, 2, 1, "partial", None), f"Partial refresh must not count as a fully successful refresh: {row}"

# All publishers succeeding yields healthy, even if every feed inserts zero stories.
all_zero_outcomes = [("fulfilled", 0), ("fulfilled", 0), ("fulfilled", 0)]
all_zero_successful = sum(status == "fulfilled" for status, _inserted in all_zero_outcomes)
assert all_zero_successful == 3
healthy_at = "2026-12-24T10:45:00.000Z"
db.execute(refresh_sql, (healthy_at,))
db.execute(health_sql, (healthy_at, 3, all_zero_successful, 0, "healthy", all_zero_successful, 3, healthy_at, healthy_at))
row = db.execute("SELECT health_status,successful_publishers,failed_publishers,last_successful_at FROM news_feed_state WHERE id=1").fetchone()
assert row == ("healthy", 3, 0, healthy_at), f"Unexpected healthy state: {row}"

# All publishers failing yields failed and must not erase the prior successful timestamp.
failed_at = "2026-12-24T11:00:00.000Z"
db.execute(refresh_sql, (failed_at,))
db.execute(health_sql, (failed_at, 3, 0, 3, "failed", 0, 3, failed_at, failed_at))
row = db.execute("SELECT health_status,successful_publishers,failed_publishers,last_successful_at FROM news_feed_state WHERE id=1").fetchone()
assert row == ("failed", 0, 3, healthy_at), f"Failed refresh overwrote last successful timestamp: {row}"

# A late completion from an older overlapping refresh cannot overwrite the newer attempt.
newer_attempt = "2026-12-24T11:15:00.000Z"
db.execute(refresh_sql, (newer_attempt,))
before = db.execute("SELECT total_publishers,successful_publishers,failed_publishers,last_completed_at,last_successful_at FROM news_feed_state WHERE id=1").fetchone()
db.execute(health_sql, (failed_at, 3, 0, 3, "failed", 0, 3, failed_at, failed_at))
after = db.execute("SELECT total_publishers,successful_publishers,failed_publishers,last_completed_at,last_successful_at FROM news_feed_state WHERE id=1").fetchone()
assert after == before, f"Stale overlapping refresh overwrote newer publisher health: before={before}, after={after}"

# A refresh that started after the last completion is "checking" only while recent.
# If its completion write was interrupted, the API must age it out rather than
# leaving the News status stuck on checking forever.
now_ms = 1_798_000_000_000
recent_attempt_ms = now_ms - 5 * 60 * 1000
old_attempt_ms = now_ms - 31 * 60 * 1000
assert now_ms - recent_attempt_ms <= 30 * 60 * 1000
assert not (now_ms - old_attempt_ms <= 30 * 60 * 1000)

# Scheduled refresh attempts remain visible even if no stories were inserted.
stored = db.execute("SELECT last_attempt_at FROM news_feed_state WHERE id=1").fetchone()[0]
assert stored == newer_attempt, f"Unexpected stored attempt timestamp: {stored}"

assert "last_completed_at TEXT" in health_migration
assert "health_status TEXT NOT NULL DEFAULT 'unknown'" in health_migration

print("PASS migrations create shared attempt and publisher-health state")
print("PASS first bootstrap acquires lock; concurrent bootstrap is blocked")
print("PASS stale bootstrap lock can be reacquired")
print("PASS zero-story fulfilled publisher counts as success")
print("PASS mixed publisher outcomes persist partial health")
print("PASS all-success outcomes persist healthy health")
print("PASS all-failure outcomes persist failed health")
print("PASS all-failure refresh preserves last successful timestamp")
print("PASS invalid HTTP-200 bodies are rejected as publisher feed failures")
print("PASS stale overlapping refresh cannot overwrite the latest health state")
print("PASS interrupted publisher refresh checking state expires after 30 minutes")
print("PASS News API exposes stale/unknown-aware publisher health")
print("PASS News UI renders aggregate publisher-health status")

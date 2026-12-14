# TEZZ CONNECT Autonomous Backlink Engine

Private, opt-in Worker subsystem. It does not change public pages, speed-test calculations, Blog content, Knowledge Hub routes or navigation.

## Monthly goal
New verified unique referring domains per month: 100, 200, 300, ... 1,000, capped at 1,000 from month 10 onward. These are goals, not guarantees. Prospects, approvals, webhook dispatches and outreach attempts never count as acquired links.

## Autonomous flow
1. A configured discovery feed supplies recent competitor-link prospects and evidence.
2. The Worker validates candidate URLs, fetches the actual source page, confirms a live link to the named competitor, and rejects noindex, non-HTML, non-200 or oversized pages.
3. Evidence is scored from 0–100. Only complete evidence scoring at least 90 is auto-approved. Any hard-fail or missing critical evidence prevents approval.
4. An optional acquisition webhook receives approved prospects for a compliant outreach or permitted directory-submission workflow.
5. The Worker periodically checks whether the source page links to the exact TEZZ CONNECT destination. Only a live verified link counts toward the monthly total.

## Discovery feed contract
The configured HTTPS JSON feed must return:
- generated_at: ISO timestamp, no older than 36 hours
- opportunities: array containing the registrable root domain (not an individual subdomain), sourceUrl, competitorDomain, competitorUrl, targetUrl, topic and evidence
- evidence numeric fields: topicalRelevance (0-20), trustReputation (0-15), searchVisibility (0-10), audienceTraffic (0-10), editorialQuality (0-10), pageRelevance (0-10), linkPlacement (0-5), indexability (0-5), geographicRelevance (0-5), linkNeighborhood (0-5), spamSafety (0-5)
- evidenceUrls: at least two public HTTPS evidence URLs; hardFail=true rejects the candidate

The feed must provide evidence provenance. The Worker independently checks the actual competitor-linking page. The current repository has no backlink-index provider; this feed integration is required for real competitor discovery.

## Runtime configuration
- BACKLINK_ENGINE_ENABLED=true
- BACKLINK_DISCOVERY_FEED_URL (HTTPS JSON feed)
- BACKLINK_DISCOVERY_FEED_TOKEN (secret)
- BACKLINK_ACQUISITION_WEBHOOK_URL (HTTPS endpoint for compliant outreach/submission workflow)
- BACKLINK_ACQUISITION_WEBHOOK_TOKEN (secret)
- Optional BACKLINK_COMPETITORS (comma-separated domains; defaults include speedtest.net and fast.com)

The engine remains disabled by default. Do not enable it with placeholder URLs or tokens. No paid API is bundled or assumed. No outbound email provider is currently configured.

## Admin status
GET /api/backlink-engine/status requires the existing affiliate-admin authenticated session. It returns the monthly target, verified count, totals and latest records.

## Safety
No paid link schemes, link farms, PBNs, hacked links, fake traffic, comment spam, mass unsolicited outreach or unauthorized insertion into third-party websites. Publisher acceptance is external and cannot be guaranteed. Only unique, live, verified referring domains count.

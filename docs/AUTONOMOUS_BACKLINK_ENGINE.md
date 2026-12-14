# TEZZ CONNECT Backlink Intelligence & Compliance Engine

A zero-budget, policy-conscious workflow. No OpenSEO, paid backlink API, Google Search scraping, automated Google queries, automated link creation, paid placements, link exchanges at scale, or mass unsolicited outreach.

## Operating cycle

1. **Discover:** The scheduled Worker scans a rotating set of public technology and broadband RSS/Atom feeds, filters recent internet/networking stories, opens article pages and records only pages where it independently confirms a live link to an allowed competitor. Bing/Ahrefs/Semrush-compatible CSV import remains an optional additional source. Bing's Backlinks comparison supports up to two competitor sites and a "domains not linking to my site" filter. Detailed source/target URL rows are required; summary-only domains are not accepted.
2. **Evaluate:** The Worker checks HTTPS source pages, confirms an actual live link to the named competitor, checks HTTP status, HTML content and noindex directives, and deduplicates by registrable root domain. Bing CSV does not supply editorial authority, organic traffic or topical-quality metrics; these remain explicitly pending human review. No invented authority scores.
3. **Approve:** Candidate is first stored as `discovered`, then moves to `evaluated` only after the daily source-page check. Provider metrics do not override live-link, indexability, topical-fit, audience-quality or editorial checks. Human editorial approval is required before acquisition.
4. **Acquire:** Prepare a genuine, relevant publisher approach outside this Worker. No automated email, directory submission, account creation, comment posting, reciprocal-link scheme or third-party link insertion. Publisher decides whether and how to link, including `nofollow` or `sponsored` qualification.
5. **Verify:** Scheduled Worker rechecks exact TEZZ CONNECT destination links. Only a live, unique referring root domain counts.
6. **Learn:** Record verified/lost placements and source history to improve editorial prioritisation.

## Free discovery sources

- Built-in rotating public RSS/Atom scan: Benton Institute for Broadband & Society, IEEE Spectrum, Ars Technica, TechCrunch, The Verge, WIRED, Engadget and MIT Technology Review. Four feeds are scanned per daily run; at most 16 topical articles are inspected. Feed endpoints are fetched over HTTPS with response-size and timeout limits. Only actual competitor links found on live, indexable article pages become candidates.
- Optional `BACKLINK_DISCOVERY_FEEDS` Worker variable can replace the built-in feed list with comma- or newline-separated HTTPS feed URLs. Keep this list limited to publishers whose public feeds permit automated reading.
- Optional `BACKLINK_COMPETITORS` controls competitor domains; `speedtest.net` and `fast.com` remain included by default.

- Bing Webmaster Tools: https://www.bing.com/webmasters/
- Official Backlinks help: https://www.bing.com/webmasters/help/backlinks-c3a334e8
- Export competitor comparison results using "domains not linking to my site", then open relevant domains and export detailed source/target URLs. Import detailed CSV rows containing both a source/referring page URL and target URL.
- Common Crawl web graph is public but the current domain graph is multi-gigabyte and contains technical links. Processing the full graph in a free Cloudflare Worker or ordinary free CI runner is not a responsible zero-cost assumption. It is not advertised as an active source.

## Import endpoint

Authenticated admin session required:
- `POST /api/backlink-engine/import/bing`
- `POST /api/backlink-engine/approve` (human editorial approval only)
- `POST /api/backlink-engine/mark-placed` (publisher claims placement; scheduled verification must still confirm it)
- Admin page: `/backlink-admin` (sign in first at `/affiliate-admin`).
- Same-origin request only.
- JSON body: `{"csv":"<CSV text>" }`
- Maximum 1 MB and 200 data rows per import.
- Required headers: source/referring page URL and target URL. Optional anchor text, source title, domain/page authority, organic traffic, link attributes and first/last-seen dates are retained when supplied. The importer detects common Ahrefs and Semrush metric columns; unknown exports are stored as generic competitor CSV. Metrics are evidence only—not a substitute for live page verification, topical relevance or editorial judgment.
- Only HTTPS source pages and allowed competitor target domains are accepted.
- Import stores candidate rows quickly; the daily scheduled cycle validates up to 20 source pages per run, checks the competitor link and noindex status, then moves valid records to editorial review.

## Scheduled verification

Set `BACKLINK_ENGINE_ENABLED=true` only after the D1 migration is applied. The daily Worker scans four rotating RSS/Atom feeds, inspects up to 16 recent topical articles for actual competitor links, validates imported candidates, verifies existing TEZZ CONNECT placements and updates the learning history. RSS discovery is a bounded public-source sample, not a complete backlink index; a zero-result run does not prove that no opportunities exist. It does not approve acquisition or contact publishers automatically.

## Targets and reporting

The target ladder (100, 200, 300, ... up to 1,000 unique referring root domains per month) is an ambition, not a guarantee. Imported prospects, competitor links, approvals and outreach drafts never count. Only unique, live, verified TEZZ CONNECT links count.

## Google policy guardrails

Follow https://developers.google.com/search/docs/essentials/spam-policies:
- No automated programs/services to create links.
- No paid links intended to pass ranking credit; paid/sponsored links must be qualified appropriately.
- No excessive reciprocal links, link farms, PBNs, low-quality directories, comment spam or scaled guest-post schemes.
- No scraping Google Search results, automated Google queries, CAPTCHA bypass or access-control circumvention.
- Respect publisher permissions, robots directives and reasonable request rates.

## Quality acceptance gate

A prospect is not a quality backlink merely because a tool lists it. Before approval, verify all of the following:
- The source URL is live, indexable and contains the exact competitor link found in the export.
- The referring page and publisher have a genuine topical relationship to internet, networking, connectivity or a closely related technology subject.
- The site has a real audience and credible editorial standards; traffic/authority metrics are corroborating evidence, not a single pass/fail score.
- The page is not a PBN, link farm, scraped directory, irrelevant list, spam page or paid ranking placement.
- Anchor text and placement are natural. Follow, nofollow, sponsored and UGC attributes are retained and reported accurately.
- Only one unique referring root domain counts, and only after the exact TEZZ CONNECT link is independently verified.

The discovery provider can change; this acceptance standard cannot. More candidates never justify weaker approval criteria.

## Operational safety

The engine remains disabled by default. No paid discovery feed or outbound outreach webhook is required or supported. Public RSS discovery is read-only and does not contact publishers. Production is not changed by this PR.

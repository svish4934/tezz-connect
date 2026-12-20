# TEZZ CONNECT public backlink discovery

## Automatic workflow

The daily Cloudflare Worker cycle reads a bounded selection of public RSS/Atom feeds, inspects recent topic-relevant article URLs, and records a candidate only when the article page is public HTTPS HTML, indexable, and contains a live link to a configured competitor (currently Speedtest.net or Fast.com).

Default feeds:
- Benton Institute for Broadband & Society
- IEEE Spectrum
- Ars Technica
- TechCrunch
- The Verge
- WIRED
- Engadget
- MIT Technology Review
- Light Reading
- TechTarget Search Networking
- Cloudflare Blog
- BBC Technology

The Worker checks four feeds per daily run, up to 12 entries per feed, and inspects at most 24 article pages per run. The default feed rotation therefore takes three daily runs to cycle through all 12 sources. Up to 16 custom feed URLs may be configured with BACKLINK_DISCOVERY_FEEDS.

Feed redirects are followed manually with a maximum of three hops; every destination must remain a public HTTPS URL. Feed and article response bodies are capped at 1 MB and requests have timeouts.

## Limitations and safeguards

- RSS discovery is supplemental and bounded. It does not crawl the entire web or query a commercial backlink graph.
- A feed entry is not a backlink. The article page must independently contain a link to a configured competitor.
- Discovery does not prove that a publisher will link to TEZZ CONNECT.
- Candidates are deduplicated by registrable root domain. Existing domains are not counted again.
- Human editorial review and publisher consent remain mandatory. The engine does not send outreach or create links automatically.
- Provider metrics are optional supporting evidence, not a substitute for relevance, audience, editorial quality, or live verification.
- Bing Webmaster Tools competitor exports remain an optional manual supplement; this implementation does not use unsupported competitor-report APIs or scrape Bing.

## Operations

The scheduled Worker cycle uses the existing Wrangler Cron schedule. Discovery remains controlled by BACKLINK_ENGINE_ENABLED and BACKLINK_COMPETITORS. No paid service, API key, database, or production secret is added.

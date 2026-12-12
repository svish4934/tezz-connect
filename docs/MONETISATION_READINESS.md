# TEZZ CONNECT Monetisation Readiness

Audit date: 2026-12-12
Repository: `svish4934/tezz-connect`

## Objective

Support affiliate revenue and Google AdSense without coupling either system to the speed-test engine, the homepage experience, or the separately maintained Blog. Keep the Internet Knowledge Hub as the primary editorial surface for contextual product recommendations.

## Repository facts verified on 2026-12-12

- `public/ads/tezz-consent.js` exists and is loaded by the root `index.html`.
- The consent script sets Google Consent Mode defaults to denied for analytics and advertising storage and keeps AdSense requests paused by default.
- The script resolves the visitor country through the same-origin `/locale-country` endpoint. If that lookup fails, the script does not proceed with the normal-region optional-script path (fail-closed).
- For countries in its current regulated-region list, the script loads the AdSense library to bootstrap Google's configured CMP and listens for the TCF API before resuming ad requests. The forced GDPR preview mode deliberately keeps requests paused.
- The AdSense client ID `ca-pub-3893813894265886` is present in the script and the matching Google seller entry exists in `public/ads.txt`.
- `public/affiliate-disclosure/index.html`, `public/privacy-policy/index.html`, and `public/terms-of-use/index.html` exist.
- The affiliate disclosure currently describes a possible future relationship; it explicitly does not claim participation in any named programme.
- No verified live Amazon Associates, Awin, or DigitalOcean affiliate tracking IDs or live tracking URLs were found in the files reviewed for this audit.
- No verified affiliate click-event endpoint or affiliate product-link registry was found in the files reviewed for this audit.

## Previously discussed programme history

The following is conversation history, not a live account-status verification:
- **Amazon Associates India:** the owner has stated that this programme was activated. The current tracking ID, approved-site status and account standing still need to be checked in the Amazon dashboard before publishing links.
- **DigitalOcean Affiliates:** an application/registration sequence was previously started; approval and current status are unverified.
- **Awin:** publisher registration for TEZZ CONNECT was initiated; no approval or publisher ID was recorded in the earlier discussion.
- **Hostinger Affiliates:** previously deferred/on hold and is not part of the three-programme initial rollout unless the owner later reopens it.

Do not confuse registration started, application submitted, account activated, and advertiser/programme approval; they are separate states.

## Current status

| Area | Status | Notes |
|---|---|---|
| AdSense publisher identity | Configured in code | Publisher ID is present; account approval and live serving status must be confirmed in AdSense. |
| ads.txt | Present | Contains the matching Google seller declaration. Recheck against the exact account relationship if account type/status changes. |
| Consent Mode defaults | Implemented | Defaults deny analytics and ad storage. |
| Google CMP / TCF | Integration present; live operation unverified | Must test Google's CMP publication/configuration and TCF responses in the actual regulated-region flow. |
| Non-regulated-region consent | Implemented as local preference UI | Confirm legal applicability and wording for each target market; do not treat a generic banner as a substitute for a legally required CMP. |
| Affiliate disclosure | Page exists | Add a concise disclosure near each affiliate recommendation/link, not only on the policy page. |
| Affiliate programmes | Credentials unverified | Do not generate or publish tracking URLs until actual programme IDs and approved advertiser status are confirmed. |
| Affiliate click reporting | Not verified | Design around consent-aware first-party events or approved network reports; never collect unnecessary personal data. |
| Ad placements | Not verified in this audit | Do not add ad units until account eligibility, policy review, consent behavior and placement UX are validated. |

## Target architecture

1. **Partner registry:** One centrally maintained, typed registry for partner name, programme, status, allowed placement, destination, tracking URL template and disclosure text. A partner remains disabled until its real account identifier, approval and tracking format are verified.
2. **Affiliate link component/helper:** Editorial pages use a single helper/component to render labelled outbound links. It must reject unknown partners, disabled partners, non-HTTPS destinations and unapproved URL hosts. No fabricated IDs, shorteners or cloaked destinations.
3. **Disclosure:** Show a clear, adjacent disclosure for each commercial recommendation, plus the full disclosure page. Distinguish affiliate links from paid placements and independently tested products.
4. **Measurement:** Use approved affiliate network reporting as the source of commission truth. Optional click measurement must be privacy-minimised, consent-aware where required, and must not put personal data in URLs or logs.
5. **Consent boundary:** Keep the existing consent implementation as the single source of truth. Affiliate click measurement and advertising tags must respect applicable consent signals. Do not create a second banner or overwrite Google's CMP/TCF APIs.
6. **AdSense adapter:** Keep AdSense separate from affiliate rendering. Add ad units only after account approval and placement/policy review. Avoid ads near controls, navigation, speed-test actions or anything that could cause accidental clicks.
7. **Future providers:** New affiliate networks or ad providers plug into the registry/adapter boundary; they must not require changes to speed-test measurement code.

## Programme onboarding checklist

For each programme (Amazon Associates India, Awin, DigitalOcean Affiliates, and future partners), record only the minimum operational configuration:
- Confirmed account/publisher ID (stored as public configuration only if the provider requires it; secrets stay in server-side secrets).
- Account status and approved website/domain.
- Approved advertiser/merchant relationship and applicable market.
- Official tracking-link format and allowed promotional methods.
- Required disclosure, trademark, pricing, image and link rules.
- Reporting source and attribution window.
- Test link validated without creating self-referrals or artificial clicks.

A previous discussion or signup is not proof of current approval. Do not state that any programme is active until the dashboard confirms it.

## Required validation before enabling monetisation

- Run the existing consent validation scripts and browser tests.
- Test first visit, reject, accept, granular preferences, reopen settings, withdrawal, and reload.
- Test a regulated-region visit with Google's CMP actually published and verify TCF API readiness, consent string presence, and that ad requests remain paused until the required decision.
- Test an unknown/failed country lookup and verify optional advertising remains disabled.
- Verify no duplicate AdSense script injection and no requests before the appropriate consent state.
- Verify `/ads.txt` returns the expected seller declaration.
- Verify all affiliate destinations are approved, secure, correctly attributed, and disclosed adjacent to the link.
- Check mobile layout, keyboard access, Core Web Vitals, CSP compatibility, and no layout shifts around ad placements.
- Confirm no change to homepage layout, speed-test calculations/endpoints, or Blog editorial structure.

## Scope and rollout

**Phase 1 — Readiness (this change):** Record the verified state and implementation contract. No live monetisation is switched on.

**Phase 2 — Partner verification:** Confirm the three previously discussed affiliate dashboards and obtain the real tracking details. Confirm AdSense account approval and CMP status.

**Phase 3 — Affiliate integration:** Add the partner registry and editorial link helper, then add contextual links only to relevant Knowledge Hub buying guides. Keep all partners disabled until validated.

**Phase 4 — AdSense placements:** After account and CMP checks pass, add limited, clearly separated placements to eligible editorial pages. Do not add ads to the speed-test interaction area.

**Phase 5 — QA and release:** Build, browser tests, preview checks, policy review, then merge only after all checks pass.

## Explicit non-goals

- No edits to the homepage design or speed-test logic.
- No combining Blog and Internet Knowledge Hub.
- No paid APIs, paid analytics products, or new recurring services.
- No invented affiliate IDs, tracking URLs, approval claims, product prices or performance claims.
- No automatic insertion of affiliate links into every article.

# Blog Affiliate Manager setup

The Blog carousel reads one shared product list from the existing Cloudflare D1 database. Product images are resized to WebP in the browser (150 KB maximum) and stored with each product. The homepage affiliate section is not changed.

## One-time Cloudflare setup (required before use)

1. In Cloudflare Zero Trust, create an Access application for `tezzconnect.online/affiliate-admin*` and `tezzconnect.online/api/blog-affiliates`. Use an Allow policy restricted to your own email address. Enable a login method such as One-time PIN.
2. Copy your Cloudflare Access team domain (for example `your-team.cloudflareaccess.com`) and the application's AUD tag.
3. In the Cloudflare Worker settings for `tezz-connect`, add these Worker variables:
   - `CF_ACCESS_TEAM_DOMAIN` = your team domain (hostname only).
   - `CF_ACCESS_AUD` = the Access application's AUD tag.
4. Apply D1 migration `0002_blog_affiliate_products.sql` to `tezz-connect-benchmarks` (production). The deployment workflow applies this migration automatically when the PR is merged because the migration file changes.

The Worker independently verifies the Cloudflare Access RS256 JWT signature, issuer, audience, expiry and not-before time before allowing admin page access or product writes. Do not expose the AUD tag as a secret; it is an identifier, not a credential.

## Use

Open `https://tezzconnect.online/affiliate-admin/` after Access is configured. Add a product name, Amazon.in/Amazon.com URL and product photo. The image is compressed locally and saved centrally. Changes appear on every Blog page; the homepage carousel is unaffected.

The public carousel is hidden automatically when there are no active products. It uses sponsored/nofollow links and includes the affiliate disclosure link.

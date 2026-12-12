# Blog Affiliate Manager setup

The Blog carousel reads one shared product list from the existing Cloudflare D1 database. Product images are resized to WebP in the browser (150 KB maximum) and stored with each product. The homepage affiliate section is not changed.

## One-time setup (no paid services or payment method)

This manager uses password authentication implemented in the Worker. It does not require Cloudflare Zero Trust, Cloudflare Access, a credit card, or PayPal.

1. In the Cloudflare dashboard, open **Workers & Pages → tezz-connect → Settings → Variables and Secrets**.
2. Add these as **secrets** (not plain-text variables):
   - `AFFILIATE_ADMIN_PASSWORD`: a unique password of at least 16 characters.
   - `AFFILIATE_SESSION_SECRET`: a separate random secret of at least 32 characters. Generate one locally with a password manager or a cryptographically secure random generator. Never reuse the admin password.
3. Save and deploy the Worker after adding the secrets.
4. Confirm D1 migration `0002_blog_affiliate_products.sql` is applied to `tezz-connect-benchmarks`. The migration is part of the repository migrations and is applied by the deployment workflow.

The Worker verifies a signed, expiring session cookie using HMAC-SHA-256. The cookie is HttpOnly, Secure, SameSite=Strict and expires after eight hours. Login attempts are rate-limited. Product writes require a valid session and same-origin request.

## Use

Open `https://tezzconnect.online/affiliate-admin/`, enter the admin password and sign in. Add a product name, Amazon.in/Amazon.com URL and product photo. The image is compressed locally and saved centrally. Changes appear on every Blog page; the homepage carousel is unaffected.

The public carousel is hidden automatically when there are no active products. It uses sponsored/nofollow links and includes the affiliate disclosure link.

## Recovery

If the password is lost, replace `AFFILIATE_ADMIN_PASSWORD` in Worker secrets and deploy again. Replacing `AFFILIATE_SESSION_SECRET` invalidates all existing sessions.

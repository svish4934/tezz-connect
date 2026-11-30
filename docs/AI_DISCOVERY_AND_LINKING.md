# TEZZ CONNECT AI discovery and link-building

## Implementation
- Publishes concise `/llms.txt` and comprehensive `/llms-full.txt` indexes.
- Serves the full index through the Cloudflare Worker without returning the SPA shell.
- Explicitly permits documented AI answer/search fetchers in robots.txt. Existing wildcard behavior remains unchanged for other crawlers. Google-Extended is explicitly allowed for Gemini training and non-Search grounding.
- Adds crawlable descriptive links between Speed Test, Internet Doctor, Tools, Knowledge Hub, Blog and Global Network from content-page footers.

## Limits
Robots directives and text indexes do not force a provider to crawl, index, rank, cite or recommend the site. AI platforms use their own discovery and ranking systems. There is no universal registration API that connects a website to every AI assistant.

## Earned external backlinks
1. Publish original, reference-worthy explainers and transparent measurement methodology.
2. Offer useful educational resources to broadband educators, networking communities, schools, libraries and technology publications.
3. Suggest a specific guide only when it genuinely improves an existing resource; avoid keyword-stuffed or sitewide footer links.
4. Keep author identity, editorial policy, references, methodology and contact information consistent.
5. Track referring domains and earned links in free Search Console reports. Disavow only for a clear, documented reason.
6. Never buy links, exchange bulk links, automate comment links or publish low-quality guest posts.

## Verification
- [ ] `/robots.txt` returns plain text and both sitemaps.
- [ ] `/llms.txt` and `/llms-full.txt` return Markdown, not the SPA shell.
- [ ] Both XML sitemaps return XML.
- [ ] Content footers expose normal HTML anchors to the main site sections.
- [ ] Build, SEO checks and production smoke tests pass.

## Provider references
- OpenAI crawler controls: https://developers.openai.com/api/docs/bots
- Google AI features and crawling: https://developers.google.com/search/docs/appearance/ai-features
- Google-Extended token: https://developers.google.com/crawling/docs/google-extended

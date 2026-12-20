import assert from "node:assert/strict";
import { monthlyDomainTarget } from "../worker/backlink-engine.js";
const start=new Date("2026-12-01T00:00:00.000Z");
assert.equal(monthlyDomainTarget(start,new Date("2026-12-14T00:00:00.000Z")),100);
assert.equal(monthlyDomainTarget(start,new Date("2027-01-01T00:00:00.000Z")),200);
assert.equal(monthlyDomainTarget(start,new Date("2027-09-01T00:00:00.000Z")),1000);
assert.equal(monthlyDomainTarget(start,new Date("2028-12-01T00:00:00.000Z")),1000);
console.log("Backlink engine scoring and monthly target tests passed.");

import { registrableRootDomain } from "../worker/backlink-engine.js";
assert.equal(registrableRootDomain("www.example.com"),"example.com");
assert.equal(registrableRootDomain("news.example.co.uk"),"example.co.uk");
console.log("Backlink root-domain normalization tests passed.");

import { importBingBacklinkCsv, importCompetitorBacklinkCsv } from "../worker/backlink-engine.js";
const writes=[];
const fakeDb={prepare(query){return {bind(...values){return {run:async()=>{writes.push({query,values});return{};},all:async()=>({results:[]})};},all:async()=>({results:[]})};}};
const csv='"Referring Page URL","Target URL","Anchor Text"\n"https://example.com/guide","https://www.speedtest.net/","Speedtest"\n"https://news.example.co.uk/story","https://fast.com/","Fast"';
const imported=await importBingBacklinkCsv(fakeDb,csv);
assert.equal(imported.imported,2);
assert.equal(imported.skipped,0);
assert.equal(writes.length,4); // two opportunity rows plus two audit events
assert.equal(writes[0].values[0],"example.com");
assert.equal(writes[2].values[0],"example.co.uk");
assert.match(writes[0].query,/pending_review/);
console.log("Bing CSV import and audit event tests passed.");

const semrushCsv='"Source URL","Target URL","Anchor","Authority Score","Organic Traffic","First Seen"\n"https://news.example.net/story","https://fast.com/","Fast test",42,1200,"2026-10-01"';
const semrush=await importCompetitorBacklinkCsv(fakeDb,semrushCsv);
assert.equal(semrush.source,"semrush_csv");
assert.equal(semrush.imported,1);
assert.match(writes.at(-2).values[7],/"authorityScore":"42"/);
const ahrefsCsv='"Referring page URL","Target URL","Anchor","Domain Rating","URL Rating"\n"https://lab.example.org/report","https://speedtest.net/","Speedtest",67,41';
const ahrefs=await importCompetitorBacklinkCsv(fakeDb,ahrefsCsv);
assert.equal(ahrefs.source,"ahrefs_csv");
assert.equal(ahrefs.imported,1);
console.log("Multi-source competitor backlink CSV tests passed.");

import { pageHasNoindexDirective } from "../worker/backlink-engine.js";
assert.equal(pageHasNoindexDirective('<meta name="robots" content="noindex,follow">'),true);
assert.equal(pageHasNoindexDirective('<meta content="noindex" name="googlebot">'),true);
assert.equal(pageHasNoindexDirective('<meta name="robots" content="index,follow">'),false);
assert.equal(pageHasNoindexDirective('<html></html>',"noindex, nofollow"),true);
console.log("Backlink noindex directive tests passed.");

import { DEFAULT_DISCOVERY_FEEDS, parseSyndicationFeed } from "../worker/backlink-engine.js";
const rss = `<?xml version="1.0"?><rss><channel><item><title>Wi-Fi router performance guide</title><link>https://example.com/router-guide</link><pubDate>${new Date().toUTCString()}</pubDate><description>How home internet and wireless networks work</description></item><item><title>Celebrity news</title><link>https://example.com/celebrity</link></item><item><title>Old broadband report</title><link>https://example.com/old</link><pubDate>Mon, 01 Jan 2001 00:00:00 GMT</pubDate></item></channel></rss>`;
const parsed = parseSyndicationFeed(rss);
assert.equal(parsed.length,1);
assert.equal(parsed[0].url,"https://example.com/router-guide");
const atom = `<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>Broadband connectivity research</title><link rel="alternate" href="https://example.org/broadband"/></entry></feed>`;
assert.equal(parseSyndicationFeed(atom)[0].url,"https://example.org/broadband");
assert.equal(parseSyndicationFeed('<rss><item><title>Wi-Fi</title><link>http://example.com/insecure</link></item></rss>').length,0);
import { isPublicHttpsUrl } from "../worker/backlink-engine.js";
for (const unsafe of [
  "https://localhost/",
  "https://router.local/",
  "https://service.internal/",
  "https://127.0.0.1/",
  "https://2130706433/",
  "https://0x7f000001/",
  "https://192.168.1.1/",
  "https://metadata.google.internal/",
  "https://printer/",
  "https://example.test/"
]) assert.equal(isPublicHttpsUrl(unsafe), false, "Unsafe URL accepted: " + unsafe);
assert.equal(isPublicHttpsUrl("https://example.com/public-page"), true);
console.log("Conservative public HTTPS URL validation tests passed.");
console.log("RSS/Atom public discovery parser tests passed.");

assert.equal(DEFAULT_DISCOVERY_FEEDS.length,12);
for (const feed of [
  "https://www.lightreading.com/rss.xml",
  "https://www.techtarget.com/searchnetworking/rss/Network-management-news-advice-and-technical-information.xml",
  "https://blog.cloudflare.com/rss/",
  "https://feeds.bbci.co.uk/news/technology/rss.xml"
]) assert.ok(DEFAULT_DISCOVERY_FEEDS.includes(feed), "Missing expanded discovery feed: "+feed);
assert.equal(new Set(DEFAULT_DISCOVERY_FEEDS).size,DEFAULT_DISCOVERY_FEEDS.length);
console.log("Expanded public discovery source configuration tests passed.");

import { resolvePublicHttpsRedirect } from "../worker/backlink-engine.js";
assert.equal(
  resolvePublicHttpsRedirect("https://feeds.example.com/start","301","/v2/feed",0),
  "https://feeds.example.com/v2/feed"
);
for (const [status,location] of [
  [301,"http://feeds.example.com/insecure"],
  [302,"https://127.0.0.1/private"],
  [307,"https://service.internal/feed"],
  [308,"https://example.test/feed"]
]) {
  assert.throws(
    () => resolvePublicHttpsRedirect("https://feeds.example.com/start",status,location,0),
    /unsafe_feed_redirect/
  );
}
assert.throws(
  () => resolvePublicHttpsRedirect("https://feeds.example.com/start",301,null,0),
  /feed_redirect_limit/
);
assert.throws(
  () => resolvePublicHttpsRedirect("https://feeds.example.com/start",302,"/too-many",3),
  /feed_redirect_limit/
);
for (const status of [300,304,200,404]) {
  assert.equal(resolvePublicHttpsRedirect("https://feeds.example.com/start",status,"/ignored",0),null);
}
console.log("Public feed redirect validation tests passed.");

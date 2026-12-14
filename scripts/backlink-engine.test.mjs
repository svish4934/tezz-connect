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

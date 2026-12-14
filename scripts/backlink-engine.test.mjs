import assert from "node:assert/strict";
import { monthlyDomainTarget, scoreBacklinkEvidence, APPROVAL_THRESHOLD } from "../worker/backlink-engine.js";
const full={topicalRelevance:20,trustReputation:15,searchVisibility:10,audienceTraffic:10,editorialQuality:10,pageRelevance:10,linkPlacement:5,indexability:5,geographicRelevance:5,linkNeighborhood:5,spamSafety:5,evidenceUrls:["https://publisher.example/about","https://publisher.example/policy"]};
assert.equal(scoreBacklinkEvidence(full).score,100);
assert.equal(scoreBacklinkEvidence(full).complete,true);
assert.equal(APPROVAL_THRESHOLD,90);
assert.equal(scoreBacklinkEvidence({...full,hardFail:true}).complete,false);
assert.equal(scoreBacklinkEvidence({...full,evidenceUrls:[]}).complete,false);
assert.equal(scoreBacklinkEvidence({...full,trustReputation:26}).complete,false);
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

import { importBingBacklinkCsv } from "../worker/backlink-engine.js";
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

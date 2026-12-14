/**
 * TEZZ CONNECT autonomous backlink intelligence engine.
 * Only a configured HTTPS discovery feed supplies prospects. The Worker
 * independently checks each source page and competitor link before scoring.
 * Editorial placements are never fabricated; a configured webhook may send
 * approved prospects to a compliant publisher-outreach workflow.
 */
const DEFAULT_COMPETITORS = new Set(["speedtest.net", "fast.com"]);
const MAX_FEED_BYTES = 750000;
const MAX_PAGE_BYTES = 1000000;
const MAX_CANDIDATES = 40;
export const APPROVAL_THRESHOLD = 90;
export const SCORE_FIELDS = [
 ["topicalRelevance",20],["trustReputation",15],["searchVisibility",10],
 ["audienceTraffic",10],["editorialQuality",10],["pageRelevance",10],
 ["linkPlacement",5],["indexability",5],["geographicRelevance",5],
 ["linkNeighborhood",5],["spamSafety",5]
];
function normaliseDomain(value) {
 return String(value||"").trim().toLowerCase().replace(/^https?:\/\//,"").replace(/^www\./,"").split("/")[0].split(":")[0].replace(/\.$/,"");
}
function isPublicHttpsUrl(value) {
 try {
  const u=new URL(value),h=u.hostname.toLowerCase();
  return u.protocol==="https:"&&!u.username&&!u.password&&!!h&&h!=="localhost"&&!h.endsWith(".localhost")&&!h.endsWith(".local")&&!h.endsWith(".internal")&&h!=="metadata.google.internal"&&!/^\d{1,3}(\.\d{1,3}){3}$/.test(h)&&!h.includes(":");
 } catch { return false; }
}
function scoreValue(v,max) { return Number.isInteger(v)&&v>=0&&v<=max?v:null; }
export function scoreBacklinkEvidence(e) {
 if(!e||typeof e!=="object") return {score:0,complete:false,breakdown:{},evidenceUrls:[]};
 const breakdown={};let score=0,complete=true;
 for(const [field,max] of SCORE_FIELDS) {
  const v=scoreValue(e[field],max);
  if(v===null) complete=false; else {breakdown[field]={score:v,maximum:max};score+=v;}
 }
 const evidenceUrls=Array.isArray(e.evidenceUrls)?e.evidenceUrls.filter(isPublicHttpsUrl).slice(0,10):[];
 if(evidenceUrls.length<2||e.hardFail===true) complete=false;
 return {score,complete,breakdown,evidenceUrls};
}
export function monthlyDomainTarget(activatedAt,now=new Date()) {
 const start=new Date(activatedAt);if(!Number.isFinite(start.getTime()))return 100;
 const months=Math.max(1,(now.getUTCFullYear()-start.getUTCFullYear())*12+now.getUTCMonth()-start.getUTCMonth()+1);
 return Math.min(1000,months*100);
}
function findCompetitorAnchor(html,sourceUrl,competitorDomain) {
 const tags=html.match(/<a\b[^>]*>[\s\S]*?<\/a\s*>/gi)||[];
 for(const tag of tags) {
  const m=tag.match(/\bhref\s*=\s*["']([^"']+)["']/i);if(!m)continue;
  try {
   const u=new URL(m[1].replace(/&amp;/g,"&"),sourceUrl),host=normaliseDomain(u.hostname);
   if(host===competitorDomain||host.endsWith("."+competitorDomain)) {
    const rel=tag.match(/\brel\s*=\s*["']([^"']+)["']/i);
    return {anchorText:tag.replace(/<[^>]*>/g," ").replace(/\s+/g," ").trim().slice(0,300),linkRel:rel?rel[1].toLowerCase():"follow"};
   }
  } catch {}
 }
 return null;
}
async function boundedText(response,max) {
 if(Number(response.headers.get("content-length")||0)>max)throw new Error("response_too_large");
 const reader=response.body?.getReader();if(!reader)return "";
 const chunks=[];let total=0;
 while(true){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;if(total>max){await reader.cancel();throw new Error("response_too_large");}chunks.push(value);}
 const bytes=new Uint8Array(total);let offset=0;for(const c of chunks){bytes.set(c,offset);offset+=c.byteLength;}
 return new TextDecoder().decode(bytes);
}
async function inspectSource(sourceUrl,competitorDomain) {
 if(!isPublicHttpsUrl(sourceUrl))throw new Error("unsafe_source_url");
 const r=await fetch(sourceUrl,{redirect:"manual",headers:{"User-Agent":"TEZZ-Backlink-QualityBot/1.0 (+https://tezzconnect.online/about)"},signal:AbortSignal.timeout(10000)});
 if(r.status!==200)throw new Error("source_page_not_200");
 if(!/text\/html|application\/xhtml\+xml/i.test(r.headers.get("content-type")||""))throw new Error("source_not_html");
 const html=await boundedText(r,MAX_PAGE_BYTES);
 const header=(r.headers.get("x-robots-tag")||"").toLowerCase();
 const meta=html.match(/<meta\b[^>]*name\s*=\s*["']robots["'][^>]*content\s*=\s*["']([^"']*)["'][^>]*>/i);
 if(header.includes("noindex")||(meta&&meta[1].toLowerCase().includes("noindex")))throw new Error("source_page_noindex");
 const link=findCompetitorAnchor(html,sourceUrl,competitorDomain);
 if(!link)throw new Error("competitor_link_not_found");
 return {status:r.status,noindex:false,...link};
}
function validateCandidate(c,allowed) {
 if(!c||typeof c!=="object")return null;
 const domain=normaliseDomain(c.domain),competitorDomain=normaliseDomain(c.competitorDomain);
 if(!domain||!/^[a-z0-9.-]+$/.test(domain)||domain.includes("..")||!allowed.has(competitorDomain))return null;
 if(![c.sourceUrl,c.competitorUrl,c.targetUrl].every(isPublicHttpsUrl))return null;
 const source=new URL(c.sourceUrl),competitor=new URL(c.competitorUrl),target=new URL(c.targetUrl);
 const sourceHost=normaliseDomain(source.hostname);
 if((sourceHost!==domain&&!sourceHost.endsWith("."+domain))||normaliseDomain(competitor.hostname)!==competitorDomain||normaliseDomain(target.hostname)!=="tezzconnect.online")return null;
 if(typeof c.topic!=="string"||c.topic.length>200)return null;
 return {domain,competitorDomain,sourceUrl:source.toString(),competitorUrl:competitor.toString(),targetUrl:target.toString(),topic:c.topic,scored:scoreBacklinkEvidence(c.evidence)};
}
async function event(db,domain,type,details={}) {
 await db.prepare("INSERT INTO backlink_engine_events(id,domain,event_type,details_json,created_at) VALUES(?,?,?,?,?)")
 .bind(crypto.randomUUID(),domain,type,JSON.stringify(details),new Date().toISOString()).run();
}
async function processCandidate(db,c,allowed) {
 const item=validateCandidate(c,allowed);if(!item)return {accepted:false,reason:"invalid_candidate"};
 let inspected;try{inspected=await inspectSource(item.sourceUrl,item.competitorDomain);}catch(e){return {accepted:false,reason:e instanceof Error?e.message:"source_check_failed"};}
 const scored=scoreBacklinkEvidence({...c.evidence,indexability:5});
 const score=scored.score,approved=scored.complete&&score>=APPROVAL_THRESHOLD;
 const tier=score>=95?"premium":score>=90?"strong":score>=70?"review":"rejected";
 const now=new Date().toISOString(),decision=approved?"approved_for_outreach":"rejected",status=approved?"approved":"rejected";
 const evidence=JSON.stringify({breakdown:scored.breakdown,evidenceUrls:scored.evidenceUrls,complete:scored.complete,sourcePageVerified:true,sourcePageStatus:inspected.status,sourcePageNoindex:false});
 await db.prepare(`
 INSERT INTO backlink_opportunities(domain,source_url,competitor_domain,competitor_url,target_url,topic,anchor_text,link_rel,quality_score,quality_tier,decision,status,evidence_json,source_http_status,source_noindex,first_seen_at,last_seen_at,last_checked_at,last_error)
 VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,NULL)
 ON CONFLICT(domain) DO UPDATE SET
 source_url=CASE WHEN excluded.quality_score>=backlink_opportunities.quality_score THEN excluded.source_url ELSE backlink_opportunities.source_url END,
 competitor_domain=CASE WHEN excluded.quality_score>=backlink_opportunities.quality_score THEN excluded.competitor_domain ELSE backlink_opportunities.competitor_domain END,
 competitor_url=CASE WHEN excluded.quality_score>=backlink_opportunities.quality_score THEN excluded.competitor_url ELSE backlink_opportunities.competitor_url END,
 target_url=CASE WHEN excluded.quality_score>=backlink_opportunities.quality_score THEN excluded.target_url ELSE backlink_opportunities.target_url END,
 topic=CASE WHEN excluded.quality_score>=backlink_opportunities.quality_score THEN excluded.topic ELSE backlink_opportunities.topic END,
 anchor_text=CASE WHEN excluded.quality_score>=backlink_opportunities.quality_score THEN excluded.anchor_text ELSE backlink_opportunities.anchor_text END,
 link_rel=CASE WHEN excluded.quality_score>=backlink_opportunities.quality_score THEN excluded.link_rel ELSE backlink_opportunities.link_rel END,
 quality_score=MAX(backlink_opportunities.quality_score,excluded.quality_score),
 quality_tier=CASE WHEN excluded.quality_score>=backlink_opportunities.quality_score THEN excluded.quality_tier ELSE backlink_opportunities.quality_tier END,
 decision=CASE WHEN backlink_opportunities.status IN ('verified','placed') THEN backlink_opportunities.decision ELSE excluded.decision END,
 status=CASE WHEN backlink_opportunities.status IN ('verified','placed') THEN backlink_opportunities.status ELSE excluded.status END,
 evidence_json=CASE WHEN excluded.quality_score>=backlink_opportunities.quality_score THEN excluded.evidence_json ELSE backlink_opportunities.evidence_json END,
 source_http_status=excluded.source_http_status,source_noindex=excluded.source_noindex,last_seen_at=excluded.last_seen_at,last_checked_at=excluded.last_checked_at,last_error=NULL
 `).bind(item.domain,item.sourceUrl,item.competitorDomain,item.competitorUrl,item.targetUrl,item.topic,inspected.anchorText,inspected.linkRel,score,tier,decision,status,evidence,inspected.status,0,now,now,now).run();
 await event(db,item.domain,approved?"auto_approved":"auto_rejected",{score,tier,competitor:item.competitorDomain});
 return {accepted:true,domain:item.domain,score,tier,decision,status};
}
async function verifyPlacements(db) {
 const rows=await db.prepare("SELECT domain,source_url,target_url,status FROM backlink_opportunities WHERE status IN ('outreach_dispatched','placed','verified') AND (last_checked_at IS NULL OR last_checked_at<?) ORDER BY last_checked_at LIMIT 30").bind(new Date(Date.now()-6*60*60*1000).toISOString()).all();
 let verified=0;
 for(const row of rows.results||[]) {
  try {
   if(!isPublicHttpsUrl(row.source_url))continue;
   const r=await fetch(row.source_url,{redirect:"manual",headers:{"User-Agent":"TEZZ-Backlink-QualityBot/1.0 (+https://tezzconnect.online/about)"},signal:AbortSignal.timeout(8000)});
   if(!r.ok||!/text\/html/i.test(r.headers.get("content-type")||""))continue;
   const html=await boundedText(r,MAX_PAGE_BYTES),expectedTarget=new URL(row.target_url);
   const found=(html.match(/<a\b[^>]*>[\s\S]*?<\/a\s*>/gi)||[]).some(tag=>{
    const m=tag.match(/\bhref\s*=\s*["']([^"']+)["']/i);if(!m)return false;
    try{const actual=new URL(m[1].replace(/&amp;/g,"&"),row.source_url);return actual.origin===expectedTarget.origin&&actual.pathname.replace(/\/$/,"")===expectedTarget.pathname.replace(/\/$/,"");}catch{return false;}
   });
   const now=new Date().toISOString();
   if(found){await db.prepare("UPDATE backlink_opportunities SET status='verified',placed_at=COALESCE(placed_at,?),verified_at=?,last_checked_at=?,last_error=NULL WHERE domain=?").bind(now,now,now,row.domain).run();await event(db,row.domain,"backlink_verified",{sourceUrl:row.source_url,targetUrl:row.target_url});verified++;}
   else await db.prepare("UPDATE backlink_opportunities SET status=CASE WHEN status='verified' THEN 'lost' ELSE status END,last_checked_at=?,last_error='target_link_not_found' WHERE domain=?").bind(now,row.domain).run();
  } catch(e){await db.prepare("UPDATE backlink_opportunities SET last_checked_at=?,last_error=? WHERE domain=?").bind(new Date().toISOString(),e instanceof Error?e.message.slice(0,160):"verification_failed",row.domain).run();}
 }
 return verified;
}
async function evaluateDiscoveredCandidates(db) {
 const rows=await db.prepare("SELECT domain,source_url,competitor_domain,evidence_json FROM backlink_opportunities WHERE status='discovered' AND decision='pending_review' ORDER BY first_seen_at LIMIT 20").all();
 let evaluated=0,rejected=0;
 await Promise.all((rows.results||[]).map(async row=>{
  try{
   const inspected=await inspectSource(row.source_url,row.competitor_domain),now=new Date().toISOString();
   const evidence={...JSON.parse(row.evidence_json||"{}"),competitorLinkVerified:true,sourcePageStatus:inspected.status,sourcePageNoindex:false,anchorText:inspected.anchorText,linkRel:inspected.linkRel,sourcePageValidatedAt:now};
   await db.prepare("UPDATE backlink_opportunities SET status='evaluated',source_http_status=?,source_noindex=0,anchor_text=?,link_rel=?,evidence_json=?,last_checked_at=?,last_error=NULL,review_reason='Editorial authority and topical fit require independent review' WHERE domain=? AND status='discovered'").bind(inspected.status,inspected.anchorText,inspected.linkRel,JSON.stringify(evidence),now,row.domain).run();
   await event(db,row.domain,"source_page_evaluated",{competitor:row.competitor_domain});evaluated++;
  }catch(error){
   const reason=error instanceof Error?error.message.slice(0,160):"source_validation_failed";
   await db.prepare("UPDATE backlink_opportunities SET status='rejected',decision='rejected',last_checked_at=?,last_error=?,review_reason=? WHERE domain=? AND status='discovered'").bind(new Date().toISOString(),reason,reason,row.domain).run();
   await event(db,row.domain,"source_page_rejected",{reason});rejected++;
  }
 }));
 return {evaluated,rejected};
}
export async function runBacklinkEngineDaily(env) {
 if(env.BACKLINK_ENGINE_ENABLED!=="true")return {enabled:false,reason:"feature_flag_disabled",discovered:0,evaluated:0,rejected:0,approved:0,dispatched:0,verified:0};
 // The scheduled cycle validates imported prospects and rechecks earned placements.
 // Editorial approval and publisher contact remain human-controlled.
 const evaluation=await evaluateDiscoveredCandidates(env.BENCHMARKS_DB);
 const verified=await verifyPlacements(env.BENCHMARKS_DB);
 return {enabled:true,reason:"scheduled_cycle_completed",discovered:0,...evaluation,approved:0,dispatched:0,verified};
}
export async function getBacklinkEngineStatus(db,activatedAt) {
 const [totals,verified,approved,pendingReview,latest]=await Promise.all([
  db.prepare("SELECT COUNT(*) AS total,SUM(CASE WHEN status='verified' THEN 1 ELSE 0 END) AS verified,SUM(CASE WHEN decision='approved_for_outreach' THEN 1 ELSE 0 END) AS approved FROM backlink_opportunities").all(),
  db.prepare("SELECT COUNT(DISTINCT domain) AS total FROM backlink_opportunities WHERE status='verified' AND verified_at>=?").bind(new Date(Date.UTC(new Date().getUTCFullYear(),new Date().getUTCMonth(),1)).toISOString()).all(),
  db.prepare("SELECT COUNT(*) AS total FROM backlink_opportunities WHERE status='approved'").all(),
  db.prepare("SELECT COUNT(*) AS total FROM backlink_opportunities WHERE status IN ('discovered','evaluated') AND decision='pending_review'").all(),
  db.prepare("SELECT domain,source_url,competitor_domain,target_url,quality_score,quality_tier,status,acquisition_status,review_reason,last_seen_at FROM backlink_opportunities ORDER BY last_seen_at DESC LIMIT 25").all()
 ]);
 return {monthlyTarget:monthlyDomainTarget(activatedAt),verifiedThisMonth:verified.results[0]?.total||0,totalDomains:totals.results[0]?.total||0,totalVerified:totals.results[0]?.verified||0,approvedWaiting:approved.results[0]?.total||0,pendingReview:pendingReview.results[0]?.total||0,latest:latest.results||[]};
}


const COMMON_SECOND_LEVEL_SUFFIXES = new Set(["co.uk","org.uk","gov.uk","ac.uk","com.au","net.au","org.au","co.in","firm.in","net.in","org.in","com.br","com.cn","co.jp","co.nz","co.za","com.sg"]);
export function registrableRootDomain(hostname) {
 const host=normaliseDomain(hostname),labels=host.split(".");
 if(labels.length<=2)return host;
 const lastTwo=labels.slice(-2).join(".");
 return COMMON_SECOND_LEVEL_SUFFIXES.has(lastTwo)?labels.slice(-3).join("."):lastTwo;
}
function parseCsv(text) {
 const rows=[];let row=[],cell="",quoted=false;
 for(let i=0;i<text.length;i++){
  const ch=text[i];
  if(quoted){if(ch==='"'&&text[i+1]==='"'){cell+='"';i++;}else if(ch==='"')quoted=false;else cell+=ch;continue;}
  if(ch==='"'&&cell.length===0){quoted=true;continue;}
  if(ch===","){row.push(cell);cell="";continue;}
  if(ch==="\n"){row.push(cell);rows.push(row);row=[];cell="";continue;}
  if(ch!=="\r")cell+=ch;
 }
 if(quoted)throw new Error("csv_unclosed_quote");
 if(cell.length||row.length){row.push(cell);rows.push(row);}
 return rows.filter(r=>r.some(v=>String(v).trim()));
}
function headerKey(value){return String(value||"").replace(/^\uFEFF/,"").toLowerCase().replace(/[^a-z0-9]/g,"");}
function findColumn(headers,aliases){return headers.findIndex(h=>aliases.includes(headerKey(h)));}
export async function importBingBacklinkCsv(db,csv,competitors=["speedtest.net","fast.com"]) {
 if(typeof csv!=="string"||!csv.trim())throw new Error("csv_empty");
 if(new TextEncoder().encode(csv).byteLength>1000000)throw new Error("csv_too_large_max_1mb");
 const rows=parseCsv(csv);if(rows.length<2)throw new Error("csv_no_data_rows");
 const headers=rows[0];
 const sourceCol=findColumn(headers,["sourceurl","sourcepageurl","referringpageurl","referringpage","linkingpageurl","url"]);
 const targetCol=findColumn(headers,["targeturl","targetpageurl","destinationurl","linkedpageurl","target"]);
 const anchorCol=findColumn(headers,["anchortext","anchor","linktext"]);
 if(sourceCol<0||targetCol<0)throw new Error("csv_missing_required_columns_source_and_target_url");
 const allowed=new Set([...DEFAULT_COMPETITORS,...competitors.map(normaliseDomain)]);
 const seen=new Set();let imported=0,duplicates=0,skipped=0,failed=0;
 for(const values of rows.slice(1,201)){
  const sourceUrl=String(values[sourceCol]||"").trim(),targetUrl=String(values[targetCol]||"").trim();
  if(!isPublicHttpsUrl(sourceUrl)||!isPublicHttpsUrl(targetUrl)){skipped++;continue;}
  let source,target;try{source=new URL(sourceUrl);target=new URL(targetUrl);}catch{skipped++;continue;}
  const competitorDomain=registrableRootDomain(target.hostname);
  if(!allowed.has(competitorDomain)){skipped++;continue;}
  const root=registrableRootDomain(source.hostname);
  if(!root||root==="tezzconnect.online"||seen.has(root)){duplicates++;continue;}
  seen.add(root);
  const now=new Date().toISOString();
  const importedAnchor=String(values[anchorCol]||"").slice(0,200);
  const evidence={source:"bing_webmaster_tools_competitor_export",importedAt:now,competitorLinkVerified:false,sourcePageValidation:"queued",editorialMetrics:"not_supplied_by_export",requiresEditorialReview:true};
  await db.prepare("INSERT INTO backlink_opportunities(domain,source_url,competitor_domain,competitor_url,target_url,topic,anchor_text,link_rel,quality_score,quality_tier,decision,status,evidence_json,source_http_status,source_noindex,first_seen_at,last_seen_at,last_checked_at,last_error,source_type,acquisition_status,review_reason) VALUES(?,?,?,?,?,?,?, '',0,'review','pending_review','discovered',?,NULL,0,?,?,NULL,NULL,'bing_csv','not_started','Awaiting source-page validation and editorial review') ON CONFLICT(domain) DO UPDATE SET source_url=CASE WHEN backlink_opportunities.status IN ('verified','placed') THEN backlink_opportunities.source_url ELSE excluded.source_url END,competitor_domain=CASE WHEN backlink_opportunities.status IN ('verified','placed') THEN backlink_opportunities.competitor_domain ELSE excluded.competitor_domain END,competitor_url=CASE WHEN backlink_opportunities.status IN ('verified','placed') THEN backlink_opportunities.competitor_url ELSE excluded.competitor_url END,target_url=CASE WHEN backlink_opportunities.status IN ('verified','placed') THEN backlink_opportunities.target_url ELSE excluded.target_url END,anchor_text=CASE WHEN backlink_opportunities.status IN ('verified','placed') THEN backlink_opportunities.anchor_text ELSE excluded.anchor_text END,link_rel=CASE WHEN backlink_opportunities.status IN ('verified','placed') THEN backlink_opportunities.link_rel ELSE excluded.link_rel END,evidence_json=excluded.evidence_json,last_seen_at=excluded.last_seen_at,last_checked_at=NULL,status='discovered',decision='pending_review',source_http_status=NULL,source_noindex=0,last_error=NULL,source_type='bing_csv',review_reason='Editorial authority and topical fit require independent review' WHERE backlink_opportunities.status NOT IN ('verified','placed')")
   .bind(root,source.toString(),competitorDomain,target.toString(),target.toString(),"",importedAnchor,JSON.stringify(evidence),now,now).run();
  await event(db,root,"bing_competitor_referrer_imported",{competitor:competitorDomain,sourceUrl:source.toString()});imported++;
 }
 return {imported,duplicates,skipped,failed,rowsProcessed:Math.min(rows.length-1,200)};
}

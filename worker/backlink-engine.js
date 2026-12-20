/**
 * TEZZ CONNECT autonomous backlink intelligence engine.
 * Only a configured HTTPS discovery feed supplies prospects. The Worker
 * independently checks each source page and competitor link before scoring.
 * Editorial placements are never fabricated; a configured webhook may send
 * approved prospects to a compliant publisher-outreach workflow.
 */
const DEFAULT_COMPETITORS = new Set(["speedtest.net", "fast.com"]);
const MAX_PAGE_BYTES = 1000000;
function normaliseDomain(value) {
 return String(value||"").trim().toLowerCase().replace(/^https?:\/\//,"").replace(/^www\./,"").split("/")[0].split(":")[0].replace(/\.$/,"");
}
export function isPublicHttpsUrl(value) {
 try {
  const u=new URL(value),h=u.hostname.toLowerCase().replace(/\.$/,"");
  // Workers cannot pin a DNS resolution to the subsequent fetch. Reject IP literals,
  // numeric/legacy IP spellings, single-label hosts and reserved local namespaces.
  // This is a conservative URL-level guard, not a substitute for network egress policy.
  const labels=h.split(".");
  const reservedSuffixes=["localhost","local","internal","test","invalid","example","arpa"];
  const numericHost=/^[0-9.]+$/.test(h)||/^0x[0-9a-f]+$/i.test(h)||/^0[0-7]+$/.test(h);
  const validDns=labels.length>=2&&labels.every(label=>label.length>0&&label.length<=63&&/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(label));
  return u.protocol==="https:"&&!u.username&&!u.password&&!!h&&validDns&&!numericHost&&
   !reservedSuffixes.some(suffix=>h===suffix||h.endsWith("."+suffix))&&
   !/^(?:\d{1,3}\.){3}\d{1,3}$/.test(h)&&!h.includes(":")&&
   !h.startsWith("metadata.")&&h!=="metadata.google.internal";
 } catch { return false; }
}
export function resolvePublicHttpsRedirect(currentUrl,status,location,redirectsFollowed=0) {
 const redirectStatuses=new Set([301,302,303,307,308]);
 if(!redirectStatuses.has(status))return null;
 if(!location||redirectsFollowed>=3)throw new Error("feed_redirect_limit");
 let destination;
 try{destination=new URL(location,currentUrl).toString();}catch{throw new Error("invalid_feed_redirect");}
 if(!isPublicHttpsUrl(destination))throw new Error("unsafe_feed_redirect");
 return destination;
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
    return {competitorUrl:u.toString(),anchorText:tag.replace(/<[^>]*>/g," ").replace(/\s+/g," ").trim().slice(0,300),linkRel:rel?rel[1].toLowerCase():"follow"};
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
export function pageHasNoindexDirective(html,xRobotsTag="") {
 if(String(xRobotsTag).toLowerCase().includes("noindex"))return true;
 const tags=String(html||"").match(/<meta\b[^>]*>/gi)||[];
 for(const tag of tags){
  const attrs={};const pattern=/([a-zA-Z_:][a-zA-Z0-9_:.\-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g;let match;
  while((match=pattern.exec(tag)))attrs[match[1].toLowerCase()]=match[2]??match[3]??match[4]??"";
  const name=String(attrs.name||"").toLowerCase();
  if(["robots","googlebot","googlebot-news","bingbot","yandex"].includes(name)&&String(attrs.content||"").toLowerCase().split(/[\s,]+/).includes("noindex"))return true;
 }
 return false;
}
async function inspectSource(sourceUrl,competitorDomain) {
 if(!isPublicHttpsUrl(sourceUrl))throw new Error("unsafe_source_url");
 const r=await fetch(sourceUrl,{redirect:"manual",headers:{"User-Agent":"TEZZ-Backlink-QualityBot/1.0 (+https://tezzconnect.online/about)"},signal:AbortSignal.timeout(10000)});
 if(r.status!==200)throw new Error("source_page_not_200");
 if(!/text\/html|application\/xhtml\+xml/i.test(r.headers.get("content-type")||""))throw new Error("source_not_html");
 const html=await boundedText(r,MAX_PAGE_BYTES);
 if(pageHasNoindexDirective(html,r.headers.get("x-robots-tag")||""))throw new Error("source_page_noindex");
 const link=findCompetitorAnchor(html,sourceUrl,competitorDomain);
 if(!link)throw new Error("competitor_link_not_found");
 return {status:r.status,noindex:false,...link};
}

export const DEFAULT_DISCOVERY_FEEDS = [
 "https://www.benton.org/rss/headlines",
 "https://spectrum.ieee.org/feed",
 "https://feeds.arstechnica.com/arstechnica/index",
 "https://techcrunch.com/feed/",
 "https://www.theverge.com/rss/index.xml",
 "https://www.wired.com/feed/rss",
 "https://www.engadget.com/rss.xml",
 "https://www.technologyreview.com/feed/",
 "https://www.lightreading.com/rss.xml",
 "https://www.techtarget.com/searchnetworking/rss/Network-management-news-advice-and-technical-information.xml",
 "https://blog.cloudflare.com/rss/",
 "https://feeds.bbci.co.uk/news/technology/rss.xml"
];
const TOPIC_TERMS = /\b(internet|wi-?fi|broadband|router|network|connectivity|isp|fiber|fibre|speed ?test|wireless|5g|6g|telecom|ethernet|modem)\b/i;
function decodeXml(value) {
 return String(value||"").replace(/^<!\[CDATA\[|\]\]>$/g,"")
  .replace(/&#(\d+);/g,(_,n)=>String.fromCodePoint(Number(n)))
  .replace(/&#x([0-9a-f]+);/gi,(_,n)=>String.fromCodePoint(parseInt(n,16)))
  .replace(/&amp;/g,"&").replace(/&lt;/g,"<").replace(/&gt;/g,">")
  .replace(/&quot;/g,'"').replace(/&apos;/g,"'");
}
function xmlField(block,name) {
 const tag=new RegExp("<"+name+"\\b[^>]*>([\\s\\S]*?)<\\/"+name+"\\s*>","i").exec(block);
 if(tag)return decodeXml(tag[1].replace(/<[^>]+>/g," ").replace(/\s+/g," ").trim());
 const atom=new RegExp("<"+name+"\\b[^>]*\\bhref=[\"']([^\"']+)[\"'][^>]*\\/?\\s*>","i").exec(block);
 return atom?decodeXml(atom[1]):"";
}
export function parseSyndicationFeed(xml,limit=12) {
 const source=String(xml||"");
 const blocks=[...source.matchAll(/<(item|entry)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi)].slice(0,Math.max(0,limit));
 const results=[];
 for(const match of blocks) {
  const block=match[2],title=xmlField(block,"title"),summary=xmlField(block,"description")||xmlField(block,"summary")||xmlField(block,"content:encoded");
  let link=xmlField(block,"link");
  if(!link) {
   const links=[...block.matchAll(/<link\b([^>]*)\/?\s*>/gi)];
   const alternate=links.find(x=>/rel=["']alternate["']/i.test(x[1]))||links[0];
   link=alternate?.[1]?.match(/href=["']([^"']+)["']/i)?.[1]||"";
  }
  const publishedAt=xmlField(block,"pubDate")||xmlField(block,"published")||xmlField(block,"updated")||xmlField(block,"dc:date");
  if(!title||!link||!isPublicHttpsUrl(link)||!TOPIC_TERMS.test(title+" "+summary))continue;
  const parsedDate=Date.parse(publishedAt);
  if(Number.isFinite(parsedDate)&&Date.now()-parsedDate>21*24*60*60*1000)continue;
  results.push({title:title.slice(0,300),summary:summary.slice(0,1200),url:new URL(link).toString(),publishedAt:publishedAt.slice(0,100)});
 }
 return results;
}
async function fetchFeed(feedUrl) {
 if(!isPublicHttpsUrl(feedUrl))throw new Error("unsafe_feed_url");
 let current=feedUrl,response;
 for(let redirects=0;redirects<=3;redirects++){
  response=await fetch(current,{redirect:"manual",headers:{"User-Agent":"TEZZ-Backlink-Discovery/1.0 (+https://tezzconnect.online/about)","Accept":"application/rss+xml, application/atom+xml, application/xml, text/xml, */*"},signal:AbortSignal.timeout(7000)});
  const redirect=resolvePublicHttpsRedirect(current,response.status,response.headers.get("location"),redirects);
  if(!redirect)break;
  current=redirect;
 }
 if(!response||response.status!==200)throw new Error("feed_http_"+(response?.status??"unknown"));
 return parseSyndicationFeed(await boundedText(response,MAX_PAGE_BYTES),12);
}
async function inspectAnyCompetitor(sourceUrl,competitors) {
 if(!isPublicHttpsUrl(sourceUrl))throw new Error("unsafe_source_url");
 const response=await fetch(sourceUrl,{redirect:"manual",headers:{"User-Agent":"TEZZ-Backlink-QualityBot/1.0 (+https://tezzconnect.online/about)","Accept":"text/html,application/xhtml+xml"},signal:AbortSignal.timeout(8000)});
 if(response.status!==200)throw new Error("source_page_not_200");
 if(!/text\/html|application\/xhtml\+xml/i.test(response.headers.get("content-type")||""))throw new Error("source_not_html");
 const html=await boundedText(response,MAX_PAGE_BYTES);
 if(pageHasNoindexDirective(html,response.headers.get("x-robots-tag")||""))throw new Error("source_page_noindex");
 for(const competitor of competitors) {
  const link=findCompetitorAnchor(html,sourceUrl,competitor);
  if(link)return {status:response.status,competitorDomain:competitor,...link};
 }
 return null;
}
async function discoverFromPublicFeeds(db,configuredFeeds,configuredCompetitors) {
 const feeds=(String(configuredFeeds||"").trim()?String(configuredFeeds).split(/[\n,;]+/):DEFAULT_DISCOVERY_FEEDS).map(x=>x.trim()).filter(Boolean).slice(0,16);
 const competitors=[...new Set([...DEFAULT_COMPETITORS,...String(configuredCompetitors||"").split(",").map(normaliseDomain).filter(Boolean)])];
 const day=Math.floor(Date.now()/86400000),start=(day*4)%feeds.length;
 const selected=Array.from({length:Math.min(4,feeds.length)},(_,i)=>feeds[(start+i)%feeds.length]);
 const articleQueue=[],seenUrls=new Set();
 let feedsRead=0,feedErrors=0,inspected=0,discovered=0,duplicates=0;
 for(const feedUrl of selected) {
  try {
   const entries=await fetchFeed(feedUrl);feedsRead++;
   for(const entry of entries) {
    if(seenUrls.has(entry.url)||articleQueue.length>=24)continue;
    seenUrls.add(entry.url);articleQueue.push({...entry,feedUrl});
   }
  } catch {feedErrors++;}
 }
 for(let i=0;i<articleQueue.length;i+=3) {
  const batch=articleQueue.slice(i,i+3);
  const results=await Promise.all(batch.map(async item=>{
   try{return {item,inspection:await inspectAnyCompetitor(item.url,competitors)};}catch{return {item,inspection:null};}
  }));
  for(const result of results) {
   inspected++;
   const {item,inspection}=result;
   if(!inspection)continue;
   const root=registrableRootDomain(new URL(item.url).hostname);
   if(!root||root==="tezzconnect.online")continue;
   const existing=await db.prepare("SELECT domain FROM backlink_opportunities WHERE domain=?").bind(root).all();
   if((existing.results||[]).length){duplicates++;continue;}
   const now=new Date().toISOString();
   const evidence={source:"public_rss_discovery",feedUrl:item.feedUrl,feedTitle:item.title,feedSummary:item.summary,publishedAt:item.publishedAt,competitorLinkVerified:true,competitorTargetUrl:inspection.competitorUrl||null,sourcePageStatus:inspection.status,sourcePageNoindex:false,anchorText:inspection.anchorText,linkRel:inspection.linkRel,sourcePageValidatedAt:now,requiresEditorialReview:true};
   await db.prepare("INSERT INTO backlink_opportunities(domain,source_url,competitor_domain,competitor_url,target_url,topic,anchor_text,link_rel,quality_score,quality_tier,decision,status,evidence_json,source_http_status,source_noindex,first_seen_at,last_seen_at,last_checked_at,last_error,source_type,acquisition_status,review_reason) VALUES(?,?,?,?,?,?,?, ?,0,'review','pending_review','evaluated',?,?,0,?,?,?,NULL,'rss_discovery','not_started','Live competitor link confirmed; publisher relevance, audience and editorial quality require review')")
    .bind(root,item.url,inspection.competitorDomain,inspection.competitorUrl||("https://"+inspection.competitorDomain+"/"),"https://tezzconnect.online/",item.title,inspection.anchorText,inspection.linkRel,JSON.stringify(evidence),inspection.status,now,now,now).run();
   await event(db,root,"public_rss_competitor_referrer_discovered",{feedUrl:item.feedUrl,competitor:inspection.competitorDomain,sourceUrl:item.url});
   discovered++;
  }
 }
 return {feedsChecked:selected.length,feedsRead,feedErrors,articlesInspected:inspected,discovered,duplicates};
}
async function event(db,domain,type,details={}) {
 await db.prepare("INSERT INTO backlink_engine_events(id,domain,event_type,details_json,created_at) VALUES(?,?,?,?,?)")
 .bind(crypto.randomUUID(),domain,type,JSON.stringify(details),new Date().toISOString()).run();
}
async function verifyPlacements(db) {
 const rows=await db.prepare("SELECT domain,source_url,target_url,status FROM backlink_opportunities WHERE status IN ('outreach_dispatched','placed','verified','lost') AND (last_checked_at IS NULL OR last_checked_at<?) ORDER BY last_checked_at LIMIT 30").bind(new Date(Date.now()-6*60*60*1000).toISOString()).all();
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
 const discovery=await discoverFromPublicFeeds(env.BENCHMARKS_DB,env.BACKLINK_DISCOVERY_FEEDS,env.BACKLINK_COMPETITORS);
 const evaluation=await evaluateDiscoveredCandidates(env.BENCHMARKS_DB);
 const verified=await verifyPlacements(env.BENCHMARKS_DB);
 return {enabled:true,reason:"scheduled_cycle_completed",...discovery,...evaluation,approved:0,dispatched:0,verified};
}
export async function getBacklinkEngineStatus(db,activatedAt) {
 const [totals,verified,approved,pendingReview,latest]=await Promise.all([
  db.prepare("SELECT COUNT(*) AS total,SUM(CASE WHEN status='verified' THEN 1 ELSE 0 END) AS verified,SUM(CASE WHEN decision='approved_for_outreach' THEN 1 ELSE 0 END) AS approved FROM backlink_opportunities").all(),
  db.prepare("SELECT COUNT(DISTINCT domain) AS total FROM backlink_opportunities WHERE status='verified' AND verified_at>=?").bind(new Date(Date.UTC(new Date().getUTCFullYear(),new Date().getUTCMonth(),1)).toISOString()).all(),
  db.prepare("SELECT COUNT(*) AS total FROM backlink_opportunities WHERE status='approved'").all(),
  db.prepare("SELECT COUNT(*) AS total FROM backlink_opportunities WHERE status IN ('discovered','evaluated') AND decision='pending_review'").all(),
  db.prepare("SELECT domain,source_url,competitor_domain,target_url,quality_score,quality_tier,status,acquisition_status,review_reason,evidence_json,last_seen_at FROM backlink_opportunities ORDER BY last_seen_at DESC LIMIT 25").all()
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
export async function importCompetitorBacklinkCsv(db,csv,competitors=["speedtest.net","fast.com"]) {
 if(typeof csv!=="string"||!csv.trim())throw new Error("csv_empty");
 if(new TextEncoder().encode(csv).byteLength>1000000)throw new Error("csv_too_large_max_1mb");
 const rows=parseCsv(csv);if(rows.length<2)throw new Error("csv_no_data_rows");
 const headers=rows[0];
 const sourceCol=findColumn(headers,["sourceurl","sourcepageurl","referringpageurl","referringpage","referringurl","linkingpageurl","urlfrom","source","url"]);
 const targetCol=findColumn(headers,["targeturl","targetpageurl","destinationurl","linkedpageurl","urlto","target","destination"]);
 const anchorCol=findColumn(headers,["anchortext","anchor","linktext","anchorlabel"]);
 const metrics={domainRating:findColumn(headers,["domainrating","dr"]),urlRating:findColumn(headers,["urlrating","ur"]),authorityScore:findColumn(headers,["authorityscore","domainauthorityscore","domainas","pageas"]),organicTraffic:findColumn(headers,["organictraffic","traffic","referringpagetraffic","referringdomaintraffic"]),externalLinks:findColumn(headers,["externallinks","externaloutlinks"]),internalLinks:findColumn(headers,["internallinks"]),firstSeen:findColumn(headers,["firstseen","firstseenon","discovered"]),lastSeen:findColumn(headers,["lastseen","lastseenon","lastcheck"]),linkAttribute:findColumn(headers,["linktype","linkattribute","nofollow","follow"]),sourceTitle:findColumn(headers,["sourcetitle","referringpagetitle","pagetitle"])};
 const sourceType=metrics.domainRating>=0?"ahrefs_csv":metrics.authorityScore>=0?"semrush_csv":"competitor_csv";
 if(sourceCol<0||targetCol<0)throw new Error("csv_missing_required_columns_source_and_target_url");
 const allowed=new Set([...DEFAULT_COMPETITORS,...competitors.map(normaliseDomain)]);
 const seen=new Set();let imported=0,duplicates=0,skipped=0;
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
  const metricValue=(index)=>index<0?null:String(values[index]??"").trim().slice(0,120)||null;
  const evidence={source:sourceType,importedAt:now,competitorLinkVerified:false,sourcePageValidation:"queued",providerMetrics:{domainRating:metricValue(metrics.domainRating),urlRating:metricValue(metrics.urlRating),authorityScore:metricValue(metrics.authorityScore),organicTraffic:metricValue(metrics.organicTraffic),externalLinks:metricValue(metrics.externalLinks),internalLinks:metricValue(metrics.internalLinks),firstSeen:metricValue(metrics.firstSeen),lastSeen:metricValue(metrics.lastSeen),linkAttribute:metricValue(metrics.linkAttribute),sourceTitle:metricValue(metrics.sourceTitle)},requiresEditorialReview:true};
  await db.prepare("INSERT INTO backlink_opportunities(domain,source_url,competitor_domain,competitor_url,target_url,topic,anchor_text,link_rel,quality_score,quality_tier,decision,status,evidence_json,source_http_status,source_noindex,first_seen_at,last_seen_at,last_checked_at,last_error,source_type,acquisition_status,review_reason) VALUES(?,?,?,?,?,?,?, '',0,'review','pending_review','discovered',?,NULL,0,?,?,NULL,NULL,?,'not_started','Awaiting source-page validation and editorial review') ON CONFLICT(domain) DO UPDATE SET source_url=CASE WHEN backlink_opportunities.status IN ('verified','placed') THEN backlink_opportunities.source_url ELSE excluded.source_url END,competitor_domain=CASE WHEN backlink_opportunities.status IN ('verified','placed') THEN backlink_opportunities.competitor_domain ELSE excluded.competitor_domain END,competitor_url=CASE WHEN backlink_opportunities.status IN ('verified','placed') THEN backlink_opportunities.competitor_url ELSE excluded.competitor_url END,target_url=CASE WHEN backlink_opportunities.status IN ('verified','placed') THEN backlink_opportunities.target_url ELSE excluded.target_url END,anchor_text=CASE WHEN backlink_opportunities.status IN ('verified','placed') THEN backlink_opportunities.anchor_text ELSE excluded.anchor_text END,link_rel=CASE WHEN backlink_opportunities.status IN ('verified','placed') THEN backlink_opportunities.link_rel ELSE excluded.link_rel END,evidence_json=excluded.evidence_json,last_seen_at=excluded.last_seen_at,last_checked_at=NULL,status='discovered',decision='pending_review',source_http_status=NULL,source_noindex=0,last_error=NULL,source_type=excluded.source_type,review_reason='Editorial authority and topical fit require independent review' WHERE backlink_opportunities.status NOT IN ('verified','placed')")
   .bind(root,source.toString(),competitorDomain,target.toString(),target.toString(),"",importedAnchor,JSON.stringify(evidence),now,now,sourceType).run();
  await event(db,root,"competitor_referrer_imported",{source:sourceType,competitor:competitorDomain,sourceUrl:source.toString()});imported++;
 }
 return {imported,duplicates,skipped,queued:imported,source:sourceType,rowsProcessed:Math.min(rows.length-1,200)};
}

export const importBingBacklinkCsv = importCompetitorBacklinkCsv;

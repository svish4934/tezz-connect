const fileInput=document.getElementById("csv-file");
const importButton=document.getElementById("import-button");
const importStatus=document.getElementById("import-status");
const engineStatus=document.getElementById("engine-status");
const opportunities=document.getElementById("opportunities");
fileInput.addEventListener("change",()=>{importButton.disabled=!fileInput.files?.length;importStatus.textContent="";});
async function postAction(path,domain){
 const r=await fetch(path,{method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json","Accept":"application/json"},body:JSON.stringify({domain})});
 const data=await r.json();if(!r.ok||!data.ok)throw new Error(data.message||"Action failed.");return data;
}
function renderOpportunities(items){
 opportunities.replaceChildren();
 if(!items?.length){opportunities.textContent="No opportunities imported yet.";return;}
 const heading=document.createElement("h2");heading.textContent="Latest opportunities";opportunities.append(heading);
 for(const item of items){
  const card=document.createElement("article");card.className="product";
  const name=document.createElement("h3");name.textContent=item.domain+" · "+item.status;card.append(name);
  const detail=document.createElement("p");detail.textContent="Competitor: "+item.competitor_domain+" · Source: "+item.source_url+" · Target: "+item.target_url;card.append(detail);
  let evidence={};try{evidence=JSON.parse(item.evidence_json||"{}");}catch{}
  const sourceInfo=document.createElement("p");sourceInfo.textContent="Discovery source: "+(evidence.source||"unknown")+" · Source page validation: "+(evidence.sourcePageStatus||"queued");card.append(sourceInfo);
  const metrics=evidence.providerMetrics||{};const supplied=Object.entries(metrics).filter(([,value])=>value!==null&&value!==undefined&&value!=="").map(([key,value])=>key+": "+value);
  const metricInfo=document.createElement("p");metricInfo.textContent=supplied.length?"Provider evidence (not a quality verdict): "+supplied.join(" · "):"No third-party authority or traffic metrics supplied.";card.append(metricInfo);
  const reason=document.createElement("p");reason.textContent=item.review_reason||"No review notes.";card.append(reason);
  if(item.status==="evaluated"){
   const approve=document.createElement("button");approve.type="button";approve.textContent="Approve editorial opportunity";
   approve.addEventListener("click",async()=>{approve.disabled=true;try{await postAction("/api/backlink-engine/approve",item.domain);await loadStatus();}catch(e){reason.textContent=e.message;approve.disabled=false;}});card.append(approve);
  }
  if(item.status==="approved"){
   const placed=document.createElement("button");placed.type="button";placed.textContent="Publisher says link is live — verify";
   placed.addEventListener("click",async()=>{placed.disabled=true;try{await postAction("/api/backlink-engine/mark-placed",item.domain);await loadStatus();}catch(e){reason.textContent=e.message;placed.disabled=false;}});card.append(placed);
  }
  if(item.status==="placed"||item.status==="verified"){const note=document.createElement("p");note.textContent=item.status==="verified"?"Live link independently verified.":"Awaiting scheduled live-link verification.";card.append(note);}
  opportunities.append(card);
 }
}
async function loadStatus(){
 try{
  const r=await fetch("/api/backlink-engine/status",{credentials:"same-origin",headers:{Accept:"application/json"}});
  const data=await r.json();if(!r.ok)throw new Error(data.message||"Unable to load engine status.");
  engineStatus.textContent="Engine: "+(data.enabled?"verification enabled":"disabled")+" · Pending review: "+(data.pendingReview??0)+" · Verified this month: "+(data.verifiedThisMonth??0)+" / target "+(data.monthlyTarget??100);
  renderOpportunities(data.latest);
 }catch(e){engineStatus.textContent=e.message||"Status unavailable.";}
}
importButton.addEventListener("click",async()=>{
 const file=fileInput.files?.[0];if(!file)return;
 if(file.size>1000000){importStatus.textContent="File exceeds the 1 MB limit.";return;}
 importButton.disabled=true;importStatus.textContent="Uploading CSV for scheduled source-page evaluation…";
 try{
  const csv=await file.text();
  const r=await fetch("/api/backlink-engine/import/csv",{method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json","Accept":"application/json"},body:JSON.stringify({csv})});
  const data=await r.json();if(!r.ok||!data.ok)throw new Error(data.message||"Import failed.");
  importStatus.textContent="Source format: "+data.source+" · Imported: "+data.imported+" · Duplicate domains: "+data.duplicates+" · Skipped: "+data.skipped+". Source-page checks run in the scheduled cycle; valid prospects then require editorial review.";
  fileInput.value="";await loadStatus();
 }catch(e){importStatus.textContent=e.message||"Import failed.";}
 finally{importButton.disabled=!fileInput.files?.length;}
});
loadStatus();

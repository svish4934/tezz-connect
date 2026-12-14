const fileInput=document.getElementById("csv-file");
const importButton=document.getElementById("import-button");
const importStatus=document.getElementById("import-status");
const engineStatus=document.getElementById("engine-status");
fileInput.addEventListener("change",()=>{importButton.disabled=!fileInput.files?.length;importStatus.textContent="";});
async function loadStatus(){
 try{
  const r=await fetch("/api/backlink-engine/status",{credentials:"same-origin",headers:{Accept:"application/json"}});
  const data=await r.json();
  if(!r.ok)throw new Error(data.message||"Unable to load engine status.");
  engineStatus.textContent="Engine: "+(data.enabled?"verification enabled":"disabled")+" · Pending editorial review: "+(data.pendingReview??0)+" · Verified this month: "+(data.verifiedThisMonth??0)+" / target "+(data.monthlyTarget??100);
 }catch(e){engineStatus.textContent=e.message||"Status unavailable.";}
}
importButton.addEventListener("click",async()=>{
 const file=fileInput.files?.[0];if(!file)return;
 if(file.size>1000000){importStatus.textContent="File exceeds the 1 MB limit.";return;}
 importButton.disabled=true;importStatus.textContent="Reading and verifying source pages…";
 try{
  const csv=await file.text();
  const r=await fetch("/api/backlink-engine/import/bing",{method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json","Accept":"application/json"},body:JSON.stringify({csv})});
  const data=await r.json();
  if(!r.ok||!data.ok)throw new Error(data.message||"Import failed.");
  importStatus.textContent="Imported and verified: "+data.imported+" · Duplicate domains: "+data.duplicates+" · Skipped: "+data.skipped+" · Source checks failed: "+data.failed+". Prospects remain pending editorial review.";
  fileInput.value="";await loadStatus();
 }catch(e){importStatus.textContent=e.message||"Import failed.";}
 finally{importButton.disabled=!fileInput.files?.length;}
});
loadStatus();

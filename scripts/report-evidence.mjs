import fs from 'node:fs/promises';
const dir='data/reports', filename=dir+'/evidence.json';
const api=process.env.PROZORRO_API||'https://public-api.prozorro.gov.ua/api/2.5';
const catalog=JSON.parse(await fs.readFile('data/tenders.json','utf8'));
const all=[];
for(const m of catalog.months)all.push(...JSON.parse(await fs.readFile('data/months/'+m+'.json','utf8')).records);
let old={};try{old=JSON.parse(await fs.readFile(filename,'utf8'))}catch(e){if(e.code!=='ENOENT')throw e}
const iso=x=>typeof x==='string'&&Number.isFinite(Date.parse(x))?x:null;
const validId=x=>/^[a-f0-9]{32}$/i.test(x||'');
const org=o=>({name:o?.name||'',code:/^\d{8}$/.test(String(o?.identifier?.id||''))?String(o.identifier.id):'',scheme:o?.identifier?.scheme||''});
const value=v=>v&&v.amount!=null&&Number.isFinite(Number(v.amount))?{amount:Number(v.amount),currency:v.currency||null,vat:typeof v.valueAddedTaxIncluded==='boolean'?v.valueAddedTaxIncluded:null}:null;
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function get(path){for(let n=0;n<3;n++)try{const r=await fetch(api+path,{signal:AbortSignal.timeout(16000),headers:{accept:'application/json'}});if(!r.ok){if(r.status===429)throw Error('429 rate limit');if(r.status<500)return null;throw Error('HTTP '+r.status)}return (await r.json()).data}catch(e){if(n===2||String(e).includes('429'))throw e;await sleep(750*(n+1))}}
const feedPath=dir+'/contract-feed.json';const feed=JSON.parse(await fs.readFile(feedPath,'utf8').catch(()=> '{}'));const queue=feed.queue||{};
const threshold=Number(process.env.REPORT_MIN||500000);
const eligible=all.filter(r=>validId(r.id)&&(r.amount>threshold||r.contractValues?.some(v=>v.amount>threshold)));
const recent=process.env.REPORT_FROM||new Date(Date.now()-15*864e5).toISOString().slice(0,10);
const priority=r=>(queue[r.id]?5:0)+((r.createdAt||'').slice(0,10)>=recent?4:(r.riskEvidence?.contracts||[]).some(c=>(c.signedAt||'').slice(0,10)>=recent)?3:(r.modifiedAt||'').slice(0,10)>=recent?2:0);
const max=feed.rateLimited?0:Number(process.env.REPORT_LIMIT||650);
const pending=eligible.filter(r=>!old[r.id]||old[r.id].modified!==r.modifiedAt||old[r.id].partial||old[r.id].version!==2||(queue[r.id]&&queue[r.id]>String(old[r.id].observed||'')))
 .sort((a,b)=>priority(b)-priority(a)||Number(Boolean(old[a.id]))-Number(Boolean(old[b.id]))||String(b.modifiedAt).localeCompare(String(a.modifiedAt)));
const selected=pending.slice(0,max);
let done=0,failed=0,rateLimited=false;
async function inspect(r){
 try{
 const t=await get('/tenders/'+r.id);if(!t||t.id!==r.id||t.tenderID!==r.tenderID)throw Error('tender unavailable');
 const contracts=[];let partial=false;
 const bids=Array.isArray(t.bids)?t.bids:null, awards=Array.isArray(t.awards)?t.awards:null;
 const activeAwards=(awards||[]).filter(a=>a.status==='active');
 const hasBids=bids!==null&&(!['active.tendering','active.enquiries','active.auction'].includes(t.status));
 for(const ref of t.contracts||[]){
  if(!validId(ref.id)||!['active','terminated'].includes(ref.status))continue;
  let c;try{c=await get('/contracts/'+ref.id)}catch(e){if(String(e).includes('429'))throw e}
  if(!c||c.id!==ref.id){partial=true;continue}
  const a=(awards||[]).find(a=>a.id===c.awardID);
  const docs=c.documents||[];
  const signedDocs=docs.filter(d=>d.documentType==='contractSigned'&&iso(d.datePublished)).map(d=>d.datePublished).sort();
  // The public status-change timestamp is not a publication date for a terminated contract.
  // Use the signed document timestamp where available; otherwise active date = registration.
  const publication=signedDocs[0]|| (c.status==='active'?iso(c.date):null);
  const termination=c.status==='terminated'?(iso(c.terminationDetails?.datePublished)||docs.filter(d=>d.documentType==='terminationReport'&&iso(d.datePublished)).map(d=>d.datePublished).sort()[0]||iso(c.date)):null;
  const changes=Array.isArray(c.changes)?c.changes.filter(ch=>ch.status==='active').map(ch=>({id:ch.id,date:iso(ch.date),signed:iso(ch.dateSigned),rationale:ch.rationaleTypes||[],text:''})):null;
  const suppliers=(c.suppliers?.length?c.suppliers:a?.suppliers||[]).map(org);
  contracts.push({id:c.id,officialId:c.contractID||ref.contractID||'',signed:iso(c.dateSigned),published:publication,publishedBasis:signedDocs.length?'contractSigned.datePublished':publication?'active.date':null,completed:termination,status:c.status,value:value(c.value),paid:value(c.amountPaid)||value(c.terminationDetails?.value),terminationReason:typeof c.terminationDetails==='string'?c.terminationDetails:c.terminationDetails?.reasonType||null,lotId:a?.lotID||null,suppliers,changes});
 }
 const reg=t.procuringEntity?.address?.region||t.procuringEntity?.address?.region_en||'';
 const lots=Array.isArray(t.lots)&&t.lots.length?t.lots.map(l=>({id:l.id,title:l.title||'',value:value(l.value),status:l.status||''})):[{id:null,title:t.title||'',value:value(t.value),status:t.status||''}];
 const countBids=hasBids?new Set(bids.filter(b=>!['deleted','draft'].includes(b.status)).map(b=>b.id).filter(Boolean)).size:null;
 const disqualified=awards?new Set(awards.filter(a=>a.status==='unsuccessful').map(a=>a.bid_id||a.id).filter(Boolean)).size:null;
 const lotStats=lots.map(l=>{if(!l.id)return {id:l.id,bids:countBids,disqualified};const lb=hasBids?bids.filter(b=>!['deleted','draft'].includes(b.status)&&b.lotValues?.some(v=>v.relatedLot===l.id)):null;const la=awards?awards.filter(a=>a.lotID===l.id):null;return {id:l.id,bids:lb?new Set(lb.map(b=>b.id)).size:null,disqualified:la?new Set(la.filter(a=>a.status==='unsuccessful').map(a=>a.bid_id||a.id)).size:null}});
 old[r.id]={version:2,finalized:t.status==='complete'?iso(t.date):null,observed:new Date().toISOString(),modified:t.dateModified||r.modifiedAt,region:reg,method:t.procurementMethodType||null,methodGroup:t.procurementMethod||null,category:t.mainProcurementCategory||null,lots,lotStats,contracts,bids:countBids,disqualified,partial,hasContracts:Array.isArray(t.contracts),status:t.status||r.status};
 if(!partial)delete queue[r.id];done++;
 }catch(e){failed++;if(String(e).includes('429'))rateLimited=true;console.warn(r.tenderID,String(e).slice(0,140))}
}
await fs.mkdir(dir,{recursive:true});
for(let i=0;i<selected.length&&!rateLimited;i+=6){
 await Promise.all(selected.slice(i,i+6).map(inspect));
 if((i+6)%60===0){await fs.writeFile(filename,JSON.stringify(old));console.log('Progress',done,failed,'of',selected.length)}
 await sleep(180);
}
await fs.writeFile(filename,JSON.stringify(old));if(feed.scannedAt)await fs.writeFile(feedPath,JSON.stringify({...feed,queue})+'\n');console.log('Evidence',done,'failed',failed,'remaining',pending.length-done,'cache',Object.keys(old).length);

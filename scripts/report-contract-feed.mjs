/* Contracts can change without a corresponding modification of their tender.
   Scan the official contract feed with a bounded page budget; resume partial scans. */
import fs from 'node:fs/promises';
const base='data/reports',statePath=base+'/contract-feed.json';
const catalog=JSON.parse(await fs.readFile('data/tenders.json','utf8')),known=new Map();
for(const m of catalog.months){const {records}=JSON.parse(await fs.readFile('data/months/'+m+'.json','utf8'));for(const r of records)if(r.amount>=500000||r.contractValues?.some(c=>c.amount>=500000))known.set(r.tenderID,r.id)}
const old=JSON.parse(await fs.readFile(statePath,'utf8').catch(()=> '{}'));
const queue=old.queue||{},started=new Date().toISOString();
const cutoff=old.cursor?old.cutoff:old.lastComplete?new Date(Date.parse(old.lastComplete)-864e5).toISOString():new Date(Date.now()-15*864e5).toISOString();
let cursor=old.cursor||null,complete=false,rateLimited=false,pages=0;
const api='https://public-api.prozorro.gov.ua/api/2.5/contracts';
const limit=Math.max(1,Math.min(200,Number(process.env.CONTRACT_FEED_PAGES||120)));
try{
 for(let i=0;i<limit;i++){
  const u=new URL(api);u.search=new URLSearchParams({limit:'1000',descending:'1',opt_fields:'public_modified,contractID,status,dateCreated'});if(cursor)u.searchParams.set('offset',cursor);
  const res=await fetch(u,{signal:AbortSignal.timeout(25000),headers:{accept:'application/json'}});
  if(!res.ok){if(res.status===429)rateLimited=true;throw Error('HTTP '+res.status)}
  const obj=await res.json();if(!Array.isArray(obj.data))throw Error('invalid contract feed');
  pages++;
  for(const x of obj.data){
   const stamp=Number.isFinite(Number(x.public_modified))&&Number(x.public_modified)>0?new Date(Number(x.public_modified)*1000).toISOString():x.dateModified;
   if(stamp&&stamp<cutoff){complete=true;break}
   const ua=String(x.contractID||'').match(/^UA-\d{4}-\d{2}-\d{2}-\d{6}-[a-z]/i)?.[0],id=known.get(ua);
   if(id&&stamp&&(!queue[id]||queue[id]<stamp))queue[id]=stamp;
  }
  if(complete||!obj.data.length){complete=true;break}
  const next=obj.next_page?.offset;if(!next||next===cursor)throw Error('invalid feed cursor');
  cursor=next;await new Promise(r=>setTimeout(r,180));
 }
}catch(e){console.warn('Contract feed:',String(e))}
await fs.mkdir(base,{recursive:true});
await fs.writeFile(statePath,JSON.stringify({queue,rateLimited,scannedAt:started,cutoff,cursor:complete?null:cursor,lastComplete:complete?(old.scanStarted||started):old.lastComplete||null,scanStarted:complete?null:old.scanStarted||started,complete,pages})+'\n');
console.log('Contract feed:',pages,'pages,',Object.keys(queue).length,'queued, complete:',complete);

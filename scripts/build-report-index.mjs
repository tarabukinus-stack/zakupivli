import fs from 'node:fs/promises';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
const base='data/reports';
const catalog=JSON.parse(await fs.readFile('data/tenders.json','utf8'));
const feed=JSON.parse(await fs.readFile(base+'/contract-feed.json','utf8').catch(()=> '{}'));
const evidence=JSON.parse(await fs.readFile(base+'/evidence.json','utf8').catch(()=> '{}'));
const months=new Map();
const annual={};
const rowsByUA=new Map(),rowsByContract=new Map();
const fmt=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Kyiv',year:'numeric',month:'2-digit',day:'2-digit'});
const day=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)?x:Number.isFinite(Date.parse(x||''))?fmt.format(new Date(x)):null;
const mth=x=>day(x)?.slice(0,7);
function month(k){if(!k||k<'2026-01')return null;if(!months.has(k))months.set(k,{announcements:[],published:[],signed:[],completed:[],changed:[],disqualified:[],unverified:[],payments:[]});return months.get(k)}
const put=(field,date,row)=>{const m=month(mth(date));if(m)m[field].push({...row,eventDate:day(date)})};
function cents(value){return Number.isFinite(value)&&Number.isSafeInteger(Math.round(value*100))?Math.round(value*100):null}
function value(v){return v?{cents:cents(v.amount),currency:v.currency||null,vat:typeof v.vat==='boolean'?v.vat:null}:null}
function common(r,e){return {id:r.id,ua:r.tenderID,title:r.title,buyer:r.buyer,code:r.buyerEdrpou,method:e?.method||null,methodGroup:e?.methodGroup||null,status:e?.status||r.status,region:e?.region||null,regionOK:e?.region?/(запоріз|запорож|zaporizh|ua23)/i.test(e.region):null,cpv:r.cpv||'',evidenceAt:e?.observed||null,modified:day(r.modifiedAt),created:day(r.createdAt),competition:r.riskEvidence?.competition?.state||null}}
for(const key of catalog.months){
 const {records}=JSON.parse(await fs.readFile('data/months/'+key+'.json','utf8'));
 for(const r of records){
  rowsByUA.set(r.tenderID,{payer:r.buyerEdrpou,suppliers:(r.winnerDetails||[]).map(w=>w.edrpou).filter(Boolean)});
  const e=evidence[r.id],a=common(r,e),year=day(r.createdAt)?.slice(0,4);
  if(!year)continue;
  annual[year]??={tenders:0,knownLots:0,unverifiedLotProcedures:0,signedContracts:0,details:0};
  const y=annual[year];if(a.regionOK===false)continue;
  y.tenders++;y.signedContracts+=r.signedContractCount||0;if(e)y.details++;
  const lots=e?.lots?.length?e.lots:[{id:null,title:r.title,value:{amount:r.amount,currency:r.currency,vat:r.riskEvidence?.expected?.vat??null},status:r.status,aggregate:true}];
  if(e?.lots?.length)y.knownLots+=lots.length;else y.unverifiedLotProcedures++;
  for(const l of lots){
   const stats=e?.lotStats?.find(s=>s.id===l.id);
   put('announcements',r.createdAt,{...a,lot:l.id,lotTitle:l.title,lotStatus:l.status||r.status,expected:value(l.value),aggregate:!!l.aggregate,bids:stats?.bids??null,disqualified:stats?.disqualified??null});
  }
  for(const c of [...(r.riskEvidence?.contracts||[]),...(e?.contracts||[])])if(c.id)rowsByContract.set(c.id,{ua:r.tenderID,payer:r.buyerEdrpou});
  const existing=e?.contracts||[],byId=new Map(existing.map(c=>[c.id,c]));
  const contracts=[...existing];
  // Use known signing dates from archived risk evidence without pretending they are publication dates.
  for(const c of r.riskEvidence?.contracts||[])if(!byId.has(c.id))contracts.push({id:c.id,officialId:c.officialId,signed:c.signedAt,value:c.current,suppliers:(c.suppliers||[]).map(code=>({code,name:(r.winnerDetails||[]).find(w=>w.edrpou===code)?.name||'',scheme:'UA-EDR'})),changes:null,unverified:true,knownChanges:c.activeChanges??null});
  const tenderExpected=value({amount:r.amount,currency:r.currency,vat:r.riskEvidence?.expected?.vat??null});
  for(const c of contracts){
   const l=e?.lots?.find(l=>l.id===c.lotId);
   const stats=e?.lotStats?.find(s=>s.id===c.lotId);
   const exp=l?value(l.value):(!e||e.lots.length===1?tenderExpected:null);
   const info={...a,contract:c.id,officialId:c.officialId||'',lot:c.lotId||null,expected:exp,tenderExpected,value:value(c.value),paid:value(c.paid),suppliers:(c.suppliers||[]).map(s=>({...s,code:/^\d{8}$/.test(s.code||'')?s.code:''})),signed:day(c.signed),published:day(c.published),publishedBasis:c.publishedBasis||null,completed:day(c.completed),status:c.status||a.status,terminationReason:c.terminationReason||null,bids:stats?.bids??e?.bids??null,disqualified:stats?.disqualified??e?.disqualified??null,changes:Array.isArray(c.changes)?c.changes.length:c.knownChanges??null,unknown:!!c.unverified||!!e?.partial};
   if(c.published)put('published',c.published,info);
   if(c.signed)put('signed',c.signed,info);
   if(c.completed)put('completed',c.completed,info);
   if(!c.published)put('unverified',r.modifiedAt||c.signed||r.createdAt,{...info,reason:'Дата оприлюднення договору не підтверджена'});
   for(const change of c.changes||[])if(change.date||change.signed)put('changed',change.date||change.signed,{...info,changeId:change.id,changeDate:day(change.date||change.signed),rationale:change.rationale||[],changeText:''});
  }
  if((r.signedContractCount||0)>contracts.length)put('unverified',r.modifiedAt||r.createdAt,{...a,expected:tenderExpected,contract:null,missingCount:r.signedContractCount-contracts.length,reason:'Не отримано ідентифікатори та дати договорів'});
  if(e&&e.disqualified>0&&['complete','active.awarded'].includes(a.status))put('disqualified',e.finalized||r.modifiedAt||r.createdAt,{...a,expected:tenderExpected,disqualified:e.disqualified,dateBasis:e.finalized?'дата завершення процедури':'остання зміна процедури, дата завершення не підтверджена'});
 }
}
const pdir='data/payments-007';let snapshots=0,oldest=null,newest=null,conflicts=0;
const payments=new Map();
for(const file of await fs.readdir(pdir)){
 if(!/^\d{8}\.json$/.test(file))continue;
 const payer=file.slice(0,8),snap=JSON.parse(await fs.readFile(path.join(pdir,file),'utf8'));
 snapshots++;if(snap.updatedAt){oldest=!oldest||snap.updatedAt<oldest?snap.updatedAt:oldest;newest=!newest||snap.updatedAt>newest?snap.updatedAt:newest;}
 for(const [recipient,group] of Object.entries(snap.groups||{}))for(const p of group){
  if(!p.id||!day(p.date)||!Number.isSafeInteger(p.amountCents))continue;
  const ids=[...new Set((p.purpose||'').match(/UA-\d{4}-\d{2}-\d{2}-\d{6}-[a-z]/gi)||[])].map(x=>x.toUpperCase().slice(0,-1)+x.slice(-1).toLowerCase());
  const tender=ids.length===1?rowsByUA.get(ids[0]):null;
  const link=!!tender&&tender.payer===payer;
  const entry={id:String(p.id),date:day(p.date),cents:p.amountCents,payer,ua:ids.length===1?ids[0]:null,hasUA:ids.length>0,confirmed:link,source:'007.org.ua'};
  const old=payments.get(entry.id);
  if(old&&(old.cents!==entry.cents||old.date!==entry.date||old.payer!==payer)){conflicts++;old.conflict=true;continue}
  if(!old||entry.confirmed&&!old.confirmed)payments.set(entry.id,entry);
 }
}
const treasuryDays={};
const treasuryDir=base+'/treasury';
const treasuryFiles=await fs.readdir(treasuryDir).catch(()=>[]);
for(const file of treasuryFiles){
 if(!/^\d{4}-\d{2}-\d{2}\.json$/.test(file))continue;
 const snap=JSON.parse(await fs.readFile(treasuryDir+'/'+file,'utf8'));
 if(snap.region!==8||!Array.isArray(snap.rows))continue;
 treasuryDays[snap.date]={count:snap.count,received:snap.received,excluded:snap.excluded,updatedAt:snap.updatedAt};
 for(const p of snap.rows){
  const c=rowsByContract.get(p.contractId),t=rowsByUA.get(p.ua);
  const derived=!!c&&c.payer===p.payer&&(!p.ua||p.ua===c.ua);
  const explicit=!!t&&t.payer===p.payer;
  put('payments',p.date,{...p,ua:p.ua||(derived?c.ua:null),hasUA:p.hasUA||derived,confirmed:explicit||derived,linkBasis:explicit?'UA-ID + платник':derived?'ID договору + платник':null});
 }
}
for(const p of payments.values())if(!p.conflict&&!treasuryDays[p.date])put('payments',p.date,p);

await fs.mkdir(base,{recursive:true});
for(const [key,data] of months)await fs.writeFile(base+'/'+key+'.json.gz',gzipSync(JSON.stringify(data),{level:6}));
const meta={generatedAt:new Date().toISOString(),sourceAt:catalog.generatedAt,archiveComplete:catalog.archiveComplete,collecting:catalog.collecting,months:[...months.keys()].sort(),annual,evidenceCount:Object.keys(evidence).length,paymentSnapshots:snapshots,paymentOldest:oldest,paymentNewest:newest,paymentConflicts:conflicts,treasuryDays,contractFeed:{lastComplete:feed.lastComplete||null,pending:Object.keys(feed.queue||{}).length,scannedAt:feed.scannedAt||null},paymentSource:'007.org.ua, знімки платежів за відомими парами замовник/переможець. Не є повним реєстром ДКСУ.',methodology:'https://prozorro-api-docs.readthedocs.io/uk/master/contracting/contract/tutorial.html'};
await fs.writeFile(base+'/catalog.json',JSON.stringify(meta,null,2)+'\n');
console.log('Report months',meta.months.length,'evidence',meta.evidenceCount,'payments',payments.size,'annual',annual);

import fs from 'node:fs/promises';
const folder='data/reports/treasury',endpoint='https://api.spending.gov.ua/api/v2/api/transactions/';
const day=x=>new Date(x).toISOString().slice(0,10);
const now=Date.now(),from=process.env.TREASURY_FROM||day(now-15*864e5),to=process.env.TREASURY_TO||day(now-864e5);
await fs.mkdir(folder,{recursive:true});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
let ok=0,missing=0;
for(let time=Date.parse(from);time<=Date.parse(to)&&time>=Date.parse('2026-01-01');time+=864e5){
 const date=day(time),file=folder+'/'+date+'.json';
 try{const prior=JSON.parse(await fs.readFile(file,'utf8'));if(prior.date===date&&Date.parse(prior.updatedAt)>now-24*3600e3)continue}catch{}
 try{
  const u=new URL(endpoint);u.search=new URLSearchParams({region:'8',startdate:date,enddate:date});
  const response=await fetch(u,{signal:AbortSignal.timeout(45000),headers:{accept:'application/json'}});
  if(!response.ok){if(response.status===429){console.warn('Treasury rate limit; retaining snapshots');break}throw Error('HTTP '+response.status)}
  const rows=await response.json();if(!Array.isArray(rows)||rows.length>=10000)throw Error('unexpected response or possible result cap');
  if(rows.some(r=>String(r.region_id)!=='8'||String(r.trans_date).slice(0,10)!==date))throw Error('region/date mismatch');
  const result=new Map();let excluded=0;
  for(const r of rows){
   const id=String(r.id||r.trans_id||'');
   const amount=Math.round(Number(r.amount)*100);
   if(r.source_name!=='ДКСУ'||r.currency!=='UAH'||!/^\d+$/.test(id)||r.amount==null||!Number.isSafeInteger(amount)){excluded++;continue}
   const purpose=String(r.payment_details||'')+' '+String(r.tenderID||r.tenderId||'')+' '+String(r.doc_add_attr||'');
   const ids=[...new Set((purpose.match(/UA-\d{4}-\d{2}-\d{2}-\d{6}-[a-z]/gi)||[]).map(x=>x.toUpperCase().slice(0,-1)+x.slice(-1).toLowerCase()))];
   const entry={id,date,cents:amount,payer:/^\d{8}$/.test(String(r.payer_edrpou))?String(r.payer_edrpou):'',ua:ids.length===1?ids[0]:null,hasUA:ids.length>0,contractId:/^[a-f0-9]{32}$/i.test(r.contractId||'')?r.contractId:null,source:'Spending.gov.ua · ДКСУ'};
   const prev=result.get(id);if(prev&&(prev.cents!==entry.cents||prev.payer!==entry.payer))throw Error('conflicting duplicate transaction');
   result.set(id,entry);
  }
  const prior=JSON.parse(await fs.readFile(file,'utf8').catch(()=> '{}'));
  if(prior.count>0&&!result.size)throw Error('empty response contradicts previous snapshot');
  const snapshot={date,updatedAt:new Date().toISOString(),region:8,count:result.size,received:rows.length,excluded,rows:[...result.values()]};
  await fs.writeFile(file,JSON.stringify(snapshot)+'\n');ok++;console.log(date,rows.length,result.size,'DKSU UAH');
 }catch(e){missing++;console.warn(date,String(e).slice(0,120));if(missing>=3){console.warn('Repeated source outage; retaining existing snapshots');break}}
 await sleep(1500);
}
console.log('Treasury days refreshed:',ok,'unavailable:',missing);

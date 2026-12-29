/* Explainable procurement checks. Missing evidence is never an adverse finding. */
(function(root){
'use strict';
const idPattern=/^[a-f0-9]{32}$/i;
const uaPattern=/^UA-\d{4}-\d{2}-\d{2}-\d+-[a-z]+$/i;
const orgCode=o=>o?.identifier?.scheme==='UA-EDR'&&/^\d{8}$/.test(String(o.identifier.id))?String(o.identifier.id):'';
const validCode=x=>/^\d{8}$/.test(String(x||''))&&!/^(\d)\1{7}$/.test(String(x));
const positive=x=>typeof x==='number'&&Number.isFinite(x)&&x>0&&x<=1e13;
const date=x=>typeof x==='string'&&Number.isFinite(Date.parse(x));
const money=x=>new Intl.NumberFormat('uk-UA',{style:'currency',currency:'UAH'}).format(x);
const signed=c=>c&&date(c.dateSigned)&&(['active','terminated'].includes(c.status)||!['pending','cancelled','unsuccessful'].includes(c.status));
const methods=new Set(['aboveThresholdUA','aboveThresholdEU','belowThreshold','aboveThreshold','esco','competitiveDialogueUA.stage2','competitiveDialogueEU.stage2','priceQuotation']);
const fstate=(state,reason,source='',at='',extra={})=>({state,reason,source,at,...extra});
const tenderURL=t=>uaPattern.test(t?.tenderID||'')?'https://prozorro.gov.ua/uk/tender/'+encodeURIComponent(t.tenderID):'';
const contractURL=id=>idPattern.test(id||'')?'https://public-api.prozorro.gov.ua/api/2.5/contracts/'+id:'';
const sameValue=(a,b)=>a&&b&&a.currency===b.currency&&typeof a.vat==='boolean'&&a.vat===b.vat;
function value(v){
 return v&&positive(v.amount)&&typeof v.currency==='string'&&/^[A-Z]{3}$/.test(v.currency)
  ?{amount:v.amount,currency:v.currency,vat:typeof v.valueAddedTaxIncluded==='boolean'?v.valueAddedTaxIncluded:null}:null;
}
function competition(t,at){
 const source=tenderURL(t), method=t?.procurementMethodType;
 if(!method)return fstate('unknown','Не оприлюднено вид процедури.',source,at);
 if(!methods.has(method)||t.procurementMethod&&t.procurementMethod!=='open')
  return fstate('na','Не застосовано до цієї процедури; прямий договір не є конкурентною закупівлею.',source,at);
 if(!['complete','active.awarded'].includes(t.status))
  return fstate('unknown','Процедура ще не має остаточного визначеного переможця.',source,at);
 const bids=t.bids,awards=t.awards;
 if(!Array.isArray(bids)||!bids.length||!Array.isArray(awards)||!awards.length)
  return fstate('unknown','Немає повного переліку пропозицій або рішень.',source,at);
 const allowedBidStatuses=new Set(['active','invalid','deleted','unsuccessful']);
 if(bids.some(b=>!idPattern.test(b?.id||'')||!allowedBidStatuses.has(b.status))||
    new Set(bids.map(b=>b.id)).size!==bids.length)
  return fstate('unknown','Статуси або ідентифікатори пропозицій неповні.',source,at);
 const lots=Array.isArray(t.lots)&&t.lots.length?t.lots.filter(l=>l.status!=='cancelled'):[{id:null}];
 if(!lots.length)return fstate('na','Не залишилося активних лотів.',source,at);
 const singles=[],checked=[];
 for(const lot of lots){
  const lotId=lot.id;
  if(lotId&&!idPattern.test(lotId))continue;
  let eligible;
  if(!lotId)eligible=bids.filter(b=>b.status==='active');
  else{
   // Every active submission must explicitly name its lot(s). Unpublished lot data is not a zero bid.
   if(bids.some(b=>b.status==='active'&&(!Array.isArray(b.lotValues)||!b.lotValues.length)))continue;
   const related=bids.filter(b=>b.status==='active'&&b.lotValues.some(v=>v.relatedLot===lotId));
   if(related.some(b=>b.lotValues.some(v=>v.relatedLot===lotId&&!['active','invalid','unsuccessful','deleted'].includes(v.status))))continue;
   eligible=related.filter(b=>b.lotValues.some(v=>v.relatedLot===lotId&&v.status==='active'));
  }
  const winner=awards.filter(a=>a.status==='active'&&(lotId?a.lotID===lotId:!a.lotID));
  if(winner.length!==1||!eligible.some(b=>b.id===winner[0].bid_id))continue;
  const qualifications=Array.isArray(t.qualifications)?t.qualifications.filter(q=>lotId?q.lotID===lotId:!q.lotID):[];
  if(qualifications.length&&eligible.some(b=>!qualifications.some(q=>q.bidID===b.id&&q.status==='active')))continue;
  checked.push({id:lotId,count:eligible.length});
  if(eligible.length===1)singles.push(lotId?lot.title||lotId:'закупівля');
 }
 if(singles.length)return fstate('signal','Одна активна допущена пропозиція з підтвердженим переможцем: '+singles.join('; ')+'. Перевірено '+checked.length+' із '+lots.length+' лотів/закупівель.',source,at,{checked:checked.length,lots:lots.length});
 if(checked.length===lots.length)return fstate('clear','У кожному перевіреному лоті є більше однієї активної пропозиції; ознаку однієї не підтверджено.',source,at,{checked:checked.length,lots:lots.length});
 return fstate('unknown','Не вдалося однозначно звірити всі пропозиції, лоти та рішення.',source,at,{checked:checked.length,lots:lots.length});
}
function extract(t,previous=null,at=new Date().toISOString()){
 const prior=new Map((previous?.contracts||[]).map(c=>[c.id,c]));
 const contracts=(t.contracts||[]).filter(signed).filter(c=>idPattern.test(c.id||'')).map(c=>{
  const current=value(c.value), changes=Array.isArray(c.changes)?c.changes:null;
  let first=prior.get(c.id)?.first||null;
  if(first&&first.signedAt!==c.dateSigned)first=null;
  // Only capture an initial signed amount when the official source explicitly lists zero changes.
  // A current award or expected tender amount is not the initial signed contract.
  if(!first&&current&&changes?.length===0&&typeof current.vat==='boolean')
    first={...current,observedAt:at,signedAt:c.dateSigned};
  const activeChanges=changes?changes.filter(ch=>ch?.status==='active').length:null;
  const awards=Array.isArray(t.awards)?t.awards:[];
  const award=awards.find(a=>a.id===c.awardID);
  const suppliers=(c.suppliers?.length?c.suppliers:award?.suppliers||[]).map(orgCode).filter(validCode);
  return {id:c.id,officialId:typeof c.contractID==='string'?c.contractID:'',signedAt:c.dateSigned,current,first,activeChanges,
   suppliers:[...new Set(suppliers)]};
 });
 return {version:2,at,competition:competition(t,at),contracts,signedCount:(t.contracts||[]).filter(signed).length, expected:value(t.value), scope:{status:t.status,lotCount:Array.isArray(t.lots)?t.lots.length:0}};
}
function expectedComparison(evidence){
 const unknown=reason=>fstate('unknown',reason,'',evidence?.at||'');
 if(evidence?.scope?.status!=='complete'||evidence.scope.lotCount>1||evidence.signedCount!==1||evidence.contracts?.length!==1)
   return unknown('Для зіставлення потрібна завершена закупівля з одним підписаним договором та без кількох лотів.');
 const c=evidence.contracts[0], expected=evidence.expected;
 if(!sameValue(expected,c.current)||!positive(expected?.amount)||!positive(c.current?.amount))
   return unknown('Очікувана і поточна договірна суми мають бути відомі в однаковій валюті та з однаковим ПДВ.');
 const delta=(c.current.amount/expected.amount-1)*100;
 const fmt=v=>new Intl.NumberFormat('uk-UA',{style:'currency',currency:v.currency}).format(v.amount);
 return fstate(c.current.amount>expected.amount+0.01?'signal':'clear',
   'Поточна сума договору '+fmt(c.current)+'; очікувана '+fmt(expected)+' ('+(delta>=0?'+':'')+delta.toFixed(2)+'%). Це зіставлення сум, а не доказ зміни чи порушення.',contractURL(c.id),evidence.at);
}
function contractGrowth(evidence){
 if(!evidence?.contracts?.length)return fstate('unknown','Немає підтверджених даних першої підписаної версії та поточної суми.');
 const found=[],known=[];
 for(const c of evidence.contracts){
  if(!c.first||!sameValue(c.first,c.current)||!positive(c.first.amount)||!positive(c.current.amount))continue;
  // More than 10%, not an inclusive rounded threshold. Only confirmed active changes qualify.
  const delta=(c.current.amount/c.first.amount-1)*100;
  if(c.activeChanges>0&&c.current.amount>c.first.amount*1.1+1e-6)found.push({c,delta});
  if(c.activeChanges!==null&&(c.activeChanges>0||c.current.amount===c.first.amount))known.push(c);
 }
 if(found.length){
  const {c,delta}=found.sort((a,b)=>b.delta-a.delta)[0];
  const fmt=v=>new Intl.NumberFormat('uk-UA',{style:'currency',currency:v.currency}).format(v.amount);
  return fstate('signal','Поточна сума '+fmt(c.current)+' проти першої зафіксованої підписаної '+fmt(c.first)+' (+'+delta.toFixed(1)+'%). Початкова версія без змін спостерігалась '+c.first.observedAt.slice(0,10)+'. Активних змін: '+c.activeChanges+'.',contractURL(c.id),evidence.at,{count:found.length});
 }
 if(known.length===evidence.signedCount&&known.length)return fstate('clear','За всіма перевіреними підписаними договорами збільшення понад 10% не підтверджено.',contractURL(known[0].id),evidence.at);
 return fstate('unknown','Першу підписану суму, однакову валюту/ПДВ або історію активних змін підтверджено не для всіх договорів. Поточна сума не є початковою.',contractURL(evidence.contracts[0].id),evidence.at);
}
function priceRisk(results=[]){
 const qualified=results.filter(r=>r&&r.kind==='catalog'&&Number.isInteger(r.sample)&&r.sample>=3&&
  positive(r.contract)&&positive(r.median)&&typeof r.vat==='boolean'&&typeof r.unit==='string'&&r.unit.trim()&&date(r.targetDate)&&
  r.sources?.length===1&&date(r.sources[0].date)&&Date.parse(r.sources[0].date)<=Date.parse(r.targetDate)&&
  Date.parse(r.targetDate)-Date.parse(r.sources[0].date)<=30*86400000&&
  /^https:\/\/market-api\.prozorro\.gov\.ua\/api\/prices\/[0-9A-Za-z_-]+$/.test(r.sources[0].url||''));
 if(!qualified.length)return fstate('unknown','Немає підтвердженого в PRICE зіставлення позиції, одиниці, ПДВ і щонайменше 3 свіжих спостережень Prozorro Market. Ручні пошукові збіги не використовуються.');
 const highest=[...qualified].sort((a,b)=>b.contract/b.median-a.contract/a.median)[0];
 const delta=(highest.contract/highest.median-1)*100;
 return fstate(highest.contract>=highest.median*1.2?'signal':'clear',
  'Зіставлення підтверджене користувачем у PRICE: '+highest.name+' · '+money(highest.contract)+' проти медіани '+money(highest.median)+'/'+highest.unit+
  ' ('+(delta>=0?'+':'')+delta.toFixed(2)+'%; '+highest.sample+' спост.; '+(highest.vat?'з ПДВ':'без ПДВ')+'). Перевірте відповідність характеристик.',
  highest.sources[0].url,highest.sources[0].date,{count:qualified.length});
}
// A party-level 007 transfer, name match or plain contract number is NOT a confirmed contract payment.
// Accept only the full globally unique official procurement contract ID (or UUID) literally
// referenced in the purpose, unique within the tender, with the verified payer and supplier codes.
const token=(text,word)=>{const escaped=String(word).replace(/[.*+?^$(){}|[\]\\]/g,'\\$&');return new RegExp('(^|[^A-Za-z0-9-])'+escaped+'(?=$|[^A-Za-z0-9-])','i').test(text)};
function paymentFacts(row,evidence,snapshot,supplier){
 const unknown=(reason)=>({state:'unknown',reason,at:snapshot?.updatedAt||'',source:'https://007.org.ua/',contracts:[]});
 if(!validCode(row?.buyerEdrpou)||!validCode(supplier)||snapshot?.year!==2026||!date(snapshot.updatedAt))return unknown('Немає актуального набору 007 за підтвердженими кодами платника та одержувача.');
 const payments=snapshot.groups?.[supplier];
 if(!Array.isArray(payments))return unknown('Немає перевіреної групи платежів 007 між цими сторонами.');
 const eligible=(evidence?.contracts||[]).filter(c=>c.suppliers?.length===1&&c.suppliers[0]===supplier&&c.current?.currency==='UAH'&&c.current.vat===true&&
   positive(c.current.amount)&&c.signedAt?.slice(0,4)==='2026'&&idPattern.test(c.id));
 if(!eligible.length)return unknown('Немає договору з однозначним ЄДРПОУ переможця, поточною сумою у гривнях з ПДВ та датою підписання у 2026 р.');
 const allIds=(evidence?.contracts||[]).filter(c=>idPattern.test(c.id)).flatMap(c=>{
  const ids=[c.id];
  if(uaPattern.test(row.tenderID||'')&&typeof c.officialId==='string'&&c.officialId.toLowerCase().startsWith(row.tenderID.toLowerCase()+'-')&&/^UA-\d{4}-\d{2}-\d{2}-\d+-[a-z]+-c\d+$/i.test(c.officialId))ids.push(c.officialId);
  return ids.map(id=>({id,c}));
 });
 const groups=new Map(eligible.map(c=>[c.id,[]]));
 const seen=new Set();
 let uncertainNegative=false;
 for(const p of payments){
  if(!p||!/^\d+$/.test(String(p.id))||!Number.isSafeInteger(p.amountCents)||!date(p.date)||p.date.slice(0,4)!=='2026'||typeof p.purpose!=='string'){
   return unknown('У групі 007 є неповні або некоректні трансакції; суму не підтверджено.');
  }
  if(seen.has(String(p.id)))return unknown('У групі 007 є дублікати трансакцій; суму не підтверджено.');
  seen.add(String(p.id));
  const hits=[...new Set(allIds.filter(id=>token(p.purpose,id.id)).map(id=>id.c.id))];
  const c=hits.length===1?eligible.find(c=>c.id===hits[0]):null;
  // Do not allocate a payment naming another procurement, multiple contracts or predating signing.
  const uas=p.purpose.match(/UA-\d{4}-\d{2}-\d{2}-\d+-[a-z]+/ig)||[];
  const incidental=/штраф|пен[яі]|судов(?:ий|ого)\s+збір|інфляційн|річних/iu.test(p.purpose);
  if(c&&!incidental&&p.date.slice(0,10)>=c.signedAt.slice(0,10)&&uas.every(v=>v.toLowerCase()===String(row.tenderID).toLowerCase())){
   groups.get(c.id).push(p);
  }else if(p.amountCents<0)uncertainNegative=true;
 }
 const out=[];
 for(const c of eligible){
  const group=groups.get(c.id);if(!group.length)continue;
  const cents=group.reduce((s,p)=>s+p.amountCents,0);
  if(!Number.isSafeInteger(cents))continue;
  const paid=cents/100;
  out.push({id:c.id,officialId:c.officialId,contract:c.current.amount,paid,difference:Math.round((c.current.amount-paid)*100)/100,
   count:group.length,ids:group.map(p=>p.id),at:snapshot.updatedAt,source:'https://007.org.ua/'});
 }
 if(!out.length)return unknown('007 надає платежі між сторонами, але повний унікальний ID договору в призначенні не знайдено. Сума оплат саме за договором невідома.');
 const excess=out.filter(c=>c.difference<-.005);
 return {state:excess.length&&!uncertainNegative?'signal':'partial',contracts:out,balanceReliable:!uncertainNegative,source:'https://007.org.ua/',at:snapshot.updatedAt,
   reason:excess.length&&!uncertainNegative?'Прямо пов’язані за ID договору платежі 007 перевищують поточну суму: '+excess.map(c=>(c.officialId||c.id)+': '+money(c.paid)+' / '+money(c.contract)+' ('+c.count+' трансакцій)').join('; ')+'. Звірте повернення, коригування та первинні документи.':
   uncertainNegative?'Є прямі збіги, але також непов’язані від’ємні трансакції. Сальдо і перевищення не підтверджено.':
   'Є прямі посилання на договір. Різниця відображає лише підтверджені за ID трансакції 007 за 2026 р., не фактичну заборгованість.'};
}
function evaluate(row,prices=[],live=null){
 const e=live?.evidence||row.riskEvidence;
 const comp=[1,2].includes(e?.version)&&e.competition||fstate('unknown','Дані про подані та допущені пропозиції ще не перевірені.');
 const growth=contractGrowth(e);
 const price=priceRisk(prices);
 const payments=live?.payments?.length?live.payments:fstate('unknown','Оплати за конкретним договором не звірені. Загальні платежі між сторонами не враховуються.');
 const paymentList=Array.isArray(payments)?payments:[payments];
 const pay=paymentList.find(p=>p.state==='signal')||paymentList.find(p=>p.state==='partial')||paymentList[0];
 const checks=[{name:'Ціна ≥20% над медіаною',...price},{name:'Одна допущена пропозиція',...comp},
  {name:'Зростання суми договору >10%',...growth},{name:'Договір понад очікувану суму',...expectedComparison(e)},{name:'Оплати перевищують договір',...pay}];
 return {checks,signals:checks.filter(c=>c.state==='signal'),unknown:checks.filter(c=>c.state==='unknown').length,checked:checks.filter(c=>['clear','signal','partial'].includes(c.state)).length,notApplicable:checks.filter(c=>c.state==='na').length};
}
// Same evidence status for the winner table and its Excel export; unknown is not a negative finding.
function summaryText(result){
 if(result.signals.length)return '⚑ '+result.signals.length+' · '+result.signals.map(c=>c.name).join('; ');
 const partial=result.checks.filter(c=>c.state==='partial').length;
 if(result.checked){
  if(result.unknown||partial)return 'Перевірено '+result.checked+(partial?' (частково: '+partial+')':'')+(result.unknown?' · ще '+result.unknown+' без даних':'');
  return 'Сигналів не виявлено';
 }
 if(result.notApplicable)return result.unknown?'Частина ознак не застосовується · решта без даних':'Ознаки не застосовуються';
 return 'Недостатньо даних';
}
const snapshotCache=new Map();
async function paymentSnapshot(code){
 if(!validCode(code))return null;
 const now=Date.now(), old=snapshotCache.get(code);
 if(old&&now-old.created<5*60000)return old.promise;
 const promise=(async()=>{
  const file='data/payments-007/'+code+'.json';
  const base='https://raw.githubusercontent.com/tarabukinus-stack/zakupivli/main/';
  try{const r=await fetch(base+file+'?v='+Math.floor(now/60000),{cache:'no-store',signal:AbortSignal.timeout(10000)});if(r.ok)return await r.json()}catch{}
  try{const relative=location.pathname.includes('/risks/')?'../':'./';const r=await fetch(relative+file,{cache:'no-store',signal:AbortSignal.timeout(10000)});if(r.ok)return await r.json()}catch{}
  return null;
 })();
 snapshotCache.set(code,{created:now,promise});return promise;
}
async function verify(row,companyInfo){
 if(!idPattern.test(row?.id)||!companyInfo?.getTender)throw Error('Відсутній доступ до картки Prozorro.');
 const tender=await companyInfo.getTender(row.id);
 if(!tender||tender.id!==row.id||tender.tenderID!==row.tenderID)throw Error('Картку Prozorro не вдалося однозначно підтвердити.');
 // Bound additional contract requests. Missing contract details remain unknown.
 const contracts=Array.isArray(tender.contracts)?tender.contracts:[];
 const required=contracts.filter(signed).filter(c=>idPattern.test(c.id)).slice(0,12);
 const details=new Map();
 for(let i=0;i<required.length;i+=4){
  const batch=required.slice(i,i+4);
  const results=await Promise.allSettled(batch.map(c=>companyInfo.getContract?.(c.id)));
  results.forEach((r,j)=>{if(r.status==='fulfilled'&&r.value?.id===batch[j].id)details.set(batch[j].id,r.value)});
 }
 const full={...tender,contracts:contracts.map(c=>details.has(c.id)?{...c,...details.get(c.id)}:c)};
 const evidence=extract(full,row.riskEvidence);
 const buyer=orgCode(tender.procuringEntity);
 const checkedRow={...row,buyerEdrpou:buyer};
 const snapshot=buyer===row.buyerEdrpou?await paymentSnapshot(buyer):null;
 const suppliers=[...new Set(evidence.contracts.flatMap(c=>c.suppliers))].filter(validCode);
 const payments=suppliers.map(code=>({...paymentFacts(checkedRow,evidence,snapshot,code),supplier:code}));
 return {evidence,payments};
}
const api={extract,competition,contractGrowth,expectedComparison,priceRisk,paymentFacts,evaluate,summaryText,verify};
root.ProcurementRisk=api;
if(typeof module!=='undefined'&&module.exports)module.exports=api;
})(typeof globalThis!=='undefined'?globalThis:this);
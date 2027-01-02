(function(root){
'use strict';
const methods={reporting:'Без використання ЕС',priceQuotation:'ЗЦП',aboveThresholdUA:'Відкриті торги',aboveThresholdEU:'Відкриті торги (ЄС)',aboveThreshold:'Відкриті торги', 'aboveThresholdUA.defense':'Переговорна (оборона)',negotiation:'Переговорна', 'negotiation.quick':'Нагальна потреба',belowThreshold:'Спрощена',competitiveDialogueUA:'Конкурентний діалог',competitiveDialogueEU:'Конкурентний діалог',esco:'ЕСКО',simpleDefense:'Спрощена (оборона)'};
const method=r=>methods[r.method]||r.method||'Не підтверджено';
const money=v=>v?.currency==='UAH'&&Number.isSafeInteger(v.cents)?v.cents:null;
const sum=(rows,f)=>rows.reduce((s,r)=>s+(f(r)??0),0);
const countKnown=(rows,f)=>rows.filter(r=>f(r)!==null).length;
const uniq=(arr,f)=>[...new Map(arr.map(r=>[f(r),r])).values()];
const range=(a,b)=>Math.round((Date.parse(b)-Date.parse(a))/864e5)+1;
const dateAdd=(date,n)=>new Date(Date.parse(date)+n*864e5).toISOString().slice(0,10);
const sortAmt=(rows,f)=>[...rows].sort((a,b)=>(f(b)??-1)-(f(a)??-1)||String(a.ua||a.id).localeCompare(String(b.ua||b.id)));
const pct=(x,y)=>y>0?100*x/y:null;
const byId=r=>r.contract||r.id+'|'+r.lot;
function select(data,from,to,threshold){
 const window = name=>(data[name]||[]).filter(x=>x.eventDate>=from&&x.eventDate<=to&&x.regionOK!==false);
 const above=r=>money(r.expected)!==null&&money(r.expected)>threshold;
 const annAll=window('announcements'),ann=uniq(annAll.filter(above),r=>r.id+'|'+(r.lot||'aggregate'));
 const pubs=uniq(window('published').filter(above),byId);
 const signed=uniq(window('signed').filter(above),byId);
 const completed=uniq(window('completed').filter(above),byId);
 const changed=uniq(window('changed').filter(above),r=>r.contract+'|'+r.changeId);
 const dq=uniq(window('disqualified').filter(above),r=>r.id);
 const unverified=uniq(window('unverified').filter(r=>above(r)||money(r.value)>threshold),r=>r.contract||r.id);
 const pay=uniq(window('payments'),r=>r.id);
 const gross=sum(ann,r=>money(r.expected)),contractSum=sum(pubs,r=>money(r.value));
 const straight=ann.filter(r=>r.method==='reporting'),straightContracts=pubs.filter(r=>r.method==='reporting');
 const suppliers=new Map();
 let unattributed=0;
 for(const c of pubs){
  const v=money(c.value);if(v===null)continue;
  if(c.suppliers?.length!==1||!c.suppliers[0].code){unattributed+=v;continue}
  const s=c.suppliers[0],k=s.scheme+'|'+s.code;
  if(!suppliers.has(k))suppliers.set(k,{name:s.name||s.code,code:s.code,total:0,count:0});
  const row=suppliers.get(k);row.total+=v;row.count++;
 }
 const leaders=[...suppliers.values()].sort((a,b)=>b.total-a.total);
 const top5=sum(leaders.slice(0,5),r=>r.total);
 const breakdown=new Map();
 for(const a of ann){const name=method(a);if(!breakdown.has(name))breakdown.set(name,{name,count:0,total:0});const b=breakdown.get(name);b.count++;b.total+=money(a.expected);}
 const pairs=new Map();
 for(const a of ann){
  if(!a.code||!a.cpv||a.aggregate)continue;
  const key=[a.code,a.cpv,money(a.expected),a.eventDate,a.lotTitle?.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'')].join('|');
  if(!pairs.has(key))pairs.set(key,[]);pairs.get(key).push(a);
 }
 const pairIds=new Set([...pairs.values()].filter(g=>new Set(g.map(a=>a.id)).size>1).flatMap(g=>g.map(a=>a.id)));
 const risk=(r,kind)=>{
  const reasons=[],checks=[];let score=0;const v=kind==='ann'?money(r.expected):money(r.value);
  const denom=kind==='ann'?gross:contractSum;
  if(pct(v,denom)>=40){score+=5;reasons.push('Велика частка суми періоду: '+pct(v,denom).toFixed(2)+'%');checks.push('Договірна ціна, аванси, кошторис, документи та спроможність виконавця')}
  if(r.method==='reporting'){score+=3;reasons.push('Прямий договір без використання ЕС');checks.push('Обґрунтування способу закупівлі, ціна та документи')}
  if(r.method==='negotiation.quick'){score+=2;reasons.push('Нагальна потреба');checks.push('Обґрунтування нагальності, ціна та строки')}
  if(r.bids===1&&r.methodGroup==='open'){score+=2;reasons.push('Один учасник конкурентної процедури');checks.push('Умови та протоколи допуску')}
  if(r.disqualified>0){score+=2;reasons.push('Дискваліфіковано: '+r.disqualified);checks.push('Протоколи відхилення та пропозиції')}
  if(r.changes>0){score+=2;reasons.push('Активні зміни договору: '+r.changes);checks.push('Додаткові угоди, підстави, ціна та строки')}
  if(pairIds.has(r.id)){score+=2;reasons.push('Схожі оголошення одного замовника на однакову суму одного дня');checks.push('Предмет, обсяг і відсутність дублювання')}
  if(kind==='contract'&&money(r.value)!==null&&money(r.expected)!==null&&r.value.vat!==null&&r.value.vat===r.expected.vat){
   const ratio=money(r.value)/money(r.expected);
   if(ratio>1.001||ratio<0.5){score+=2;reasons.push('Договірна сума '+(ratio>1?'вища':'значно нижча')+' за очікувану ('+((ratio-1)*100).toFixed(1)+'%)');checks.push('Однаковий обсяг, ПДВ, лот, фактична первісна вартість')}
  }
  return {...r,risk:{score,reasons,checks:[...new Set(checks)],priority:score>=7?'Критичний':score>=4?'Високий':'Середній'}};
 };
 const anns=ann.map(r=>risk(r,'ann')),contracts=pubs.map(r=>risk(r,'contract'));
 const topAnn=sortAmt(anns,r=>money(r.expected)),topContracts=sortAmt(contracts,r=>money(r.expected));
 const focus=(r,f)=>[...r].filter(r=>r.risk.score>0).sort((a,b)=>b.risk.score-a.risk.score||(f(b)??0)-(f(a)??0)).slice(0,3);
 const thresholdCases=pubs.filter(c=>money(c.value)!==null&&money(c.value)<=threshold);
 const missingRegions=ann.filter(r=>r.regionOK===null).length;
 const incompleteAnn=ann.filter(r=>r.aggregate||!r.method).length;
 return {from,to,days:range(from,to),threshold,ann:topAnn,pubs:topContracts,signed,completed,changed,dq,unverified,pay,
   annCount:ann.length,uniqueAnn:new Set(ann.map(r=>r.id)).size,knownLots:ann.filter(r=>!r.aggregate).length,aggregateCount:ann.filter(r=>r.aggregate).length,
   gross,contractSum,contractAmountKnown:countKnown(pubs,r=>money(r.value)),signedSum:sum(signed,r=>money(r.value)),completedSum:sum(completed,r=>money(r.value)),completedPaid:sum(completed,r=>money(r.paid)),completedPaidKnown:countKnown(completed,r=>money(r.paid)),
   directCount:straight.length,directSum:sum(straight,r=>money(r.expected)),directContracts:straightContracts.length,directContractSum:sum(straightContracts,r=>money(r.value)),
   contractCount:pubs.length,uniqueContracts:new Set(pubs.map(r=>r.id)).size,signedInPeriod:pubs.filter(c=>c.signed>=from&&c.signed<=to).length,leaders,top5,top5Pct:pct(top5,contractSum),unattributed,
   breakdown:[...breakdown.values()].sort((a,b)=>b.total-a.total),focusAnn:focus(anns,r=>money(r.expected)),focusContracts:focus(contracts,r=>money(r.value)),
   exactThreshold:annAll.filter(r=>money(r.expected)===threshold).length,thresholdCases,pairs:[...pairIds],
   payCount:pay.length,payTotal:sum(pay,r=>r.cents),payUA:pay.filter(r=>r.hasUA),payConfirmed:pay.filter(r=>r.confirmed),payNoUA:pay.filter(r=>!r.hasUA),
   missingRegions,incompleteAnn,unknownAmounts:annAll.filter(r=>money(r.expected)===null).length,missingPubDates:unverified.reduce((n,r)=>n+(r.missingCount||1),0)};
}
root.ReportCore={select,range,dateAdd,pct,sum,money,method};if(typeof module!=='undefined')module.exports=root.ReportCore;
})(typeof globalThis!=='undefined'?globalThis:window);

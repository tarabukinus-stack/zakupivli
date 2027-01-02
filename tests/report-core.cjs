const test=require('node:test'),assert=require('node:assert/strict');
const R=require('../reports/core.js');
const v=x=>({cents:x,currency:'UAH',vat:true});
const base={eventDate:'2026-12-28',id:'a',ua:'UA-2026-12-28-000001-a',code:'12345678',method:'reporting',methodGroup:'limited',regionOK:true,expected:v(60000000),status:'complete'};
test('strict threshold, distinct lots, currency, explicit region and duplicate',()=>{
 const d={announcements:[base,{...base,lot:'b',expected:v(70000000)},{...base,id:'equal',expected:v(50000000)},{...base,id:'below',expected:v(49999999)},{...base,id:'outside',regionOK:false},{...base,id:'usd',expected:{cents:90000000,currency:'USD'}},base]};
 const a=R.select(d,'2026-12-28','2026-12-31',50000000);
 assert.equal(a.annCount,2);assert.equal(a.gross,130000000);assert.equal(a.exactThreshold,1);assert.equal(a.unknownAmounts,1);assert.equal(a.directCount,2);
});
test('publication, signing and contract changes separate; amounts below threshold kept',()=>{
 const c={...base,contract:'c',suppliers:[{name:'ТОВ',scheme:'UA-EDR',code:'87654321'}],value:v(49000000),signed:'2026-12-21',published:'2026-12-28',bids:1,disqualified:0,changes:1};
 const x=R.select({published:[c,c],signed:[{...c,eventDate:'2026-12-21'}],completed:[{...c,paid:v(1000000)}],changed:[{...c,changeId:'x'},{...c,changeId:'y'}],unverified:[{...c,contract:'d'}]},'2026-12-28','2026-12-31',50000000);
 assert.equal(x.contractCount,1);assert.equal(x.contractSum,49000000);assert.equal(x.signed.length,0);assert.equal(x.thresholdCases.length,1);assert.equal(x.completedPaid,1000000);assert.equal(x.changed.length,2);assert.equal(x.missingPubDates,1);assert.equal(x.top5Pct,100);
});
test('supplier concentration never double-counts multi-supplier contracts',()=>{
 const c={...base,contract:'1',value:v(100),suppliers:[{name:'one',code:'1'},{name:'two',code:'2'}]};
 const x=R.select({published:[c,{...c,contract:'2',suppliers:[{name:'three',code:'3',scheme:'UA-EDR'}]}]},'2026-12-28','2026-12-31',1);
 assert.equal(x.contractSum,200);assert.equal(x.top5,100);assert.equal(x.unattributed,100);assert.equal(x.top5Pct,50);
});
test('payment deduplication, explicit vs unverified linkage, no missing as zero',()=>{
 const p={eventDate:'2026-12-29',date:'2026-12-29',id:'p',cents:100,hasUA:true,confirmed:true};
 const x=R.select({payments:[p,p,{...p,id:'q',confirmed:false},{...p,id:'z',hasUA:false,confirmed:false}]},'2026-12-28','2026-12-31',0);
 assert.equal(x.payCount,3);assert.equal(x.payTotal,300);assert.equal(x.payUA.length,2);assert.equal(x.payConfirmed.length,1);assert.equal(x.payNoUA.length,1);assert.equal(x.days,4);
});

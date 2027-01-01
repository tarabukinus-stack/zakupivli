import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const script = fileURLToPath(new URL('./collect-007.mjs',import.meta.url));
const base=await fs.mkdtemp(path.join(os.tmpdir(),'pay-007-test-'));
try {
for (const [mode,expected] of Object.entries({
 'offline':{exit:0,files:0,calls:9,state:'source-unavailable'},
 'success':{exit:0,files:6,calls:6,state:'updated'},
 'partial':{exit:0,files:3,calls:12,state:'source-unavailable'},
 'malformed':{exit:1,files:0,calls:6,state:'partial-error'},
 'empty':{exit:1,files:0,calls:6,state:'partial-error'}
})) {
 const d=path.join(base,mode);await fs.mkdir(path.join(d,'data/months'),{recursive:true});await fs.mkdir(path.join(d,'data/payments-007'),{recursive:true});
 const records=Array.from({length:6},(_,i)=>({buyerEdrpou:String(10000001+i),winnerDetails:[{edrpou:'20000001',name:'Company'}]}));
 await fs.writeFile(path.join(d,'data/tenders.json'),JSON.stringify({months:['2026-12','2027-01']}));
 await fs.writeFile(path.join(d,'data/months/2026-12.json'),JSON.stringify({records}));
 let old={year:2026,updatedAt:'2026-12-01T00:00:00Z',groups:{'20000001':[{id:'77',date:'2026-12-01',amountCents:1234}]}};
 for(const r of records)await fs.writeFile(path.join(d,'data/payments-007',r.buyerEdrpou+'.json'),JSON.stringify(old));
 let preload=path.join(d,'preload.mjs');
 await fs.writeFile(preload,`import fs from 'node:fs'; const mode='${mode}'; const timer=globalThis.setTimeout;globalThis.setTimeout=(cb,ms,...args)=>timer(cb,0,...args);
 globalThis.fetch=async(url,opts)=>{let q=JSON.parse(opts.body);fs.appendFileSync('calls','x');if(q.period.years[0]!=='2026')throw Error('Wrong year');let payer=q.organization.payer_edrpou[0];if(mode==='offline'||(mode==='partial'&&Number(payer)>10000003))return new Response('{}',{status:500});if(mode==='malformed')return Response.json({bad:true});if(mode==='empty')return Response.json({count:0,data:[]});return Response.json({count:1,data:[{trans_id:'88',trans_date:'2026-12-02',amount:12,payer_edrpou:payer,recipt_edrpou:'20000001'}]});};`);
 const run=spawnSync(process.execPath,['--import',preload,script],{cwd:d,env:{...process.env,PAYMENTS_OUTPUT_DIR:'out',GITHUB_OUTPUT:'output',GITHUB_STEP_SUMMARY:'summary'},encoding:'utf8'});
 assert.equal(run.status,expected.exit,mode+': '+run.stderr);
 assert.equal((await fs.readdir(path.join(d,'out'))).length,expected.files,mode);
 assert.equal((await fs.readFile(path.join(d,'calls'),'utf8')).length,expected.calls,mode);
 assert.match(await fs.readFile(path.join(d,'output'),'utf8'),new RegExp('state='+expected.state));
 assert.match(await fs.readFile(path.join(d,'summary'),'utf8'),/Оновлення оплат/);
 for(const r of records) assert.deepEqual(JSON.parse(await fs.readFile(path.join(d,'data/payments-007',r.buyerEdrpou+'.json'),'utf8')),old);
 console.log('PASS',mode);
}
} finally {await fs.rm(base,{recursive:true,force:true})}

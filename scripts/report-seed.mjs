/* Restore the verified initial public-data cache on first publication only. */
import fs from 'node:fs/promises';
import {gunzipSync} from 'node:zlib';
const dir='data/reports';
const seed=JSON.parse(gunzipSync(await fs.readFile(dir+'/seed.json.gz')));
async function put(file,data){try{await fs.writeFile(file,JSON.stringify(data)+'\n',{flag:'wx'})}catch(e){if(e.code!=='EEXIST')throw e}}
await fs.mkdir(dir+'/treasury',{recursive:true});
await put(dir+'/evidence.json',seed.evidence);
for(const [date,snapshot] of Object.entries(seed.treasury)){
 if(/^\d{4}-\d{2}-\d{2}$/.test(date)&&snapshot.date===date&&snapshot.region===8)await put(dir+'/treasury/'+date+'.json',snapshot);
}

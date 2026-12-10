import fs from 'node:fs/promises';
import path from 'node:path';

const year = 2026;
const endpoint = 'https://007.org.ua/api/transactions';
const snapshots = 'data/payments-007';
const pageSize = 100;
const payerLimit = 80;
const refreshAfter = 24 * 60 * 60 * 1000;
const sleep = ms => new Promise(resolve => setTimeout(resolve,ms));

function paymentName(value) {
  return String(value || '').normalize('NFKC').toLocaleLowerCase('uk')
    .replace(/[’‘ʼ]/g, "'").replace(/\s+/g, ' ').trim()
    .replace(/^(?:ф\s*\.?\s*о\s*\.?\s*[-–]?\s*п\.?|фізична\s+особа[\s\-–]+підприємець)\s+/iu,'');
}

async function readSnapshot(code) {
  try {
    return JSON.parse(await fs.readFile(path.join(snapshots,code + '.json'),'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

async function requestPage(organization, offset, needCount) {
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await fetch(endpoint,{
        method:'POST',
        headers:{'content-type':'application/json',accept:'application/json'},
        body:JSON.stringify({
          technical:{need_count:needCount,limit:pageSize,offset,order_type:'date',order_dir:'desc'},
          recipt_set:true,period:{years:[String(year)]},
          organization,documents:{transactions:{bank_type:[]}}
        }),
        signal:AbortSignal.timeout(18000)
      });
      if (!response.ok) throw new Error('007 HTTP ' + response.status);
      const page = await response.json();
      if (!Array.isArray(page.data)) throw new Error('Unexpected 007 response');
      return page;
    } catch (error) {
      if (attempt === 2) throw error;
      await sleep(800 * (attempt + 1));
    }
  }
}

function normalizePayment(row) {
  const date = String(row.trans_date || '');
  if (!/^\d+$/.test(String(row.trans_id || '')) || !/^2026-\d{2}-\d{2}$/.test(date)
    || row.amount == null || row.amount === '') return null;
  const amountCents = Math.round(Number(row.amount) * 100);
  if (!Number.isSafeInteger(amountCents)) return null;
  return {id:String(row.trans_id),date,payer:row.payer_name || '',recipient:row.recipt_name || '',
    amountCents,purpose:row.payment_details || ''};
}

async function collectGroup(payer, keys, fops) {
  const organization = {payer_edrpou:[payer]};
  if (fops) organization.recipt_all_fops = true;
  else organization.recipt_edrpou = keys;
  const groups = new Map(keys.map(key => [key,new Map()]));
  let offset = 0;
  let total;
  const received = new Set();
  do {
    const page = await requestPage(organization,offset,offset === 0);
    if (offset === 0) {
      total = Number(page.count);
      if (page.count == null || !Number.isSafeInteger(total) || total < 0) throw new Error('Invalid transaction count');
    }
    if (!page.data.length && offset < total) throw new Error('007 returned an incomplete page');
    let progress = false;
    for (const row of page.data) {
      if (!received.has(row.trans_id)) progress = true;
      received.add(row.trans_id);
      if (String(row.payer_edrpou) !== payer) continue;
      const key = fops ? 'name:' + paymentName(row.recipt_name) : String(row.recipt_edrpou);
      if (!groups.has(key)) continue;
      const payment = normalizePayment(row);
      if (payment) groups.get(key).set(payment.id,payment);
    }
    if (page.data.length && !progress) throw new Error('007 repeated a page');
    offset += page.data.length;
    await sleep(180);
  } while (offset < total);
  if (received.size < total) throw new Error('007 omitted transactions while paging');
  return Object.fromEntries([...groups].map(([key,payments]) => [key,[...payments.values()]]));
}

const catalog = JSON.parse(await fs.readFile('data/tenders.json','utf8'));
const targets = new Map();
for (const month of catalog.months || []) {
  if (!/^2026-\d{2}$/.test(month)) continue;
  const {records} = JSON.parse(await fs.readFile(path.join('data/months',month + '.json'),'utf8'));
  for (const row of records || []) {
    const payer = String(row.buyerEdrpou || '');
    if (!/^\d{8}$/.test(payer)) continue;
    for (const winner of row.winnerDetails || []) {
      const code = String(winner.edrpou || '');
      const name = paymentName(winner.name);
      const key = /^\d{8}$/.test(code) ? code : name ? 'name:' + name : '';
      if (!key) continue;
      if (!targets.has(payer)) targets.set(payer,new Set());
      targets.get(payer).add(key);
    }
  }
}

await fs.mkdir(snapshots,{recursive:true});
const queue = [];
for (const [payer,keys] of targets) {
  const previous = await readSnapshot(payer);
  const fresh = previous?.year === year
    && Date.now() - Date.parse(previous.updatedAt) < refreshAfter
    && [...keys].every(key => Object.hasOwn(previous.groups || {},key));
  if (!fresh) queue.push({payer,keys:[...keys],previous});
}
queue.sort((a,b) => String(a.previous?.updatedAt || '').localeCompare(String(b.previous?.updatedAt || '')));
const batch = queue.slice(0,payerLimit);
let completed = 0;
for (let i = 0; i < batch.length; i += 3) {
  await Promise.all(batch.slice(i,i + 3).map(async ({payer,keys,previous}) => {
    try {
      const groups = {...previous?.groups};
      const companies = keys.filter(key => /^\d{8}$/.test(key));
      for (let j = 0; j < companies.length; j += 25) {
        Object.assign(groups,await collectGroup(payer,companies.slice(j,j + 25),false));
      }
      const fops = keys.filter(key => key.startsWith('name:'));
      if (fops.length) Object.assign(groups,await collectGroup(payer,fops,true));
      const snapshot = {year,updatedAt:new Date().toISOString(),groups};
      await fs.writeFile(path.join(snapshots,payer + '.json'),JSON.stringify(snapshot) + '\n');
      completed++;
    } catch (error) {
      console.warn(payer + ': ' + error.message);
    }
  }));
}
console.log('Платники оновлені: ' + completed + ' з ' + batch.length + '. У черзі: ' + (queue.length - completed));
if (batch.length && !completed) process.exitCode = 1;

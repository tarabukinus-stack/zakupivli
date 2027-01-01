import fs from 'node:fs/promises';
import path from 'node:path';

const year = 2026;
const endpoint = 'https://007.org.ua/api/transactions';
const snapshots = 'data/payments-007';
// The current site explicitly displays the 2026 budget year. Never overwrite that
// archive with another year merely because the calendar rolled over.
const outputDir = process.env.PAYMENTS_OUTPUT_DIR || snapshots;
const pageSize = 100;
const payerLimit = 80;
const refreshAfter = 24 * 60 * 60 * 1000;
const sleep = ms => new Promise(resolve => setTimeout(resolve,ms));

class SourceUnavailable extends Error {
  constructor(message) { super(message); this.name = 'SourceUnavailable'; }
}

function isTransient(error) {
  return error instanceof SourceUnavailable || error.name === 'TimeoutError'
    || error.name === 'AbortError' || (error instanceof TypeError && error.cause);
}

async function reportRun({completed, attempted, transient, errors, queued, paused}) {
  const state = paused ? 'source-unavailable' : errors ? 'partial-error'
    : transient ? 'partial-unavailable' : completed ? 'updated' : 'up-to-date';
  const message = 'Платники оновлені: ' + completed + ' з ' + attempted
    + ' перевірених. У черзі: ' + queued + '. Статус: ' + state + '.';
  console.log(message);
  if (paused || transient) console.warn('::warning title=007.org.ua тимчасово недоступний::Попередні знімки збережено. Наступний запуск за розкладом.');
  if (errors) console.warn('::warning title=007 помилки перевірки::' + errors + ' платників не оновлено; попередні знімки збережено.');
  if (process.env.GITHUB_OUTPUT) await fs.appendFile(process.env.GITHUB_OUTPUT, 'updated=' + completed + '\nstate=' + state + '\n');
  if (process.env.GITHUB_STEP_SUMMARY) await fs.appendFile(process.env.GITHUB_STEP_SUMMARY,
    '## Оновлення оплат 007 (2026)\n\n' + message + '\n\n'
    + (paused || transient ? '**Джерело тимчасово недоступне.** Дані, які не вдалося перевірити, не змінено. Наступна спроба за розкладом.\n' : '')
    + (errors ? '**Помилки перевірки:** ' + errors + '. Деталі у журналі.\n' : '')
    + (!completed ? 'Нові знімки не опубліковано.\n' : 'Публікуються лише успішно оновлені знімки.\n'));
}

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
      if (!response.ok) {
        const reason = '007 HTTP ' + response.status;
        if (response.status === 408 || response.status === 429 || response.status >= 500) {
          throw new SourceUnavailable(reason);
        }
        throw new Error(reason);
      }
      const page = await response.json();
      if (!Array.isArray(page.data)) throw new Error('Unexpected 007 response');
      return page;
    } catch (error) {
      if (!isTransient(error) || attempt === 2) throw error;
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
await fs.mkdir(outputDir,{recursive:true});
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
let completed = 0, attempted = 0, transient = 0, errors = 0, paused = false;
for (let i = 0; i < batch.length; i += 3) {
  const outcomes = await Promise.all(batch.slice(i,i + 3).map(async ({payer,keys,previous}) => {
    attempted++;
    try {
      const groups = {...previous?.groups};
      const companies = keys.filter(key => /^\d{8}$/.test(key));
      for (let j = 0; j < companies.length; j += 25) {
        Object.assign(groups,await collectGroup(payer,companies.slice(j,j + 25),false));
      }
      const fops = keys.filter(key => key.startsWith('name:'));
      if (fops.length) Object.assign(groups,await collectGroup(payer,fops,true));
      // A successful HTTP response with an unexpectedly empty existing group is
      // not evidence that previously published transactions disappeared.
      if (previous?.year === year && keys.some(key =>
        Array.isArray(previous.groups?.[key]) && previous.groups[key].length > 0
        && Array.isArray(groups[key]) && groups[key].length === 0)) {
        throw new Error('007 returned an empty previously populated group; retained prior snapshot');
      }
      const snapshot = {year,updatedAt:new Date().toISOString(),groups};
      // Replace only after all requests and pagination for this payer succeed.
      await fs.writeFile(path.join(outputDir,payer + '.json'),JSON.stringify(snapshot) + '\n');
      completed++;
      return 'updated';
    } catch (error) {
      console.warn(payer + ': ' + error.message);
      if (isTransient(error)) { transient++; return 'transient'; }
      errors++;
      return 'error';
    }
  }));
  // Three independent payers exhausted their retries. Avoid hammering the source
  // for the remaining batch during a systemic outage; keep the same hourly schedule.
  if (outcomes.length === 3 && outcomes.every(x => x === 'transient')) {
    paused = true;
    break;
  }
}
await reportRun({completed,attempted,transient,errors,queued:queue.length-completed,paused});
// A handled upstream outage is a warning, not a successful data refresh.
// Non-transient validation or code failures must remain visible as failed builds.
if (errors && !completed) process.exitCode = 1;

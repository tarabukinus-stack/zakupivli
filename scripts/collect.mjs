import fs from 'node:fs/promises';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import '../risk-evidence.js';
const riskEvidence=globalThis.ProcurementRisk;

const API = 'https://public-api.prozorro.gov.ua/api/2.5';
const FILE = path.resolve('data/tenders.json');
const FIRST_DAY = '2026-01-01';
const MIN_PUBLISHED = Date.parse(FIRST_DAY + 'T00:00:00+02:00');
const MONTHS_DIR = path.resolve('data/months');
const MONTH_FORMAT = new Intl.DateTimeFormat('en', {year: 'numeric', month: '2-digit', timeZone: 'Europe/Kyiv'});

function monthKey(date) {
  const parts = MONTH_FORMAT.formatToParts(new Date(date));
  return ['year', 'month'].map(type => parts.find(part => part.type === type).value).join('-');
}
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function getJson(url) {
  const attempts = 5;
  for (let n = 0; n < attempts; n++) {
    try {
      const res = await fetch(url, {
        signal: AbortSignal.timeout(25_000),
        headers: { accept: 'application/json', 'user-agent': 'ZaporizhzhiaProcurementMonitor/1.0' }
      });
      if (res.ok) return await res.json();
      throw Object.assign(new Error(`HTTP ${res.status} ${url}`), { status: res.status });
    } catch (error) {
      if (n === attempts - 1 || (error.status && error.status < 500 && error.status !== 429)) throw error;
    }
    await sleep(800 * (n + 1));
  }
}

function classifications(t) {
  const entries = new Map();
  const walk = value => {
    if (!value || typeof value !== 'object') return;
    for (const code of [value.classification, ...(value.additionalClassifications || [])]) {
      if (code && /^\d{8}-\d$/.test(code.id || '')) entries.set(code.id, code.description || '');
    }
    for (const child of value.items || []) walk(child);
    for (const lot of value.lots || []) walk(lot);
  };
  walk(t);
  return [...entries].map(([code, name]) => ({code, name}));
}

function subjectItems(tender) {
  const positions = new Map();
  const items = [...(tender.items || []), ...(tender.lots || []).flatMap(lot => lot.items || [])];
  for (const item of items) {
    const name = (item.description || item.description_uk || item.description_en || '')
      .replace(/\s+/g, ' ').trim();
    if (!name) continue;
    const code = item.classification?.id || '';
    positions.set(JSON.stringify([name, code]), {name, code});
  }
  return [...positions.values()];
}

function amountOf(t) {
  const direct = Number(t.value?.amount);
  if (Number.isFinite(direct) && direct > 0) return direct;
  const lots = (t.lots || []).map(l => Number(l.value?.amount)).filter(Number.isFinite);
  return lots.reduce((sum, n) => sum + n, 0);
}

function isZaporizhzhia(buyer = {}) {
  const address = buyer.address || {};
  const regionText = [address.region, address.locality, address.streetAddress, buyer.name].filter(Boolean).join(' ');
  const region = `${regionText} ${address.region_en || ''}`.toLocaleLowerCase('uk');
  return /(запоріз|запорож|zaporizh|ua23)/i.test(region);
}

function edrpou(organization) {
  const { scheme, id } = organization.identifier || {};
  return scheme === 'UA-EDR' && /^\d{8}$/.test(String(id)) ? String(id) : '';
}

function normalize(t, previous) {
  const buyer = t.procuringEntity || {};
  if (!isZaporizhzhia(buyer)) return null;

  const title = t.title || t.title_en || 'Без назви';
  const types = classifications(t);
  const codes = types.map(item => item.code);
  const cpv = codes[0] || '';
  const amount = amountOf(t);
  const contracts = (t.contracts || []).filter(contract =>
    ['active', 'terminated'].includes(contract.status)
    || (contract.dateSigned && !['pending', 'cancelled', 'unsuccessful'].includes(contract.status)));
  const contractValues = [];
  for (const contract of contracts) {
    const value = contract.value;
    if (value?.amount != null && Number.isFinite(Number(value.amount))) {
      contractValues.push({amount: Number(value.amount), currency: value.currency || t.value?.currency || 'UAH'});
    }
  }
  const awards = (t.awards || []).filter(a => a.status === 'active');
  const winners = new Map();
  for (const organization of [...contracts, ...awards].flatMap(item => item.suppliers || [])) {
    if (!organization.name) continue;
    const code = edrpou(organization);
    const key = code || organization.name.toLocaleLowerCase('uk');
    if (!winners.has(key)) winners.set(key, {name: organization.name, edrpou: code});
  }
  const winnerDetails = [...winners.values()].filter(winner =>
    winner.edrpou || ![...winners.values()].some(other => other.edrpou && other.name === winner.name));
  const suppliers = winnerDetails.map(winner => winner.name);
  const id = t.tenderID || t.id || '';
  const published = t.dateCreated || t.tenderPeriod?.startDate || id.match(/^UA-(\d{4}-\d{2}-\d{2})-/)?.[1];
  if (!published || Date.parse(published) < MIN_PUBLISHED) return null;

  return {
    id: t.id,
    tenderID: id,
    title,
    types,
    subjects: subjectItems(t),
    contractValues,
    signedContractCount: contracts.length,
    riskEvidence: riskEvidence.extract(t, previous?.riskEvidence),
    amount,
    currency: t.value?.currency || t.lots?.[0]?.value?.currency || 'UAH',
    buyer: buyer.name || 'Не вказано',
    buyerEdrpou: edrpou(buyer),
    winnerDetails,
    winner: suppliers.join(', '),
    suppliers,
    status: t.status || 'unknown',
    categories: [...new Set(codes.filter(code => /^\d{8}-\d$/.test(code)).map(code => code.slice(0, 2)))],
    cpv,
    createdAt: published,
    periodStart: t.tenderPeriod?.startDate || null,
    periodEnd: t.tenderPeriod?.endDate || null,
    modifiedAt: t.dateModified || null,
    url: `https://prozorro.gov.ua/uk/tender/${encodeURIComponent(id)}`
  };
}

async function detail(id) {
  const body = await getJson(`${API}/tenders/${encodeURIComponent(id)}`);
  const tender = body.data;
  if (!tender || !isZaporizhzhia(tender.procuringEntity)) return tender;

  const contracts = tender.contracts || [];
  let checkedRiskDetails=0;
  for (const contract of contracts) {
    if (!contract.id || !['active', 'terminated'].includes(contract.status)) continue;
    const needValue=contract.value?.amount==null;
    const needEvidence=!Array.isArray(contract.changes)&&checkedRiskDetails<4;
    if (!needValue&&!needEvidence) continue;
    if(needEvidence)checkedRiskDetails++;
    try {
      const response = await getJson(`${API}/contracts/${encodeURIComponent(contract.id)}`);
      const confirmed=response.data;
      if(confirmed?.id!==contract.id)continue;
      if (confirmed.value) contract.value = confirmed.value;
      if(Array.isArray(confirmed.changes))contract.changes=confirmed.changes;
      if(confirmed.contractID)contract.contractID=confirmed.contractID;
      if(confirmed.dateSigned)contract.dateSigned=confirmed.dateSigned;
      if(Array.isArray(confirmed.suppliers)&&confirmed.suppliers.length)contract.suppliers=confirmed.suppliers;
    } catch (error) {
      if (needValue&&error.status !== 404 && error.status !== 403) throw error;
      console.warn('Додаткові докази договору недоступні: '+contract.id);
    }
  }
  return tender;
}

const existing = JSON.parse(await fs.readFile(FILE, 'utf8'));
const archive = process.env.SYNC_MODE !== 'recent';
const forceArchive = process.env.GITHUB_EVENT_NAME === 'workflow_dispatch';
if (archive && existing.archiveComplete && !forceArchive) {
  console.log('Архів від 01.01.2026 вже зібрано.');
  process.exit(0);
}

const scanStarted = new Date().toISOString();
const archiveCursor = existing.archiveCursor;
const from = process.env.START_DATE || FIRST_DAY;
const fromDate = Date.parse(from + 'T00:00:00+02:00');
if (!Number.isFinite(fromDate)) throw new Error('Некоректна дата START_DATE: ' + from);
const lastComplete = Date.parse(existing.lastCompleteAt || '');
const cutoff = archive ? Math.max(MIN_PUBLISHED, fromDate)
  : Math.max(MIN_PUBLISHED, (Number.isFinite(lastComplete) ? lastComplete : Date.now() - 259_200_000) - 86_400_000);
const deadline = Date.now() + 3.25 * 60 * 60 * 1000;
const rows = new Map();
const dirtyMonths = new Set();
const months = new Set(existing.months || []);
for (const month of months) {
  const data = JSON.parse(await fs.readFile(path.join(MONTHS_DIR, month + '.json'), 'utf8'));
  for (const row of data.records) rows.set(row.id, row);
}
for (const row of existing.records || []) {
  if (!Number.isFinite(Date.parse(row.createdAt))) continue;
  rows.set(row.id, row);
  dirtyMonths.add(monthKey(row.createdAt));
}

function git(...args) {
  execFileSync('git', args, { stdio: 'inherit' });
}

let nextCursor = archive && existing.archiveCutoff === cutoff ? archiveCursor : null;
async function save(complete) {
  await fs.mkdir(MONTHS_DIR, {recursive: true});
  const monthRows = new Map([...dirtyMonths].map(month => [month, []]));
  for (const row of rows.values()) {
    const month = monthKey(row.createdAt);
    monthRows.get(month)?.push(row);
  }
  for (const [month, records] of monthRows) {
    records.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    await fs.writeFile(path.join(MONTHS_DIR, month + '.json'), JSON.stringify({records}) + '\n');
    months.add(month);
  }
  const archiveComplete = archive ? (complete && cutoff === MIN_PUBLISHED) : Boolean(existing.archiveComplete);
  const snapshot = {
    generatedAt: new Date().toISOString(),
    lastCompleteAt: complete && !archive ? scanStarted : existing.lastCompleteAt || null,
    archiveCutoff: archive ? cutoff : existing.archiveCutoff || null,
    archiveCursor: archive ? (complete ? null : nextCursor) : archiveCursor || null,
    archiveComplete,
    collecting: !archiveComplete || !complete,
    source: 'Prozorro public API',
    months: [...months].sort()
  };
  await fs.writeFile(FILE, JSON.stringify(snapshot, null, 2) + '\n');
  if (process.env.PUBLISH_PROGRESS === '1') {
    git('add', 'data/tenders.json', 'data/months');
    git('commit', '-m', complete ? 'Complete procurement refresh' : 'Publish collected procurements');
    git('pull', '--rebase', 'origin', 'main');
    git('push', 'origin', 'HEAD:main');
  }
  dirtyMonths.clear();
  console.log(`Записів: ${rows.size}; архів зібрано: ${archiveComplete}`);
}

// Backfill existing cards even when the tender feed reports no modification.
if (!archive) {
  const requested=Number(process.env.RISK_BACKFILL_LIMIT||1500);
  const limit=Number.isFinite(requested)?Math.max(0,Math.min(3000,Math.floor(requested))):1500;
  const pending=[...rows.values()].filter(row=>row.riskEvidence?.version!==2&&/^[a-f0-9]{32}$/i.test(row.id||''))
    .sort((a,b)=>Number(b.amount>=1000000)-Number(a.amount>=1000000)||Date.parse(b.createdAt)-Date.parse(a.createdAt));
  const selected=pending.slice(0,limit);
  const riskDeadline=Date.now()+12*60*1000;
  let enriched=0, failed=0;
  for(let i=0;i<selected.length&&Date.now()<riskDeadline;i+=8){
    const batch=selected.slice(i,i+8);
    const results=await Promise.allSettled(batch.map(row=>detail(row.id)));
    for(let n=0;n<batch.length;n++){
      const row=batch[n],result=results[n];
      if(result.status!=='fulfilled'||result.value?.id!==row.id||result.value?.tenderID!==row.tenderID||!isZaporizhzhia(result.value.procuringEntity)){failed++;continue;}
      const evidence=riskEvidence.extract(result.value,row.riskEvidence);
      rows.set(row.id,{...row,riskEvidence:evidence});
      dirtyMonths.add(monthKey(row.createdAt));enriched++;
    }
    await sleep(150);
  }
  console.log(`Risk evidence backfill: ${enriched} successful, ${failed} unavailable, ${pending.length-enriched} pending of ${pending.length}`);
  if(enriched)await save(false);
}

const feedUrl = new URL(`${API}/tenders`);
feedUrl.search = new URLSearchParams({
  limit: '1000',
  descending: '1',
  opt_fields: 'public_modified,procuringEntity,tenderID'
});
if (nextCursor) feedUrl.searchParams.set('offset', nextCursor);
const cursors = new Set(nextCursor ? [nextCursor] : []);
const seen = new Set();
let pages = 0;
let changed = false;
let failures = 0;
let lastSaved = 0;

console.log(`Початок перегляду змін: ${new Date(cutoff).toISOString()}`);
for (;;) {
  const page = await getJson(feedUrl.href);
  if (!Array.isArray(page.data)) throw new Error('Некоректна відповідь Prozorro feed');
  if (page.data.length === 0) break;
  pages++;
  let stop = false;
  const batch = [];
  let pageFailures = 0;
  for (const item of page.data) {
    const modified = Number(item.public_modified) * 1000 || Date.parse(item.dateModified || '');
    if (modified && modified < cutoff) { stop = true; break; }
    if (!item.id || seen.has(item.id)) continue;
    const buyer = item.procuringEntity;
    const tenderDay = item.tenderID?.match(/^UA-(\d{4}-\d{2}-\d{2})-/)?.[1];
    if (!rows.has(item.id) && tenderDay && tenderDay < FIRST_DAY) continue;
    if (!rows.has(item.id) && (buyer?.address?.region || buyer?.address?.region_en) && !isZaporizhzhia(buyer)) continue;
    if (modified && rows.get(item.id)?.feedModified === modified) continue;
    seen.add(item.id);
    batch.push({id: item.id, modified});
  }
  for (let offset = 0; offset < batch.length; offset += 16) {
    const candidates = batch.slice(offset, offset + 16);
    const results = await Promise.allSettled(candidates.map(item => detail(item.id)));
    for (let i = 0; i < results.length; i++) {
      const result = results[i];
      const {id, modified} = candidates[i];
      if (result.status === 'rejected') {
        if (result.reason?.status !== 404) { failures++; pageFailures++; }
        console.warn(`Не вдалося отримати ${id}: ${result.reason?.message}`);
        continue;
      }
      if (!result.value) { failures++; pageFailures++; continue; }
      const previous = rows.get(id);
      const row = normalize(result.value, previous);
      if (previous) dirtyMonths.add(monthKey(previous.createdAt));
      if (row) {
        if (modified) row.feedModified = modified;
        rows.set(id, row);
        dirtyMonths.add(monthKey(row.createdAt));
        changed = true;
      } else if (rows.delete(id)) changed = true;
    }
    await sleep(180);
  }
  if (!pageFailures && !failures && !stop) {
    const cursor = page.next_page?.offset;
    if (!cursor || cursors.has(cursor)) throw new Error('Prozorro feed не повернув новий курсор');
    nextCursor = cursor;
  }
  if ((changed || dirtyMonths.size || archive) && (lastSaved === 0 || Date.now() - lastSaved >= 300_000)) {
    await save(false);
    changed = false;
    lastSaved = Date.now();
  }
  if (pages % 10 === 0) console.log(`Сторінок: ${pages}; перевірено карток: ${seen.size}; у таблиці: ${rows.size}`);
  if (stop) break;
  if (archive && Date.now() >= deadline) {
    if (failures) break;
    await save(false);
    console.log('Архів продовжиться з цього місця на наступному запуску.');
    process.exit(0);
  }
  const cursor = page.next_page?.offset;
  if (!cursor || cursors.has(cursor)) throw new Error('Prozorro feed не повернув новий курсор');
  cursors.add(cursor);
  feedUrl.searchParams.set('offset', cursor);
  await sleep(70);
}

if (failures) {
  if (changed || dirtyMonths.size) await save(false);
  throw new Error(`Не вдалося отримати карток: ${failures}. Наступний запуск повторить цей період.`);
}
await save(true);

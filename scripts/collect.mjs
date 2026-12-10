import fs from 'node:fs/promises';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const API = 'https://public-api.prozorro.gov.ua/api/2.5';
const FILE = path.resolve('data/tenders.json');
const MIN_PUBLISHED = Date.parse('2026-12-01T00:00:00+02:00');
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

function cpvCodes(t) {
  const codes = [];
  const walk = value => {
    if (!value || typeof value !== 'object') return;
    if (value.classification?.id) codes.push(String(value.classification.id));
    if (value.additionalClassifications) for (const item of value.additionalClassifications) if (item.id) codes.push(String(item.id));
    for (const child of value.items || []) walk(child);
    for (const lot of value.lots || []) walk(lot);
  };
  walk(t);
  return codes;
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

function normalize(t) {
  const buyer = t.procuringEntity || {};
  if (!isZaporizhzhia(buyer)) return null;

  const title = t.title || t.title_en || 'Без назви';
  const description = (t.description || t.description_en || '').replace(/\s+/g, ' ').trim();
  const codes = [...new Set(cpvCodes(t))];
  const cpv = codes[0] || '';
  const amount = amountOf(t);
  const contracts = (t.contracts || []).filter(c => ['active', 'terminated'].includes(c.status));
  const awards = (t.awards || []).filter(a => a.status === 'active');
  const suppliers = [...new Set([...contracts, ...awards].flatMap(x =>
    (x.suppliers || []).map(supplier => supplier.name).filter(Boolean)
  ))];
  const id = t.tenderID || t.id || '';
  const published = t.dateCreated || t.tenderPeriod?.startDate || id.match(/^UA-(\d{4}-\d{2}-\d{2})-/)?.[1];
  if (!published || Date.parse(published) < MIN_PUBLISHED) return null;

  return {
    id: t.id,
    tenderID: id,
    title,
    description,
    amount,
    currency: t.value?.currency || t.lots?.[0]?.value?.currency || 'UAH',
    buyer: buyer.name || 'Не вказано',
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
  return body.data;
}

const existing = JSON.parse(await fs.readFile(FILE, 'utf8'));
const rows = new Map((existing.records || []).map(row => [row.id, row]));
const scanStarted = new Date().toISOString();
const from = process.env.START_DATE || '2026-12-01';
const fromDate = Date.parse(`${from}T00:00:00+02:00`);
if (!Number.isFinite(fromDate)) throw new Error(`Некоректна дата START_DATE: ${from}`);
const lastComplete = Date.parse(existing.lastCompleteAt || '');
const cutoff = process.env.GITHUB_EVENT_NAME === 'schedule' && Number.isFinite(lastComplete)
  ? Math.max(MIN_PUBLISHED, lastComplete - 86_400_000)
  : Math.max(MIN_PUBLISHED, fromDate);

function git(...args) {
  execFileSync('git', args, { stdio: 'inherit' });
}

async function save(complete) {
  const records = [...rows.values()].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  const snapshot = {
    generatedAt: new Date().toISOString(),
    lastCompleteAt: complete ? scanStarted : existing.lastCompleteAt || null,
    collecting: !complete,
    source: 'Prozorro public API',
    records
  };
  await fs.writeFile(FILE, JSON.stringify(snapshot, null, 2) + '\n');
  if (process.env.PUBLISH_PROGRESS === '1') {
    git('add', 'data/tenders.json');
    git('commit', '-m', complete ? 'Complete procurement refresh' : 'Publish collected procurements');
    git('pull', '--rebase', 'origin', 'main');
    git('push', 'origin', 'HEAD:main');
  }
  console.log(`Збережено записів: ${records.length}; збір завершено: ${complete}`);
}

const feedUrl = new URL(`${API}/tenders`);
feedUrl.search = new URLSearchParams({
  limit: '1000',
  descending: '1',
  opt_fields: 'public_modified,procuringEntity,tenderID'
});
const cursors = new Set();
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
  for (const item of page.data) {
    const modified = Number(item.public_modified) * 1000 || Date.parse(item.dateModified || '');
    if (modified && modified < cutoff) { stop = true; break; }
    if (!item.id || seen.has(item.id)) continue;
    const buyer = item.procuringEntity;
    const tenderDay = item.tenderID?.match(/^UA-(\d{4}-\d{2}-\d{2})-/)?.[1];
    if (!rows.has(item.id) && tenderDay && tenderDay < '2026-12-01') continue;
    if (!rows.has(item.id) && (buyer?.address?.region || buyer?.address?.region_en) && !isZaporizhzhia(buyer)) continue;
    seen.add(item.id);
    batch.push(item.id);
  }
  for (let offset = 0; offset < batch.length; offset += 16) {
    const ids = batch.slice(offset, offset + 16);
    const results = await Promise.allSettled(ids.map(detail));
    for (let i = 0; i < results.length; i++) {
      const result = results[i];
      if (result.status === 'rejected') {
        if (result.reason?.status !== 404) failures++;
        console.warn(`Не вдалося отримати ${ids[i]}: ${result.reason?.message}`);
        continue;
      }
      if (!result.value) { failures++; continue; }
      const row = normalize(result.value);
      if (row) { rows.set(ids[i], row); changed = true; }
      else if (rows.delete(ids[i])) changed = true;
    }
    await sleep(180);
  }
  if (changed && (lastSaved === 0 || Date.now() - lastSaved >= 300_000)) {
    await save(false);
    changed = false;
    lastSaved = Date.now();
  }
  if (pages % 10 === 0) console.log(`Сторінок: ${pages}; перевірено карток: ${seen.size}; у таблиці: ${rows.size}`);
  if (stop) break;
  const cursor = page.next_page?.offset;
  if (!cursor || cursors.has(cursor)) throw new Error('Prozorro feed не повернув новий курсор');
  cursors.add(cursor);
  feedUrl.searchParams.set('offset', cursor);
  await sleep(70);
}

if (failures) {
  if (changed) await save(false);
  throw new Error(`Не вдалося отримати карток: ${failures}. Наступний запуск повторить цей період.`);
}
await save(true);

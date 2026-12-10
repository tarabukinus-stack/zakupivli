import fs from 'node:fs/promises';
import path from 'node:path';

const API = 'https://public-api.prozorro.gov.ua/api/2.5';
const FILE = path.resolve('data/tenders.json');
const MIN_AMOUNT = 1_000_000;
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
  const codes = cpvCodes(t);
  const allText = `${title} ${description} ${codes.join(' ')}`.toLocaleLowerCase('uk');
  const construction = codes.some(c => c.startsWith('45')) || /будівництв|капітальн.{0,10}ремонт|реконструкц|поточн.{0,10}ремонт|construction/i.test(allText);
  const equipment = codes.some(c => /^(30|31|32|33|34|38|42|43|48)/.test(c)) || /обладнан|устаткуван|технік|машин|генератор|насос|трансформатор|комп'ютер|комп’ютер|медичн.{0,12}(апарат|обладнан)|equipment/i.test(allText);
  if (!construction && !equipment) return null;

  const amount = amountOf(t);
  if (amount < MIN_AMOUNT) return null;
  const award = (t.awards || []).find(a => ['active', 'contracting'].includes(a.status) && a.suppliers?.length)
    || (t.awards || []).find(a => a.suppliers?.length);
  const contractSupplier = (t.contracts || []).find(c => c.status === 'active' && c.suppliers?.length)?.suppliers;
  const winner = (award?.suppliers || contractSupplier || []).map(s => s.name).filter(Boolean).join(', ');
  const id = t.tenderID || t.id || '';
  const cpv = codes.find(c => c.startsWith('45')) || codes[0] || '';

  return {
    id: t.id,
    tenderID: id,
    title,
    description,
    amount,
    currency: t.value?.currency || t.lots?.[0]?.value?.currency || 'UAH',
    buyer: buyer.name || 'Не вказано',
    winner: winner || '',
    status: t.status || 'unknown',
    category: construction ? 'construction' : 'equipment',
    cpv,
    createdAt: t.dateCreated || null,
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
const event = process.env.GITHUB_EVENT_NAME || '';
const now = Date.now();
const daysBack = event === 'schedule' ? 3 : 0;
const from = process.env.START_DATE || '2026-12-01';
const cutoff = daysBack ? now - daysBack * 86400_000 : Date.parse(`${from}T00:00:00Z`);
if (!Number.isFinite(cutoff)) throw new Error(`Некоректна дата START_DATE: ${from}`);

console.log(`Читаю Prozorro feed з ${new Date(cutoff).toISOString()}; режим: ${daysBack ? 'щоденне оновлення' : 'початкове завантаження'}`);
const feedUrl = new URL(`${API}/tenders`);
feedUrl.search = new URLSearchParams({
  limit: '500',
  descending: '1',
  opt_fields: 'public_modified,procuringEntity'
});
let pageUrl = feedUrl.href;
const cursors = new Set();
const existingIds = new Set((existing.records || []).map(row => row.id));
const candidates = new Set();
let pages = 0;
let stop = false;
while (pageUrl && !stop) {
  const page = await getJson(pageUrl);
  if (!Array.isArray(page.data)) throw new Error('Некоректна відповідь Prozorro feed');
  if (page.data.length === 0) break;
  pages++;
  for (const item of page.data) {
    const modified = Number(item.public_modified) * 1000 || Date.parse(item.dateModified || '');
    if (modified && modified < cutoff) { stop = true; break; }
    const buyer = item.procuringEntity;
    const hasRegion = Boolean(buyer?.address?.region || buyer?.address?.region_en);
    if (item.id && (!hasRegion || existingIds.has(item.id) || isZaporizhzhia(buyer))) {
      candidates.add(item.id);
    }
  }
  if (stop) break;
  const offset = page.next_page?.offset;
  if (!offset || cursors.has(offset)) throw new Error('Prozorro feed не повернув новий курсор');
  cursors.add(offset);
  feedUrl.searchParams.set('offset', offset);
  pageUrl = feedUrl.href;
  if (pages % 10 === 0) console.log(`Сторінок feed: ${pages}; тендерів до перевірки: ${candidates.size}`);
  await sleep(70);
}

const ids = [...candidates];
console.log(`Знайдено ${ids.length} змінених записів; завантажую деталі.`);
const fresh = new Map();
let completed = 0;
for (let i = 0; i < ids.length; i += 8) {
  const batch = ids.slice(i, i + 8);
  const results = await Promise.allSettled(batch.map(detail));
  for (let j = 0; j < results.length; j++) {
    const result = results[j];
    if (result.status === 'fulfilled') {
      const row = normalize(result.value);
      if (row) fresh.set(row.id, row);
    } else console.warn(`Не вдалося отримати ${batch[j]}: ${result.reason?.message || result.reason}`);
  }
  completed += batch.length;
  if (completed % 200 < 8 || completed === ids.length) console.log(`Деталі: ${Math.min(completed, ids.length)}/${ids.length}`);
  await sleep(120);
}

const merged = new Map((existing.records || []).map(row => [row.id, row]));
for (const [id, row] of fresh) merged.set(id, row);
const records = [...merged.values()].sort((a, b) => Date.parse(b.createdAt || b.periodStart || 0) - Date.parse(a.createdAt || a.periodStart || 0));
await fs.mkdir(path.dirname(FILE), { recursive: true });
await fs.writeFile(FILE, JSON.stringify({ generatedAt: new Date().toISOString(), source: 'Prozorro public API', records }, null, 2) + '\n');
console.log(`Збережено ${records.length} закупівель; нових або оновлених відповідних записів: ${fresh.size}.`);

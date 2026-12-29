'use strict';

const byId = id => document.getElementById(id);
const numericCode = value => /^\d{8}$/.test(String(value || '')) && !/^(\d)\1{7}$/.test(String(value));
const normalize = value => String(value ?? '').trim().replace(/\s+/g, ' ').toLocaleLowerCase('uk');
const currency = new Intl.NumberFormat('uk-UA', {style:'currency', currency:'UAH'});
const percent = new Intl.NumberFormat('uk-UA', {style:'percent', maximumFractionDigits:1});
const day = new Intl.DateTimeFormat('uk-UA', {timeZone:'Europe/Kyiv', dateStyle:'short'});
const monthTitle = new Intl.DateTimeFormat('uk-UA', {timeZone:'Europe/Kyiv', month:'long', year:'numeric'});
const kyivMonth = new Intl.DateTimeFormat('uk-UA', {timeZone:'Europe/Kyiv', year:'numeric', month:'2-digit'});
const state = {catalog:null, companies:new Map(), selected:'', rows:[], visible:25, request:0, verified:new Map(), open:new Set(), checking:false};
const dataRoot = 'https://raw.githubusercontent.com/tarabukinus-stack/zakupivli/main/data/';

async function fetchData(file) {
  let response;
  try {
    response = await fetch(dataRoot + file + '?v=' + Math.floor(Date.now()/60000), {
      cache:'no-store', signal:AbortSignal.timeout(12000)
    });
    if (response.ok) return await response.json();
  } catch (error) {
    console.warn('Не вдалося завантажити останні дані', error);
  }
  response = await fetch('../data/' + file, {cache:'no-store'});
  if (!response.ok) throw new Error('HTTP ' + response.status);
  return response.json();
}

function monthOf(value) {
  if (!Number.isFinite(Date.parse(value))) return '';
  const values = Object.fromEntries(kyivMonth.formatToParts(new Date(value)).map(p => [p.type, p.value]));
  return values.year + '-' + values.month;
}

function attributableAmount(row) {
  const distinct = new Set(row.winnerDetails.map(w => numericCode(w.edrpou) ? w.edrpou : normalize(w.name)));
  const values = row.contractValues || [];
  if (distinct.size !== 1 || !values.length || values.length !== row.signedContractCount
      || values.some(v => v.currency !== 'UAH' || !Number.isFinite(v.amount) || v.amount < 0)) return null;
  return values.reduce((sum, v) => sum + v.amount, 0);
}

function buildCompanies(records) {
  const companies = new Map();
  const seen = new Set();
  for (const row of records) {
    if (!/^UA-\d{4}-\d{2}-\d{2}-\d+-[a-z]+$/i.test(row.tenderID || '') || seen.has(row.tenderID)
        || !Array.isArray(row.winnerDetails) || ['cancelled', 'unsuccessful'].includes(row.status)) continue;
    seen.add(row.tenderID);
    const amount = attributableAmount(row);
    const winners = new Map(row.winnerDetails.filter(w => numericCode(w.edrpou)).map(w => [w.edrpou, w.name]));
    for (const [code, name] of winners) {
      if (!companies.has(code)) companies.set(code, {code, name, rows:[]});
      companies.get(code).rows.push({row, amount});
    }
  }
  return companies;
}

function summarize(entries) {
  const buyers = new Map();
  let total = 0;
  let countedAmounts = 0;
  let knownBuyers = 0;
  let amountWithKnownBuyer = 0;
  const months=new Map();
  for (const {row, amount} of entries) {
    if (amount !== null) {total += amount; countedAmounts++;}
    const m=monthOf(row.createdAt)||'Без дати';if(!months.has(m))months.set(m,{count:0,amount:0,counted:0});const month=months.get(m);month.count++;if(amount!==null){month.amount+=amount;month.counted++;}
    const key = numericCode(row.buyerEdrpou) ? row.buyerEdrpou : normalize(row.buyer);
    if (!key || ['не вказано','невідомо'].includes(key)) continue;
    knownBuyers++;
    if (!buyers.has(key)) buyers.set(key, {name:row.buyer || row.buyerEdrpou,code:numericCode(row.buyerEdrpou)?row.buyerEdrpou:'', count:0, amount:0,counted:0});
    const buyer = buyers.get(key);
    buyer.count++;
    if (amount !== null) {buyer.amount += amount;buyer.counted++; amountWithKnownBuyer += amount;}
  }
  const groups = [...buyers.values()];
  const leader = groups.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'uk'))[0];
  return {total, countedAmounts, knownBuyers, leader, amountWithKnownBuyer, months, groups,
    share:leader ? leader.count / knownBuyers : 0};
}

function matchingCompanies() {
  const query = normalize(byId('search').value);
  return [...state.companies.values()]
    .filter(c => !c.fop && (!query || c.code.includes(query) || normalize(c.name).includes(query)))
    .sort((a,b) => b.rows.length - a.rows.length || a.name.localeCompare(b.name, 'uk'));
}

function showMatches() {
  const target = byId('matches');
  const options = matchingCompanies();
  if (!options.length) {
    target.textContent = 'За цим запитом підприємств не знайдено.';
    return;
  }
  target.replaceChildren(...options.slice(0, 8).map(company => {
    const link = document.createElement('a');
    const params = new URLSearchParams({edrpou:company.code, period:byId('period').value});
    link.href = '?' + params.toString();
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.setAttribute('aria-label', 'Профіль: ' + company.name + ', ЄДРПОУ ' + company.code);
    const label = document.createElement('span');
    label.textContent = company.name;
    const meta = document.createElement('small');
    meta.textContent = 'ЄДРПОУ ' + company.code + ' · закупівель: ' + company.rows.length;
    label.append(meta);
    const action = document.createElement('span');
    action.className = 'profile-action';
    action.textContent = 'Профіль';
    link.append(label, action);
    return link;
  }));
}

function metric(value, label) {
  const box = document.createElement('div');
  box.className = 'metric';
  const strong = document.createElement('strong');
  strong.textContent = value;
  const caption = document.createElement('span');
  caption.textContent = label;
  box.append(strong, caption);
  return box;
}

function selectedPayment(row){
  const code=state.companies.get(state.selected)?.code;
  if(!numericCode(code))return null;
  const live=state.verified.get(row.id)?.result;
  return live?.payments?.find(p=>p.supplier===code)||null;
}
function entryChecks(row){
 const live=state.verified.get(row.id)?.result;
 // Price imports belong to a separate authenticated browser workspace; never read another owner's storage.
 return window.ProcurementRisk.evaluate(row,[],live?{...live,payments:(live.payments||[]).filter(p=>p.supplier===state.companies.get(state.selected)?.code)}:null);
}
function paymentSummary(entries){
 let paid=0,signed=0,count=0,hasDifference=true;
 const ids=new Set(),contracts=new Set();
 for(const {row} of entries){
  const p=selectedPayment(row);if(!p?.contracts?.length)continue;
  for(const c of p.contracts){
   if(contracts.has(c.id)||c.ids.some(x=>ids.has(x)))continue;
   contracts.add(c.id);c.ids.forEach(x=>ids.add(x));paid+=c.paid;signed+=c.contract;count++;
   if(!p.balanceReliable)hasDifference=false;
  }
 }
 return {paid,signed,count,difference:hasDifference&&count?signed-paid:null};
}
function simpleRow(values){
 const tr=document.createElement('tr');for(const value of values)tr.insertCell().textContent=value;return tr;
}
function showBreakdown(summary){
 byId('months').replaceChildren(...[...summary.months].sort(([a],[b])=>a.localeCompare(b)).map(([m,x])=>simpleRow([
  /^\d{4}-\d{2}$/.test(m)?monthTitle.format(new Date(m+'-15T12:00:00Z')):m,String(x.count),
  x.counted?currency.format(x.amount)+' · закупівель: '+x.counted:'—'])));
 const byCount=byId('buyerSort').value==='count';const groups=[...summary.groups].sort((a,b)=>(byCount?b.count-a.count||b.amount-a.amount:b.amount-a.amount||b.count-a.count)||a.name.localeCompare(b.name,'uk')).slice(0,10);
 byId('buyerRows').replaceChildren(...groups.map(x=>{
  const tr=simpleRow([x.name,String(x.count),summary.knownBuyers?percent.format(x.count/summary.knownBuyers):'—',
   x.counted?currency.format(x.amount):'—',x.counted&&summary.amountWithKnownBuyer>0?percent.format(x.amount/summary.amountWithKnownBuyer):'—']);
  if(x.code){const a=document.createElement('button');a.type='button';a.className='company-code';a.dataset.companyCode=x.code;a.dataset.companyName=x.name;a.textContent='ЄДРПОУ '+x.code;tr.cells[0].append(document.createElement('br'),a)}
  return tr;
 }));
}
async function verifyEntry(row){
 try{const result=await window.ProcurementRisk.verify(row,window.procurementCompanyInfo);state.verified.set(row.id,{result});}
 catch{state.verified.set(row.id,{error:'Зовнішні джерела не відповіли; результат не підтверджено.'});}
}
function appendRiskAndPayment(cell,row){
 cell.className='risk-cell';
 const v=entryChecks(row),p=selectedPayment(row),details=document.createElement('details');details.open=state.open.has(row.id);
 details.addEventListener('toggle',()=>{if(details.open)state.open.add(row.id);else state.open.delete(row.id)});
 const sum=document.createElement('summary');sum.textContent=v.signals.length?'⚑ '+v.signals.length+' · '+v.signals.map(x=>x.name).join('; '):v.unknown?'Недостатньо даних':'Ознаки не підтверджено';if(v.signals.length)sum.className='warning';details.append(sum);
 for(const check of v.checks){
  const line=document.createElement('p');line.textContent=check.name+': '+check.reason;
  if(check.at)line.append(document.createElement('br'),document.createTextNode('Дані: '+String(check.at).slice(0,10)));
  if(check.source){const a=document.createElement('a');a.href=check.source;a.target='_blank';a.rel='noopener noreferrer';a.textContent='Джерело';line.append(document.createElement('br'),a)}
  details.append(line);
 }
 if(p?.contracts?.length)for(const item of p.contracts){
  const line=document.createElement('p');line.textContent=(item.officialId||item.id)+' · Поточна сума '+currency.format(item.contract)+
   ' · Прямі оплати '+currency.format(item.paid)+' · '+item.count+' трансакцій'+(p.balanceReliable?' · Різниця '+currency.format(item.difference)+' (не борг)':' · Різниця не підтверджена');
  details.append(line);
 }
 const cached=state.verified.get(row.id);
 if(cached?.error){const line=document.createElement('p');line.textContent=cached.error;details.append(line)}
 const b=document.createElement('button');b.type='button';b.className='more';b.textContent=cached?.result?'Звірити повторно':'Звірити дані';b.disabled=state.checking;
 b.onclick=async()=>{b.disabled=true;b.textContent='Перевіряємо…';state.open.add(row.id);await verifyEntry(row);showProfile(true)};
 details.append(b);cell.append(details);
}
let excelLibrary;
function loadExcel(){
 if(window.XLSX)return Promise.resolve(window.XLSX);
 if(!excelLibrary)excelLibrary=new Promise((resolve,reject)=>{
  const s=document.createElement('script');s.src='https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js';
  s.onload=()=>window.XLSX?resolve(window.XLSX):reject(Error('XLSX'));s.onerror=()=>{s.remove();reject(Error('XLSX'))};document.head.append(s);
 }).catch(error=>{excelLibrary=null;throw error});
 return excelLibrary;
}
async function exportRows(){
 const button=byId('exportProfile');button.disabled=true;
 try{
  const xlsx=await loadExcel(), data=[['UA','Дата','Замовник','Предмет','Сума договорів, грн','Індикатори (не доказ порушення)','Прямі оплати 007, грн','Різниця з поточною сумою (не борг), грн','Дата звірки']];
  for(const {row,amount} of state.rows){
   const checks=entryChecks(row),p=selectedPayment(row),pay=p?.contracts?.length?p.contracts.reduce((s,c)=>s+c.paid,0):null;
   const difference=p?.contracts?.length&&p.balanceReliable?p.contracts.reduce((s,c)=>s+c.difference,0):null;
   data.push([row.tenderID,row.createdAt,row.buyer,row.subjects?.map(s=>s.name).join('; ')||row.title||'',amount,checks.signals.map(x=>x.name).join('; ')|| (checks.unknown?'Недостатньо даних':'Ознаки не підтверджено'),pay,difference,p?.at||'']);
  }
  const sheet=xlsx.utils.aoa_to_sheet(data);sheet['!cols']=[25,25,40,55,20,50,22,25,25].map(wch=>({wch}));sheet['!autofilter']={ref:sheet['!ref']};
  const book=xlsx.utils.book_new();xlsx.utils.book_append_sheet(book,sheet,'Вибірка закупівель');xlsx.writeFile(book,'007-Аналіз-переможця.xlsx');
 }catch{byId('verifyNote').textContent='Не вдалося створити Excel. Спробуйте ще раз.'}
 finally{button.disabled=false}
}
async function verifyShown(){
 if(state.checking)return;
 const batch=state.rows.filter(({row})=>!state.verified.has(row.id)).slice(0,25);
 if(!batch.length){byId('verifyNote').textContent='У вибірці нових неперевірених закупівель немає. Окрему закупівлю можна звірити повторно.';return}
 state.checking=true;byId('verifyShown').disabled=true;
 for(let i=0;i<batch.length;i+=4){await Promise.all(batch.slice(i,i+4).map(({row})=>verifyEntry(row)));byId('verifyNote').textContent='Перевірено '+Math.min(batch.length,i+4)+' із '+batch.length+' закупівель.'}
 state.checking=false;byId('verifyShown').disabled=false;showProfile(true);
}
function showRows() {
  byId('rows').replaceChildren(...state.rows.slice(0, state.visible).map(({row, amount}) => {
    const line = document.createElement('tr');
    const link = document.createElement('a');
    link.textContent = row.tenderID;
    link.href = 'https://prozorro.gov.ua/uk/tender/' + encodeURIComponent(row.tenderID);
    link.target = '_blank';
    link.rel = 'noopener';
    const first = line.insertCell();
    first.append(link);
    if (Number.isFinite(Date.parse(row.createdAt))) {
      const date = document.createElement('small');
      date.textContent = day.format(new Date(row.createdAt));
      first.append(document.createElement('br'), date);
    }
    const buyer = line.insertCell();
    buyer.textContent = row.buyer || '—';
    if (numericCode(row.buyerEdrpou)) {
      const code = document.createElement('button');
      code.type = 'button';
      code.className = 'company-code';
      code.textContent = 'ЄДРПОУ ' + row.buyerEdrpou;
      code.dataset.companyCode = row.buyerEdrpou;
      code.dataset.companyName = row.buyer || '';
      code.dataset.tenderId = row.id || '';
      code.dataset.tenderNumber = row.tenderID || '';
      buyer.append(document.createElement('br'), code);
    }
    const region = document.createElement('small');
    region.className = 'buyer-details';
    region.textContent = 'Регіон: завантажуємо…';
    const director = document.createElement('small');
    director.className = 'buyer-details';
    director.textContent = 'Керівник: завантажуємо…';
    buyer.append(region, director);
    const companyInfo = window.procurementCompanyInfo;
    Promise.resolve(companyInfo?.buyerRegion(row)).then(value => {
      region.textContent = 'Регіон: ' + (value || 'відсутній у Prozorro');
    }, () => { region.textContent = 'Регіон: не вдалося завантажити'; });
    Promise.resolve(companyInfo?.directors(row.buyerEdrpou)).then(value => {
      director.textContent = 'Керівник: ' + (value?.join(' · ') || 'немає у доступному записі ЄДР');
    }, () => { director.textContent = 'Керівник: не вдалося завантажити'; });
    line.insertCell().textContent = row.subjects?.[0]?.name || row.title || '—';
    line.insertCell().textContent = amount === null ? '—' : currency.format(amount);
    appendRiskAndPayment(line.insertCell(),row);
    return line;
  }));
  byId('more').hidden = state.rows.length <= state.visible;
}

function showProfile(preserveVisible=false) {
  const company = state.companies.get(state.selected);
  byId('profile').hidden = !company;
  if (!company) return;
  const buyer=normalize(byId('profileBuyer').value),subject=normalize(byId('profileSubject').value);
  const entries=company.rows.filter(({row})=>(!buyer||normalize([row.buyer,row.buyerEdrpou].join(' ')).includes(buyer))&&(!subject||normalize([row.title,row.cpv,...(row.subjects||[]).flatMap(s=>[s.name,s.code])].join(' ')).includes(subject)));
  const p = summarize(entries),payments=paymentSummary(entries);
  byId('profileScope').textContent='У вибірці: '+entries.length+' із '+company.rows.length+' закупівель переможця.';
  byId('name').textContent = company.name;
  byId('code').textContent = company.fop ? ('ФОП · ІПН ' + (company.taxNumber || 'не підтверджено у відкритих даних')) : 'ЄДРПОУ ' + company.code;
  byId('metrics').replaceChildren(
    metric(entries.length, 'Закупівель із цим переможцем'),
    metric(p.leader ? percent.format(p.share) : '—', 'Частка найбільшого замовника'),
    metric(p.countedAmounts ? currency.format(p.total) : '—', 'Сума договорів · закупівель: ' + p.countedAmounts),
    metric(payments.count?currency.format(payments.signed):'—','Поточні суми договорів, звірених із прямими оплатами ('+payments.count+')'),
    metric(payments.count?currency.format(payments.paid):'—','Підтверджені прямі оплати 007 за 2026 р.'),
    metric(payments.difference===null?'—':currency.format(payments.difference),'Різниця лише за прямими оплатами, не борг')
  );
  if (company.fop && !company.verified) byId('signalText').textContent = 'Номер ФОП не підтверджено. Показано лише закупівлю, з якої відкрито профіль.';
  else if (p.knownBuyers < 3) byId('signalText').textContent = 'Замало даних для оцінки. Потрібні щонайменше три закупівлі з відомим замовником.';
  else if (p.share >= 0.7) byId('signalText').textContent = 'Концентрація від 70%: ' + p.leader.count + ' із ' + p.knownBuyers + ' закупівель припадають на одного замовника.';
  else byId('signalText').textContent = 'У цій вибірці частка найбільшого замовника нижча за 70%.';
  byId('bar').style.width = (100 * p.share) + '%';
  const amountShare = p.leader && p.amountWithKnownBuyer > 0
    ? ' Частка цього замовника в сумах, де замовник відомий: ' + percent.format(p.leader.amount / p.amountWithKnownBuyer) + '.'
    : '';
  byId('buyerShare').textContent = p.leader ? p.leader.name + ' · ' + p.leader.count + ' із ' + p.knownBuyers + ' закупівель.' + amountShare : 'Дані про замовників відсутні.';
  showBreakdown(p);
  state.rows = [...entries].sort((a,b) => String(b.row.createdAt).localeCompare(String(a.row.createdAt)));
  if(preserveVisible!==true)state.visible = 25;
  showRows();
}

async function loadPeriod() {
  const request = ++state.request;
  const period = byId('period').value;
  byId('search').disabled = true;
  byId('profile').hidden = true;
  byId('matches').replaceChildren();
  byId('coverage').textContent = 'Завантажуємо вибраний період…';
  try {
    const legacy = state.catalog.records || [];
    const months = state.catalog.months || [];
    const selectedMonths = period === 'all' ? months : months.filter(month => month === period);
    const records = period === 'all' ? [...legacy] : legacy.filter(row => monthOf(row.createdAt) === period);
    for (let i = 0; i < selectedMonths.length; i += 3) {
      const batch = await Promise.all(selectedMonths.slice(i, i+3).map(month => fetchData('months/' + month + '.json')));
      if (request !== state.request) return;
      for (const result of batch) for (const row of result.records || []) records.push(row);
    }
    state.companies = buildCompanies(records);
    if (state.fop) {
      const normalizeName = value => normalize(value).replace(/["«»]/g, '');
      const anchor = records.find(row => row.id === state.fop.id && (row.winnerDetails || []).some(
        winner => !winner.edrpou && normalizeName(winner.name) === normalizeName(state.fop.name)));
      const profile = anchor && await window.procurementCompanyInfo?.fopProfile(anchor, state.fop.name, records);
      if (request !== state.request) return;
      if (profile) {
        const selectedRows = profile.verified ? profile.rows : [anchor];
        state.companies.set('selected-fop', {
          code:'', name:state.fop.name, fop:true, taxNumber:profile.taxNumber, verified:profile.verified,
          rows:selectedRows.map(row => ({row, amount:attributableAmount(row)}))
        });
        state.selected = 'selected-fop';
      }
    }
    const dates = records.map(row => Date.parse(row.createdAt)).filter(Number.isFinite).sort((a,b) => a-b);
    const dateRange = dates.length ? day.format(dates[0]) + ' – ' + day.format(dates.at(-1)) + ' · ' : '';
    const incomplete = state.catalog.collecting || state.catalog.archiveComplete === false;
    byId('coverage').textContent = dateRange + 'закупівель у вибірці: ' + records.length + ' · переможців із ЄДРПОУ: ' + state.companies.size
      + (incomplete ? ' · архів ще поповнюється' : '');
    byId('search').disabled = false;
    if (state.companies.has(state.selected)) showProfile();
    else if (state.fop) byId('matches').textContent = 'Закупівля, з якої відкрито профіль ФОП, поза вибраним періодом.';
    else showMatches();
  } catch (error) {
    if (request !== state.request) return;
    byId('coverage').textContent = 'Не вдалося завантажити дані. Спробуйте оновити сторінку.';
    console.error(error);
  }
}

async function main() {
  try {
    state.catalog = await fetchData('tenders.json');
    const months = state.catalog.months || [...new Set((state.catalog.records || []).map(r => monthOf(r.createdAt)).filter(Boolean))];
    const dropdown = byId('period');
    [...months].sort().reverse().forEach(month => dropdown.add(
      new Option(monthTitle.format(new Date(month + '-15T12:00:00Z')), month)));
    dropdown.disabled = false;
    dropdown.addEventListener('change', loadPeriod);
    byId('search').addEventListener('input', () => {
      state.selected = '';
      state.fop = null;
      byId('profile').hidden = true;
      showMatches();
    });
    byId('more').addEventListener('click', () => {state.visible += 25; showRows();});
    byId('profileBuyer').addEventListener('input',()=>showProfile());byId('profileSubject').addEventListener('input',()=>showProfile());byId('buyerSort').addEventListener('change',()=>showProfile(true));
    byId('verifyShown').addEventListener('click',verifyShown);byId('exportProfile').addEventListener('click',exportRows);
    const params = new URLSearchParams(location.search);
    const requestedPeriod = params.get('period');
    if ([...dropdown.options].some(option => option.value === requestedPeriod)) dropdown.value = requestedPeriod;
    const fopId = params.get('fop');
    const fopName = params.get('name');
    if (/^[a-f0-9]{32}$/i.test(fopId || '') && fopName && fopName.length <= 400) {
      state.fop = {id:fopId, name:fopName};
      byId('search').value = fopName;
    }
    const requestedCode = params.get('edrpou');
    if (numericCode(requestedCode)) {
      state.selected = requestedCode;
      byId('search').value = requestedCode;
    }
    await loadPeriod();
  } catch (error) {
    byId('coverage').textContent = 'Не вдалося отримати список місяців.';
    console.error(error);
  }
}
main();

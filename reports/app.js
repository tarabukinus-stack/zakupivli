'use strict';
const R=ReportCore,$=id=>document.getElementById(id);
const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt=new Intl.NumberFormat('uk-UA',{maximumFractionDigits:2});
const n=x=>x==null?'—':fmt.format(x);
const grn=x=>x==null?'—':new Intl.NumberFormat('uk-UA',{minimumFractionDigits:2,maximumFractionDigits:2}).format(x/100);
const mln=x=>x==null?'—':n(x/1e8)+' млн грн';
const percent=(a,b)=>b>0?n(100*a/b)+'%':'—';
const d=x=>x?String(x).slice(0,10).split('-').reverse().join('.'):'—';
const dateRange=(a,b)=>d(a)+' — '+d(b);
const time=x=>x?new Intl.DateTimeFormat('uk-UA',{dateStyle:'short',timeStyle:'short',timeZone:'Europe/Kyiv'}).format(new Date(x)):'—';
const seller=r=>r.suppliers?.length?r.suppliers.map(s=>s.name||s.code||'Не вказано').join('; '):'Не підтверджено';
const truncate=(s,max=120)=>String(s||'').length>max?String(s).slice(0,max-1)+'…':String(s||'');
const shortName=s=>String(s||'').replace(/^ТОВАРИСТВО З ОБМЕЖЕНОЮ ВІДПОВІДАЛЬНІСТЮ\s*/i,'ТОВ ').replace(/^КОМУНАЛЬНЕ ПІДПРИЄМСТВО\s*/i,'КП ').replace(/^КОМУНАЛЬНЕ НЕКОМЕРЦІЙНЕ ПІДПРИЄМСТВО\s*/i,'КНП ');
const ua=r=>/^UA-\d{4}-\d{2}-\d{2}-\d{6}-[a-z]$/i.test(r.ua||'')?'<a target="_blank" rel="noopener noreferrer" href="https://prozorro.gov.ua/uk/tender/'+encodeURIComponent(r.ua)+'">'+esc(r.ua)+'</a>':esc(r.ua||'—');
const finance=r=>/^[a-f0-9]{32}$/i.test(r.id||'')?'<a class="linkfin" data-finance="'+esc(r.id)+'" href="https://plan-control-production.up.railway.app/hub/?finance='+encodeURIComponent(r.id)+'">007 FINANCE</a>':'';
const dateNow=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Kyiv',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
let catalog,cache=new Map(),last=null,imported=null,busy=false;
function setStatus(msg,error=false){$('status').textContent=msg;$('status').classList.toggle('error',error)}
function setDates(from,to){$('from').value=from;$('to').value=to;$('prevfrom').value=R.dateAdd(from,-7);$('prevto').value=R.dateAdd(from,-1)}
const monday=R.dateAdd(dateNow,-((new Date(dateNow).getUTCDay()+6)%7));
$('week').onclick=()=>setDates(monday,R.dateAdd(dateNow,-1)>=monday?R.dateAdd(dateNow,-1):dateNow);
$('lastweek').onclick=()=>setDates(R.dateAdd(monday,-7),R.dateAdd(monday,-1));
$('last7').onclick=()=>setDates(R.dateAdd(dateNow,-7),R.dateAdd(dateNow,-1));
$('example').onclick=()=>setDates('2026-12-28','2026-12-31');
$('from').onchange=()=>{if($('from').value){$('prevfrom').value=R.dateAdd($('from').value,-7);$('prevto').value=R.dateAdd($('from').value,-1)}};
$('week').click();
async function loadMonth(key){
 if(cache.has(key))return cache.get(key);
 const res=await fetch('../data/reports/'+key+'.json.gz?v='+encodeURIComponent(catalog.generatedAt));
 if(!res.ok)throw new Error('Не вдалося завантажити '+key+' ('+res.status+')');
 if(typeof DecompressionStream==='undefined')throw new Error('Потрібен сучасний браузер з підтримкою gzip (оновіть браузер).');
 const raw=await res.arrayBuffer();const ds=new DecompressionStream('gzip');const json=JSON.parse(await new Response(new Blob([raw]).stream().pipeThrough(ds)).text());
 cache.set(key,json);return json;
}
function monthsBetween(from,to){const out=[];let x=from.slice(0,7)+'-01';for(let i=0;x<=to&&i<120;i++){out.push(x.slice(0,7));const a=new Date(x);a.setUTCMonth(a.getUTCMonth()+1);x=a.toISOString().slice(0,10)}return out}
function parseCSV(text){
 text=text.replace(/^\uFEFF/,'');
 const first=text.split(/\r?\n/)[0]||'';const sep=[';',',','\t'].sort((a,b)=>first.split(b).length-first.split(a).length)[0];
 const data=[];let row=[],cell='',quoted=false;
 for(let i=0;i<text.length;i++){const c=text[i];if(c==='"'){if(quoted&&text[i+1]==='"'){cell+='"';i++}else if(quoted||!cell)quoted=!quoted;else cell+=c}else if(!quoted&&c===sep){row.push(cell);cell=''}else if(!quoted&&c==='\n'){row.push(cell.replace(/\r$/,''));data.push(row);row=[];cell=''}else cell+=c}
 if(quoted)throw Error('Незакрита лапка у CSV');if(row.length||cell) data.push([...row,cell]);
 const norm=x=>x.toLowerCase().trim().replace(/[^\p{L}\p{N}]/gu,'');
 const head=(data.shift()||[]).map(norm);
 const index=(aliases)=>head.findIndex(h=>aliases.map(norm).includes(h));
 const iDate=index(['trans_date','date','Дата','Дата транзакції','transaction_date','payment_date','Дата платежу']);
 const iAmt=index(['amount','sum','Сума','Сума платежу','amount_uah','transaction_amount']);
 const iId=index(['trans_id','id','transaction_id','Ідентифікатор','ID транзакції','Номер транзакції']);
 const iPurpose=index(['payment_details','purpose','Призначення платежу','Призначення','payment_purpose','description']);
 const iUA=index(['tender_id','tenderID','tenderId','UA-ID','ID закупівлі','ID закупівлі в системі PROZORRO','Код закупівлі','prozorro_id']);
 const iPayer=index(['payer_edrpou','payer_edrpo_u','Код платника','ЄДРПОУ платника','payer_code']);
 if([iDate,iAmt,iId].some(i=>i<0)||(iPurpose<0&&iUA<0))throw Error('Потрібні колонки ID транзакції, дата, сума, призначення платежу (та бажано ЄДРПОУ платника).');
 const result=new Map();let skipped=0,conflicts=0;
 for(const r of data){if(!r.some(x=>x.trim()))continue;let date=(r[iDate]||'').trim().slice(0,10);if(/^\d{2}\.\d{2}\.\d{4}$/.test(date))date=date.split('.').reverse().join('-');
  const amountText=String(r[iAmt]||'').replace(/[\s\u00a0\u202f]/g,'').replace(',','.');const amt=Number(amountText),cents=Math.round(amt*100),id=(r[iId]||'').trim();
  if(!id||!/^\d{4}-\d{2}-\d{2}$/.test(date)||!amountText||!Number.isSafeInteger(cents)||!Number.isFinite(Date.parse(date))){skipped++;continue}
  const ids=[...new Set(((r[iPurpose]||'')+' '+(r[iUA]||'')).match(/UA-\d{4}-\d{2}-\d{2}-\d{6}-[a-z]/gi)||[])].map(x=>x.toUpperCase().slice(0,-1)+x.slice(-1).toLowerCase());
  const p={id,date,eventDate:date,cents,payer:iPayer>=0?(r[iPayer]||'').trim():'',ua:ids.length===1?ids[0]:null,hasUA:ids.length>0,confirmed:false,source:'CSV (локальний імпорт)'};
  if(result.has(id)){const old=result.get(id);if(old.cents!==p.cents||old.date!==p.date||old.payer!==p.payer){old.conflict=true;conflicts++}continue}
  result.set(id,p)
 }
 return {rows:[...result.values()].filter(x=>!x.conflict),skipped,conflicts};
}
$('csv').onchange=async()=>{try{const file=$('csv').files[0];if(!file)return;if(file.size>100*1024*1024)throw Error('Максимум 100 МБ');const buf=await file.arrayBuffer();let text=new TextDecoder('utf-8').decode(buf);if(text.includes('\uFFFD'))text=new TextDecoder('windows-1251').decode(buf);const parsed=parseCSV(text);if(!parsed.rows.length)throw Error('Не знайдено придатних транзакцій');imported={...parsed,name:file.name};$('csvStatus').textContent='Імпортовано '+n(parsed.rows.length)+' транзакцій; пропущено '+parsed.skipped+', конфлікти '+parsed.conflicts+'. Вибірка вашого файлу замінює автоматичний платіжний блок (не підсумовується з ним). Переконайтеся, що файл стосується Запорізької області.';$('removeCsv').hidden=false;if(last)await generate()}catch(e){imported=null;$('csvStatus').textContent='Помилка: '+e.message;$('removeCsv').hidden=true;$('csv').value=''}};
$('removeCsv').onclick=()=>{imported=null;$('csv').value='';$('removeCsv').hidden=true;$('csvStatus').textContent='Використовуються доступні знімки 007.org.ua.';if(last)generate()};
function card(title,body,tone=''){return '<div class="card '+tone+'"><h3>'+esc(title)+'</h3>'+body+'</div>'}
function kpi(label,val,sub,tone=''){return '<div class="card '+tone+'"><div class="kpi-label">'+esc(label)+'</div><div class="kpi-val">'+esc(val)+'</div><div class="kpi-sub">'+esc(sub)+'</div></div>'}
const p=t=>'<p>'+esc(t)+'</p>',strong=s=>'<strong>'+esc(s)+'</strong>',note=t=>'<div class="note">'+t+'</div>';
const grid=(className,...items)=>'<div class="'+className+'">'+items.join('')+'</div>';
const list=items=>'<ul>'+items.map(x=>'<li>'+esc(x)+'</li>').join('')+'</ul>';
function table(headers,rows,cls=''){return '<div class="table-scroll"><table class="report-table '+cls+'"><thead><tr>'+headers.map(h=>'<th>'+esc(h)+'</th>').join('')+'</tr></thead><tbody>'+rows.join('')+(rows.length?'':'<tr><td colspan="'+headers.length+'">Немає підтверджених записів за обраними умовами.</td></tr>')+'</tbody></table></div>'}
function tr(cells,klass=''){return '<tr class="'+klass+'">'+cells.map((x,i)=>'<td'+(typeof x==='object'&&x?.n?' class="num"':'')+'>'+(typeof x==='object'&&x?.n?x.v:x)+'</td>').join('')+'</tr>'}
const num=v=>({n:true,v:esc(v)});
const riskClass=r=>r.risk?.score>=7?'critical':r.risk?.score>=4?'high':'';
const statuses={complete:'Завершена',active:'Активний',terminated:'Завершено / припинено',cancelled:'Скасована',unsuccessful:'Не відбулася','active.tendering':'Очікування','active.qualification':'Кваліфікація','active.awarded':'Визначено переможця','active.auction':'Аукціон','active.enquiries':'Уточнення'};
const status=r=>statuses[r.status]||r.status||'—';
const buyer=r=>esc(truncate(shortName(r.buyer),88))+'<br><span class="small">'+esc(r.code||'ЄДРПОУ не вказано')+'</span>';
function annTable(rows,start){return table(['№','UA-ID / лот','Предмет закупівлі','Замовник (ЄДРПОУ)','Очікувана, грн','Процедура / статус','Індикатори'],rows.map((r,i)=>tr([num(start+i),ua(r)+(r.lot?'<div class="small">Лот</div>':''),esc(truncate(r.lotTitle||r.title,135)),buyer(r),num(grn(R.money(r.expected))),esc(R.method(r))+'<br><span class="small">'+esc(status(r))+'</span>',esc(truncate(r.risk.reasons.join('; ')||'—',110))+(r.aggregate?'<div class="small">Лоти не перевірено</div>':'')],riskClass(r))),'ann-table')}
function contractsTable(rows,start){return table(['№','UA-ID / дата оприл.','Замовник (ЄДРПОУ)','Переможець','Очікувана / договір, грн','Уч. / дискв. / зм.'],rows.map((r,i)=>tr([num(start+i),ua(r)+'<div class="small">'+esc(d(r.published))+' · підпис: '+esc(d(r.signed))+'</div>'+finance(r),buyer(r),esc(truncate(shortName(seller(r)),95)),num(grn(R.money(r.expected))+' / '+grn(R.money(r.value))),esc([r.bids??'—',r.disqualified??'—',r.changes??'—'].join(' / '))],riskClass(r))),'contracts-table')}
function focus(rows,kind){return rows.map((r,i)=>card('Картка '+(i+1)+' · '+r.risk.priority,'<h3>'+ua(r)+' · '+esc(mln(kind==='ann'?R.money(r.expected):R.money(r.value)))+'</h3>'+p(r.lotTitle||r.title)+p(shortName(r.buyer)+(kind==='contract'?' → '+shortName(seller(r)):''))+'<p>'+strong('Ризик: ') +esc(r.risk.reasons.join('; '))+'</p><p>'+strong('Перевірити: ')+esc(r.risk.checks.join('; '))+'</p>'+finance(r),r.risk.score>=7?'red':'amber'))}
function render(a,b){
 const period=dateRange(a.from,a.to),title='Моніторинг закупівель понад '+n(a.threshold/100)+' грн Запорізької області';
 const page=(idx,section,heading,body,extra='')=>'<section class="page '+extra+'"><div class="eyebrow"><span>'+esc(section)+'</span><span>'+esc(idx+' / 12')+'</span></div><h2>'+esc(heading)+'</h2>'+body+'<div class="report-footer"><span>007 Закупівлі · Запорізька область</span><span>'+esc(period)+'</span></div></section>';
 const annual=catalog.annual?.[a.to.slice(0,4)]||{};
 const diff=(x,y)=>y>0?'×'+n(x/y):'—';
 const sources='<a href="https://prozorro.gov.ua/" target="_blank" rel="noopener">Prozorro</a> · <a href="https://007.org.ua/" target="_blank" rel="noopener">007.org.ua</a> · <a href="https://spending.gov.ua/" target="_blank" rel="noopener">Spending.gov.ua</a>';
 const knownLabel=a.aggregateCount?' записів (у т.ч. '+a.aggregateCount+' процедур без поділу на лоти)':' лотів';
 const compRows=[['Оголошення (записи)',a.annCount,b.annCount],['Оголошено, млн грн',a.gross/1e8,b.gross/1e8],['Оприлюднені договори',a.contractCount,b.contractCount],['Договірна сума, млн грн',a.contractSum/1e8,b.contractSum/1e8],['Договірна сума / день, млн грн',a.contractSum/1e8/a.days,b.contractSum/1e8/b.days],['Платежі з UA-ID (джерело нижче)',a.payUA.length,b.payUA.length]];
 const covered=Object.keys(catalog.treasuryDays||{}).filter(x=>x>=a.from&&x<=a.to).length;const previousCovered=Object.keys(catalog.treasuryDays||{}).filter(x=>x>=b.from&&x<=b.to).length;const pLabel=imported?'CSV: '+imported.name:'ДКСУ через Spending.gov.ua: '+covered+' із '+a.days+' днів; інші дні — часткові знімки 007.org.ua';
 const directAnnPct=percent(a.directSum,a.gross);
 const largest=a.ann[0],largestC=a.pubs.reduce((m,r)=>!m||R.money(r.value)>R.money(m.value)?r:m,null);
 const aFocus=focus(a.focusAnn,'ann'),cFocus=focus(a.focusContracts,'contract');
 const body=[
 page(1,'ЩОТИЖНЕВА АНАЛІТИЧНА ДОВІДКА',title,'<div class="date-line">Звітний період: '+esc(period)+' ('+a.days+' дн.) · Попередній: '+esc(dateRange(b.from,b.to))+' · Дані станом на '+esc(time(catalog.sourceAt))+'</div>'+grid('hero-grid',kpi('Оголошено',n(a.annCount)+knownLabel,mln(a.gross)+' ('+diff(a.gross,b.gross)+')'),kpi('Оприлюднені договори',n(a.contractCount)+' угод',mln(a.contractSum),'green'),kpi('Прямі договори (без ЕС)',percent(a.directContractSum,a.contractSum),mln(a.directContractSum)+' · '+a.directContracts+' угод','red'),kpi('Масив за '+a.to.slice(0,4)+' рік',n(annual.tenders)+' процедур',n(annual.signedContracts)+' підписаних договорів'))+note('Поріг застосовано строго &gt; '+esc(grn(a.threshold))+' грн; очікувана вартість, договірна сума та платежі обліковуються окремо. '+(catalog.archiveComplete?'Архів Prozorro позначений завершеним.':'Архів Prozorro ще неповний.')+' Детальні показники мають фактичне покриття, наведене на стор. 10 та 12.'),'dark cover'),
 page(2,'РОЗДІЛ 2 · АНАЛІТИЧНИЙ ОГЛЯД','Короткий висновок та ключові ризики періоду',grid('grid-2',card('Загальні обсяги оголошень та договорів',list([n(a.annCount)+knownLabel+' ('+a.uniqueAnn+' UA-ID) на '+mln(a.gross),a.contractCount+' оприлюднених угод ('+a.uniqueContracts+' UA-ID) на '+mln(a.contractSum)+'; із них підписано в періоді '+a.signedInPeriod,a.completed.length+' договорів завершено або припинено на '+mln(a.completedSum)])),card('Концентрація та прямі договори',list(['Без ЕС (оголошення): '+a.directCount+' на '+mln(a.directSum)+' ('+directAnnPct+')',largestC?largestC.ua+': '+mln(R.money(largestC.value))+' ('+percent(R.money(largestC.value),a.contractSum)+' суми оприлюднених договорів)':'Немає підтвердженого договору','Казначейство: '+a.payUA.length+' платежів з UA-ID на '+mln(R.sum(a.payUA,r=>r.cents))]),'red'))+'<div class="spacer"></div>'+grid('grid-3',card('Концентрація ТОП-5',p(mln(a.top5)+' · '+percent(a.top5,a.contractSum)+'; нерозподілені суми '+mln(a.unattributed)),a.top5Pct>=70?'red':''),card('Динаміка періоду',p('Сума оприлюднених договорів '+diff(a.contractSum,b.contractSum)+' до попереднього; на день '+diff(a.contractSum/a.days,b.contractSum/b.days)),'amber'),card('Зміни та дискваліфікації',p(a.changed.length+' активних змін з підтвердженою датою; '+a.dq.length+' процедур з дискваліфікаціями за датою завершення / останньої зміни.'),'red'))),
 page(3,'РОЗДІЛ I · ОГОЛОШЕНІ ЗАКУПІВЛІ','Топ-15 найбільших оголошених закупівель (1–8)',note('<b>Структура оголошень:</b> '+a.breakdown.map(x=>esc(x.name)+': '+n(x.count)+' ('+mln(x.total)+')').join(' · '))+annTable(a.ann.slice(0,8),1)),
 page(4,'РОЗДІЛ I · ОГОЛОШЕНІ ЗАКУПІВЛІ','Топ-15 найбільших оголошених закупівель (9–15)',annTable(a.ann.slice(8,15),9)+note('Прямі договори без ЕС: '+directAnnPct+' суми. Схожі оголошення одного замовника, одного дня, однакового CPV, предмета та суми: '+a.pairs.length+' процедур (кандидати на перевірку, не висновок про дублювання).')),
 page(5,'РОЗДІЛ I · ДЕТАЛЬНІ КАРТКИ','Фокус-аналіз найризиковіших оголошених закупівель','<div class="spacer"></div>'+grid('grid-3',...(aFocus.length?aFocus:[card('Немає підтверджених сигналів',p('Відсутність сигналів не є доказом відсутності ризику.'))]))+'<div class="spacer"></div>'+note('Ризики ранжуються за прозорими правилами, а не оцінкою вини. Для перевірки відкрийте UA-ID.')),
 page(6,'РОЗДІЛ II · ОПРИЛЮДНЕНІ ДОГОВОРИ','Топ-15 договорів за очікуваною вартістю (1–8)',note('Оприлюднено '+a.contractCount+' угод; окремо підписано за датою підпису '+a.signed.length+'; '+a.thresholdCases.length+' договорів мають суму ≤ порога при очікуваній вартості &gt; порога. Невідомі значення позначено «—».')+contractsTable(a.pubs.slice(0,8),1)),
 page(7,'РОЗДІЛ II · ОПРИЛЮДНЕНІ ДОГОВОРИ','Топ-15 договорів за очікуваною вартістю (9–15)',contractsTable(a.pubs.slice(8,15),9)+note('Сортування за очікуваною вартістю лота/процедури; повні назви доступні в Excel; значення сум наведені за актуальною карткою договору. «Уч./дискв./зм.» — учасники, дискваліфікації, активні зміни.')),
 page(8,'РОЗДІЛ II · ДЕТАЛЬНІ КАРТКИ','Фокус-аналіз найризиковіших договорів','<div class="spacer"></div>'+grid('grid-3',...(cFocus.length?cFocus:[card('Немає підтверджених сигналів',p('Відсутність сигналів не є доказом відсутності ризику.'))]))+'<div class="spacer"></div>'+note('Для кожної угоди: причини пріоритету і перелік документів, які доцільно перевірити.')),
 page(9,'РОЗДІЛ III · ПОРІВНЯЛЬНА АНАЛІТИКА','Порівняльна динаміка, концентрація та платежі ДКСУ',grid('grid-2',card('Порівняння періодів ('+b.days+' / '+a.days+' дн.)',table(['Показник',dateRange(b.from,b.to),period,'Динаміка'],compRows.map(([label,x,y])=>tr([esc(label),num(n(y)),num(n(x)),num(diff(x,y))])),'comparison')),card('Концентрація ТОП-5','<div class="kpi-val">'+esc(percent(a.top5,a.contractSum))+'</div><div class="bar"><span style="width:'+Math.max(0,Math.min(100,a.top5Pct||0))+'%"></span></div>'+p(mln(a.top5)+' з '+mln(a.contractSum)),'red'))+grid('grid-2',card('Казначейські транзакції',list([pLabel+' (попередній: '+previousCovered+' із '+b.days+' днів): '+n(a.payCount)+' платежів на '+mln(a.payTotal),n(a.payUA.length)+' з UA-ID на '+mln(R.sum(a.payUA,r=>r.cents)),n(a.payConfirmed.length)+' з підтвердженим збігом UA-ID та платника на '+mln(R.sum(a.payConfirmed,r=>r.cents))]),'green'),card('ТОП-5 постачальників',list(a.leaders.slice(0,5).map(r=>shortName(r.name)+' ('+r.code+'): '+mln(r.total)+' · '+r.count+' угод'))))),
 page(10,'РОЗДІЛ IV · ЯКІСТЬ ДАНИХ','Закупівлі з невстановленою належністю або недостатніми даними',grid('grid-2',kpi('Межа порога (= '+n(a.threshold/100)+' грн)',n(a.exactThreshold)+' записів','Не включено до вибірки','green'),kpi('Очікувана > порога, договір ≤ порога',n(a.thresholdCases.length)+' угод','Залишено у вибірці','amber'))+grid('grid-3',card('Різкі зміни / пограничні випадки',list(a.thresholdCases.slice(0,6).map(r=>r.ua+': '+grn(R.money(r.expected))+' → '+grn(R.money(r.value)))), 'amber'),card('Неповні дані',list([a.incompleteAnn+' оголошень: вид процедури або лоти не уточнено',a.missingRegions+' оголошень: область не перевірена за точним полем адреси',a.unknownAmounts+' записів без суми в грн',a.missingPubDates+' відомих договорів у зоні періоду без підтвердженої дати оприлюднення; окремий реєстр змін може містити додаткові події',catalog.contractFeed?.lastComplete?'Реєстр змін договорів перевірено до '+time(catalog.contractFeed.lastComplete)+'; у черзі '+catalog.contractFeed.pending:'Окремий реєстр змін договорів ще не перевірено повністю']), 'red'),card('Платежі без UA-ID та без зв’язку',list([a.payNoUA.length+' без UA-ID',a.payUA.length-a.payConfirmed.length+' з UA-ID, але зв’язок із платником не підтверджено','Потрібна звірка за ЄДРПОУ, договором та призначенням. '+pLabel])))),
 page(11,'РОЗДІЛ V · МОНІТОРИНГ ЗМІН','Зміни щодо попереднього періоду',grid('grid-3',kpi('Завершено / припинено',a.completed.length+' договорів',mln(a.completedSum)+' договірна; сплачено '+mln(a.completedPaid)+' ('+a.completedPaidKnown+' відомих)','green'),kpi('Договори зі змінами',new Set(a.changed.map(r=>r.contract)).size+' угод',a.changed.length+' змін з датою','red'),kpi('Дискваліфікації',a.dq.length+' процедур','Дата завершення або позначена дата останньої зміни','amber'))+'<div class="spacer"></div>'+grid('grid-3',card('Договірна сума',p(mln(a.contractSum)+' проти '+mln(b.contractSum)+' · '+diff(a.contractSum,b.contractSum)),'red'),card('Зміна лідера постачальників',p((b.leaders[0]?shortName(b.leaders[0].name)+' — '+mln(b.leaders[0].total):'Не підтверджено')+' → '+(a.leaders[0]?shortName(a.leaders[0].name)+' — '+mln(a.leaders[0].total):'Не підтверджено')),'amber'),card('Платежі ДКСУ з UA-ID',p(a.payUA.length+' на '+mln(R.sum(a.payUA,r=>r.cents))+' проти '+b.payUA.length+' на '+mln(R.sum(b.payUA,r=>r.cents)))))),
 page(12,'РОЗДІЛ VI · МЕТОДОЛОГІЯ І ДЖЕРЕЛА','Інформаційна база, фільтрація та обмеження дослідження',grid('grid-3',card('1. Реєстр Prozorro',p('Архів за адресою замовника. '+n(annual.tenders)+' процедур за '+a.to.slice(0,4)+' рік, '+n(catalog.evidenceCount)+' детальних карток. Стан джерела: '+time(catalog.sourceAt))),card('2. Договори Prozorro',p('Оприлюднення: дата публікації підписаного документа або дата активного статусу; підписання — dateSigned; завершення — звіт про завершення або дата статусу. Суми поточні, не історична реконструкція. Окремий feed договорів оновлюється пакетами; неперевірені події можуть бути відсутні.')),card('3. Транзакції',p(pLabel+'. '+(imported?'Повнота залежить від наданого файлу.':'Автоматичні знімки '+catalog.paymentSnapshots+' платників; '+time(catalog.paymentOldest)+' — '+time(catalog.paymentNewest)+'. Дані 007 не є повним регіональним реєстром ДКСУ; прямі знімки ДКСУ позначені за днями.'))))+card('Методичні обмеження',p('Поріг строго більше '+grn(a.threshold)+' грн. Для оголошень без підтверджених лотів враховано сукупну очікувану вартість процедури, не вигадано лоти. За договорами без дати оприлюднення дані не включено до підсумку. Лише UAH, за відомої валюти. Відсутність полів не дорівнює нулю. Частка ТОП-5 розрахована за підтвердженою договірною сумою; спільні/невідомі постачальники не дублюються. Ризики — індикатори перевірки, не доведені порушення.')+'<p>Джерела: '+sources+' · <a target="_blank" rel="noopener" href="'+esc(catalog.methodology)+'">Документація Prozorro API</a></p>','red')+'<div class="spacer"></div>','dark')
 ];
 $('report').innerHTML=body.join('');
}
function exportWorkbook(){
 const {a,b}=last;
 const header=['UA-ID','Ідентифікатор','Дата події','Замовник','ЄДРПОУ','Предмет','Лот','Очікувана, грн','Договір, грн','Постачальник','Метод','Статус','Учасники','Дискваліфікації','Зміни','Дата підписання','Дата оприлюднення','Дата завершення','Ризики','Джерело'];
 const row=r=>[r.ua,r.contract||r.id,r.eventDate,r.buyer,r.code,r.lotTitle||r.title,r.lot,R.money(r.expected)==null?'':R.money(r.expected)/100,R.money(r.value)==null?'':R.money(r.value)/100,seller(r),R.method(r),status(r),r.bids??'',r.disqualified??'',r.changes??'',r.signed,r.published,r.completed,r.risk?.reasons?.join('; ')||r.reason||'',r.ua?'https://prozorro.gov.ua/uk/tender/'+r.ua:''];
 const sheet=(name,records)=>({name,rows:[header,...records.map(row)]});
 const pSheet=(name,records)=>({name,rows:[['ID платежу','Дата','Сума, грн','Платник ЄДРПОУ','UA-ID','Є код UA-ID','Зв’язок підтверджено','Джерело'],...records.map(r=>[r.id,r.date,r.cents/100,r.payer,r.ua,r.hasUA?'Так':'Ні',r.confirmed?'Так':'Ні',r.source])]});
 const sheets=[{name:'Підсумок',rows:[['Показник','Звітний період','Попередній'],['Період',dateRange(a.from,a.to),dateRange(b.from,b.to)],['Кількість оголошень',a.annCount,b.annCount],['Очікувана сума',a.gross/100,b.gross/100],['Оприлюднені договори',a.contractCount,b.contractCount],['Договірна сума',a.contractSum/100,b.contractSum/100],['Підписано',a.signed.length,b.signed.length],['Завершені / припинені',a.completed.length,b.completed.length],['Зміни',a.changed.length,b.changed.length],['Дискваліфікації',a.dq.length,b.dq.length],['Платежі з UA-ID',a.payUA.length,b.payUA.length],['Сума платежів з UA-ID',R.sum(a.payUA,r=>r.cents)/100,R.sum(b.payUA,r=>r.cents)/100],['Джерело Prozorro станом на',catalog.sourceAt],['Джерело платежів',imported?imported.name:catalog.paymentSource],['Непідтверджені дати договорів',a.missingPubDates,b.missingPubDates]]},sheet('Оголошення',a.ann),sheet('Оприлюднені договори',a.pubs),sheet('Підписані договори',a.signed),sheet('Завершені договори',a.completed),sheet('Зміни',a.changed),sheet('Дискваліфікації',a.dq),sheet('Непідтверджені дати',a.unverified),sheet('Попередні оголошення',b.ann),sheet('Попередні договори',b.pubs),pSheet('Платежі',a.pay),pSheet('Попередні платежі',b.pay),{name:'Постачальники',rows:[['Постачальник','ЄДРПОУ','Сума, грн','Договори'],...a.leaders.map(x=>[x.name,x.code,x.total/100,x.count])]}];
 const file=ReportXLSX.workbook(sheets),obj=URL.createObjectURL(file),link=document.createElement('a');link.href=obj;link.download='007 Звіт '+a.from+' – '+a.to+'.xlsx';link.click();setTimeout(()=>URL.revokeObjectURL(obj),30000);
}
async function generate(){
 if(busy||!catalog)return;busy=true;$('generate').disabled=true;$('pdf').disabled=true;$('xlsx').disabled=true;
 try{
  const from=$('from').value,to=$('to').value,pf=$('prevfrom').value,pt=$('prevto').value,threshold=Math.round(Number($('minimum').value)*100);
  if(!from||!to||!pf||!pt||from>to||pf>pt||pt>=from||!Number.isSafeInteger(threshold)||threshold<0)throw Error('Перевірте дати, неперетин періодів та поріг.');
  if(R.range(from,to)>366||R.range(pf,pt)>366)throw Error('Максимум 366 днів у кожному періоді.');
  if(from<'2026-01-01'||pf<'2026-01-01'||to>dateNow)throw Error('Період доступний від 01.01.2026 до сьогодні.');
  const required=[...new Set([...monthsBetween(from,to),...monthsBetween(pf,pt)])];
  const keys=required.filter(k=>catalog.months.includes(k));
  const missing=required.filter(k=>!catalog.months.includes(k));
  const data={};let i=0;
  for(const key of keys){setStatus('Завантаження '+(++i)+' / '+keys.length+': '+key);const result=await loadMonth(key);for(const [field,rows]of Object.entries(result)){(data[field]??=[]).push(...rows)}}
  if(imported){
   const known=new Map([...(data.announcements||[]),...(data.published||[]),...(data.signed||[])].map(r=>[r.ua,r.code]));
   data.payments=imported.rows.map(r=>({...r,confirmed:!!r.ua&&!!r.payer&&known.get(r.ua)===r.payer}));
  }
  const a=R.select(data,from,to,threshold),b=R.select(data,pf,pt,threshold);
  render(a,b);last={a,b};$('pdf').disabled=false;$('xlsx').disabled=false;
  setStatus('Звіт сформовано · '+n(a.annCount)+' оголошень · '+n(a.contractCount)+' оприлюднених угод · '+a.missingPubDates+' без підтвердженої дати. '+(missing.length?'Немає індексу за '+missing.join(', ')+'. ':'')+(imported?'CSV оброблено локально.':'ДКСУ: '+Object.keys(catalog.treasuryDays||{}).filter(x=>x>=from&&x<=to).length+' із '+a.days+' днів; решта — часткові знімки 007.'));
 }catch(e){setStatus('Не вдалося сформувати звіт: '+e.message,true);if(last){$('pdf').disabled=false;$('xlsx').disabled=false}}finally{busy=false;$('generate').disabled=false}
}
$('report-form').onsubmit=e=>{e.preventDefault();generate()};
$('pdf').onclick=()=>window.print();$('xlsx').onclick=()=>last&&exportWorkbook();
$('report').addEventListener('click',e=>{const a=e.target.closest('a[data-finance]');if(!a||window.parent===window)return;e.preventDefault();const origin='https://plan-control-production.up.railway.app',requestId=crypto.randomUUID(),id=a.dataset.finance;const cb=ev=>{if(ev.origin!==origin||ev.source!==window.parent||ev.data?.type!=='007-hub:finance-opened'||ev.data.requestId!==requestId)return;clearTimeout(timer);window.removeEventListener('message',cb);if(ev.data.ok)a.textContent='✓ FINANCE';else alert('Немає доступу до FINANCE.')};window.addEventListener('message',cb);const timer=setTimeout(()=>{window.removeEventListener('message',cb);alert('Оновіть HUB та повторіть спробу.')},4000);window.parent.postMessage({type:'007-hub:open-finance',identifier:id,requestId},origin)});
(async()=>{try{const res=await fetch('../data/reports/catalog.json?ts='+Date.now(),{cache:'no-store'});if(!res.ok)throw Error('Каталог звітів недоступний');catalog=await res.json();setStatus('Дані Prozorro станом на '+time(catalog.sourceAt)+' · оберіть період і сформуйте звіт.');$('generate').disabled=false;await generate()}catch(e){setStatus(e.message,true);$('generate').disabled=true}})();

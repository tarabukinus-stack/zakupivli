const byId = id => document.getElementById(id);
    const fields = ['minimum', 'maximum', 'category', 'buyer', 'supplier', 'query', 'statusFilter', 'riskFilter'];
    // Keep the localized display separate from numeric comparisons.
    function amountParts(raw) {
      const plain = String(raw ?? '').replace(/[\s\u00a0\u202f]/g, '').replace('.', ',');
      if (!/^\d{0,13}(?:,\d{0,2})?$/.test(plain)) return null;
      const [whole, cents] = plain.split(',');
      return {whole, cents};
    }
    function formatAmount(raw, fixed = false) {
      const parts = amountParts(raw);
      if (!parts) return null;
      if (!parts.whole && parts.cents === undefined) return '';
      if (!parts.whole && !parts.cents && fixed) return '';
      const whole = (parts.whole || '0').replace(/^0+(?=\d)/,'').replace(/\B(?=(\d{3})+(?!\d))/g,' ');
      return whole + (fixed ? ',' + (parts.cents || '').padEnd(2,'0') : parts.cents === undefined ? '' : ',' + parts.cents);
    }
    function parseAmount(raw) {
      const parts = amountParts(raw);
      if (!parts || (!parts.whole && !parts.cents)) return null;
      const value = Number((parts.whole || '0') + '.' + (parts.cents || '0'));
      return Number.isFinite(value) ? value : null;
    }
    function wireAmount(field) {
      let last = field.value;
      field.addEventListener('beforeinput', event => {
        // Backspacing a thousands separator should remove the preceding digit, not get stuck.
        if (field.selectionStart !== field.selectionEnd) return;
        const i=field.selectionStart;
        if(event.inputType==='deleteContentBackward' && field.value[i-1]===' ')field.setSelectionRange(i-2,i);
        if(event.inputType==='deleteContentForward' && field.value[i]===' ')field.setSelectionRange(i,i+2);
        last=field.value;
      });
      field.addEventListener('input', () => {
        const raw=field.value, pos=field.selectionStart;
        const formatted=formatAmount(raw);
        if(formatted===null){field.value=last;return}
        const after=raw.slice(pos).replace(/\s/g,'').length;
        field.value=formatted;last=formatted;
        let cursor=formatted.length,remaining=after;
        while(cursor>0 && remaining>0){cursor--;if(formatted[cursor]!==' ')remaining--}
        field.setSelectionRange(cursor,cursor);
      });
      field.addEventListener('blur', () => {
        const formatted=formatAmount(field.value,true);
        if(formatted!==null)field.value=last=formatted;
      });
    }
    const categoryNames = {
      "14": "Гірнича продукція, неблагородні метали та супутня продукція",
      "15": "Продукти харчування, напої, тютюн та супутня продукція",
      "16": "Сільськогосподарська техніка",
      "18": "Одяг, взуття, сумки та аксесуари",
      "19": "Шкіряні та текстильні, пластмасові та гумові матеріали",
      "22": "Друкована та супутня продукція",
      "24": "Хімічна продукція",
      "30": "Офісна та комп’ютерна техніка, устаткування та приладдя, крім меблів та пакетів програмного забезпечення",
      "31": "Електротехнічне устаткування, апаратура, обладнання та матеріали; освітлювальне устаткування",
      "32": "Радіо-, телевізійна, комунікаційна, телекомунікаційна та супутня апаратура й обладнання",
      "33": "Медичне обладнання, фармацевтична продукція та засоби особистої гігієни",
      "34": "Транспортне обладнання та допоміжне приладдя до нього",
      "35": "Охоронне, протипожежне, поліцейське та оборонне обладнання",
      "37": "Музичні інструменти, спортивні товари, ігри, іграшки, ремісничі, художні матеріали та приладдя",
      "38": "Лабораторне, оптичне та високоточне обладнання (крім лінз)",
      "39": "Меблі (у тому числі офісні меблі), меблево-декоративні вироби, побутова техніка (крім освітлювального обладнання) та засоби для чищення",
      "41": "Зібрана дощова та очищена вода",
      "42": "Промислова техніка",
      "43": "Гірничодобувне та будівельне обладнання",
      "44": "Конструкції та конструкційні матеріали; допоміжна будівельна продукція (крім електроапаратури)",
      "45": "Будівельні роботи та поточний ремонт",
      "48": "Пакети програмного забезпечення та інформаційні системи",
      "50": "Послуги з ремонту і технічного обслуговування",
      "51": "Послуги зі встановлення (крім програмного забезпечення)",
      "55": "Готельні, ресторанні послуги та послуги з роздрібної торгівлі",
      "60": "Транспортні послуги (крім транспортування відходів)",
      "63": "Додаткові та допоміжні транспортні послуги; послуги туристичних агентств",
      "64": "Поштові та телекомунікаційні послуги",
      "65": "Комунальні послуги",
      "66": "Фінансові та страхові послуги",
      "70": "Послуги у сфері нерухомості",
      "71": "Архітектурні, будівельні, інженерні та інспекційні послуги",
      "72": "Послуги у сфері інформаційних технологій: консультування, розробка програмного забезпечення, послуги мережі Інтернет і послуги з підтримки",
      "73": "Послуги у сфері НДДКР та пов’язані консультаційні послуги",
      "75": "Адміністративні, оборонні послуги та послуги у сфері соціального захисту",
      "76": "Послуги, пов’язані з нафтогазовою промисловістю",
      "77": "Послуги у сфері сільського господарства, лісівництва, рослинництва, водного господарства та бджільництва",
      "79": "Ділові послуги: юридичні, маркетингові, консультаційні, кадрові, поліграфічні та охоронні",
      "80": "Послуги у сфері освіти та навчання",
      "85": "Послуги у сфері охорони здоров’я та соціальної допомоги",
      "90": "Послуги у сферах поводження зі стічними водами та сміттям, послуги у сферах санітарії та охорони довкілля",
      "92": "Послуги у сфері відпочинку, культури та спорту",
      "98": "Інші громадські, соціальні та особисті послуги",
      "03": "Сільськогосподарська, фермерська продукція, продукція рибальства, лісівництва та супутня продукція",
      "09": "Нафтопродукти, паливо, електроенергія та інші джерела енергії"
    };
    const statusNames = {
      'active.tendering':'Прийом пропозицій', 'active.auction':'Аукціон',
      'active.qualification':'Кваліфікація', 'active.awarded':'Визначено переможця',
      'active.pre-qualification':'Попередня кваліфікація', active:'Активна',
      complete:'Завершена', cancelled:'Скасована', unsuccessful:'Не відбулася'
    };
    const kyiv = {timeZone:'Europe/Kyiv'};
    const dayFormat = new Intl.DateTimeFormat('uk-UA', {...kyiv, dateStyle:'short'});
    const monthFormat = new Intl.DateTimeFormat('en-CA', {...kyiv, year:'numeric', month:'2-digit'});
    const stampFormat = new Intl.DateTimeFormat('uk-UA', {...kyiv, dateStyle:'short', timeStyle:'short'});
    let records = [];
    let visible = 50;
    let snapshot;
    let loadedMonth;
    let refreshId = 0;
    let taxSearch;
    let buyerPair;
    const riskVerified=new Map(),riskOpened=new Set();let riskCandidates=[],riskRunning=false,riskProgress='';
    let riskPrices=new Map(), riskAutoBusy=false, riskAutoPending=[]; const riskAutoActive=new Set();
    const checkedTaxNumbers = new WeakMap();
    const norm = value => String(value ?? '').trim().toLocaleLowerCase('uk');
    const categories = row => row.categories?.length ? row.categories : [row.cpv?.slice(0,2) || 'unknown'];
    const suppliers = row => row.suppliers?.length ? row.suppliers : (row.winner ? [row.winner] : []);
    const winnerDetails = row => row.winnerDetails?.length
      ? row.winnerDetails : suppliers(row).map(name => ({name}));
    function subjectLabels(row) {
      return [...new Set((row.subjects || []).map(item => item.name).filter(Boolean))];
    }
    function typeName(row) {
      const subjects = subjectLabels(row);
      if (subjects.length) {
        const short = subjects.slice(0, 2).map(name => name.length > 160 ? name.slice(0, 159).trimEnd() + '…' : name);
        return short.join(' · ') + (subjects.length > 2 ? ' · ще ' + (subjects.length - 2) : '');
      }
      const labels = (row.types || []).map(type => type.name).filter(Boolean);
      if (labels.length) {
        const unique = [...new Set(labels)];
        const first = unique.slice(0, 2).join(' · ');
        return unique.length > 2 ? first + ' · ще ' + (unique.length - 2) : first;
      }
      const fallback = categories(row).map(code => categoryNames[code]).filter(Boolean);
      return fallback.join(' · ') || 'Не вказано';
    }
    function monthOf(value) {
      if (!Number.isFinite(Date.parse(value))) return '';
      const parts = monthFormat.formatToParts(new Date(value));
      return ['year','month'].map(key => parts.find(part => part.type === key).value).join('-');
    }
    function money(amount, currency = 'UAH') {
      const code = /^[A-Z]{3}$/.test(currency) ? currency : 'UAH';
      return new Intl.NumberFormat('uk-UA', {style:'currency', currency:code, maximumFractionDigits:2}).format(amount);
    }
    function renderOptions() {
      const statusFilter = byId('statusFilter');
      if (statusFilter) {
        const selected = statusFilter.value;
        const statuses = [...new Set(records.map(row => row.status).filter(Boolean))];
        statuses.sort((a, b) => (statusNames[a] || a).localeCompare(statusNames[b] || b, 'uk'));
        const defaultLabel = statusFilter.options[0]?.textContent || 'Статус';
        statusFilter.replaceChildren(new Option(defaultLabel, ''), ...statuses.map(status =>
          new Option(statusNames[status] || status, status)));
        if (statuses.includes(selected)) statusFilter.value = selected;
      }
      const chosen = byId('category').value;
      const codes = [...new Set([...Object.keys(categoryNames), ...records.flatMap(categories)])].sort();
      byId('category').replaceChildren(new Option('Усі категорії', ''), ...codes.map(code =>
        new Option(code === 'unknown' ? 'Без коду ДК' : (categoryNames[code] ? code + ' · ' + categoryNames[code] : 'ДК ' + code), code)));
      byId('category').value = codes.includes(chosen) ? chosen : '';
      for (const [id, list] of [
        ['buyers', records.flatMap(row => [row.buyer, row.buyerEdrpou])],
        ['suppliers', records.flatMap(row => winnerDetails(row).flatMap(winner => [winner.name, winner.edrpou]))]
      ]) {
        const names = [...new Set(list.filter(Boolean))].sort((a,b) => a.localeCompare(b,'uk'));
        byId(id).replaceChildren(...names.map(name => new Option(name)));
      }
    }
    function addCell(row, value, klass) {
      const cell = row.insertCell();
      cell.textContent = value ?? '';
      if (klass) cell.className = klass;
      return cell;
    }
    const isFop = name => /^\s*(?:ф\s*\.?\s*о\s*\.?\s*п\.?(?=\s|["«.-])|фізична\s+особа[\s\-–—]+підприємець)/iu.test(name || '');
    function appendOrganization(cell, organization, record, enableFopProfile) {
      const entry = document.createElement('div');
      entry.textContent = organization.name;
      if (organization.edrpou) {
        const isCompany = /^\d{8}$/.test(organization.edrpou) && !/^(\d)\1{7}$/.test(organization.edrpou);
        const code = document.createElement(isCompany ? 'button' : 'span');
        code.className = isCompany ? 'company-code' : 'small';
        code.textContent = 'ЄДРПОУ ' + organization.edrpou;
        if (isCompany) {
          code.type = 'button';
          code.dataset.companyCode = organization.edrpou;
          code.dataset.companyName = organization.name || '';
          code.dataset.tenderId = record?.id || '';
          code.dataset.tenderNumber = record?.tenderID || '';
        }
        entry.append(document.createElement('br'), code);
      }
      if (enableFopProfile) {
        const codeLine = document.createElement('div');
        codeLine.hidden = !isFop(organization.name);
        const code = document.createElement('button');
        code.type = 'button';
        code.className = 'company-code';
        code.textContent = 'ІПН · джерело';
        code.dataset.fopName = organization.name;
        code.dataset.tenderId = record.id;
        code.dataset.tenderNumber = record.tenderID;
        codeLine.append(code);
        entry.append(codeLine);
        window.procurementCompanyInfo?.observeFopCode(entry, code, taxNumber => {
          if (!taxNumber) return;
          code.textContent = 'ІПН ' + taxNumber;
          codeLine.hidden = false;
          enableFopProfile();
        });
      }
      cell.append(entry);
      return entry;
    }
    function appendWinnerProfile(cell, winner, record) {
      const code = String(winner.edrpou || '');
      const hasProfile = /^\d{8}$/.test(code) && !/^(\d)\1{7}$/.test(code);
      const canCheckFop = !code && /^[a-f0-9]{32}$/i.test(record?.id || '') && Boolean(winner.name);
      const item = document.createElement('div');
      const profile = document.createElement('div');
      item.append(profile);
      cell.append(item);
      const label = 'Аналіз переможця';
      const ariaLabel = label + ' · ' + winner.name;
      item.className = 'winner-actions';
      function showLink(params) {
        const link = document.createElement('a');
        link.className = 'winner-profile';
        link.textContent = label;
        link.setAttribute('aria-label', ariaLabel);
        link.href = './risks/?' + params.toString();
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        profile.replaceChildren(link);
      }
      const showFopProfile = () => {
        if (profile.firstElementChild?.tagName !== 'A') {
          showLink(new URLSearchParams({fop:record.id, name:winner.name}));
        }
      };
      if (hasProfile) showLink(new URLSearchParams({edrpou:code}));
      else if (canCheckFop && isFop(winner.name)) showFopProfile();
      else {
        const action = document.createElement('button');
        action.className = 'winner-profile';
        action.textContent = label;
        action.setAttribute('aria-label', ariaLabel);
        action.type = 'button';
        action.disabled = true;
        action.title = 'Ідентифікатор переможця не підтверджено';
        profile.append(action);
      }
      if (/^[a-f0-9]{32}$/i.test(record?.id || '') && window.procurementDocuments?.openPayments) {
        const payments = document.createElement('button');
        payments.type = 'button';
        payments.className = 'payments-button';
        payments.textContent = 'Платежі між сторонами';
        payments.setAttribute('aria-haspopup', 'dialog');
        payments.setAttribute('aria-label', 'Платежі між сторонами · ' + winner.name);
        payments.addEventListener('click', () => window.procurementDocuments.openPayments(record, payments, winner, financeLink(record)));
        item.append(payments);
      }
      return canCheckFop ? showFopProfile : null;
    }
    function appendDocumentsButton(container, record, winner, contractOnly = false) {
      if (!/^[a-f0-9]{32}$/i.test(record.id || '') || !window.procurementDocuments) return;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'tender-documents-button';
      const label = contractOnly ? 'Документи договору' : 'Документи пропозиції';
      button.textContent = winner ? label : 'Тендерна документація';
      button.setAttribute('aria-haspopup', 'dialog');
      button.setAttribute('aria-label', winner ? label + ' · ' + winner.name : 'Тендерна документація · ' + record.tenderID);
      button.addEventListener('click', () => window.procurementDocuments.open(record, button, winner, contractOnly));
      container.append(button);
    }
    const buyerKey = row => row.buyerEdrpou || norm(row.buyer);
    const supplierKey = winner => winner.edrpou || norm(winner.name);

    function summarizeBuyer(rows) {
      const suppliers = new Map();
      let unallocated = 0;
      for (const row of rows) {
        const unique = new Map(winnerDetails(row).filter(winner => supplierKey(winner))
          .map(winner => [supplierKey(winner), winner]));
        const values = (row.contractValues || []).filter(value =>
          Number.isFinite(value.amount) && /^[A-Z]{3}$/.test(value.currency));
        if (unique.size !== 1 && values.length) unallocated++;
        for (const [key, winner] of unique) {
          if (!suppliers.has(key)) suppliers.set(key, {winner, count: 0, amounts: new Map()});
          const supplier = suppliers.get(key);
          supplier.count++;
          if (unique.size !== 1) continue;
          for (const {amount, currency} of values) {
            supplier.amounts.set(currency, (supplier.amounts.get(currency) || 0) + amount);
          }
        }
      }
      const totalUah = [...suppliers.values()].reduce((sum, supplier) =>
        sum + (supplier.amounts.get('UAH') ?? 0), 0);
      return {suppliers, unallocated, totalUah};
    }

    function compareBuyerRows(a, b, key, direction) {
      const left = a[key], right = b[key];
      if (left == null && right != null) return 1;
      if (right == null && left != null) return -1;
      return direction * ((left ?? 0) - (right ?? 0))
        || b.count - a.count || a.name.localeCompare(b.name, 'uk');
    }

    function openBuyerAnalysis(record) {
      const key = buyerKey(record);
      const rows = records.filter(row => buyerKey(row) === key);
      const {suppliers, unallocated, totalUah} = summarizeBuyer(rows);
      const dialog = byId('buyer-analysis');
      const period = byId('month').selectedOptions[0].textContent;
      byId('buyer-analysis-title').textContent = record.buyer;
      byId('buyer-analysis-scope').textContent = period + ' · Закупівель: ' + rows.length
        + ' · Переможців: ' + suppliers.size;
      byId('buyer-analysis-note').textContent = suppliers.size
        ? 'Сортування за сумою та частки ґрунтуються на договорах у гривнях, суми яких можна віднести до одного переможця.'
          + (unallocated ? ' Закупівель із сумами без однозначної прив’язки: ' + unallocated + '.' : '')
        : 'У вибраному періоді немає закупівель із визначеним переможцем.';
      const percent = new Intl.NumberFormat('uk-UA', {style:'percent', maximumFractionDigits:1});
      const list = byId('buyer-analysis-rows');
      const entries = Array.from(suppliers, ([supplier, item]) => {
        const row = document.createElement('tr');
        const cell = addCell(row);
        const action = document.createElement('button');
        action.type = 'button';
        action.className = 'tender-documents-button';
        action.textContent = item.winner.name || item.winner.edrpou;
        action.addEventListener('click', () => {
          fields.forEach(id => { byId(id).value = ''; });
          byId('buyer').value = record.buyerEdrpou || record.buyer;
          byId('supplier').value = item.winner.edrpou || item.winner.name;
          buyerPair = {buyer: key, supplier};
          visible = 50;
          dialog.close();
          render();
          byId('buyer').focus();
        });
        cell.append(action);
        addCell(row, String(item.count));
        addCell(row, [...item.amounts].map(([currency, amount]) => money(amount, currency)).join(' · ') || '—');
        const amount = item.amounts.get('UAH');
        const share = totalUah > 0 && amount != null ? amount / totalUah : null;
        addCell(row, share == null ? '—' : percent.format(share));
        return {row, name: action.textContent, count: item.count, amount, share};
      });
      const sortButtons = [...dialog.querySelectorAll('[data-buyer-sort]')];
      let sortKey = 'amount', sortDirection = -1;
      function showSortedRows() {
        entries.sort((a, b) => compareBuyerRows(a, b, sortKey, sortDirection));
        list.replaceChildren(...entries.map(entry => entry.row));
        for (const button of sortButtons) {
          const header = button.closest('th');
          if (button.dataset.buyerSort === sortKey) {
            header.setAttribute('aria-sort', sortDirection === 1 ? 'ascending' : 'descending');
          } else {
            header.removeAttribute('aria-sort');
          }
        }
      }
      for (const button of sortButtons) {
        button.onclick = () => {
          const key = button.dataset.buyerSort;
          sortDirection = key === sortKey ? -sortDirection : -1;
          sortKey = key;
          showSortedRows();
        };
      }
      showSortedRows();
      list.closest('table').hidden = !suppliers.size;
      dialog.showModal();
    }

    const PRICE_ORIGIN='https://007-price-production.up.railway.app';
    const LEGACY_PRICE_STORAGE='007-registry-price-v1';
    const priceStorageKey=owner=>owner?.principal?'007-registry-price.user.v2:'+owner.principal:null;
    let activePriceStorage=priceStorageKey(window.__007VerifiedOwner);
    const PRICE_UA=/^UA-\d{4}-\d{2}-\d{2}-\d+-[a-z]+$/i;
    const priceDate=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v));
    const priceText=(v,n)=>typeof v==='string'&&v.trim().length>0&&v.length<=n;
    const priceNum=v=>typeof v==='number'&&Number.isFinite(v)&&v>0&&v<=1e12;
    function validatePriceResult(v) {
      if(!v||typeof v.tenderId!=='string'||!PRICE_UA.test(v.tenderId||'')||!priceText(v.name,160)||!priceText(v.unit,50)||
        !priceDate(v.targetDate)||typeof v.vat!=='boolean'||!priceNum(v.contract)||!priceNum(v.median)||
        !priceNum(v.quantity)||!Number.isInteger(v.sample)||v.sample<1||v.sample>10000000||
        !['catalog','manual'].includes(v.kind)||!Array.isArray(v.sources)||v.sources.length<1||v.sources.length>20)return null;
      const sources=[];
      for(const s of v.sources){
        if(!s||!priceText(s.label,100)||!priceDate(s.date)||s.date>v.targetDate||!priceText(s.url,2048))return null;
        let u;try{u=new URL(s.url)}catch{return null}
        if(!['https:','http:'].includes(u.protocol)||u.username||u.password)return null;
        if(v.kind==='catalog'&&(u.origin!=='https://market-api.prozorro.gov.ua'||!/^\/api\/prices\/[0-9A-Za-z_-]{1,32}$/.test(u.pathname)||u.search||u.hash))return null;
        sources.push({url:u.href,label:s.label,date:s.date});
      }
      if(v.kind==='catalog'&&sources.length!==1||v.kind==='manual'&&sources.length!==v.sample)return null;
      const deviation=Math.round((v.contract/v.median-1)*10000)/100;
      if(!Number.isFinite(deviation))return null;
      return {tenderId:v.tenderId.toUpperCase().replace(/-[A-Z]+$/,m=>m.toLowerCase()),name:v.name,unit:v.unit,targetDate:v.targetDate,
        vat:v.vat,contract:v.contract,median:v.median,quantity:v.quantity,sample:v.sample,kind:v.kind,sources,deviation,savedAt:typeof v.savedAt==='string'&&Number.isFinite(Date.parse(v.savedAt))?v.savedAt:new Date().toISOString()};
    }
    function readPriceResults(){if(!activePriceStorage)return [];try{const v=JSON.parse(localStorage.getItem(activePriceStorage)||'[]');return Array.isArray(v)?v.map(validatePriceResult).filter(Boolean).slice(0,500):[]}catch{return []}}
    let priceResults=readPriceResults();
    function updatePriceOwner(){
      const key=priceStorageKey(window.__007VerifiedOwner);
      if(key!==activePriceStorage){activePriceStorage=key;priceResults=readPriceResults();render()}
      try{byId('legacyRegistryImport').hidden=!(window.__007VerifiedOwner?.canImportLegacy&&key&&!localStorage.getItem(key)&&localStorage.getItem(LEGACY_PRICE_STORAGE))}catch{}
    }
    window.addEventListener('007-hub:storage-owner',updatePriceOwner);
    byId('legacyRegistryImport').onclick=()=>{
      if(!window.__007VerifiedOwner?.canImportLegacy||!activePriceStorage)return;
      try{if(localStorage.getItem(activePriceStorage)||!localStorage.getItem(LEGACY_PRICE_STORAGE))return;
       if(!confirm('Імпортувати старі спільні результати PRICE у ваш обліковий запис? Старі дані не видаляються.'))return;
       const v=JSON.parse(localStorage.getItem(LEGACY_PRICE_STORAGE)||'[]');if(!Array.isArray(v))return;
       localStorage.setItem(activePriceStorage,JSON.stringify(v.map(validatePriceResult).filter(Boolean).slice(0,500)));priceResults=readPriceResults();byId('legacyRegistryImport').hidden=true;render()
      }catch{}
    };
    function savePriceResult(v){
      const clean=validatePriceResult(v);if(!clean||!activePriceStorage)return false;
      const rows=readPriceResults().filter(x=>!(x.tenderId===clean.tenderId&&x.name===clean.name&&x.unit===clean.unit&&x.kind===clean.kind&&x.vat===clean.vat&&x.targetDate===clean.targetDate));
      rows.unshift(clean);try{localStorage.setItem(activePriceStorage,JSON.stringify(rows.slice(0,500)));priceResults=rows.slice(0,500);return true}catch{return false}
    }
    function initPriceImport(){
      const q=new URLSearchParams(location.search),nonce=q.get('priceImport'),expected=q.get('tender');
      if(!nonce||!window.opener||!/^[a-f0-9-]{36}$/.test(nonce)||!PRICE_UA.test(expected||''))return;
      const sender=window.opener;
      const receive=event=>{
        if(event.origin!==PRICE_ORIGIN||event.source!==sender||event.data?.type!=='007-price:result'||event.data.nonce!==nonce)return;
        window.removeEventListener('message',receive);
        const v=event.data.result;
        const ok=typeof v?.tenderId==='string'&&v.tenderId.toLowerCase()===expected.toLowerCase()&&savePriceResult(v);
        sender.postMessage({type:'007-price:ack',nonce,ok:!!ok},PRICE_ORIGIN);
        const url=new URL(location.href);url.searchParams.delete('priceImport');history.replaceState(history.state,'',url.href);
        byId('priceImportNotice').hidden=false;byId('priceImportNotice').textContent=ok?'Результат PRICE збережено у цьому браузері.':'Не вдалося зберегти результат PRICE.';
        render();
        try{window.opener=null}catch{}
      };
      window.addEventListener('message',receive);
      sender.postMessage({type:'007-price:ready',nonce},PRICE_ORIGIN);
    }
    const hubPriceImports=new Map();
    window.addEventListener('message',event=>{
      const msg=event.data,hubOrigin='https://plan-control-production.up.railway.app';
      if(window.parent===window||event.source!==window.parent||event.origin!==hubOrigin||msg?.type!=='007-hub:price-import-result'||typeof msg.nonce!=='string'||!(/^[a-f0-9-]{36}$/i.test(msg.nonce)))return;
      if(!activePriceStorage)return; // The parent retries until the verified workspace is ready.
      const expected=new URLSearchParams(location.search).get('tender');
      if(!PRICE_UA.test(expected||'')||typeof msg.result?.tenderId!=='string'||msg.result.tenderId.toLowerCase()!==expected.toLowerCase())return;
      let ok=hubPriceImports.get(msg.nonce);
      if(ok===undefined){ok=!!savePriceResult(msg.result);hubPriceImports.set(msg.nonce,ok);if(hubPriceImports.size>100)hubPriceImports.delete(hubPriceImports.keys().next().value);
        byId('priceImportNotice').hidden=false;byId('priceImportNotice').textContent=ok?'Результат PRICE збережено у цьому браузері.':'Не вдалося зберегти результат PRICE.';render();}
      event.source.postMessage({type:'007-hub:price-import-ack',nonce:msg.nonce,ok},hubOrigin);
    });
    window.addEventListener('storage',e=>{if(e.key===activePriceStorage&&activePriceStorage){priceResults=readPriceResults();render();}});
    function appendPriceResults(cell, record){
      const results=priceResults.filter(x=>x.tenderId.toLowerCase()===String(record.tenderID||'').toLowerCase());
      if(!results.length)return;
      const details=document.createElement('details');details.className='price-summary';
      const head=document.createElement('summary');const latest=results[0];head.textContent='007 PRICE · '+money(latest.median,'UAH')+'/'+latest.unit+' · '+(latest.deviation>0?'+':'')+latest.deviation.toFixed(2)+'%'+(results.length>1?' · '+results.length+' перевірок':'');if(window.ProcurementRisk.priceRisk([latest]).state==='signal')head.textContent+=' · Перевірити';details.append(head);
      for(const r of results.slice(0,20)){
        const wrap=document.createElement('div');wrap.className='price-check';
        const title=document.createElement('strong');title.textContent=r.name;
        const values=document.createElement('span');values.textContent='Медіана '+money(r.median,'UAH')+'/'+r.unit+' · '+(r.deviation>0?'+':'')+r.deviation.toFixed(2)+'%';
        const evidence=window.ProcurementRisk.priceRisk([r]);const signal=document.createElement('span');signal.className='price-signal'+(evidence.state==='signal'?' attention':'');
        signal.textContent=evidence.state==='signal'?'Потребує перевірки (≥20%)':evidence.state==='clear'?'Відхилення <20%':r.kind==='manual'?'Ручне зіставлення':'Недостатньо зіставних даних';
        const context=document.createElement('small');context.textContent=(r.kind==='catalog'?'Prozorro Market':'Ринкові пропозиції')+' · '+r.sample+' спост. · '+r.targetDate+' · '+(r.vat?'з ПДВ':'без ПДВ')+' · ціна '+money(r.contract,'UAH');
        wrap.append(title,values,signal,context);
        for(const source of r.sources){const a=document.createElement('a');a.href=source.url;a.target='_blank';a.rel='noopener noreferrer';a.textContent=source.label+' · '+source.date;wrap.append(a)}
        const remove=document.createElement('button');remove.type='button';remove.className='tender-documents-button';remove.textContent='Видалити локальний результат';remove.onclick=()=>{const rows=readPriceResults().filter(x=>!(x.tenderId===r.tenderId&&x.name===r.name&&x.unit===r.unit&&x.kind===r.kind&&x.vat===r.vat&&x.targetDate===r.targetDate));try{localStorage.setItem(PRICE_STORAGE,JSON.stringify(rows));priceResults=rows;render()}catch{byId('priceImportNotice').hidden=false;byId('priceImportNotice').textContent='Не вдалося видалити локальний результат.'}};wrap.append(remove);details.append(wrap);
      }
      cell.append(details);
    }

    // PRICE receives only the public procurement identifier, never HUB session tokens.
    function priceLink(record) {
      const id = String(record.id || '');
      const ua = String(record.tenderID || '');
      const identifier=/^[a-f0-9]{32}$/i.test(id)?id:/^UA-\d{4}-\d{2}-\d{2}-\d+-[a-z]+$/i.test(ua)?ua:null;
      if(!identifier)return null;
      const hubOrigin='https://plan-control-production.up.railway.app';
      const url=new URL('/hub/',hubOrigin);url.searchParams.set('price',identifier);
      const anchor=document.createElement('a');
      anchor.href=url.href;
      anchor.className='tender-documents-button';
      anchor.textContent='007 PRICE · Аналіз цін';
      anchor.setAttribute('aria-label','Аналіз цін у 007 PRICE · '+ua);
      anchor.addEventListener('click',event=>{
        if(window.parent===window)return; // Standalone registry navigates to HUB in the same browser tab.
        event.preventDefault();
        const requestId=crypto.randomUUID();
        let notice=anchor.nextElementSibling;
        if(!notice||!notice.classList.contains('price-link-status')){
          notice=document.createElement('small');notice.className='price-link-status small';
          notice.setAttribute('role','status');anchor.after(notice);
        }
        notice.textContent='Відкриваємо PRICE у HUB…';
        const receive=e=>{
          if(e.origin!==hubOrigin||e.source!==window.parent||e.data?.type!=='007-hub:price-opened'||e.data.requestId!==requestId)return;
          clearTimeout(timer);window.removeEventListener('message',receive);
          notice.textContent=e.data.ok?'':'Немає доступу до PRICE. Зверніться до адміністратора HUB.';
        };
        window.addEventListener('message',receive);
        const timer=setTimeout(()=>{
          window.removeEventListener('message',receive);
          notice.textContent='Оновіть сторінку HUB та повторіть спробу.';
        },4000);
        window.parent.postMessage({type:'007-hub:open-price',identifier,requestId},hubOrigin);
      });
      return anchor;
    }

    // Carry only the public tender identifier; HUB authorizes FINANCE after PIN.
    function financeLink(record) {
      const id=String(record.id||''), ua=String(record.tenderID||'');
      const identifier=/^[a-f0-9]{32}$/i.test(id)?id:/^UA-\d{4}-\d{2}-\d{2}-\d{6}-[a-z]$/i.test(ua)?ua:null;
      if(!identifier)return null;
      const url=new URL('/hub/','https://plan-control-production.up.railway.app');
      url.searchParams.set('finance',identifier);
      const link=document.createElement('a');
      link.href=url.href;
      link.className='tender-documents-button';
      link.textContent='007 FINANCE · Фінанси';
      link.setAttribute('aria-label','Відкрити в 007 FINANCE · '+(ua||id));
      link.addEventListener('click',event=>{
        if(window.parent===window)return;
        event.preventDefault();const hubOrigin='https://plan-control-production.up.railway.app',requestId=crypto.randomUUID();
        const receive=e=>{if(e.origin!==hubOrigin||e.source!==window.parent||e.data?.type!=='007-hub:finance-opened'||e.data.requestId!==requestId)return;
          clearTimeout(timer);window.removeEventListener('message',receive);if(e.data.ok){link.textContent='✓ 007 FINANCE · Фінанси'}else alert('Немає доступу до FINANCE.');};
        window.addEventListener('message',receive);const timer=setTimeout(()=>{window.removeEventListener('message',receive);alert('Оновіть HUB та повторіть спробу.');},4000);
        window.parent.postMessage({type:'007-hub:open-finance',identifier,requestId},hubOrigin);
      });
      return link;
    }

    // Pass only a public identifier; the HUB enforces project access and
    // verifies the tender again before adding it to the existing draft.
    function requestsLink(record) {
      const id=String(record.id||''),ua=String(record.tenderID||'');
      const identifier=/^[a-f0-9]{32}$/i.test(id)?id:/^UA-\d{4}-\d{2}-\d{2}-\d{6}-[a-z]$/i.test(ua)?ua:null;
      if(!identifier)return null;
      const hubOrigin='https://plan-control-production.up.railway.app';
      const url=new URL('/hub/',hubOrigin);url.searchParams.set('requests',identifier);
      const link=document.createElement('a');link.href=url.href;
      link.className='tender-documents-button';link.textContent='Зробити запит';
      link.setAttribute('aria-label','Зробити запит · '+(ua||id));
      link.addEventListener('click',event=>{
        if(window.parent===window)return;
        event.preventDefault();const requestId=crypto.randomUUID();
        const receive=e=>{if(e.origin!==hubOrigin||e.source!==window.parent||e.data?.type!=='007-hub:requests-opened'||e.data.requestId!==requestId)return;
          clearTimeout(timer);window.removeEventListener('message',receive);if(!e.data.ok)alert('Немає доступу до 007 Запити.');};
        window.addEventListener('message',receive);const timer=setTimeout(()=>{window.removeEventListener('message',receive);alert('Оновіть HUB та повторіть спробу.');},5000);
        window.parent.postMessage({type:'007-hub:open-requests',identifier,requestId},hubOrigin);
      });
      return link;
    }
    window.procurementRequestsLink=requestsLink;

    function rowElement(record) {
      const row = document.createElement('tr');
      const idCell = addCell(row);
      const link = document.createElement('a');
      link.textContent = record.tenderID;
      link.href = 'https://prozorro.gov.ua/uk/tender/' + encodeURIComponent(record.tenderID);
      link.target = '_blank';
      link.rel = 'noopener';
      link.className = 'id';
      const date = document.createElement('span');
      date.className = 'small';
      date.textContent = Number.isFinite(Date.parse(record.createdAt)) ? dayFormat.format(new Date(record.createdAt)) : '';
      idCell.append(link, date);
      const cardButton=document.createElement('a');cardButton.className='tender-documents-button';cardButton.textContent='Картка 007';
      const cardId=/^[a-f0-9]{32}$/i.test(record.id||'')?record.id:record.tenderID;
      const hubOrigin='https://plan-control-production.up.railway.app',cardUrl=new URL('/hub/',hubOrigin);cardUrl.searchParams.set('procurement_card',cardId);cardButton.href=cardUrl.href;
      cardButton.onclick=e=>{if(window.parent===window)return;e.preventDefault();const local=priceResults.filter(x=>x.tenderId.toLowerCase()===String(record.tenderID).toLowerCase()).slice(0,4).map(({name,unit,median,contract,deviation,sample,targetDate,savedAt})=>({name,unit,median,contract,deviation,sample,targetDate,savedAt}));
       window.parent.postMessage({type:'007-hub:unified-procurement-card',identifier:cardId,requestId:crypto.randomUUID(),priceResults:local},hubOrigin)};
      idCell.append(cardButton);
      appendDocumentsButton(idCell, record);
      const price = priceLink(record);
      if (price) idCell.append(price);
      const finance=financeLink(record);
      if (finance) idCell.append(finance);
      const requests=requestsLink(record);if(requests)idCell.append(requests);
      appendPriceResults(idCell, record);
      const type = addCell(row, typeName(record), 'title');
      const subjects = subjectLabels(record);
      if (subjects.length) type.title = subjects.join('\n');
      const codes = [...new Set((record.subjects || []).map(item => item.code).filter(Boolean))];
      if (!codes.length && record.cpv) codes.push(record.cpv);
      if (codes.length) {
        const code = document.createElement('span');
        code.className = 'small';
        code.textContent = 'ДК ' + codes.slice(0, 2).join(' · ') + (codes.length > 2 ? ' · ще ' + (codes.length - 2) : '');
        code.title = codes.join(', ');
        type.append(code);
      }
      addCell(row, money(record.amount, record.currency), 'sum');
      const totals = new Map();
      for (const value of record.contractValues || []) {
        totals.set(value.currency, (totals.get(value.currency) || 0) + value.amount);
      }
      const contract = addCell(row, totals.size
        ? [...totals].map(([currency, amount]) => money(amount, currency)).join(' · ')
        : (record.signedContractCount ? 'Немає суми' : '—'), 'sum');
      if (totals.size && record.signedContractCount > record.contractValues.length) {
        contract.title = 'Сума доступна лише для частини договорів';
      }
      const buyerCell = addCell(row);
      appendOrganization(buyerCell, {name: record.buyer, edrpou: record.buyerEdrpou}, record);
      if (record.buyerEdrpou || (record.buyer && record.buyer !== 'Не вказано')) {
        const analyzeBuyer = document.createElement('button');
        analyzeBuyer.type = 'button';
        analyzeBuyer.className = 'tender-documents-button';
        analyzeBuyer.textContent = 'Аналіз замовника';
        analyzeBuyer.setAttribute('aria-label', 'Аналіз замовника · ' + record.buyer);
        analyzeBuyer.addEventListener('click', () => openBuyerAnalysis(record));
        buyerCell.append(analyzeBuyer);
      }
      const winnerCell = addCell(row);
      const winners = winnerDetails(record);
      const profileCell = addCell(row);
      for (const winner of winners) {
        const enableFopProfile = appendWinnerProfile(profileCell, winner, record);
        const entry = appendOrganization(winnerCell, winner, record, enableFopProfile);
        entry.classList.add('winner-entry');
        appendDocumentsButton(entry, record, winner);
        appendDocumentsButton(entry, record, winner, true);
      }
      if (!winners.length) {
        winnerCell.textContent = 'Не визначено';
        profileCell.textContent = '—';
      }
      appendRisk(addCell(row),record);
      addCell(row, statusNames[record.status] || record.status);
      return row;
    }
    function riskFor(record){
      const id=String(record.id||''), cached=riskVerified.get(id);
      const live=cached&&cached.modifiedAt===record.modifiedAt&&(!record.riskEvidence||Date.parse(cached.result?.evidence?.at||'')>=Date.parse(record.riskEvidence.at||''))?cached.result:null;
      return window.ProcurementRisk.evaluate(record,riskPrices.get(String(record.tenderID||'').toLowerCase())||[],live);
    }
    async function verifyRisk(record){
      try{
        const result=await window.ProcurementRisk.verify(record,window.procurementCompanyInfo);
        riskVerified.set(record.id,{modifiedAt:record.modifiedAt,result});
      }catch(error){
        // No fabricated "no risk"; display that the check is incomplete.
        riskVerified.set(record.id,{modifiedAt:record.modifiedAt,error:'Перевірка не завершилась: джерело недоступне.'});
      }
    }
    function appendRisk(cell,record){
      const result=riskFor(record),details=document.createElement('details');details.className='risk-check';details.open=riskOpened.has(record.id);details.addEventListener('toggle',()=>{if(details.open)riskOpened.add(record.id);else riskOpened.delete(record.id)});
      const summary=document.createElement('summary');
      summary.textContent=result.signals.length?'⚑ '+result.signals.length+' · '+result.signals.map(c=>c.name).join('; '):riskAutoActive.has(record.id)?'Перевіряється…':result.checked?(result.unknown?'Перевірено '+result.checked+' · ще '+result.unknown+' без даних':'Сигналів не виявлено'):result.notApplicable?'Частина ознак не застосовується · решта без даних':record.riskEvidence||riskVerified.has(record.id)?'Недостатньо даних':'Очікує перевірки';
      if(result.signals.length)summary.className='risk-signal';
      details.append(summary);
      const labels={signal:'Потребує перевірки',clear:'Ознаку не підтверджено',unknown:'Недостатньо даних',na:'Не застосовується',partial:'Часткове підтвердження'};
      for(const check of result.checks){
        const p=document.createElement('p'),strong=document.createElement('strong');
        strong.textContent=check.name+' · '+(labels[check.state]||labels.unknown);
        if(check.state==='signal')strong.className='risk-signal';
        p.append(strong,document.createElement('br'),document.createTextNode(check.reason||'Докази відсутні.'));
        if(check.at)p.append(document.createElement('br'),document.createTextNode('Дані: '+String(check.at).slice(0,10)));
        if(check.source){const a=document.createElement('a');a.href=check.source;a.target='_blank';a.rel='noopener noreferrer';a.textContent='Джерело';p.append(document.createElement('br'),a);}
        if(check.name==='Ціна ≥20% над медіаною'&&check.state==='unknown'){const a=priceLink(record);if(a){a.textContent='Відкрити 007 PRICE · зіставити позицію та повернути результат';p.append(document.createElement('br'),a)}}
        details.append(p);
      }
      const cached=riskVerified.get(record.id);
      if(cached?.error){const p=document.createElement('p');p.textContent=cached.error;details.append(p);}
      const button=document.createElement('button');button.type='button';button.textContent=cached?.result?'Перевірити повторно':'Перевірити зараз';button.disabled=riskRunning||riskAutoActive.has(record.id)||!(/^[a-f0-9]{32}$/i.test(record.id||''));
      button.onclick=async()=>{button.disabled=true;button.textContent='Перевіряємо…';riskOpened.add(record.id);await verifyRisk(record);render();};
      details.append(button);
      cell.append(details);
    }
    byId('riskBatch').onclick=async()=>{
      if(riskRunning||riskAutoBusy)return;
      const batch=riskCandidates.filter(row=>/^[a-f0-9]{32}$/i.test(row.id||'')&&
        (!riskAutoActive.has(row.id)&&(!riskVerified.get(row.id)?.result||riskVerified.get(row.id).modifiedAt!==row.modifiedAt))).slice(0,50);
      if(!batch.length){riskProgress='Нових неперевірених карток у вибірці немає. Окремі картки можна перевірити повторно.';render();return}
      riskRunning=true;byId('riskBatch').disabled=true;
      for(let i=0;i<batch.length;i+=4){
        await Promise.all(batch.slice(i,i+4).map(verifyRisk));
        riskProgress='Перевірено '+Math.min(i+4,batch.length)+' із '+batch.length+' карток за поточними фільтрами.';
        byId('riskStatus').textContent=riskProgress+' · Індикатори не є доказом порушення.';
      }
      riskRunning=false;byId('riskBatch').disabled=false;render();
    };
    function queueVisibleRisk(shown){
      // An unmodified row can have null modifiedAt; an absent cache is still unverified.
      riskAutoPending=shown.slice(0,50).filter(row=>!row.riskEvidence&&/^[a-f0-9]{32}$/i.test(row.id||'')&&!riskAutoActive.has(row.id)&&(!riskVerified.has(row.id)||riskVerified.get(row.id).modifiedAt!==row.modifiedAt));
      if(!riskAutoBusy&&!riskRunning&&riskAutoPending.length)void runVisibleRisk();
    }
    async function runVisibleRisk(){
      if(riskAutoBusy||riskRunning)return;
      riskAutoBusy=true;byId('riskBatch').disabled=true;
      try{
        let processed=0;
        while(riskAutoPending.length&&!riskRunning){
          const batch=riskAutoPending.splice(0,4).filter(row=>!riskVerified.has(row.id)||riskVerified.get(row.id).modifiedAt!==row.modifiedAt);
          batch.forEach(row=>riskAutoActive.add(row.id));
          await Promise.all(batch.map(verifyRisk));
          batch.forEach(row=>riskAutoActive.delete(row.id));
          processed+=batch.length;
          if(processed%12===0||!riskAutoPending.length)render();
        }
      }finally{riskAutoBusy=false;byId('riskBatch').disabled=riskRunning||!!taxSearch;}
    }
    function render() {
      const values = Object.fromEntries(fields.map(id => [id, norm(byId(id)?.value)]));
      const minimum = parseAmount(byId('minimum')?.value);
      const maximum = parseAmount(byId('maximum')?.value);
      const taxNumber = !buyerPair && /^\d{10}$/.test(values.supplier) ? values.supplier : '';
      riskPrices=new Map();for(const p of priceResults){const k=String(p.tenderId||'').toLowerCase();if(!riskPrices.has(k))riskPrices.set(k,[]);riskPrices.get(k).push(p)}
      let candidates = records.filter(row =>
        (!values.statusFilter || norm(row.status) === values.statusFilter)
        && (!values.category || categories(row).includes(values.category))
        && (minimum === null || (row.currency === 'UAH' && row.amount >= minimum))
        && (maximum === null || (row.currency === 'UAH' && row.amount <= maximum))
        && (buyerPair
          ? buyerKey(row) === buyerPair.buyer && winnerDetails(row).some(winner => supplierKey(winner) === buyerPair.supplier)
          : (!values.buyer || norm([row.buyer, row.buyerEdrpou].join(' ')).includes(values.buyer))
            && (taxNumber || !values.supplier || winnerDetails(row).some(winner =>
              norm([winner.name, winner.edrpou].join(' ')).includes(values.supplier))))
        && (!values.query || norm([row.tenderID, row.title, typeName(row), ...subjectLabels(row), row.cpv].join(' ')).includes(values.query)));
      riskCandidates=candidates;
      let knownSignals=0,unknown=0,checked=0,waiting=0;const flagged=[];
      for(const row of candidates){const v=riskFor(row);if(v.signals.length){knownSignals++;flagged.push(row)}if(v.unknown)unknown++;if(v.checked)checked++;if(!row.riskEvidence&&!riskVerified.get(row.id)?.result)waiting++;}
      if(values.riskFilter==='signals')candidates=flagged;
      byId('riskBatch').disabled=riskRunning||riskAutoBusy||!!taxNumber; byId('riskStatus').textContent=(taxNumber?'Індикатори до уточнення ІПН. ':'')+(riskProgress?riskProgress+' · ':'')+'Індикатори: '+knownSignals+' з '+riskCandidates.length+' закупівель; перевірені ознаки: '+checked+'; очікують карток: '+waiting+'; неповні докази: '+unknown+'. Це не є доказом порушення. Перевірка охоплює лише доступні джерела.';
      if (!taxNumber) {
        taxSearch = null;
        renderResults(candidates);
        return;
      }
      renderTaxSearch(taxNumber, candidates.filter(row => /^[a-f0-9]{32}$/i.test(row.id || '')
        && winnerDetails(row).some(winner => winner.name && !winner.edrpou)));
    }

    function renderTaxSearch(number, candidates) {
      if (taxSearch?.number === number && candidates.length === taxSearch.candidates.length
        && candidates.every((row, index) => row === taxSearch.candidates[index])) {
        showTaxSearch(taxSearch);
        return;
      }
      const search = {number, candidates, matched:new Set(), pending:false, unavailable:false};
      taxSearch = search;
      const unknown = candidates.filter(row => {
        const numbers = checkedTaxNumbers.get(row);
        if (numbers?.includes(number)) search.matched.add(row);
        return !numbers;
      });
      const companyInfo = window.procurementCompanyInfo;
      search.pending = Boolean(companyInfo && unknown.length);
      search.unavailable = !companyInfo && Boolean(unknown.length);
      showTaxSearch(search);
      if (search.pending) {
        const cached = unknown.filter(row => companyInfo.hasTenderDetails(row.id));
        const uncached = unknown.filter(row => !companyInfo.hasTenderDetails(row.id));
        checkTaxNumbers(search, [...cached, ...uncached], companyInfo);
      }
    }

    async function checkTaxNumbers(search, rows, companyInfo) {
      for (let i = 0; i < rows.length && search === taxSearch; i += 5) {
        const batch = rows.slice(i, i + 5);
        const results = await Promise.allSettled(batch.map(row => companyInfo.lookupFopTaxNumbers(row.id,
          winnerDetails(row).filter(winner => winner.name && !winner.edrpou).map(winner => winner.name))));
        let found = false;
        for (const [index, result] of results.entries()) {
          const numbers = result.status === 'fulfilled' ? result.value : null;
          if (!numbers) search.unavailable = true;
          else {
            const row = batch[index];
            checkedTaxNumbers.set(row, numbers);
            if (numbers.includes(search.number)) {
              search.matched.add(row);
              found = true;
            }
          }
        }
        if (search === taxSearch && found) showTaxSearch(search);
      }
      if (search !== taxSearch) return;
      search.pending = false;
      showTaxSearch(search);
    }

    function showTaxSearch(search) {
      const status = search.pending ? 'Шукаємо за ІПН у Prozorro…'
        : search.unavailable ? 'Частину закупівель не вдалося перевірити в Prozorro' : '';
      renderResults(search.candidates.filter(row => search.matched.has(row)), status);
    }

    function renderResults(shown, status = '') {
      byId('count').textContent = shown.length.toLocaleString('uk-UA');
      byId('total').textContent = money(shown.reduce((sum, row) => sum + (row.currency === 'UAH' ? Number(row.amount) : 0), 0));
      byId('more').hidden = shown.length <= visible;
      if (shown.length) {
        byId('resultText').textContent = 'Показано ' + Math.min(visible, shown.length) + ' із ' + shown.length
          + (status ? ' · ' + status : '');
        byId('rows').replaceChildren(...shown.slice(0, visible).map(rowElement));
      } else {
        byId('resultText').textContent = status || (!loadedMonth ? 'Завантаження закупівель…' : (!records.length && (snapshot?.collecting || !snapshot?.generatedAt) ? (loadedMonth === 'all' ? 'Дані за весь період ще завантажуються' : 'Дані за цей місяць ще завантажуються') : 'За фільтрами закупівель не знайдено'));
        const row = document.createElement('tr');
        const cell = addCell(row, byId('resultText').textContent, 'empty');
        cell.colSpan = 9;
        byId('rows').replaceChildren(row);
      }
      queueVisibleRisk(shown);
      const totalCaption = byId('total').previousElementSibling;
      totalCaption.textContent = 'Очікувана сума в гривні';
    }
    function setupMonths() {
      const current = monthOf(new Date().toISOString());
      const formatter = new Intl.DateTimeFormat('uk-UA', {...kyiv, month:'long', year:'numeric'});
      const options = [];
      for (let date = new Date('2026-01-15T12:00:00Z'); monthOf(date.toISOString()) <= current; date.setUTCMonth(date.getUTCMonth() + 1)) {
        const label = formatter.format(date);
        options.push(new Option(label[0].toLocaleUpperCase('uk') + label.slice(1), monthOf(date.toISOString())));
      }
      const month = byId('month');
      month.replaceChildren(new Option('За весь період', 'all'), ...options.reverse());
      month.value = 'all';
    }

    async function fetchData(file) {
      let response;
      try {
        const base = 'https://raw.githubusercontent.com/tarabukinus-stack/zakupivli/main/data/';
        response = await fetch(base + file + '?v=' + Math.floor(Date.now()/60000), {
          cache:'no-store', signal:AbortSignal.timeout(12000)
        });
      } catch (error) {
        console.warn(error);
      }
      if (!response?.ok) response = await fetch('./data/' + file, {cache:'no-store'});
      if (!response.ok) throw new Error('HTTP ' + response.status);
      return response.json();
    }

    async function refresh() {
      const requestedMonth = byId('month')?.value || monthOf(new Date().toISOString());
      const requestId = ++refreshId;
      try {
        const data = await fetchData('tenders.json');
        if (loadedMonth === requestedMonth && data.generatedAt === snapshot?.generatedAt) return;
        let monthData = data.records || [];
        const publishedMonths = data.months || [];
        if (requestedMonth === 'all') {
          const monthlyRecords = [];
          for (let i = 0; i < publishedMonths.length; i += 4) {
            const batch = await Promise.all(publishedMonths.slice(i, i + 4)
              .map(month => fetchData('months/' + month + '.json')));
            if (requestId !== refreshId) return;
            monthlyRecords.push(...batch.flatMap(result => result.records || []));
          }
          const unique = new Map([...monthData, ...monthlyRecords].map(row => [row.id, row]));
          monthData = [...unique.values()].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
        } else if (publishedMonths.includes(requestedMonth)) {
          const result = await fetchData('months/' + requestedMonth + '.json');
          monthData = result.records || [];
        }
        if (requestId !== refreshId) return;
        snapshot = data;
        loadedMonth = requestedMonth;
        records = monthData
          .filter(row => requestedMonth === 'all' || monthOf(row.createdAt) === requestedMonth)
          .map(row => ({...row, currency: row.currency || 'UAH'}));
        byId('updated').textContent = data.collecting ? 'Збір триває · дані додаються'
          : data.generatedAt ? 'Оновлено ' + stampFormat.format(new Date(data.generatedAt)) : 'Очікується перше оновлення';
        renderOptions();
        render();
      } catch (error) {
        if (requestId !== refreshId) return;
        byId('updated').textContent = 'Помилка завантаження · повторимо автоматично';
        console.error(error);
      }
    }
    if (byId('month')?.tagName === 'SELECT') setupMonths();
    // Reverse deep-link from PRICE: select the correct month and exact UA filter.
    const linkedFilters = new URLSearchParams(location.search);
    const linkedTender = linkedFilters.get('tender') || '';
    if (!linkedTender) {
      for (const name of ['buyer','supplier']) {
        const code=linkedFilters.get(name)||'';
        if (/^\d{8}$/.test(code)&&byId(name))byId(name).value=code;
      }
    }
    if (/^UA-\d{4}-\d{2}-\d{2}-\d+-[a-z]+$/i.test(linkedTender)) {
      byId('query').value = linkedTender;
      const linkedMonth = linkedTender.slice(3, 10);
      if ([...byId('month').options].some(option => option.value === linkedMonth)) {
        byId('month').value = linkedMonth;
      }
    }
    byId('month')?.addEventListener('change', () => {
      visible = 50;
      loadedMonth = null;
      records = [];
      render();
      refresh();
    });
    ['minimum','maximum'].forEach(id => wireAmount(byId(id)));
    fields.forEach(id => byId(id)?.addEventListener('input', () => {
      if (id === 'buyer' || id === 'supplier') buyerPair = null;
      if(id!=='riskFilter')riskProgress='';
      visible = 50;
      render();
    }));
    byId('reset').addEventListener('click', () => {
      buyerPair = null;riskProgress='';
      fields.forEach(id => {
        const field = byId(id);
        if (field) field.value = '';
      });
      visible = 50;
      render();
    });
    byId('more').addEventListener('click', () => {visible += 50; render();});
    updatePriceOwner();initPriceImport();
    refresh();
    setInterval(refresh, 60_000);



    const HUB_VIEW_ORIGIN='https://plan-control-production.up.railway.app';
    function sendRegistryView(){
      if(window.parent===window)return;
      const view=Object.fromEntries([...fields,'month'].map(id=>[id,String(byId(id)?.value||'')]));
      window.parent.postMessage({type:'007-hub:tab-view',view},HUB_VIEW_ORIGIN);
    }
    fields.forEach(id=>{byId(id)?.addEventListener('input',()=>setTimeout(sendRegistryView,0));byId(id)?.addEventListener('change',()=>setTimeout(sendRegistryView,0));});
    byId('month')?.addEventListener('change',()=>setTimeout(sendRegistryView,0));
    byId('reset')?.addEventListener('click',()=>setTimeout(sendRegistryView,0));
    window.addEventListener('message',async e=>{
      if(window.parent===window||e.origin!==HUB_VIEW_ORIGIN||e.source!==window.parent||e.data?.type!=='007-hub:restore-view'||!e.data.view)return;
      const v=e.data.view,month=byId('month');
      if(month&&typeof v.month==='string'&&[...month.options].some(o=>o.value===v.month)){month.value=v.month;loadedMonth=null;records=[]}
      buyerPair=null;
      await refresh();
      for(const id of fields){const el=byId(id);if(!el||typeof v[id]!=='string'||v[id].length>100)continue;if(el.tagName==='SELECT'&&![...el.options].some(o=>o.value===v[id]))continue;el.value=v[id];}
      visible=50;render();
    });

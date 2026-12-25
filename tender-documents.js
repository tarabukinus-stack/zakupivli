(() => {
  'use strict';

  const dateFormat = new Intl.DateTimeFormat('uk-UA', {
    dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Kyiv'
  });
  let dialog;
  let opener;
  let request = 0;

  function documentLink(file) {
    if (!file?.url || (file.confidentiality && file.confidentiality !== 'public')) return null;
    try {
      const url = new URL(file.url);
      if (url.protocol !== 'https:' || url.username || url.password) return null;
      return {
        url: url.href,
        title: file.title || 'Документ',
        date: file.dateModified || file.datePublished
      };
    } catch {
      return null;
    }
  }

  function bidDocuments(bid) {
    return [
      ...(bid?.documents || []), ...(bid?.eligibilityDocuments || []),
      ...(bid?.qualificationDocuments || []), ...(bid?.financialDocuments || [])
    ];
  }

  function normalizedName(value) {
    return String(value || '').normalize('NFKC').toLocaleLowerCase('uk')
      .replace(/[’‘ʼ]/g, "'").replace(/\s+/g, ' ').trim();
  }

  function supplierCode(organization) {
    const identifier = organization.identifier;
    return ['UA-EDR', 'UA-IPN'].includes(identifier?.scheme) ? String(identifier.id || '') : '';
  }

  function winnerMatcher(winner, suppliers) {
    const code = String(winner.edrpou || '');
    if (code) return organization => supplierCode(organization) === code;
    const name = normalizedName(winner.name);
    const named = organization => Boolean(name) && [organization.name, organization.identifier?.legalName]
      .some(value => normalizedName(value) === name);
    const codes = new Set(suppliers.filter(named).map(supplierCode).filter(Boolean));
    if (codes.size > 1) return () => false;
    const uniqueCode = codes.values().next().value;
    return organization => uniqueCode && supplierCode(organization)
      ? supplierCode(organization) === uniqueCode : named(organization);
  }

  function winnerContext(tender, selectedWinner) {
    const bids = tender.bids || [];
    const bidsById = new Map(bids.filter(bid => bid.id).map(bid => [bid.id, bid]));
    const contracts = tender.contracts || [];
    const awards = tender.awards || [];
    const awardSuppliers = award => award.suppliers?.length
      ? award.suppliers : bidsById.get(award.bid_id)?.tenderers || [];
    const confirmedContracts = contracts.filter(contract =>
      ['active', 'terminated'].includes(contract.status)
      || (contract.dateSigned && !['pending', 'cancelled', 'unsuccessful'].includes(contract.status)));
    const matchesWinner = selectedWinner && winnerMatcher(selectedWinner, [
      ...awards.filter(award => award.status === 'active').flatMap(awardSuppliers),
      ...confirmedContracts.flatMap(contract => contract.suppliers || [])
    ]);
    return {bidsById, contracts, awards, awardSuppliers, confirmedContracts, matchesWinner};
  }

  function contractsForWinner(tender, winner) {
    const {contracts, awards, awardSuppliers, confirmedContracts, matchesWinner} = winnerContext(tender, winner);
    const winnerAwardIds = new Set(awards.filter(award => award.id && award.status === 'active'
      && awardSuppliers(award).some(matchesWinner)).map(award => award.id));
    const confirmed = new Set(confirmedContracts);
    return contracts.filter(contract => {
      const linked = winnerAwardIds.has(contract.awardID);
      if (!confirmed.has(contract) && (!linked || ['cancelled', 'unsuccessful'].includes(contract.status))) return false;
      return contract.suppliers?.length ? contract.suppliers.some(matchesWinner) : linked;
    });
  }

  function lotTitles(tender) {
    return new Map((tender.lots || []).map((lot, index) => [
      lot.id, 'Лот ' + (index + 1) + (lot.title ? ' · ' + lot.title : '')
    ]));
  }

  function addDocument(groups, title, file) {
    const doc = documentLink(file);
    if (!doc) return;
    if (!groups.has(title)) groups.set(title, new Map());
    groups.get(title).set(JSON.stringify([doc.url, doc.title, doc.date]), doc);
  }

  function tenderDocumentation(tender) {
    const groups = new Map();
    const lots = lotTitles(tender);
    for (const file of tender.documents || []) {
      if (file?.documentOf && !['tender', 'lot', 'item'].includes(file.documentOf)) continue;
      addDocument(groups, lots.get(file?.relatedItem) || 'Документи замовника', file);
    }
    return groups;
  }

  function winnerProposalDocuments(tender, winner) {
    const groups = new Map();
    const lots = lotTitles(tender);
    const {bidsById, awards, awardSuppliers, matchesWinner} = winnerContext(tender, winner);
    for (const award of awards) {
      if (award.status !== 'active' || !awardSuppliers(award).some(matchesWinner)) continue;
      const title = lots.get(award.lotID) || winner.name;
      const bid = bidsById.get(award.bid_id);
      for (const file of bidDocuments(bid)) {
        const fileLot = file?.documentOf === 'lot' || lots.has(file?.relatedItem) ? file?.relatedItem : '';
        if (!award.lotID || !fileLot || fileLot === award.lotID) addDocument(groups, title, file);
      }
    }
    return groups;
  }

  function buildDialog() {
    const panel = document.createElement('dialog');
    panel.className = 'company-dialog tender-documents-dialog';
    panel.setAttribute('aria-labelledby', 'tender-documents-heading');
    panel.innerHTML = '<div class="company-dialog-head"><h2 id="tender-documents-heading"></h2>'
      + '<form method="dialog"><button type="submit" autofocus aria-label="Закрити">×</button></form></div>'
      + '<div data-payment-reference hidden><p data-payment-scope>Суми охоплюють платежі між платником і одержувачем за вибраний рік. Серед них можуть бути платежі за іншими договорами. Загальна сума не є підтвердженою оплатою за цією закупівлею.</p>'
      + '<p class="small"><span data-payment-year></span><span data-payment-filters></span></p>'
      + '<p data-payment-finance hidden></p>'
      + '<p><a data-007-search href="https://007.org.ua/search" target="_blank" rel="noopener noreferrer">Відкрити пошук 007.org.ua</a></p></div>'
      + '<p class="tender-documents-status" role="status"></p><div data-document-groups></div>'
      + '<p><a data-tender-source target="_blank" rel="noopener noreferrer">Відкрити закупівлю в Prozorro</a></p>'
      + '<p data-card-reference hidden><a data-tender-card target="_blank" rel="noopener noreferrer">Картка закупівлі ↗</a></p>'
      + '<p data-requests-link hidden></p>';
    panel.addEventListener('click', event => { if (event.target === panel) panel.close(); });
    panel.addEventListener('close', () => {
      request++;
      if (opener?.isConnected) opener.focus();
    });
    document.body.append(panel);
    return panel;
  }

  function groupElement(title, files) {
    const details = document.createElement('details');
    const summary = document.createElement('summary');
    summary.textContent = title + ' · ' + files.size;
    const list = document.createElement('ul');
    for (const file of files.values()) {
      const item = document.createElement('li');
      const link = document.createElement('a');
      link.href = file.url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = file.title;
      item.append(link);
      if (Number.isFinite(Date.parse(file.date))) {
        const date = document.createElement('span');
        date.className = 'small';
        date.textContent = dateFormat.format(new Date(file.date));
        item.append(date);
      }
      list.append(item);
    }
    details.append(summary, list);
    return details;
  }

  function contractDocumentGroups(summary, details, fallbackNumber) {
    const label = 'Договір ' + (details?.contractID || summary.contractID || fallbackNumber);
    const changes = details?.changes || summary.changes || [];
    const changeLabels = new Map(changes.filter(change => change.id).map((change, index) => [
      change.id, change.changeNumber ? 'Зміна № ' + change.changeNumber : 'Зміна ' + (index + 1)
    ]));
    const documents = new Map();
    for (const entry of [...(summary.documents || []), ...(details?.documents || [])]) {
      if (entry) documents.set(entry.id || JSON.stringify([entry.url, entry.title]), entry);
    }
    for (const change of changes) {
      for (const entry of change.documents || []) {
        if (entry) documents.set(entry.id || JSON.stringify([entry.url, entry.title]), {
          ...entry, documentOf: 'change', relatedItem: change.id
        });
      }
    }
    const mainFiles = new Map();
    const changeFiles = new Map();
    for (const [key, entry] of documents) {
      const file = documentLink(entry);
      if (!file) continue;
      if (entry.documentOf !== 'change') mainFiles.set(key, file);
      else {
        const change = changeLabels.get(entry.relatedItem) || 'Зміни до договору';
        if (!changeFiles.has(change)) changeFiles.set(change, new Map());
        changeFiles.get(change).set(key, file);
      }
    }
    const groups = new Map();
    if (mainFiles.size) groups.set(label, mainFiles);
    for (const [change, files] of changeFiles) groups.set(label + ' · ' + change, files);
    return groups;
  }

  async function showContractDocuments(tender, winner, current, status, container) {
    const contracts = contractsForWinner(tender, winner);
    if (!contracts.length) {
      status.textContent = 'У Prozorro немає пов’язаного договору для цього переможця.';
      return;
    }
    const companyInfo = window.procurementCompanyInfo;
    const results = await Promise.allSettled(contracts.map(contract => companyInfo?.getContract?.(contract.id)));
    if (current !== request || !dialog.open) return;

    let unavailable = false;
    for (const [index, result] of results.entries()) {
      const details = result.status === 'fulfilled' ? result.value : null;
      if (!details) unavailable = true;
      const groups = contractDocumentGroups(contracts[index], details, index + 1);
      for (const [title, files] of groups) {
        const group = groupElement(title, files);
        group.open = true;
        container.append(group);
      }
    }
    if (unavailable) status.textContent = 'Не вдалося отримати всі деталі договорів. Нижче доступні файли з картки закупівлі, якщо вони є.';
    else status.textContent = container.firstElementChild ? '' : 'У деталях договору немає доступних публічних файлів.';
  }

  function setProcurementCard(record) {
    const entry = dialog.querySelector('[data-card-reference]');
    const card = entry.querySelector('[data-tender-card]');
    entry.hidden = true;
    const requestsEntry=dialog.querySelector('[data-requests-link]');requestsEntry.replaceChildren();requestsEntry.hidden=true;
    card.removeAttribute('href');
    const uuid = typeof record?.id === 'string' && /^[a-f0-9]{32}$/i.test(record.id)
      ? record.id.toLowerCase() : null;
    if (!uuid) return;
    const url = new URL('/hub/', 'https://plan-control-production.up.railway.app');
    url.searchParams.set('procurement_card', uuid);
    card.href = url.href;
    entry.hidden = false;
    const requestLink=window.procurementRequestsLink?.(record);if(requestLink){requestsEntry.append(requestLink);requestsEntry.hidden=false;}
  }

  async function open(record, button, winner, contractOnly = false) {
    dialog ||= buildDialog();
    opener = button;
    const current = ++request;
    const heading = contractOnly ? 'Документи договору' : 'Документи пропозиції';
    dialog.querySelector('h2').textContent = winner
      ? heading + ' · ' + winner.name : 'Тендерна документація · ' + record.tenderID;
    const source = dialog.querySelector('[data-tender-source]');
    source.href = 'https://prozorro.gov.ua/uk/tender/' + encodeURIComponent(record.tenderID);
    source.textContent = 'Відкрити закупівлю в Prozorro';
    source.hidden = false;
    setProcurementCard(record);
    dialog.querySelector('[data-payment-reference]').hidden = true;
    const status = dialog.querySelector('[role="status"]');
    const container = dialog.querySelector('[data-document-groups]');
    container.replaceChildren();
    status.textContent = 'Завантажуємо перелік документів…';
    if (!dialog.open) dialog.showModal();
    let tender;
    try {
      tender = await window.procurementCompanyInfo?.getTender(record.id);
    } catch (error) {
      console.error(error);
    }
    if (current !== request || !dialog.open) return;
    if (!tender) {
      status.textContent = 'Не вдалося завантажити перелік. Відкрийте закупівлю в Prozorro.';
      return;
    }
    if (contractOnly && winner) {
      status.textContent = 'Завантажуємо деталі договору…';
      await showContractDocuments(tender, winner, current, status, container);
      return;
    }
    const groups = winner ? winnerProposalDocuments(tender, winner) : tenderDocumentation(tender);
    if (!groups.size) {
      status.textContent = winner
        ? 'У протоколі розкриття пропозицій немає доступних файлів пропозиції цього переможця.'
        : 'У розділі «Тендерна документація» немає доступних публічних файлів.';
      return;
    }
    status.textContent = winner ? 'Джерело — «Протокол розкриття пропозицій» у Prozorro.' : '';
    for (const [title, files] of groups) {
      const group = groupElement(title, files);
      group.open = true;
      container.append(group);
    }
  }

  const paymentYear = 2026;
  const search007 = 'https://007.org.ua/search';
  const paymentSnapshots = 'https://raw.githubusercontent.com/tarabukinus-stack/zakupivli/main/data/payments-007/';
  const currency007 = new Intl.NumberFormat('uk-UA', {style:'currency',currency:'UAH'});
  const sheetJs = 'https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js';
  let excelLibrary;

  function yearlySearch007(payerCode, recipientCode) {
    if (!/^\d{8}$/.test(payerCode) || !/^\d{8}(?:\d{2})?$/.test(recipientCode)) return null;
    const url = new URL(search007);
    url.hash = new URLSearchParams({
      edrpou:payerCode,
      trans_filter:JSON.stringify({partner:recipientCode}),
      date_from:paymentYear + '-01-01',
      date_to:paymentYear + '-12-31',
      find:'1'
    }).toString();
    return url.href;
  }

  function paymentName(value) {
    return normalizedName(value).replace(/^(?:ф\s*\.?\s*о\s*\.?\s*[-–]?\s*п\.?|фізична\s+особа[\s\-–]+підприємець)\s+/iu,'');
  }

  async function loadPayments007(payerCode) {
    const file = payerCode + '.json';
    let response;
    try {
      response = await fetch(paymentSnapshots + file + '?v=' + Math.floor(Date.now() / 60000), {
        cache:'no-store', signal:AbortSignal.timeout(10000)
      });
    } catch {}
    if (!response?.ok) response = await fetch('./data/payments-007/' + file, {cache:'no-store', signal:AbortSignal.timeout(10000)});
    if (response.status === 404) return null;
    if (!response.ok) throw new Error('HTTP ' + response.status);
    return response.json();
  }

  function contractReference(payment, contracts, tenderNumber) {
    const purpose = normalizedName(payment.purpose);
    if (tenderNumber && purpose.includes(normalizedName(tenderNumber))) return true;
    return contracts.some(contract => {
      const number = normalizedName(contract.number).replace(/^\s*(?:no|[№#])\s*/, '');
      if (!number) return false;
      const escaped = number.replace(/[.*+?^$\{\}()|[\]\\]/g, '\\$&');
      const pattern = '(?:договір|договором|договору|дог\\.?)[\\s:]*(?:no|[№#])?\\s*'
        + escaped + '(?![\\p{L}\\p{N}/-])';
      return new RegExp(pattern, 'u').test(purpose);
    });
  }

  function paymentGroup(title, payments) {
    const group = document.createElement('details');
    group.open = true;
    const summary = document.createElement('summary');
    summary.textContent = title + ' · ' + payments.length;
    const list = document.createElement('ul');
    for (const payment of payments) {
      const item = document.createElement('li');
      const heading = document.createElement('strong');
      const date = payment.date.split('-').reverse().join('.');
      heading.textContent = date + ' · ' + currency007.format(payment.amountCents / 100);
      const parties = document.createElement('div');
      parties.textContent = [payment.payer, payment.recipient].filter(Boolean).join(' → ');
      const purpose = document.createElement('div');
      purpose.className = 'small';
      purpose.textContent = payment.purpose || 'Призначення платежу відсутнє';
      item.append(heading, parties, purpose);
      list.append(item);
    }
    group.append(summary, list);
    return group;
  }

  function loadExcel() {
    if (window.XLSX) return Promise.resolve(window.XLSX);
    if (!excelLibrary) {
      excelLibrary = new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = sheetJs;
        script.onload = () => window.XLSX ? resolve(window.XLSX) : reject(new Error('SheetJS unavailable'));
        script.onerror = () => { script.remove(); reject(new Error('SheetJS unavailable')); };
        document.head.append(script);
      }).catch(error => { excelLibrary = null; throw error; });
    }
    return excelLibrary;
  }

  function excelButton(payments, record) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = 'Вивантажити в Excel';
    const message = document.createElement('span');
    message.className = 'small';
    message.setAttribute('role','status');
    button.addEventListener('click', async () => {
      button.disabled = true;
      message.textContent = '';
      try {
        const xlsx = await loadExcel();
        const rows = [['ID трансакції 007','Дата','Платник','Одержувач','Сума, грн','Призначення платежу','Непідтверджений зв’язок із договором']];
        for (const payment of payments) {
          rows.push([payment.id,payment.date,payment.payer,payment.recipient,payment.amountCents / 100,
            payment.purpose,payment.reference ? 'Можливий збіг за призначенням' : 'Платіж між сторонами']);
        }
        const sheet = xlsx.utils.aoa_to_sheet(rows);
        sheet['!cols'] = [20,13,42,42,16,75,30].map(wch => ({wch}));
        sheet['!autofilter'] = {ref:sheet['!ref']};
        const book = xlsx.utils.book_new();
        xlsx.utils.book_append_sheet(book,sheet,'Платежі між сторонами');
        const tenderNumber = String(record.tenderID || 'закупівля').replace(/[^A-Za-zА-Яа-яІіЇїЄєҐґ0-9-]/g,'_');
        xlsx.writeFile(book,'Платежі_між_сторонами_007_' + tenderNumber + '_' + paymentYear + '.xlsx',{compression:true});
      } catch {
        message.textContent = 'Не вдалося сформувати Excel. Спробуйте ще раз.';
      } finally {
        button.disabled = false;
      }
    });
    const controls = document.createElement('div');
    controls.append(button,message);
    return controls;
  }

  async function openPayments(record, button, winner, financeLink) {
    dialog ||= buildDialog();
    opener = button;
    const current = ++request;
    const stillOpen = () => current === request && dialog.open;
    dialog.querySelector('h2').textContent = 'Платежі між сторонами · ' + winner.name;
    const source = dialog.querySelector('[data-tender-source]');
    source.hidden = true;
    setProcurementCard(null);
    const reference = dialog.querySelector('[data-payment-reference]');
    const filters = reference.querySelector('[data-payment-filters]');
    const alternative = reference.querySelector('[data-007-search]');
    alternative.href = search007;
    alternative.textContent = 'Відкрити 007.org.ua';
    const year = reference.querySelector('[data-payment-year]');
    year.textContent = 'Період пошуку: ' + paymentYear + ' рік.';
    filters.textContent = '';
    const finance = reference.querySelector('[data-payment-finance]');
    finance.replaceChildren();
    finance.hidden = !financeLink;
    if (financeLink) {
      financeLink.textContent = 'Перевірити підтверджені оплати за договором у 007 FINANCE ↗';
      financeLink.setAttribute('aria-label', financeLink.textContent + ' · ' + (record.tenderID || record.id));
      finance.append(financeLink);
    }
    reference.hidden = false;
    const status = dialog.querySelector('[role="status"]');
    const container = dialog.querySelector('[data-document-groups]');
    container.replaceChildren();
    status.textContent = 'Завантажуємо платежі з 007.org.ua…';
    if (!dialog.open) dialog.showModal();

    const companyInfo = window.procurementCompanyInfo;
    let tender;
    try { tender = await companyInfo?.getTender(record.id); } catch {}
    if (!stillOpen()) return;
    const payerCode = String(tender?.procuringEntity?.identifier?.id || record.buyerEdrpou || '');
    const companyCode = String(winner.edrpou || '');
    let recipientCode = /^\d{8}$/.test(companyCode) ? companyCode : '';
    if (!recipientCode && !companyCode) {
      try {
        const numbers = await companyInfo?.lookupFopTaxNumbers(record.id, [winner.name]);
        if (numbers?.length === 1 && /^\d{10}$/.test(numbers[0])) recipientCode = numbers[0];
      } catch {}
    }
    if (!stillOpen()) return;
    const yearlyLink = yearlySearch007(payerCode, recipientCode);
    if (yearlyLink) {
      alternative.href = yearlyLink;
      alternative.textContent = 'Запустити пошук у 007 за ' + paymentYear + ' рік';
    }
    filters.textContent = ' · Платник — ' + (payerCode || record.buyer || 'код відсутній')
      + ' · Одержувач — ' + (recipientCode || winner.name);
    if (!/^\d{8}$/.test(payerCode)) {
      status.textContent = 'У закупівлі відсутній код платника.';
      return;
    }

    let data;
    try { data = await loadPayments007(payerCode); } catch {
      if (stillOpen()) status.textContent = 'Не вдалося завантажити дані 007. Спробуйте ще раз або відкрийте пошук на 007.org.ua.';
      return;
    }
    if (!stillOpen()) return;
    const key = companyCode || 'name:' + paymentName(winner.name);
    const rows = data?.year === paymentYear && data.groups ? data.groups[key] : undefined;
    if (!Array.isArray(rows)) {
      status.textContent = 'Дані 007 для цієї пари ще оновлюються. Можна відкрити пошук на 007.org.ua.';
      return;
    }
    year.textContent = 'Бюджетний рік знімка 007: ' + data.year + '.';
    if (!rows.length) {
      status.textContent = 'У даних 007 за ' + paymentYear + ' рік платежів між цими сторонами не знайдено.';
      return;
    }
    const contracts = tender ? contractsForWinner(tender, winner) : [];
    const payments = [...rows].sort((a,b) => b.date.localeCompare(a.date)).map(payment => ({
      ...payment, reference:contractReference(payment, contracts, record.tenderID)
    }));
    const matches = payments.filter(payment => payment.reference);
    const others = payments.filter(payment => !payment.reference);
    status.textContent = 'Платежі між сторонами: ' + payments.length + ' · ' + currency007.format(
      payments.reduce((total,payment) => total + payment.amountCents,0) / 100) + ' за ' + paymentYear + ' рік.';
    container.append(excelButton(payments,record));
    if (matches.length) container.append(paymentGroup('Можливий зв’язок із договором за призначенням платежу',matches));
    if (others.length) container.append(paymentGroup('Інші платежі між сторонами',others));
  }

  window.procurementDocuments = {open, openPayments};
})();

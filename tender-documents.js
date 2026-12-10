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
      + '<p class="tender-documents-status" role="status"></p><div data-document-groups></div>'
      + '<p><a data-tender-source target="_blank" rel="noopener noreferrer">Відкрити закупівлю в Prozorro</a></p>'
      + '<div data-payment-reference hidden><p class="small" data-payment-filters></p>'
      + '<p><a data-007-search href="https://007.org.ua/search" target="_blank" rel="noopener noreferrer">Відкрити пошук 007.org.ua</a></p></div>';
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

  const paymentDate = new Intl.DateTimeFormat('sv-SE', {timeZone:'Europe/Kyiv'});
  const paymentSearch = 'https://spending.gov.ua/new/transactions';
  const spendingApi = 'https://api.spending.gov.ua/api/v2/api/transactions/';
  const calendarDay = 86400000;
  const paymentYear = 2026;
  const search007 = 'https://007.org.ua/search';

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

  function paymentWindows() {
    const start = Date.UTC(paymentYear, 0, 1);
    const yearEnd = Date.UTC(paymentYear, 11, 31);
    const end = Math.min(yearEnd, Date.parse(paymentDate.format(new Date()) + 'T00:00:00Z'));
    const windows = [];
    for (let day = start; day <= end; day += 30 * calendarDay) {
      const last = Math.min(end, day + 29 * calendarDay);
      windows.push([new Date(day).toISOString().slice(0, 10), new Date(last).toISOString().slice(0, 10)]);
    }
    return windows;
  }

  async function fetchPayments(payerCode, recipientCode, [from, to]) {
    const url = new URL(spendingApi);
    url.search = new URLSearchParams({payers_edrpous:payerCode, startdate:from, enddate:to});
    if (recipientCode) url.searchParams.set('recipt_edrpous', recipientCode);
    const response = await fetch(url, {signal:AbortSignal.timeout(15000)});
    if (!response.ok) throw new Error('Spending HTTP ' + response.status);
    const rows = await response.json();
    if (!Array.isArray(rows)) throw new Error('Невідомий формат трансакцій');
    return rows;
  }

  function matchPayment(row, contractsById, tenderNumber, winner, winnerCode) {
    const recipientCode = String(row.recipt_edrpou || '');
    if (winnerCode && /^\d{8,10}$/.test(recipientCode) && recipientCode !== winnerCode) return '';
    const contractId = String(row.contractId || '').toLowerCase();
    const contract = contractsById.get(contractId);
    const sameRecipient = winnerCode === recipientCode && Boolean(winnerCode)
      || winner.name && [row.recipt_name, row.recipt_name_fact]
        .some(value => normalizedName(value) === normalizedName(winner.name));
    if (contract && ((contract.suppliers || []).length < 2 || sameRecipient)) return 'confirmed';
    if (contractId || !sameRecipient) return '';
    const procurement = tenderNumber.toUpperCase();
    if (procurement && (String(row.contractNumber || '').toUpperCase() === procurement
      || String(row.payment_details || '').toUpperCase().includes(procurement))) return 'candidate';
    const purpose = normalizedName(row.payment_details);
    for (const item of contractsById.values()) {
      const number = normalizedName(item.number).replace(/^\s*(?:no|[№#])\s*/, '');
      if (!number) continue;
      const escaped = number.replace(/[.*+?^$\{\}()|[\]\\]/g, '\\$&');
      if (new RegExp('(?:договір|договором|договору|дог\\.?)[\\s:]*(?:no|[№#])?\\s*'
        + escaped + '(?![\\p{L}\\p{N}/-])', 'u').test(purpose)) return 'candidate';
    }
    return '';
  }

  function paymentMoney(amount, currency) {
    return new Intl.NumberFormat('uk-UA', {style:'currency',currency}).format(amount);
  }

  function paymentGroup(title, payments, showTotal) {
    const group = document.createElement('details');
    group.open = true;
    const summary = document.createElement('summary');
    summary.textContent = title + ' · ' + payments.length;
    if (showTotal) {
      const totals = new Map();
      for (const payment of payments) {
        totals.set(payment.currency, (totals.get(payment.currency) || 0) + payment.minorAmount);
      }
      summary.textContent += ' · ' + Array.from(totals, ([currency, amount]) => paymentMoney(amount / 100, currency)).join(' / ');
    }
    group.append(summary);
    const list = document.createElement('ul');
    for (const payment of payments) {
      const item = document.createElement('li');
      const link = document.createElement('a');
      link.href = 'https://spending.gov.ua/new/disposers/1/transactions/' + encodeURIComponent(payment.row.id);
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      const date = /^\d{4}-\d{2}-\d{2}$/.test(String(payment.row.trans_date || ''))
        ? payment.row.trans_date.split('-').reverse().join('.') + ' · ' : '';
      link.textContent = date + paymentMoney(payment.minorAmount / 100, payment.currency);
      const parties = document.createElement('div');
      parties.textContent = [payment.row.payer_name, payment.row.recipt_name].filter(Boolean).join(' → ');
      const purpose = document.createElement('div');
      purpose.className = 'small';
      purpose.textContent = payment.row.payment_details || 'Призначення платежу відсутнє';
      item.append(link, parties, purpose);
      list.append(item);
    }
    group.append(list);
    return group;
  }

  async function openPayments(record, button, winner) {
    dialog ||= buildDialog();
    opener = button;
    const current = ++request;
    const stillOpen = () => current === request && dialog.open;
    dialog.querySelector('h2').textContent = 'Оплати за договором · ' + winner.name;
    const source = dialog.querySelector('[data-tender-source]');
    source.href = paymentSearch;
    source.textContent = 'Джерело трансакцій: Spending.gov.ua';
    const reference = dialog.querySelector('[data-payment-reference]');
    const filters = reference.querySelector('[data-payment-filters]');
    const alternative = reference.querySelector('[data-007-search]');
    alternative.href = search007;
    alternative.textContent = 'Відкрити пошук 007.org.ua';
    filters.textContent = 'Період пошуку — весь ' + paymentYear + ' рік.';
    reference.hidden = false;
    const status = dialog.querySelector('[role="status"]');
    const container = dialog.querySelector('[data-document-groups]');
    container.replaceChildren();
    status.textContent = 'Завантажуємо дані Spending.gov.ua…';
    if (!dialog.open) dialog.showModal();
    let tender;
    try { tender = await window.procurementCompanyInfo?.getTender(record.id); } catch {}
    if (!stillOpen()) return;
    if (!tender) {
      status.textContent = 'Не вдалося завантажити закупівлю з Prozorro. Спробуйте ще раз.';
      return;
    }
    const contracts = contractsForWinner(tender, winner);
    const contractsById = new Map(contracts.filter(contract => /^[a-f0-9]{32}$/i.test(contract.id || ''))
      .map(contract => [contract.id.toLowerCase(), contract]));
    const payerCode = String(tender.procuringEntity?.identifier?.id || record.buyerEdrpou || '');
    const companyCode = String(winner.edrpou || '');
    let recipientCode = /^\d{8}$/.test(companyCode) ? companyCode : '';
    if (!recipientCode && !companyCode) {
      try {
        const numbers = await window.procurementCompanyInfo?.lookupFopTaxNumbers(record.id, [winner.name]);
        if (numbers?.length === 1 && /^\d{10}$/.test(numbers[0])) recipientCode = numbers[0];
      } catch {}
    }
    if (!stillOpen()) return;
    const yearlyLink = yearlySearch007(payerCode, recipientCode);
    if (yearlyLink) {
      alternative.href = yearlyLink;
      alternative.textContent = 'Запустити пошук у 007 за ' + paymentYear + ' рік';
    }
    filters.textContent = '01.01.' + paymentYear + '–31.12.' + paymentYear + ' · Платник — '
      + (payerCode || record.buyer || 'код відсутній') + ' · Одержувач — ' + (recipientCode || winner.name);
    if (!contractsById.size || !/^\d{8}$/.test(payerCode)) {
      status.textContent = 'Бракує даних про договір або код замовника. Перевірте трансакції на Spending.gov.ua.';
      return;
    }
    const checkMaskedRecipients = !companyCode || recipientCode.length === 10;
    if (!recipientCode && !checkMaskedRecipients) {
      status.textContent = 'Код отримувача відсутній. Перевірте трансакції на Spending.gov.ua.';
      return;
    }

    const windows = paymentWindows().reverse();
    const payments = new Map();
    let failed = 0;

    async function search(code) {
      for (let i = 0; i < windows.length && stillOpen(); i += 3) {
        const batch = windows.slice(i, i + 3);
        const results = await Promise.allSettled(batch.map(range => fetchPayments(payerCode, code, range)));
        if (!stillOpen()) return;
        for (const result of results) {
          if (result.status === 'rejected') {
            failed++;
            continue;
          }
          for (const row of result.value) {
            if (!row || !/^\d+$/.test(String(row.id || '')) || String(row.payer_edrpou) !== payerCode) continue;
            const rowCode = String(row.recipt_edrpou || '');
            if (code ? rowCode !== code : !/^[xх*]*$/iu.test(rowCode)) continue;
            const match = matchPayment(row, contractsById, String(record.tenderID || ''), winner, recipientCode);
            if (!match || (!code && match !== 'confirmed')) continue;
            const minorAmount = row.amount == null ? NaN : Math.round(Number(row.amount) * 100);
            const currency = String(row.currency || 'UAH');
            if (Number.isSafeInteger(minorAmount) && /^[A-Z]{3}$/.test(currency)) {
              payments.set(String(row.id), {row, match, minorAmount, currency});
            }
          }
        }
      }
    }

    if (recipientCode) await search(recipientCode);
    if (checkMaskedRecipients && stillOpen()) await search('');
    if (!stillOpen()) return;
    const sorted = [...payments.values()].sort((a, b) => String(b.row.trans_date).localeCompare(String(a.row.trans_date)));
    const confirmed = sorted.filter(payment => payment.match === 'confirmed');
    const candidates = sorted.filter(payment => payment.match === 'candidate');
    if (confirmed.length) container.append(paymentGroup('Оплати, підтверджені за ID договору', confirmed, true));
    if (candidates.length) container.append(paymentGroup('Можливі збіги', candidates, false));
    if (failed) status.textContent = 'Spending.gov.ua не повернув дані за частину або весь період. Перевірка неповна.';
    else if (!sorted.length) status.textContent = 'Оплат у відкритих даних не знайдено.';
    else status.textContent = checkMaskedRecipients ? 'Записи з прихованим кодом отримувача звірено за ID договору.' : '';
  }

  window.procurementDocuments = {open, openPayments};
})();

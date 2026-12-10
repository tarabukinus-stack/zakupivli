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
    return {bids, bidsById, contracts, awards, awardSuppliers, confirmedContracts, matchesWinner};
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

  function groupDocuments(tender, selectedWinner) {
    const lots = new Map((tender.lots || []).map((lot, index) => [
      lot.id, 'Лот ' + (index + 1) + (lot.title ? ' · ' + lot.title : '')
    ]));
    const groups = new Map();
    const winnerGroups = new Map();
    const {bids, bidsById, contracts, awards, awardSuppliers, confirmedContracts, matchesWinner}
      = winnerContext(tender, selectedWinner);
    const includedContracts = new Set();
    function add(target, group, file) {
      const doc = documentLink(file);
      if (!doc) return;
      if (!target.has(group)) target.set(group, new Map());
      target.get(group).set(JSON.stringify([doc.url, doc.title, doc.date]), doc);
    }

    for (const file of tender.documents || []) {
      add(groups, lots.get(file?.relatedItem) || 'Документи закупівлі', file);
    }
    for (const [index, bid] of bids.entries()) {
      const name = (bid.tenderers || []).map(org => org.name || org.identifier?.legalName).filter(Boolean).join(', ')
        || 'Учасник ' + (index + 1);
      const files = bidDocuments(bid);
      const bidLots = [...new Set((bid.lotValues || []).map(value => value.relatedLot).filter(id => lots.has(id)))];
      for (const file of files) {
        const lot = lots.get(file?.relatedItem) || (bidLots.length === 1 ? lots.get(bidLots[0]) : '');
        add(groups, lot ? lot + ' / ' + name : 'Пропозиція · ' + name, file);
      }
    }

    for (const [index, award] of awards.entries()) {
      const bid = bidsById.get(award.bid_id);
      const organizations = awardSuppliers(award);
      const supplier = organizations.map(org => org.name || org.identifier?.legalName).filter(Boolean).join(', ');
      const title = 'Рішення ' + (index + 1) + (supplier ? ' · ' + supplier : '');
      const lot = lots.get(award.lotID);
      for (const file of award.documents || []) add(groups, lot ? lot + ' / ' + title : title, file);
      if (award.status !== 'active' || (matchesWinner && !organizations.some(matchesWinner))) continue;

      const winner = supplier || 'Переможець ' + (index + 1);
      const group = lot ? lot + ' / ' + winner : winner;
      for (const file of bidDocuments(bid)) {
        const fileLot = file?.documentOf === 'lot' || lots.has(file?.relatedItem) ? file?.relatedItem : '';
        if (!award.lotID || !fileLot || fileLot === award.lotID) add(winnerGroups, group, file);
      }
      for (const file of award.documents || []) add(winnerGroups, group, file);
      if (award.id) {
        for (const contract of contracts.filter(contract => contract.awardID === award.id)) {
          includedContracts.add(contract);
          for (const file of contract.documents || []) add(winnerGroups, group, file);
        }
      }
    }
    for (const [index, contract] of contracts.entries()) {
      const title = 'Договір ' + (contract.contractID || index + 1);
      for (const file of contract.documents || []) add(groups, title, file);
    }
    if (matchesWinner) {
      for (const contract of confirmedContracts) {
        if (includedContracts.has(contract) || !(contract.suppliers || []).some(matchesWinner)) continue;
        const title = contract.contractID ? 'Договір ' + contract.contractID : 'Договір';
        for (const file of contract.documents || []) add(winnerGroups, title, file);
      }
    }
    return {groups, winnerGroups};
  }

  function buildDialog() {
    const panel = document.createElement('dialog');
    panel.className = 'company-dialog tender-documents-dialog';
    panel.setAttribute('aria-labelledby', 'tender-documents-heading');
    panel.innerHTML = '<div class="company-dialog-head"><h2 id="tender-documents-heading"></h2>'
      + '<form method="dialog"><button type="submit" autofocus aria-label="Закрити">×</button></form></div>'
      + '<p class="tender-documents-status" role="status"></p><div data-document-groups></div>'
      + '<p><a data-tender-source target="_blank" rel="noopener noreferrer">Відкрити закупівлю в Prozorro</a></p>';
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
    const heading = contractOnly ? 'Документи договору' : 'Документи переможця';
    dialog.querySelector('h2').textContent = winner
      ? heading + ' · ' + winner.name : 'Документи · ' + record.tenderID;
    dialog.querySelector('[data-tender-source]').href = 'https://prozorro.gov.ua/uk/tender/'
      + encodeURIComponent(record.tenderID);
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
    const {groups, winnerGroups} = groupDocuments(tender, winner);
    if (winner) {
      status.textContent = winnerGroups.size ? '' : 'У Prozorro не знайдено публічних файлів для цього переможця.';
      for (const [title, files] of winnerGroups) {
        const group = groupElement(title, files);
        group.open = true;
        container.append(group);
      }
      return;
    }
    if (!groups.size) {
      status.textContent = 'У відповіді Prozorro немає доступних публічних файлів.';
      return;
    }
    status.textContent = '';
    if (winnerGroups.size) {
      const section = document.createElement('section');
      const heading = document.createElement('h3');
      heading.textContent = 'Документи переможця';
      section.append(heading);
      for (const [title, files] of winnerGroups) {
        const group = groupElement(title, files);
        group.open = true;
        section.append(group);
      }
      container.append(section);
    }
    for (const [title, files] of groups) container.append(groupElement(title, files));
    if (!winnerGroups.size) container.firstElementChild.open = true;
  }

  window.procurementDocuments = {open};
})();

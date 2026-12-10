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

  function groupDocuments(tender) {
    const lots = new Map((tender.lots || []).map((lot, index) => [
      lot.id, 'Лот ' + (index + 1) + (lot.title ? ' · ' + lot.title : '')
    ]));
    const groups = new Map();
    function add(group, file) {
      const doc = documentLink(file);
      if (!doc) return;
      if (!groups.has(group)) groups.set(group, new Map());
      groups.get(group).set(JSON.stringify([doc.url, doc.title, doc.date]), doc);
    }

    for (const file of tender.documents || []) {
      add(lots.get(file?.relatedItem) || 'Документи закупівлі', file);
    }
    for (const [index, bid] of (tender.bids || []).entries()) {
      const name = (bid.tenderers || []).map(org => org.name || org.identifier?.legalName).filter(Boolean).join(', ')
        || 'Учасник ' + (index + 1);
      const files = [
        ...(bid.documents || []), ...(bid.eligibilityDocuments || []),
        ...(bid.qualificationDocuments || []), ...(bid.financialDocuments || [])
      ];
      const bidLots = [...new Set((bid.lotValues || []).map(value => value.relatedLot).filter(id => lots.has(id)))];
      for (const file of files) {
        const lot = lots.get(file?.relatedItem) || (bidLots.length === 1 ? lots.get(bidLots[0]) : '');
        add(lot ? lot + ' / ' + name : 'Пропозиція · ' + name, file);
      }
    }

    for (const [index, award] of (tender.awards || []).entries()) {
      const supplier = (award.suppliers || []).map(org => org.name || org.identifier?.legalName).filter(Boolean).join(', ');
      const title = 'Рішення ' + (index + 1) + (supplier ? ' · ' + supplier : '');
      const lot = lots.get(award.lotID);
      for (const file of award.documents || []) add(lot ? lot + ' / ' + title : title, file);
    }
    for (const [index, contract] of (tender.contracts || []).entries()) {
      const title = 'Договір ' + (contract.contractID || index + 1);
      for (const file of contract.documents || []) add(title, file);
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

  async function open(record, button) {
    dialog ||= buildDialog();
    opener = button;
    const current = ++request;
    dialog.querySelector('h2').textContent = 'Документи · ' + record.tenderID;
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
    const groups = groupDocuments(tender);
    if (!groups.size) {
      status.textContent = 'У відповіді Prozorro немає доступних публічних файлів.';
      return;
    }
    status.textContent = '';
    for (const [title, files] of groups) container.append(groupElement(title, files));
    container.firstElementChild.open = true;
  }

  window.procurementDocuments = {open};
})();

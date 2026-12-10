(() => {
  'use strict';
  const root = new URL('.', document.currentScript.src);
  const registrySource = 'https://data.gov.ua/dataset/a1799820-195b-4982-8141-6e84f58103e7';
  const seed = {
    '39625877': {
      name: 'ТОВ «СПАРТА 2015»',
      address: '28500, Кіровоградська область, Кропивницький район, м. Долинська, вул. Центральна, 144',
      directors: ['Андріасян Михайло Аркадійович'],
      founders: ['Андріасян Михайло Аркадійович'],
      sourceDate: '2026-11-19',
      sources: [
        ['Адреса і керівник · Опендатабот', 'https://opendatabot.ua/c/39625877'],
        ['Засновники · Моя Справа', 'https://moyasprava.com.ua/c/39625877']
      ]
    }
  };
  const validCode = code => /^\d{8}$/.test(code) && !/^(\d)\1{7}$/.test(code);
  let directory;
  let registryDate;
  let dialog;
  let opener;
  let request = 0;
  const tenderCache = new Map();
  const tenderQueue = [];
  let tenderActive = 0;

  function getDirectory() {
    if (!directory) {
      directory = fetch('https://raw.githubusercontent.com/tarabukinus-stack/zakupivli/main/data/companies.json')
        .then(response => {
          if (!response.ok) throw new Error('Directory unavailable');
          return response.json();
        }).catch(async () => {
          const response = await fetch(new URL('data/companies.json', root));
          return response.ok ? response.json() : {};
        }).then(data => {
          registryDate = data.sourceDate;
          return data.companies || {};
        }).catch(() => ({}));
    }
    return directory;
  }

  function readJsonp(url) {
    return new Promise((resolve, reject) => {
      const key = '__procurementCard_' + crypto.randomUUID().replaceAll('-', '');
      const script = document.createElement('script');
      const timeout = setTimeout(() => finish(new Error('Prozorro timeout')), 8000);
      function finish(error, data) {
        clearTimeout(timeout);
        delete window[key];
        script.remove();
        if (error) reject(error);
        else resolve(data);
      }
      window[key] = data => finish(null, data);
      script.onerror = () => finish(new Error('Prozorro unavailable'));
      url.searchParams.set('opt_jsonp', key);
      script.src = url.href;
      document.head.append(script);
    });
  }

  async function loadPublicRecord(resource, id) {
    const url = new URL('/api/2.5/' + resource + '/' + id, 'https://public-api.prozorro.gov.ua');
    try {
      const response = await fetch(url, {signal:AbortSignal.timeout(5000)});
      if (response.ok) return (await response.json()).data;
      if (response.status === 404) return null;
    } catch {
      // Prozorro provides JSONP for public browser requests when CORS is unavailable.
    }
    return (await readJsonp(url)).data || null;
  }

  function runQueue() {
    while (tenderActive < 5 && tenderQueue.length) {
      const {id, resolve} = tenderQueue.shift();
      tenderActive++;
      loadPublicRecord('tenders', id).then(resolve, () => {
        tenderCache.delete(id);
        resolve(null);
      }).finally(() => { tenderActive--; runQueue(); });
    }
  }

  function getTender(id) {
    if (!/^[a-f0-9]{32}$/i.test(id || '')) return Promise.resolve(null);
    if (!tenderCache.has(id)) {
      tenderCache.set(id, new Promise(resolve => tenderQueue.push({id, resolve})));
      runQueue();
    }
    return tenderCache.get(id);
  }

  function findOrganization(tender, code) {
    if (!tender || !validCode(code)) return null;
    const candidates = [
      tender.procuringEntity,
      ...(tender.contracts || []).flatMap(contract => contract.suppliers || []),
      ...(tender.awards || []).flatMap(award => award.suppliers || []),
      ...(tender.bids || []).flatMap(bid => bid.tenderers || [])
    ];
    return candidates.find(org => org?.identifier?.scheme === 'UA-EDR'
      && String(org.identifier.id) === code && org.address) || null;
  }

  function addressText(address = {}) {
    return [...new Set([address.postalCode, address.region, address.locality, address.streetAddress, address.countryName]
      .map(value => String(value || '').trim()).filter(Boolean))].join(', ');
  }

  function field(id, value) {
    dialog.querySelector('[data-field="' + id + '"]').textContent = value;
  }

  function makeDialog() {
    const card = document.createElement('dialog');
    card.className = 'company-dialog';
    card.setAttribute('aria-labelledby', 'companyDialogTitle');
    card.innerHTML = '<div class="company-dialog-head"><h2 id="companyDialogTitle">Картка підприємства</h2><form method="dialog"><button type="submit" autofocus aria-label="Закрити">×</button></form></div>'
      + '<dl><dt>Назва підприємства</dt><dd data-field="name"></dd><dt>ЄДРПОУ</dt><dd data-field="code"></dd>'
      + '<dt>Адреса</dt><dd data-field="address"></dd><dt>Керівник</dt><dd data-field="director"></dd>'
      + '<dt>Засновники</dt><dd data-field="founders"></dd></dl><div class="company-sources" data-sources></div>';
    card.addEventListener('click', event => { if (event.target === card) card.close(); });
    card.addEventListener('close', () => { request++; opener?.focus(); });
    document.body.append(card);
    return card;
  }

  async function openCard(button) {
    const {companyCode: code, companyName, tenderId, tenderNumber} = button.dataset;
    if (!validCode(code)) return;
    dialog ||= makeDialog();
    opener = button;
    const seq = ++request;
    dialog.querySelector('#companyDialogTitle').textContent = 'Картка підприємства';
    dialog.querySelector('[data-field="code"]').previousElementSibling.textContent = 'ЄДРПОУ';
    const fallback = seed[code] || {};
    field('name', fallback.name || companyName || '—');
    field('code', code);
    field('address', 'Завантажуємо…');
    field('director', 'Завантажуємо…');
    field('founders', 'Завантажуємо…');
    dialog.querySelector('[data-sources]').replaceChildren();
    if (!dialog.open) dialog.showModal();
    const org = getTender(tenderId).then(tender => findOrganization(tender, code));
    org.then(found => {
      if (seq !== request || !dialog.open) return;
      const address = addressText(found?.address);
      field('address', fallback.address ? fallback.address + ' (реєстраційні дані)' :
        address ? address + ' (адреса в Prozorro)' : 'Відсутня у доступних даних');
    });
    const data = await getDirectory();
    if (seq !== request || !dialog.open) return;
    const entity = data[code];
    field('name', entity?.name || fallback.name || companyName || '—');
    field('director', (entity?.directors?.length ? entity.directors : fallback.directors || []).join(' · ') || 'Немає у доступному записі ЄДР');
    field('founders', (entity?.founders?.length ? entity.founders : fallback.founders || []).join(' · ') || 'Немає у доступному записі ЄДР');
    const sources = [['Відкритий архів ЄДР', registrySource], ...(fallback.sources || [])];
    if (/^UA-\d{4}-\d{2}-\d{2}-\d+-[a-z]+$/i.test(tenderNumber || '')) {
      sources.push(['Картка закупівлі Prozorro', 'https://prozorro.gov.ua/uk/tender/' + encodeURIComponent(tenderNumber)]);
    }
    const container = dialog.querySelector('[data-sources]');
    const updated = registryDate || fallback.sourceDate;
    if (updated) {
      const note = document.createElement('small');
      note.textContent = 'Дата джерела: ' + updated.slice(0, 10);
      container.append(note);
    }
    for (const [label, url] of sources) {
      const link = document.createElement('a');
      link.href = url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = label;
      container.append(link);
    }
  }

  function fopName(name) {
    return String(name || '').normalize('NFKC').toLocaleLowerCase('uk')
      .replace(/[’‘ʼ]/g, "'")
      .replace(/^\s*(?:ф\s*\.?\s*о\s*\.?\s*п\.?|фізична\s+особа[\s\-–—]+підприємець)[\s:"«»'.–—-]*/iu, '')
      .replace(/["«»]/g, '').replace(/\s+/g, ' ').trim();
  }

  function fopDetails(tender, name) {
    const wanted = fopName(name);
    if (!tender || !wanted) return null;
    // Reporting procedures display the registered supplier in the disclosure protocol.
    const organizations = tender.procurementMethodType === 'reporting'
      ? (tender.awards || []).filter(award => award.status === 'active').flatMap(award => award.suppliers || [])
      : (tender.bids || []).flatMap(bid => bid.tenderers || []);
    const matches = organizations.filter(organization =>
      [organization?.name, organization?.identifier?.legalName].some(value => fopName(value) === wanted));
    const verified = matches.filter(({identifier}) =>
      ['UA-IPN', 'UA-EDR'].includes(identifier?.scheme) && /^\d{10}$/.test(String(identifier.id))
      && !/^(\d)\1{9}$/.test(String(identifier.id)));
    const numbers = new Set(verified.map(({identifier}) => String(identifier.id)));
    if (numbers.size > 1) return null;
    const candidates = verified.length ? verified : matches.length === 1 ? matches : [];
    const addresses = new Set(candidates.map(({address}) => addressText(address ?? undefined)).filter(Boolean));
    return {
      number: numbers.values().next().value || '',
      address: addresses.size === 1 ? addresses.values().next().value : ''
    };
  }

  async function findFopDetails(tenderId, name) {
    return fopDetails(await getTender(tenderId), name);
  }

  async function lookupFopTaxNumbers(id, names) {
    const cached = tenderCache.has(id);
    const pending = getTender(id);
    try {
      const tender = await pending;
      return tender ? names.map(name => fopDetails(tender, name)?.number).filter(Boolean) : null;
    } finally {
      if (!cached && tenderCache.get(id) === pending) tenderCache.delete(id);
    }
  }

  async function privateFopNumber(tenderId, name) {
    return (await findFopDetails(tenderId, name))?.number || '';
  }

  const pendingFopChecks = new WeakMap();
  const observer = typeof IntersectionObserver === 'function' ? new IntersectionObserver(entries => {
    for (const item of entries) {
      if (!item.isIntersecting) continue;
      observer.unobserve(item.target);
      const check = pendingFopChecks.get(item.target);
      pendingFopChecks.delete(item.target);
      if (item.target.isConnected) check?.();
    }
  }) : null;

  function observeFopCode(entry, button, onResult) {
    async function check() {
      const number = await privateFopNumber(button.dataset.tenderId, button.dataset.fopName);
      if (button.isConnected) onResult(number);
    }
    if (observer) {
      pendingFopChecks.set(entry, check);
      observer.observe(entry);
    } else check();
  }

  async function openFopCard(button) {
    const {fopName: name, tenderId, tenderNumber} = button.dataset;
    dialog ||= makeDialog();
    opener = button;
    const seq = ++request;
    dialog.querySelector('#companyDialogTitle').textContent = 'Картка ФОП';
    dialog.querySelector('[data-field="code"]').previousElementSibling.textContent = 'ІПН (РНОКПП)';
    field('name', name);
    field('code', 'Завантажуємо…');
    field('address', 'Завантажуємо…');
    field('director', 'Не застосовується до ФОП');
    field('founders', 'Не застосовується до ФОП');
    const sources = dialog.querySelector('[data-sources]');
    sources.replaceChildren();
    if (/^UA-\d{4}-\d{2}-\d{2}-\d+-[a-z]+$/i.test(tenderNumber || '')) {
      const link = document.createElement('a');
      link.href = 'https://prozorro.gov.ua/uk/tender/' + encodeURIComponent(tenderNumber);
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = 'Протокол розкриття пропозицій у Prozorro';
      sources.append(link);
    }
    if (!dialog.open) dialog.showModal();
    const details = await findFopDetails(tenderId, name);
    if (seq !== request || !dialog.open) return;
    field('code', details?.number || 'Номер не підтверджено у відкритих даних');
    field('address', details?.address ? details.address + ' (адреса в Prozorro)' : 'Адреса в Prozorro недоступна');
  }

  async function fopProfile(anchor, name, records) {
    const number = await privateFopNumber(anchor.id, name);
    const wanted = fopName(name);
    const matches = records.filter(row => (row.winnerDetails || []).some(winner =>
      !winner.edrpou && fopName(winner.name) === wanted));
    const verified = [];
    for (let i = 0; number && i < matches.length; i += 5) {
      const batch = matches.slice(i, i + 5);
      const numbers = await Promise.all(batch.map(row => {
        const winner = row.winnerDetails.find(item => !item.edrpou && fopName(item.name) === wanted);
        return privateFopNumber(row.id, winner.name);
      }));
      batch.forEach((row, j) => { if (numbers[j] === number) verified.push(row); });
    }
    return {taxNumber:number, rows:verified, verified:Boolean(number), candidates:matches.length};
  }

  document.addEventListener('click', event => {
    const button = event.target.closest('[data-company-code], [data-fop-name]');
    if (!button) return;
    if (button.dataset.fopName) openFopCard(button);
    else openCard(button);
  });

  window.procurementCompanyInfo = {
    getTender,
    getContract: id => /^[a-f0-9]{32}$/i.test(id || '') ? loadPublicRecord('contracts', id) : Promise.resolve(null),
    fopProfile,
    observeFopCode,
    lookupFopTaxNumbers,
    hasTenderDetails: id => tenderCache.has(id),
    buyerRegion: async row => (await getTender(row.id))?.procuringEntity?.address?.region || '',
    directors: async code => {
      if (!validCode(code)) return [];
      const directory = await getDirectory();
      return directory[code]?.directors?.length ? directory[code].directors : seed[code]?.directors || [];
    }
  };
})();

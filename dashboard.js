const byId = id => document.getElementById(id);
    const fields = ['month', 'minimum', 'maximum', 'category', 'buyer', 'supplier', 'query'];
    const categoryNames = {
      '03':'Сільське господарство', '09':'Паливо, електроенергія та енергоносії',
      '15':'Продукти харчування', '18':'Одяг і взуття', '22':'Друкована продукція',
      '24':'Хімічна продукція', '30':'Комп’ютерна та офісна техніка',
      '31':'Електричне обладнання', '32':'Телекомунікаційне обладнання',
      '33':'Медичне обладнання та ліки', '34':'Транспорт і запчастини',
      '35':'Обладнання для безпеки', '38':'Лабораторне та вимірювальне обладнання',
      '39':'Меблі та побутові товари', '42':'Промислове обладнання', '43':'Будівельна техніка',
      '44':'Будівельні матеріали', '45':'Будівельні роботи та поточний ремонт',
      '48':'Програмне забезпечення', '50':'Ремонт і технічне обслуговування',
      '55':'Готельні послуги та харчування', '60':'Транспортні послуги', '64':'Пошта та зв’язок',
      '65':'Комунальні послуги', '66':'Фінансові та страхові послуги',
      '71':'Архітектура, інженерія та інспектування', '72':'ІТ-послуги',
      '79':'Ділові та професійні послуги', '80':'Освіта', '85':'Охорона здоров’я',
      '90':'Прибирання, відходи та послуги для довкілля', '92':'Культура та спорт'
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
    const norm = value => String(value ?? '').trim().toLocaleLowerCase('uk');
    const categories = row => row.categories?.length ? row.categories : [row.cpv?.slice(0,2) || 'unknown'];
    const suppliers = row => row.suppliers?.length ? row.suppliers : (row.winner ? [row.winner] : []);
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
      const chosen = byId('category').value;
      const codes = [...new Set(records.flatMap(categories))].sort();
      byId('category').replaceChildren(new Option('Усі категорії', ''), ...codes.map(code =>
        new Option(code === 'unknown' ? 'Без коду ДК' : (categoryNames[code] ? code + ' · ' + categoryNames[code] : 'ДК ' + code), code)));
      byId('category').value = codes.includes(chosen) ? chosen : '';
      for (const [id, list] of [['buyers', records.map(row => row.buyer)], ['suppliers', records.flatMap(suppliers)]]) {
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
      const title = addCell(row, record.title, 'title');
      const detail = document.createElement('span');
      detail.className = 'small';
      detail.textContent = [record.cpv, record.description?.slice(0, 240)].filter(Boolean).join(' · ');
      title.append(detail);
      addCell(row, money(record.amount, record.currency), 'sum');
      addCell(row, record.buyer);
      addCell(row, suppliers(record).join(' · ') || 'Не визначено');
      addCell(row, statusNames[record.status] || record.status);
      return row;
    }
    function render() {
      const values = Object.fromEntries(fields.map(id => [id, norm(byId(id).value)]));
      const shown = records.filter(row =>
        (!values.month || row.month === values.month)
        && (!values.category || categories(row).includes(values.category))
        && (!values.minimum || (row.currency === 'UAH' && row.amount >= Number(values.minimum)))
        && (!values.maximum || (row.currency === 'UAH' && row.amount <= Number(values.maximum)))
        && (!values.buyer || norm(row.buyer).includes(values.buyer))
        && (!values.supplier || suppliers(row).some(name => norm(name).includes(values.supplier)))
        && (!values.query || norm([row.tenderID, row.title, row.description].join(' ')).includes(values.query)));
      byId('count').textContent = shown.length.toLocaleString('uk-UA');
      byId('total').textContent = money(shown.reduce((sum, row) => sum + (row.currency === 'UAH' ? Number(row.amount) : 0), 0));
      byId('monthLabel').textContent = values.month || 'З 01.12.2026';
      byId('more').hidden = shown.length <= visible;
      if (shown.length) {
        byId('resultText').textContent = 'Показано ' + Math.min(visible, shown.length) + ' із ' + shown.length;
        byId('rows').replaceChildren(...shown.slice(0, visible).map(rowElement));
      } else {
        byId('resultText').textContent = snapshot?.collecting || !snapshot?.generatedAt ? 'Триває перший збір' : 'За фільтрами закупівель не знайдено';
        const row = document.createElement('tr');
        const cell = addCell(row, byId('resultText').textContent, 'empty');
        cell.colSpan = 6;
        byId('rows').replaceChildren(row);
      }
      const totalCaption = byId('total').previousElementSibling;
      totalCaption.textContent = 'Очікувана сума в гривні';
    }
    async function refresh() {
      try {
        let response;
        try {
          const url = 'https://raw.githubusercontent.com/tarabukinus-stack/zakupivli/main/data/tenders.json?v=' + Math.floor(Date.now()/60000);
          response = await fetch(url, {cache:'no-store', signal:AbortSignal.timeout(12000)});
        } catch (error) {
          console.warn(error);
        }
        if (!response?.ok) response = await fetch('./data/tenders.json', {cache:'no-store'});
        if (!response.ok) throw new Error('HTTP ' + response.status);
        const data = await response.json();
        if (snapshot && data.generatedAt === snapshot.generatedAt) return;
        snapshot = data;
        records = (data.records || []).map(row => ({...row, currency:row.currency || 'UAH', month:monthOf(row.createdAt)}));
        byId('updated').textContent = data.collecting ? 'Збір триває · дані додаються'
          : data.generatedAt ? 'Оновлено ' + stampFormat.format(new Date(data.generatedAt)) : 'Очікується перше оновлення';
        renderOptions();
        render();
      } catch (error) {
        byId('updated').textContent = 'Помилка завантаження · повторимо автоматично';
        console.error(error);
      }
    }
    fields.forEach(id => byId(id).addEventListener('input', () => {visible = 50; render();}));
    byId('reset').addEventListener('click', () => {
      fields.forEach(id => {byId(id).value = '';});
      visible = 50;
      render();
    });
    byId('more').addEventListener('click', () => {visible += 50; render();});
    refresh();
    setInterval(refresh, 60_000);

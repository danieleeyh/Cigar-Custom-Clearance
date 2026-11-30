'use strict';

const storageKey = 'cigar-clearance-ledger-v1';
const legacyFields = ['number', 'bill', 'declared', 'released', 'releaseTime', 'products', 'notes'];
const fields = [...legacyFields, 'lookupResult'];
const addForm = document.querySelector('#add-form');
const editForm = document.querySelector('#edit-form');
const editor = document.querySelector('#editor');
const entries = document.querySelector('#entries');
const search = document.querySelector('#search');
const status = document.querySelector('#status');
const addError = document.querySelector('#add-error');
const editError = document.querySelector('#edit-error');
const backup = document.querySelector('#backup');
let activeRecord;
let records = [];
let storageReadable = true;

function normalize(value) {
  return value.normalize('NFKC').toUpperCase().replace(/\s+/g, '');
}

function validNumber(value, maxLength = 64) {
  return value.length <= maxLength && /^[A-Z0-9][A-Z0-9/-]*$/.test(value);
}

function recordKey(record) {
  return record.number ? 'number:' + record.number : 'bill:' + normalize(record.bill);
}

function validDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000')) return false;
  const date = new Date(value);
  return Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

function parseBackup(value) {
  const data = JSON.parse(value);
  if (![1, 2, 3].includes(data.version) || !Array.isArray(data.records)) throw new Error();
  const numbers = new Set();
  return data.records.map(record => {
    const requiredFields = data.version === 3 ? fields : legacyFields;
    if (!record || !requiredFields.every(field => typeof record[field] === 'string')) {
      throw new Error();
    }
    const number = normalize(record.number);
    const entry = Object.fromEntries(fields.map(field => [field, requiredFields.includes(field) ? record[field] : '']));
    entry.number = number;
    const key = recordKey(entry);
    if ((number ? !validNumber(number) : data.version === 1 || !validNumber(normalize(entry.bill), 100)) ||
        numbers.has(key) ||
        (record.declared && !validDate(record.declared)) ||
        (record.released && !validDate(record.released)) ||
        (record.releaseTime && (!record.released || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(record.releaseTime)))) {
      throw new Error();
    }
    numbers.add(key);
    return entry;
  });
}

function serialize(items) {
  return JSON.stringify({ version: 3, records: items }, null, 2);
}

try {
  const stored = localStorage.getItem(storageKey);
  if (stored !== null) records = parseBackup(stored);
} catch {
  storageReadable = false;
  status.textContent = '無法讀取此瀏覽器的台帳。請檢查網站儲存設定，原有資料已保留。';
}

function save(next, error) {
  try {
    if (!storageReadable) throw new Error();
    const stored = localStorage.getItem(storageKey);
    if (stored !== null && serialize(parseBackup(stored)) !== serialize(records)) {
      error.textContent = '另一個分頁已更新台帳，請重新整理後再操作。';
      return false;
    }
    if (stored === null && records.length) {
      error.textContent = '此瀏覽器的台帳已變更，請重新整理後再操作。';
      return false;
    }
    localStorage.setItem(storageKey, serialize(next));
  } catch {
    error.textContent = '無法儲存紀錄。請檢查網站儲存設定或可用空間。';
    return false;
  }
  records = next;
  render();
  return true;
}

function openEditor(record, focusRelease = false) {
  activeRecord = record;
  document.querySelector('#edit-title').textContent = record.number || record.bill;
  editError.textContent = '';
  for (const field of fields) editForm.elements[field].value = record[field];
  editor.showModal();
  if (focusRelease) editForm.elements.released.focus();
}

function render() {
  const query = normalize(search.value);
  const matches = records.filter(record =>
    [record.number, record.bill, record.products].some(value => normalize(value).includes(query))
  );
  entries.replaceChildren();

  for (const record of matches) {
    const row = entries.insertRow();
    const release = [record.released, record.releaseTime].filter(Boolean).join(' ');
    for (const value of [record.number || '—', record.bill || '—', record.declared || '—', release || '待查']) {
      row.insertCell().textContent = value;
    }
    const edit = document.createElement('button');
    edit.type = 'button';
    edit.textContent = '編輯';
    edit.setAttribute('aria-label', '編輯 ' + (record.number || record.bill));
    edit.addEventListener('click', () => openEditor(record));
    const actions = row.insertCell();
    const controls = document.createElement('div');
    controls.className = 'row';
    const saveResult = document.createElement('button');
    saveResult.type = 'button';
    saveResult.textContent = record.released || record.lookupResult ? '查看放行紀錄' : '記錄放行結果';
    saveResult.addEventListener('click', () => openEditor(record, true));
    controls.append(saveResult, edit);

    const lookup = document.createElement('a');
    lookup.href = document.querySelector('#edit-form a').href;
    lookup.target = '_blank';
    lookup.rel = 'noopener noreferrer';
    lookup.textContent = '查放行日';
    controls.append(lookup);

    for (const [label, value] of [['報單', record.number], ['提單', record.bill]]) {
      if (!value) continue;
      const copy = document.createElement('button');
      copy.type = 'button';
      copy.textContent = '複製' + label;
      copy.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(value);
          status.textContent = '已複製' + label + ' ' + value + '，可貼到 GB301 查詢。';
        } catch {
          status.textContent = '無法自動複製，請從表格選取並複製單號。';
        }
      });
      controls.append(copy);
    }
    actions.append(controls);
  }

  if (!matches.length) {
    const cell = entries.insertRow().insertCell();
    cell.colSpan = 5;
    cell.textContent = query ? '找不到符合的紀錄。' : '目前沒有進口紀錄。';
  }
}

addForm.addEventListener('submit', event => {
  event.preventDefault();
  addError.textContent = '';
  const number = normalize(addForm.elements.number.value);
  const kind = addForm.elements.kind.value;
  if (!validNumber(number, kind === 'bill' ? 100 : 64)) {
    addError.textContent = '請輸入有效的單號，可使用英文字母、數字、連字號及斜線。';
    return;
  }
  if (records.some(record => normalize(record[kind]) === number)) {
    addError.textContent = '這個單號已建檔，可在下方搜尋並編輯。';
    return;
  }
  const record = { ...Object.fromEntries(fields.map(field => [field, ''])), [kind]: number };
  if (save([record, ...records], addError)) {
    addForm.reset();
    search.value = '';
    render();
    status.textContent = '已新增 ' + number + '，海關放行日待查。';
  }
});

editForm.addEventListener('submit', event => {
  event.preventDefault();
  editError.textContent = '';
  const update = Object.fromEntries(fields.map(field => [field, field === 'lookupResult' ? editForm.elements[field].value : editForm.elements[field].value.trim()]));
  update.number = normalize(update.number);
  if ((update.number && !validNumber(update.number)) ||
      (update.bill && !validNumber(normalize(update.bill), 100)) ||
      (!update.number && !update.bill)) {
    editError.textContent = '請至少保留一個有效的報單號碼或提單號碼。';
    return;
  }
  if (records.some(record => record !== activeRecord && recordKey(record) === recordKey(update))) {
    editError.textContent = '這個單號已有紀錄，請確認後再儲存。';
    return;
  }
  if ((update.declared && !validDate(update.declared)) ||
      (update.released && !validDate(update.released))) {
    editError.textContent = '請輸入有效的日期。';
    return;
  }
  if (update.releaseTime && !update.released) {
    editError.textContent = '填寫放行時間時，也請填寫放行日。';
    return;
  }
  const next = records.map(record => record === activeRecord ? update : record);
  if (save(next, editError)) {
    editor.close();
    const label = update.number || update.bill;
    status.textContent = '已儲存 ' + label + '。';
    [...entries.querySelectorAll('button')].find(button => button.getAttribute('aria-label') === '編輯 ' + label)?.focus();
  }
});

document.querySelector('#cancel').addEventListener('click', () => editor.close());
search.addEventListener('input', render);

document.querySelector('#download').addEventListener('click', () => {
  if (!storageReadable) return;
  const link = document.createElement('a');
  const url = URL.createObjectURL(new Blob([serialize(records)], { type: 'application/json' }));
  link.href = url;
  link.download = 'cigar-clearance-ledger.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

document.querySelector('#restore').addEventListener('click', () => backup.click());
backup.addEventListener('change', async () => {
  if (!backup.files.length) return;
  const file = backup.files[0];
  backup.value = '';
  let imported;
  try {
    imported = parseBackup(await file.text());
  } catch {
    status.textContent = '無法匯入，請選擇此台帳下載的有效 JSON 備份。';
    return;
  }
  const existing = new Set(records.map(recordKey));
  const newRecords = imported.filter(record => !existing.has(recordKey(record)));
  if (save([...newRecords, ...records], status)) {
    status.textContent = '已匯入 ' + newRecords.length + ' 筆，略過 ' + (imported.length - newRecords.length) + ' 筆同號紀錄。';
  }
});

render();

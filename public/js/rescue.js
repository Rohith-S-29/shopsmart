const listEl = document.getElementById('list');
const msgEl = document.getElementById('msg');
const daysEl = document.getElementById('days');
const monthEl = document.getElementById('month');

monthEl.value = new Date().toISOString().slice(0, 7);

function showMsg(text, ok) {
  msgEl.textContent = text;
  msgEl.className = ok ? 'ok' : 'err';
  msgEl.style.display = 'block';
  setTimeout(() => { msgEl.style.display = 'none'; }, 4000);
}

async function api(url, method, body) {
  const res = await fetch(url, {
    method: method || 'GET',
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined
  });
  if (res.status === 401) { window.location.href = '/'; return null; }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Something went wrong');
  return data;
}

function el(tag, text, cls) {
  const e = document.createElement(tag);
  if (text !== undefined) e.textContent = text;
  if (cls) e.className = cls;
  return e;
}

function addBtn(parent, text, cls, onClick) {
  const b = el('button', text, cls);
  b.addEventListener('click', onClick);
  parent.appendChild(b);
}

async function discount(item) {
  const pct = prompt('Discount % for ' + item.name + ' (suggested ' + item.suggested_percent + ')', item.suggested_percent);
  if (pct === null) return;
  const days = prompt('Keep this discount for how many days?', '7');
  if (days === null) return;
  try {
    await api('/api/rescue/discount', 'POST', { product_id: item.id, percent: Number(pct), days: Number(days) });
    showMsg('Discount saved', true);
    loadItems();
  } catch (e) { showMsg(e.message, false); }
}

async function clearDiscount(item) {
  try {
    await api('/api/rescue/discount', 'POST', { product_id: item.id, percent: 0 });
    showMsg('Discount removed', true);
    loadItems();
  } catch (e) { showMsg(e.message, false); }
}

async function donate(item) {
  const qty = prompt('How many ' + (item.unit || 'units') + ' of ' + item.name + ' to donate? (stock: ' + item.stock + ')', item.stock);
  if (qty === null) return;
  const recipient = prompt('Who is receiving it? (NGO, shelter, etc. Optional)', '');
  if (recipient === null) return;
  try {
    await api('/api/rescue/donate', 'POST', { product_id: item.id, qty: Number(qty), recipient: recipient });
    showMsg('Donation recorded and stock updated', true);
    loadItems();
    loadDonations();
  } catch (e) { showMsg(e.message, false); }
}

async function writeOff(item) {
  const qty = prompt('How many ' + (item.unit || 'units') + ' of ' + item.name + ' to write off? (stock: ' + item.stock + ')', item.stock);
  if (qty === null) return;
  const reason = prompt('Reason (Expired, Damaged, Returned to supplier)', 'Expired');
  if (reason === null) return;
  try {
    await api('/api/rescue/writeoff', 'POST', { product_id: item.id, qty: Number(qty), reason: reason });
    showMsg('Written off and stock updated', true);
    loadItems();
  } catch (e) { showMsg(e.message, false); }
}

async function moveShelf(item) {
  const loc = prompt('New location for ' + item.name + ' (e.g. NEAR-EXPIRY SHELF)', item.expired ? 'EXPIRED BIN' : 'NEAR-EXPIRY SHELF');
  if (loc === null) return;
  try {
    await api('/api/rescue/move', 'POST', { product_id: item.id, location: loc });
    showMsg('Location updated', true);
    loadItems();
  } catch (e) { showMsg(e.message, false); }
}

function render(items) {
  listEl.replaceChildren();
  if (!items.length) {
    listEl.appendChild(el('div', 'No items near expiry. Good job!', 'card'));
    return;
  }
  items.forEach(item => {
    const card = el('div', undefined, 'card');
    const top = el('div', undefined, 'row');
    top.appendChild(el('strong', item.name + (item.batch_no ? ' (' + item.batch_no + ')' : '')));
    const tagText = item.expired ? 'Expired' : item.days_left + ' day(s) left';
    const tagCls = item.expired || item.days_left <= 3 ? 'red' : item.days_left <= 7 ? 'orange' : 'green';
    top.appendChild(el('span', tagText, 'tag ' + tagCls));
    card.appendChild(top);
    card.appendChild(el('div', 'Stock: ' + item.stock + ' ' + (item.unit || '') + '  |  Price: Rs ' + item.sell_price + '  |  Expiry: ' + item.expiry_date));
    if (!item.expired) {
      card.appendChild(el('div', 'Suggested: ' + item.suggested_percent + '% off, Rs ' + item.suggested_price));
    }
    if (item.location) card.appendChild(el('div', 'Location: ' + item.location));
    if (item.rescue_discount_percent > 0 && !item.expired) {
      card.appendChild(el('div', 'Active discount: ' + item.rescue_discount_percent + '% until ' + item.rescue_discount_until));
    }
    if (!item.expired) addBtn(card, 'Apply discount', 'btn-disc', () => discount(item));
    if (item.rescue_discount_percent > 0) addBtn(card, 'Remove discount', 'btn-clear', () => clearDiscount(item));
    addBtn(card, 'Donate', 'btn-don', () => donate(item));
    addBtn(card, 'Move shelf', 'btn-clear', () => moveShelf(item));
    if (item.expired) addBtn(card, 'Write off', 'btn-clear', () => writeOff(item));
    listEl.appendChild(card);
  });
}

async function loadItems() {
  try {
    const data = await api('/api/rescue?days=' + daysEl.value);
    if (data) render(data.items);
  } catch (e) { showMsg(e.message, false); }
}

async function loadDonations() {
  const body = document.getElementById('donations');
  const summary = document.getElementById('summary');
  try {
    const data = await api('/api/rescue/donations?month=' + monthEl.value);
    if (!data) return;
    summary.textContent = data.count + ' donation(s), stock value saved: Rs ' + data.total_value;
    body.replaceChildren();
    data.donations.forEach(d => {
      const tr = document.createElement('tr');
      [new Date(d.donated_at).toLocaleDateString('en-IN'), d.product_name, d.qty + ' ' + (d.unit || ''), 'Rs ' + Number(d.cost_value).toFixed(2), d.recipient || '-']
        .forEach(t => tr.appendChild(el('td', t)));
      body.appendChild(tr);
    });
  } catch (e) {
    summary.textContent = 'Donation history is available to the owner only.';
    body.replaceChildren();
  }
}

daysEl.addEventListener('change', loadItems);
monthEl.addEventListener('change', loadDonations);
loadItems();
loadDonations();



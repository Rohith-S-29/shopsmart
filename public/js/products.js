const $ = id => document.getElementById(id);
let isOwner = false;
let shop = {};
let editingId = null;

async function api(url, opts = {}) {
  const r = await fetch(url, { headers: { 'Content-Type': 'application/json' }, ...opts });
  if (r.status === 401) { location.href = '/'; throw new Error('Please log in'); }
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || 'Something went wrong');
  return d;
}

function show(sel, on) {
  document.querySelectorAll(sel).forEach(el => el.classList.toggle('hidden', !on));
}

async function init() {
  const me = await api('/api/auth/me');
  isOwner = me.user.role === 'owner';
  shop = me.shop || {};
  show('.owner-only', isOwner);
  show('.expiry-field', !!shop.use_expiry);
  show('.gst-field', !!shop.use_gst);
  await loadAlerts();
  await loadProducts();
}

async function loadAlerts() {
  const d = await api('/api/products/alerts');
  const parts = [];
  if (d.low_stock.length) parts.push('Low stock: ' + d.low_stock.map(p => `${p.name} (${p.stock})`).join(', '));
  if (shop.use_expiry && d.expiring.length) parts.push('Expiring within 30 days: ' + d.expiring.map(p => `${p.name} (${String(p.expiry_date).slice(0, 10)})`).join(', '));
  const box = $('alerts');
  box.textContent = parts.join('  |  ');
  box.style.display = parts.length ? 'block' : 'none';
}

function cell(tr, text, cls) {
  const td = document.createElement('td');
  td.textContent = text == null ? '' : text;
  if (cls) td.className = cls;
  tr.appendChild(td);
  return td;
}

async function loadProducts() {
  const q = $('search').value.trim();
  const d = await api('/api/products?q=' + encodeURIComponent(q));
  const tbody = $('tbody');
  tbody.textContent = '';
  d.products.forEach(p => {
    const tr = document.createElement('tr');
    const nameTd = cell(tr, p.name); if (p.location) { const s = document.createElement('div'); s.textContent = 'Location: ' + p.location; s.style.cssText = 'font-size:12px;color:#666'; nameTd.appendChild(s); }
    cell(tr, p.barcode);
    if (isOwner) cell(tr, p.cost_price);
    cell(tr, p.sell_price);
    const low = Number(p.stock) <= Number(p.low_stock_level);
    cell(tr, `${p.stock} ${p.unit || ''}`, low ? 'low' : '');
    const exp = cell(tr, p.expiry_date ? String(p.expiry_date).slice(0, 10) : '');
    exp.classList.toggle('hidden', !shop.use_expiry);
    if (isOwner) {
      const td = document.createElement('td');
      const e = document.createElement('button');
      e.textContent = 'Edit'; e.className = 'small';
      e.onclick = () => startEdit(p);
      const x = document.createElement('button');
      x.textContent = 'Delete'; x.className = 'small red'; x.style.marginLeft = '6px';
      x.onclick = () => removeProduct(p);
      td.append(e, x);
      tr.appendChild(td);
    }
    tbody.appendChild(tr);
  });
  if (!d.products.length) {
    const tr = document.createElement('tr');
    const td = cell(tr, 'No products found');
    td.colSpan = 7;
    tbody.appendChild(tr);
  }
}

function formData() {
  return {
    name: $('f_name').value, barcode: $('f_barcode').value, unit: $('f_unit').value,
    cost_price: $('f_cost').value, sell_price: $('f_price').value, gst_percent: $('f_gst').value,
    stock: $('f_stock').value, low_stock_level: $('f_low').value,
    batch_no: $('f_batch').value, expiry_date: $('f_expiry').value, location: $('f_location').value
  };
}

function resetForm() {
  editingId = null;
  ['f_name', 'f_barcode', 'f_cost', 'f_price', 'f_batch', 'f_expiry', 'f_location'].forEach(i => $(i).value = '');
  $('f_unit').value = 'pcs'; $('f_gst').value = 0; $('f_stock').value = 0; $('f_low').value = 5;
  $('formTitle').textContent = 'Add product';
  $('saveBtn').textContent = 'Save product';
  $('cancelBtn').classList.add('hidden');
}

function startEdit(p) {
  editingId = p.id;
  $('f_name').value = p.name; $('f_barcode').value = p.barcode || ''; $('f_unit').value = p.unit || 'pcs';
  $('f_cost').value = p.cost_price; $('f_price').value = p.sell_price; $('f_gst').value = p.gst_percent;
  $('f_stock').value = p.stock; $('f_low').value = p.low_stock_level;
  $('f_batch').value = p.batch_no || ''; $('f_location').value = p.location || ''; $('f_expiry').value = p.expiry_date ? String(p.expiry_date).slice(0, 10) : '';
  $('formTitle').textContent = 'Edit product';
  $('saveBtn').textContent = 'Update product';
  $('cancelBtn').classList.remove('hidden');
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

async function removeProduct(p) {
  if (!confirm(`Delete "${p.name}"?`)) return;
  try {
    await api('/api/products/' + p.id, { method: 'DELETE' });
    await loadAlerts(); await loadProducts();
  } catch (e) { alert(e.message); }
}

$('saveBtn').onclick = async () => {
  const msg = $('formMsg');
  msg.textContent = '';
  try {
    const url = editingId ? '/api/products/' + editingId : '/api/products';
    await api(url, { method: editingId ? 'PUT' : 'POST', body: JSON.stringify(formData()) });
    msg.style.color = 'green';
    msg.textContent = editingId ? 'Product updated.' : 'Product saved.';
    resetForm();
    await loadAlerts(); await loadProducts();
  } catch (e) {
    msg.style.color = 'red';
    msg.textContent = e.message;
  }
};

$('cancelBtn').onclick = resetForm;

let timer;
$('search').addEventListener('input', () => {
  clearTimeout(timer);
  timer = setTimeout(loadProducts, 250);
});

function parseCSV(text) {
  const rows = []; let row = [], cur = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; }
      else cur += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cur); cur = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cur); cur = '';
      if (row.some(x => x.trim() !== '')) rows.push(row);
      row = [];
    } else cur += c;
  }
  row.push(cur);
  if (row.some(x => x.trim() !== '')) rows.push(row);
  return rows;
}

$('importBtn').onclick = async () => {
  const msg = $('importMsg');
  const file = $('csvFile').files[0];
  if (!file) { msg.style.color = 'red'; msg.textContent = 'Choose a CSV file first.'; return; }
  try {
    const rows = parseCSV(await file.text());
    const head = rows.shift().map(h => h.trim().toLowerCase());
    const objs = rows.map(r => Object.fromEntries(head.map((h, i) => [h, (r[i] || '').trim()])));
    const d = await api('/api/products/import', { method: 'POST', body: JSON.stringify({ rows: objs }) });
    msg.style.color = 'green';
    msg.textContent = `Imported ${d.added} products.`;
    $('csvFile').value = '';
    await loadAlerts(); await loadProducts();
  } catch (e) {
    msg.style.color = 'red';
    msg.textContent = e.message;
  }
};

$('templateBtn').onclick = () => {
  const csv = 'name,barcode,unit,cost_price,sell_price,gst_percent,stock,low_stock_level,batch_no,expiry_date,location\n' +
    'Sample Soap,8901234567890,pcs,22,30,18,50,10,B001,2027-12-31,Rack B-3\n';
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
  a.download = 'shopsmart-products-template.csv';
  a.click();
};

init().catch(e => console.error(e));

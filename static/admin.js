const root = document.getElementById('root');
const editor = document.getElementById('editor');
const peso = n => '₱' + Number(n).toFixed(2);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const PAGES = ['Dashboard', 'Orders', 'Report', 'Transaction History', 'Menu Management'];
const OPEN = ['scheduled', 'preparing', 'ready'];
let data = null, page = 'Dashboard', filter = 'all', category = 0, timer;
let history = { q: '', type: '', pay: '', from: '', to: '' };

async function api(url, method = 'GET', body) {
  const options = { method };
  if (body instanceof Blob) options.body = body;
  else if (body) { options.body = JSON.stringify(body); options.headers = { 'Content-Type': 'application/json' }; }
  let res;
  try { res = await fetch('/api/admin' + url, options); }
  catch { throw new Error('Cannot reach the server.'); }
  const json = await res.json().catch(() => ({}));
  if (res.status === 401 && url !== '/login') login();
  if (!res.ok) throw new Error(typeof json.detail === 'string' ? json.detail : 'Please check what you typed.');
  return json;
}

function toast(message) {
  const t = document.getElementById('toast');
  (editor.open ? editor : document.body).append(t);   // stay visible above the popup
  t.textContent = message;
  t.hidden = false;
  clearTimeout(t.timer);
  t.timer = setTimeout(() => t.hidden = true, 5000);
}

// Run a change, then reload the data
async function act(fn) {
  try { await fn(); await load(); return true; }
  catch (e) { toast(e.message); return false; }
}

async function load() {
  data = await api('/data');
  render();
}

function login() {
  clearInterval(timer);
  data = null;
  if (editor.open) editor.close();
  root.innerHTML = `<div class="login"><form>
    <h1>PUP Trinas</h1><p class="muted" style="text-align:center">Admin · Staff Only</p>
    <label>Admin Name<br><input name="name" autocomplete="username" required style="width:100%"></label>
    <label>Password<br><input name="password" type="password" autocomplete="current-password" required style="width:100%"></label>
    <button class="yellow">LOG IN</button></form></div>`;
  root.querySelector('form').onsubmit = async e => {
    e.preventDefault();
    const f = e.target.elements;
    try {
      await api('/login', 'POST', { name: f.name.value, password: f.password.value });
      start();
    } catch (err) { toast(err.message); }
  };
}

async function start() {
  try { await load(); } catch { return; }
  clearInterval(timer);
  // live refresh, only on pages without typing
  timer = setInterval(() => { if (['Dashboard', 'Orders'].includes(page)) load().catch(() => {}); }, 10000);
}

const serviceDay = o => o.scheduled ? o.scheduled.slice(0, 10) : o.created.slice(0, 10);
const typeName = o => o.mode === 'dinein' ? 'Dine-In' : 'Take-Out';
const payName = m => m === 'online' ? 'Online' : m === 'counter' ? 'Counter' : 'Unpaid';
const when = iso => iso ? new Date(iso.length === 16 ? iso + ':00+08:00' : iso).toLocaleString('en-PH', { timeZone: 'Asia/Manila', dateStyle: 'medium', timeStyle: 'short' }) : '';
const tag = status => `<span class="tag ${status}">${OPEN.includes(status) && status === 'scheduled' ? 'Pending' : status[0].toUpperCase() + status.slice(1)}</span>`;
const items = o => o.items.map(i => `${esc(i.name)}${i.option ? ` (${esc(i.option)})` : ''} x${i.quantity}`).join(', ');
const table = (head, rows) => `<div class="scroll"><table><tr>${head.map(h => `<th>${h}</th>`).join('')}</tr>${rows.join('') || `<tr><td colspan="${head.length}" class="muted">Nothing to show</td></tr>`}</table></div>`;
const stat = (label, value, note = 'Today') => `<div class="card"><div class="muted">${label}</div><div class="big">${value}</div><div class="muted">${note}</div></div>`;
const line = (a, b) => `<div class="row"><span>${a}</span><b>${b}</b></div>`;
const sales = list => list.filter(o => o.method && o.status !== 'cancelled').reduce((n, o) => n + o.amount, 0);

const views = {
  Dashboard() {
    const today = data.orders.filter(o => serviceDay(o) === data.today);
    return `<div class="cards">
      ${stat('TOTAL SALES', peso(sales(data.orders.filter(o => o.paid_at?.startsWith(data.today)))))}
      ${stat('ORDERS', today.length)}
      ${stat('PENDING', today.filter(o => OPEN.includes(o.status)).length)}
      ${stat('COMPLETED', today.filter(o => o.status === 'completed').length)}</div>
    <div class="card"><div class="row"><b>Recent Orders</b><button data-go="Orders">View All Orders →</button></div>
      ${table(['Order ID', 'Type', 'Status', 'Total'], data.orders.slice(0, 5).map(o =>
        `<tr><td>#${o.id}</td><td>${typeName(o)}</td><td>${tag(o.status)}</td><td>${peso(o.total)}</td></tr>`))}</div>`;
  },

  Orders() {
    const list = data.orders.filter(o => filter === 'all' || (filter === 'pending' ? OPEN.includes(o.status) : o.status === filter));
    const button = (o, action, label, cls = '') => `<button class="${cls}" data-order="${o.id}" data-do="${action}">${label}</button>`;
    return `<div class="tools">${['all', 'pending', 'completed', 'cancelled'].map(f =>
        `<button class="${f === filter ? 'yellow' : ''}" data-filter="${f}">${f[0].toUpperCase() + f.slice(1)}</button>`).join('')}
        <button class="yellow" id="callnext" style="margin-left:auto">📢 Call Next Queue Number</button></div>
      ${list.map(o => `<div class="card">
        <div class="row"><span class="num">#${o.id}${['waiting', 'called'].includes(o.queue_status) ? ` · Q-${o.queue}${o.queue_status === 'called' ? ' (called)' : ''}` : ''}</span><b>${peso(o.total)}</b></div>
        <div>${items(o)}</div>
        <div class="muted">${typeName(o)} · ${o.scheduled ? `Pre-order for ${when(o.scheduled)}` : `Walk-in ${when(o.created)}`} · ${esc(o.customer)}${o.phone ? ` · ${esc(o.phone)}` : ''}${o.queue_status === 'hold' ? ' · not yet arrived' : ''}</div>
        ${o.notes ? `<div class="muted">Note: ${esc(o.notes)}</div>` : ''}
        <div class="row"><span>${tag(o.status)} <span class="muted">${o.method ? `Paid (${payName(o.method)}${o.method === 'online' ? `, ref ${esc(o.reference)}` : ''})` : 'Unpaid'}</span></span>
        ${OPEN.includes(o.status) ? `<span class="tools" style="margin:0">
          ${o.method ? '' : button(o, 'paid', 'Record Payment')}
          ${o.status === 'scheduled' ? button(o, 'preparing', 'Preparing') : ''}
          ${o.status !== 'ready' ? button(o, 'ready', 'Ready') : ''}
          ${button(o, 'completed', 'Complete', 'yellow')}
          ${button(o, 'cancelled', 'Cancel', 'red')}</span>` : ''}</div></div>`).join('') || '<p class="muted">No orders.</p>'}`;
  },

  Report() {
    const all = data.orders, live = all.filter(o => o.status !== 'cancelled'), paid = live.filter(o => o.method);
    const done = all.filter(o => o.status === 'completed').length;
    const method = m => { const l = paid.filter(o => o.method === m); return `${l.length} Orders - ${peso(sales(l))}`; };
    const sold = {};
    live.forEach(o => o.items.forEach(i => sold[i.name] = (sold[i.name] || 0) + i.quantity));
    return `<div class="cards">
      <div class="card"><b>REVENUE OVERVIEW</b>${line('Gross Sales', peso(sales(all)))}${line('Total Orders', all.length)}${line('Avg Order Value', peso(paid.length ? sales(all) / paid.length : 0))}</div>
      <div class="card"><b>ORDER STATUS</b>${line('Complete', done)}${line('Pending', all.filter(o => OPEN.includes(o.status)).length)}${line('Cancelled', all.length - live.length)}${line('Completion Rate', (all.length ? done / all.length * 100 : 0).toFixed(2) + '%')}</div>
      <div class="card"><b>PAYMENT METHOD</b>${line('Counter', method('counter'))}${line('Online', method('online'))}</div>
      <div class="card"><b>ORDER TYPES</b>${line('Dine-In', live.filter(o => o.mode === 'dinein').length + ' Orders')}${line('Take-Out / Pick-Up', live.filter(o => o.mode !== 'dinein').length + ' Orders')}</div></div>
    <div class="card"><b>Top Items Ordered</b>${Object.entries(sold).sort((a, b) => b[1] - a[1]).slice(0, 5)
      .map(([name, n], i) => line(`${i + 1}. ${esc(name)}`, `${n} sold`)).join('') || '<p class="muted">No sales yet.</p>'}</div>`;
  },

  'Transaction History'() {
    const select = (key, first, options) => `<select data-h="${key}"><option value="">${first}</option>${options.map(([v, t]) =>
      `<option value="${v}" ${history[key] === v ? 'selected' : ''}>${t}</option>`).join('')}</select>`;
    return `<div class="tools">
      <input data-h="q" placeholder="Search queue no. or item..." value="${esc(history.q)}">
      ${select('type', 'All Types', [['dinein', 'Dine-In'], ['takeout', 'Take-Out'], ['pickup', 'Pick-Up']])}
      ${select('pay', 'All Payments', [['counter', 'Counter'], ['online', 'Online']])}
      <input type="date" data-h="from" aria-label="From date" value="${history.from}">
      <input type="date" data-h="to" aria-label="To date" value="${history.to}">
      <button class="red" id="clear">Clear</button></div><div id="rows">${historyTable()}</div>`;
  },

  'Menu Management'() {
    if (!data.categories.some(c => c.id === category)) category = data.categories[0]?.id || 0;
    const current = data.categories.find(c => c.id === category);
    return `<div class="menu"><div><b>Categories</b>
        ${data.categories.map(c => `<div class="cat ${c.id === category ? 'on' : ''}"><button data-cat="${c.id}">${esc(c.name)}</button><button data-delcat="${c.id}" aria-label="Remove category">×</button></div>`).join('')}
        <form class="addcat"><input name="cat" placeholder="Add Category..." maxlength="40"><button class="yellow">+</button></form></div>
      <div class="card">${current ? `<div class="row"><h2>${esc(current.name)}</h2><button class="yellow" id="addproduct">+ Add New Product</button></div>
        ${table(['Item Name', 'Price', 'Available', 'Actions'], data.products.filter(p => p.category_id === category).map(p =>
          `<tr><td>${esc(p.name)}${p.combo.length ? ' <span class="tag">Combo</span>' : ''}</td>
           <td>${p.price ? p.options.length && new Set(p.options.map(o => o[1])).size > 1 ? p.options.map(o => peso(o[1])).join(' / ') : peso(p.price) : 'No price'}</td>
           <td>${p.available ? 'Yes' : 'No'}</td>
           <td><button data-edit="${p.id}">Edit</button> <button class="red" data-remove="${p.id}">Remove</button></td></tr>`))}`
        : '<p class="muted">Add a category first.</p>'}</div></div>`;
  }
};

function historyTable() {
  const h = history, q = h.q.trim().toLowerCase();
  const number = q.match(/^(?:q-?)?(\d+)$/)?.[1];   // "2" or "Q-2" means a queue number
  const list = data.orders.filter(o => o.method
    && (!q || (number ? String(o.queue) === number : o.items.some(i => i.name.toLowerCase().includes(q))))
    && (!h.type || o.mode === h.type) && (!h.pay || o.method === h.pay)
    && (!h.from || o.paid_at.slice(0, 10) >= h.from) && (!h.to || o.paid_at.slice(0, 10) <= h.to));
  return table(['Order No.', 'Queue', 'Date & Time', 'Type', 'Payment', 'Total'], list.map(o =>
    `<tr><td>#${o.id}</td><td>${o.queue ? 'Q-' + o.queue : '-'}</td><td>${when(o.paid_at)}</td><td>${o.mode === 'pickup' ? 'Pick-Up' : typeName(o)}</td>
     <td>${payName(o.method)}${o.status === 'cancelled' ? ' <span class="tag cancelled">Cancelled</span>' : ''}</td><td>${peso(o.amount)}</td></tr>`));
}

function render() {
  if (!data) return;
  root.innerHTML = `<div class="layout"><nav><b>PUP Trinas</b>
      ${PAGES.map(p => `<button data-go="${p}" class="${p === page ? 'on' : ''}">${p}</button>`).join('')}
      <div class="who"><b style="margin:0">${esc(data.me)}</b></div><button class="out">Sign Out</button></nav>
    <main><div class="title"><h1>${page}</h1><button id="reload">Reload</button></div>${views[page]()}</main></div>`;
  const on = (selector, fn) => root.querySelectorAll(selector).forEach(el => el.onclick = () => fn(el));
  on('[data-go]', el => { page = el.dataset.go; load().catch(e => toast(e.message)); });
  on('#reload', () => load().catch(e => toast(e.message)));
  on('.out', async () => { await api('/logout', 'POST').catch(() => {}); login(); });
  on('[data-filter]', el => { filter = el.dataset.filter; render(); });
  on('#callnext', () => act(async () => toast(`Now calling Q-${(await api('/queue/next', 'POST')).number}`)));
  on('[data-do]', el => {
    const action = el.dataset.do;
    if (action === 'cancelled' && !confirm(`Cancel order #${el.dataset.order}?`)) return;
    el.disabled = true;
    act(() => api(`/orders/${el.dataset.order}`, 'POST', { action })).then(ok => { if (!ok) el.disabled = false; });
  });

  root.querySelectorAll('[data-h]').forEach(el => el.oninput = () => {
    history[el.dataset.h] = el.value;
    root.querySelector('#rows').innerHTML = historyTable();
  });
  on('#clear', () => { history = { q: '', type: '', pay: '', from: '', to: '' }; render(); });

  on('[data-cat]', el => { category = Number(el.dataset.cat); render(); });
  on('[data-delcat]', el => { if (confirm('Remove this category?')) act(() => api(`/categories/${el.dataset.delcat}`, 'DELETE')); });
  const addCategory = root.querySelector('.addcat');
  if (addCategory) addCategory.onsubmit = e => {
    e.preventDefault();
    const name = addCategory.elements.cat.value.trim();
    if (name) act(() => api('/categories', 'POST', { name }));
  };
  on('#addproduct', () => act(() => api('/products', 'POST', { category_id: category })));
  on('[data-edit]', el => edit(data.products.find(p => p.id === Number(el.dataset.edit))));
  on('[data-remove]', el => { if (confirm('Remove this item?')) act(() => api(`/products/${el.dataset.remove}`, 'DELETE')); });
}

function edit(product) {
  let combo = product.combo.map(c => ({ ...c }));
  const others = data.products.filter(p => p.id !== product.id);
  editor.innerHTML = `<form novalidate><h3>Edit Item</h3>
    <label>Item Name<input name="name" maxlength="60" value="${esc(product.name)}"></label>
    <label>Price<input name="price" type="number" min="0" step="0.01" value="${product.price}"></label>
    <label>Choices (optional, replaces the price). Example: 1 rice=75, 2 rice=85
      <input name="options" value="${esc(product.options.map(o => `${o[0]}=${o[1]}`).join(', '))}"></label>
    <label>Combo Contents<span class="tools" style="margin:0"><select name="pick" style="flex:1;min-width:0"><option value="">Select an item...</option>
      ${others.map(p => `<option value="${p.id}">${esc(p.name)}</option>`).join('')}</select>
      <input name="qty" type="number" min="1" max="20" value="1" style="width:70px" aria-label="Quantity"><button type="button" class="yellow" id="addcombo">Add</button></span></label>
    <div id="combo"></div>
    <label>Product Image (PNG, JPG or WEBP, up to 2 MB)<input name="image" type="file" accept="image/png,image/jpeg,image/webp"></label>
    <label class="check"><input name="available" type="checkbox" ${product.available ? 'checked' : ''}> Available</label>
    <div class="tools" style="margin:0"><button class="yellow" style="flex:1">Save</button><button type="button" id="cancel" style="flex:1">Cancel</button></div></form>`;
  const form = editor.querySelector('form'), f = form.elements;
  const drawCombo = () => {
    editor.querySelector('#combo').innerHTML = combo.map((c, i) => {
      const p = data.products.find(x => x.id === c.product_id);
      return `<div class="row"><span>${esc(p.name)} x${c.quantity}</span><button type="button" data-drop="${i}">×</button></div>`;
    }).join('');
    editor.querySelectorAll('[data-drop]').forEach(b => b.onclick = () => { combo.splice(b.dataset.drop, 1); drawCombo(); });
  };
  drawCombo();
  editor.querySelector('#addcombo').onclick = () => {
    const id = Number(f.pick.value), quantity = Number(f.qty.value);
    if (!id || !Number.isInteger(quantity) || quantity < 1) return toast('Pick an item and a quantity.');
    combo = [...combo.filter(c => c.product_id !== id), { product_id: id, quantity }];
    drawCombo();
  };
  editor.querySelector('#cancel').onclick = () => editor.close();
  form.onsubmit = async e => {
    e.preventDefault();
    const options = f.options.value.split(',').map(s => s.trim()).filter(Boolean).map(s => {
      const [label, price] = s.split('=');
      return { label: (label || '').trim(), price: Number(price) };
    });
    if (options.some(o => !o.label || !(o.price > 0))) return toast('Write choices like: 1 rice=75, 2 rice=85');
    const ok = await act(async () => {
      await api(`/products/${product.id}`, 'PUT', { name: f.name.value, price: Number(f.price.value), options, combo, available: f.available.checked });
      if (f.image.files[0]) await api(`/products/${product.id}/image`, 'PUT', f.image.files[0]);
    });
    if (ok) editor.close();
  };
  editor.showModal();
}

start();

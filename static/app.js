const app = document.getElementById('app');
const picker = document.getElementById('picker');
const KIOSK = 'kiosk' in document.body.dataset;   // walk-in screen (kiosk.html)
const QR_IMAGE = '/static/images/qr-payment.avif';
const peso = n => '₱' + n.toFixed(2);
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const isImg = s => /^\/static\/(images|uploads)\//.test(s || '');
const media = (icon, alt = '') => isImg(icon)
  ? `<img src="${esc(icon)}" alt="${esc(alt)}">`
  : `<i class="emoji" aria-hidden="true">${esc(icon)}</i>`;

const ico = {
  back: `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M19 12H5M12 19l-7-7 7-7"/></svg>`,
  forward: `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M12 5l7 7-7 7"/></svg>`,
  utensils: `<svg class="ico-hero" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 2v7c0 1.1.9 2 2 2h4a2 2 0 0 0 2-2V2M7 2v20M21 15V2a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2h3Zm0 0v7"/></svg>`,
  bag: `<svg class="ico-choice" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z"/><path d="M3 6h18"/><path d="M16 10a4 4 0 0 1-8 0"/></svg>`,
  dinein: `<svg class="ico-choice" viewBox="0 0 24 24" aria-hidden="true"><path d="M2 18h20"/><path d="M4 18a8 8 0 0 1 16 0"/><path d="M12 6v4"/><path d="M10 6h4"/></svg>`,
  search: `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>`,
  cart: `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><circle cx="8" cy="21" r="1"/><circle cx="19" cy="21" r="1"/><path d="M2.05 2.05h2l2.66 12.42a2 2 0 0 0 2 1.58h9.78a2 2 0 0 0 1.95-1.57l1.65-7.43H5.12"/></svg>`,
  plus: `<svg class="ico-plus" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>`
};

// Saved pass so the customer can reopen the page on arrival
const store = {
  get() { try { return JSON.parse(localStorage.getItem('trinasPass')); } catch { return null; } },
  set(v) { try { localStorage.setItem('trinasPass', JSON.stringify(v)); } catch {} }
};

const fresh = () => ({ mode: 'pickup', date: '', time: '', name: '', phone: '', party_size: 1,
  join_queue: false, notes: '', payment: 'online', reference: '' });
let order = fresh(), cart = [], menu = null, category = 0, search = '', poller = null;

async function api(url, options) {
  let res;
  try { res = await fetch(url, options); }
  catch { throw new Error('Cannot reach the server. Check your connection.'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(typeof data.detail === 'string' ? data.detail : 'Please check your details and try again.');
  return data;
}

function toast(message) {
  const t = document.getElementById('toast');
  t.textContent = message;
  t.hidden = false;
  clearTimeout(t.timer);
  t.timer = setTimeout(() => t.hidden = true, 4000);
}

function show(html) {
  clearInterval(poller);
  document.getElementById('toast').hidden = true;
  app.innerHTML = html;
  window.scrollTo(0, 0);
}
const on = (selector, event, fn) => app.querySelectorAll(selector).forEach(el => el.addEventListener(event, () => fn(el)));
const count = () => cart.reduce((n, l) => n + l.qty, 0);
const total = () => cart.reduce((n, l) => n + l.qty * l.price, 0);
const niceTime = t => { const [h, m] = t.split(':').map(Number); return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; };
const niceDate = d => new Date(d + 'T00:00').toLocaleDateString('en-PH', { weekday: 'short', month: 'short', day: 'numeric' });

// 1. Welcome
function welcome() {
  show(`<section class="hero">
    <div class="logo">${ico.utensils}</div>
    <h1>PUP Trinas<br>Food Service</h1>
    <p>${KIOSK ? 'Order here and get your queue number' : 'Order ahead and skip the lunch line!'}</p>
    <button id="start">${KIOSK ? 'Tap to Order' : 'Tap to Pre-Order'}</button>
    ${!KIOSK && store.get() ? '<button class="link" id="mypass">View my order pass</button>' : ''}
  </section>`);
  on('#start', 'click', () => { order = fresh(); cart = []; category = 0; search = ''; mode(); });
  on('#mypass', 'click', pass);
}

// 2. Dine in or pick up
function mode() {
  if (KIOSK) {
    show(`<section class="page">
      <h2>How are you dining?</h2>
      <button class="choice" data-mode="dinein"><i>${ico.dinein}</i><div><b>Dine In</b><span>Eat at our stall</span></div></button>
      <button class="choice" data-mode="takeout"><i>${ico.bag}</i><div><b>Take-Out</b><span>Pick up and go</span></div></button>
      <button class="back">${ico.back} Back</button>
    </section>`);
    on('.choice', 'click', el => { order.mode = el.dataset.mode; showMenu(); });
    on('.back', 'click', welcome);
    return;
  }
  show(`<section class="page">
    <h2>How do you want your order?</h2>
    <button class="choice" data-mode="pickup"><i>${ico.bag}</i><div><b>Pre-Order for Pick-Up</b><span>Order ahead, grab and go</span></div></button>
    <button class="choice" data-mode="dinein"><i>${ico.dinein}</i><div><b>Reserve for Dine-In</b><span>Order ahead and join the queue on arrival</span></div></button>
    <button class="back">${ico.back} Back</button>
  </section>`);
  on('.choice', 'click', el => { order.mode = el.dataset.mode; schedule(); });
  on('.back', 'click', welcome);
}

// 3. Schedule and contact details
async function schedule() {
  let s;
  try {
    s = await api('/api/slots' + (order.date ? `?day=${order.date}` : ''));
    if (order.date && !s.days.includes(order.date)) s = await api('/api/slots');
  } catch (e) { return toast(e.message); }
  order.date = s.day;
  if (!s.slots.includes(order.time)) order.time = s.slots[0] || '';
  const opt = (value, text, chosen) => `<option value="${value}" ${value === chosen ? 'selected' : ''}>${text}</option>`;
  const dine = order.mode === 'dinein';
  show(`<form class="page" novalidate>
    <h2>Schedule your ${dine ? 'reservation' : 'pre-order'}</h2>
    <label>Date<select name="date">${s.days.map(d => opt(d, (d === s.today ? 'Today, ' : '') + niceDate(d), order.date)).join('')}</select></label>
    <label>${dine ? 'Arrival time' : 'Pick-up time'}<select name="time">${s.slots.map(t => opt(t, niceTime(t), order.time)).join('')}</select></label>
    <label>Name<input name="name" autocomplete="name" maxlength="60" value="${esc(order.name)}"></label>
    <label>Mobile number<input name="phone" type="tel" autocomplete="tel" placeholder="09XXXXXXXXX" value="${esc(order.phone)}"></label>
    ${dine
      ? `<label>Party size<input name="party_size" type="number" min="1" max="12" value="${order.party_size}"></label>`
      : `<label class="check"><input name="join_queue" type="checkbox" ${order.join_queue ? 'checked' : ''}> Also join the queue on arrival</label>`}
    <div class="row"><button type="button" class="btn">${ico.back} Back</button><button class="btn primary">Browse Menu ${ico.forward}</button></div>
  </form>`);
  const form = app.querySelector('form');
  const save = () => {
    const f = form.elements;
    for (const key of ['date', 'time', 'name', 'phone']) order[key] = f[key].value.trim();
    if (f.party_size) order.party_size = Number(f.party_size.value);
    if (f.join_queue) order.join_queue = f.join_queue.checked;
  };
  form.elements.date.addEventListener('change', () => { save(); schedule(); });
  on('.btn:not(.primary)', 'click', () => { save(); mode(); });
  form.addEventListener('submit', e => {
    e.preventDefault();
    save();
    if (!order.time) return toast('No time slots left for this day.');
    if (order.name.length < 2) return toast('Please enter your name.');
    if (!/^(09|\+639)\d{9}$/.test(order.phone.replace(/[\s-]/g, ''))) return toast('Enter a valid mobile number, like 09171234567.');
    if (!Number.isInteger(order.party_size) || order.party_size < 1 || order.party_size > 12) return toast('Party size must be 1 to 12.');
    showMenu();
  });
}

// 4. Menu
async function showMenu() {
  try { menu = await api('/api/menu'); } catch (e) { return toast(e.message); }
  show(`<header>
      <div class="top"><span class="brand">PUP Trinas</span><span class="badge">${order.mode === 'dinein' ? 'Dine In' : KIOSK ? 'Take-Out' : 'Pick-Up'}</span></div>
      <div class="search-wrap">${ico.search}<input id="search" type="search" placeholder="Search menu items..." aria-label="Search menu items" value="${esc(search)}"></div>
      <div class="tabs">${[{ id: 0, name: 'All' }, ...menu.categories].map(c =>
        `<button data-cat="${c.id}" class="${c.id === category ? 'on' : ''}">${esc(c.name)}</button>`).join('')}</div>
    </header>
    <div class="grid"></div>
    <footer><button class="btn" id="back">${ico.back} Back</button><button class="btn" id="cart"></button><button class="btn primary" id="checkout">CHECKOUT</button></footer>`);
  on('#search', 'input', el => { search = el.value; grid(); });
  on('.tabs button', 'click', el => {
    category = Number(el.dataset.cat);
    app.querySelectorAll('.tabs button').forEach(b => b.classList.toggle('on', b === el));
    grid();
  });
  on('#back', 'click', KIOSK ? mode : schedule);
  on('#cart', 'click', summary);
  on('#checkout', 'click', summary);
  grid();
}

function grid() {
  const q = search.trim().toLowerCase();
  const list = menu.products.filter(p => (q || !category || p.category_id === category) && p.name.toLowerCase().includes(q));
  app.querySelector('.grid').innerHTML = list.map(p => {
    const prices = p.options.map(o => o[1]);
    const label = !p.available ? 'Not available' : (new Set(prices).size > 1 ? 'from ' : '') + peso(p.price);
    return `<button class="card" data-id="${p.id}" ${p.available ? '' : 'disabled'}>
      <span class="card-media">${media(p.icon, p.name)}${p.available ? `<em>${ico.plus}</em>` : ''}</span>
      <span class="card-body"><b>${esc(p.name)}${p.contents.length ? `<small>${esc(p.contents.join(', '))}</small>` : ''}</b>
        <span class="price">${label}</span></span></button>`;
  }).join('') || `<p class="empty">${ico.search}<br>No items found</p>`;
  app.querySelectorAll('.card').forEach(el => el.onclick = () => {
    const p = menu.products.find(x => x.id === Number(el.dataset.id));
    p.options.length ? choose(p, option => add(p, option)) : add(p, '');
  });
  updateCart();
}

function updateCart() {
  app.querySelector('#cart').innerHTML = `${ico.cart} <span>${count()} · ${peso(total())}</span>`;
  app.querySelector('#checkout').disabled = !cart.length;
}

function choose(product, done) {
  picker.innerHTML = `<div><h3>${esc(product.name)}</h3>
    ${product.options.map((o, i) => `<button class="btn row" data-i="${i}"><span>${esc(o[0])}</span><span>${peso(o[1])}</span></button>`).join('')}
    <button class="back">Cancel</button></div>`;
  picker.querySelectorAll('[data-i]').forEach(b => b.onclick = () => { picker.close(); done(product.options[b.dataset.i][0]); });
  picker.querySelector('.back').onclick = () => picker.close();
  picker.showModal();
}

function add(product, option, qty = 1) {
  const line = cart.find(l => l.id === product.id && l.option === option);
  if (line) line.qty = Math.min(20, line.qty + qty);
  else cart.push({ id: product.id, name: product.name, option, qty,
    price: Object.fromEntries(product.options)[option] ?? product.price });
  updateCart();
  if (app.querySelector('#checkout')) toast(`Added ${product.name}${option ? ` (${option})` : ''}`);
}

// 5. Order summary
function summary() {
  if (!cart.length) return toast('Your cart is empty.');
  show(`<section class="page">
    <h2>Order Summary</h2>
    <p class="center muted">${KIOSK ? (order.mode === 'dinein' ? 'Dine In' : 'Take-Out')
      : `${order.mode === 'dinein' ? 'Arrival' : 'Pick-Up'}: ${niceDate(order.date)}, ${niceTime(order.time)}`}</p>
    ${cart.map((l, i) => {
      const p = menu.products.find(x => x.id === l.id);
      return `<div class="line">
        <div class="thumb">${media(p?.icon || '🍽️', l.name)}</div>
        <div class="line-info">
          <b>${esc(l.name)}${l.option ? ` <span class="muted">(${esc(l.option)})</span>` : ''}</b>
          <span class="muted unit">${peso(l.price)} each</span>
          <div class="line-actions">
            <button data-act="remove" data-i="${i}">Remove</button>
            ${p?.options.length ? `<button data-act="edit" data-i="${i}">Edit</button>` : ''}
          </div>
        </div>
        <div class="line-side">
          <b class="line-price">${peso(l.price * l.qty)}</b>
          <div class="qty"><button data-act="less" data-i="${i}" aria-label="Less">−</button><span>${l.qty}</span><button data-act="more" data-i="${i}" aria-label="More">+</button></div>
        </div>
      </div>`;
    }).join('')}
    <label>Notes for the kitchen (optional)<textarea maxlength="200" rows="2">${esc(order.notes)}</textarea></label>
    <div class="row total"><span>Total</span><span>${peso(total())}</span></div>
  </section>
  <footer><button class="btn" id="back">${ico.back} Menu</button><button class="btn primary" id="pay">Proceed to Pay</button></footer>`);
  on('textarea', 'input', el => order.notes = el.value);
  on('[data-act]', 'click', el => {
    const i = Number(el.dataset.i), line = cart[i], act = el.dataset.act;
    if (act === 'edit') {
      return choose(menu.products.find(p => p.id === line.id), option => {
        if (option !== line.option) { cart.splice(i, 1); add(menu.products.find(p => p.id === line.id), option, line.qty); }
        summary();
      });
    }
    if (act === 'more') line.qty = Math.min(20, line.qty + 1);
    if (act === 'less') line.qty--;
    if (act === 'remove' || line.qty < 1) cart.splice(i, 1);
    cart.length ? summary() : showMenu();
  });
  on('#back', 'click', showMenu);
  on('#pay', 'click', payment);
}

// 6. Payment
function payment() {
  show(`<section class="page">
    <h2>Choose Payment</h2>
    <div class="row total"><span>Items: ${count()}</span><span>Total: ${peso(total())}</span></div>
    <div class="box">
      <label class="check"><input type="radio" name="pay" value="online"> Pay online (scan QR)</label>
      <div id="online" class="box"><div class="qr"><img src="${QR_IMAGE}" alt="Payment QR code"></div>
        <p class="center muted qr-note">Scan QR to pay (demo — no real payment)</p>
        <label>Reference #<input id="ref" maxlength="30" placeholder="1234567890" value="${esc(order.reference)}"></label></div>
    </div>
    <div class="box"><label class="check"><input type="radio" name="pay" value="counter"> Pay at counter (cash/card)</label></div>
  </section>
  <footer><button class="btn" id="back">${ico.back} Back</button><button class="btn primary" id="confirm">CONFIRM ORDER</button></footer>`);
  const sync = () => {
    app.querySelector(`[value=${order.payment}]`).checked = true;
    app.querySelector('#online').hidden = order.payment !== 'online';
  };
  sync();
  on('[name=pay]', 'change', el => { order.payment = el.value; sync(); });
  on('#ref', 'input', el => order.reference = el.value.trim());
  on('#back', 'click', summary);
  on('#confirm', 'click', async button => {
    if (order.payment === 'online' && !/^[A-Za-z0-9]{6,30}$/.test(order.reference)) return toast('Enter your payment reference number (at least 6 characters).');
    button.disabled = true;
    try {
      const saved = await api(KIOSK ? '/api/kiosk/orders' : '/api/orders', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...order, items: cart.map(l => ({ product_id: l.id, option: l.option, quantity: l.qty })) }) });
      if (KIOSK) { cart = []; return ticket(saved); }
      store.set(saved);
      current = saved;
      cart = [];
      pass();
    } catch (e) {
      button.disabled = false;
      toast(e.message);
      if (e.message.includes('time slot')) schedule();
    }
  });
}

// 7. Pass, live status and queue number
let current = null;
async function pass() {
  const saved = current || store.get();
  if (!saved) return welcome();
  const headers = { 'X-Order-Token': saved.token };
  let o;
  try { o = await api(`/api/orders/${saved.id}`, { headers }); }
  catch (e) { toast(e.message); return; }
  renderPass(o, saved);
}

function renderPass(o, saved) {
  const [day, time] = o.scheduled.split('T');
  const q = o.queue, inQueue = q && ['waiting', 'called'].includes(q.status);
  const paid = o.paid ? (o.payment === 'online' ? 'Paid Online' : 'Paid') : 'Pay at Counter';
  const step = ['scheduled', 'preparing', 'ready'];
  const open = !['completed', 'cancelled'].includes(o.status);
  show(`<section class="page">
    <h2>${o.status === 'cancelled' ? 'Order Cancelled' : inQueue ? (q.status === 'called' ? 'Your Number is Called!' : "You're in the Queue!") : o.mode === 'dinein' ? 'Reservation Confirmed!' : 'Pre-Order Confirmed!'}</h2>
    <div class="box center">
      ${inQueue ? `<span class="muted">Your queue number</span><div class="big">Q-${q.number}</div><span>Estimated wait: about ${q.wait} mins</span><hr>` : ''}
      <span class="muted">Pass #</span><div class="big">${o.pass}</div>
      <b>${o.mode === 'dinein' ? 'Arrival' : 'Pick-Up'}: ${niceDate(day)}, ${niceTime(time)}</b>
      <span>${paid} · Total ${peso(o.total)}</span>
    </div>
    ${o.status === 'cancelled' ? '' : `<div class="steps">${['Scheduled', 'Preparing', 'Ready'].map((label, i) =>
      `<span class="${(o.status === 'completed' ? 2 : step.indexOf(o.status)) === i ? 'on' : ''}">${label}</span>`).join('')}</div>`}
    <div class="box">${o.items.map(i => `<div class="row"><span>${i.quantity}× ${esc(i.name)}${i.option ? ` (${esc(i.option)})` : ''}</span><span>${peso(i.price * i.quantity)}</span></div>`).join('')}</div>
    <p class="center muted">Show this screen at the counter when you arrive.</p>
    ${q?.status === 'hold' && open ? `<button class="btn primary" id="arrived" ${day === o.today ? '' : 'disabled'}>${day === o.today ? "I've Arrived: get queue number" : 'Check-in opens on your order date'}</button>` : ''}
    <button class="btn" id="done">Done / New Order</button>
  </section>`);
  on('#done', 'click', () => { current = null; welcome(); });
  on('#arrived', 'click', async button => {
    button.disabled = true;
    try { renderPass(await api(`/api/queue/checkin/${saved.id}`, { method: 'PATCH', headers: { 'X-Order-Token': saved.token } }), saved); }
    catch (e) { button.disabled = false; toast(e.message); }
  });
  // refresh status every 10 seconds
  if (open) poller = setInterval(async () => {
    try {
      const next = await api(`/api/orders/${saved.id}`, { headers: { 'X-Order-Token': saved.token } });
      if (JSON.stringify(next) !== JSON.stringify(o)) renderPass(next, saved);
    } catch {}
  }, 10000);
}

// Kiosk: show the queue number, then reset for the next customer
function ticket(t) {
  const paid = order.payment === 'online';
  show(`<section class="page center">
    <h2>You're in the Queue!</h2>
    <div class="box"><span class="muted">Your queue number</span><div class="big">Q-${t.number}</div>
      <span>Estimated wait: about ${t.wait} mins</span></div>
    <div class="box"><b>Order #${t.order} · ${peso(t.total)}</b>
      <span>${paid ? 'Paid Online' : 'Please pay at the counter'}</span></div>
    <p class="muted">Take note of your number. This screen resets in <span id="secs">20</span> seconds.</p>
    <button class="btn primary" id="done">Done</button>
  </section>`);
  let left = 20;
  poller = setInterval(() => {
    if (--left <= 0) return welcome();
    app.querySelector('#secs').textContent = left;
  }, 1000);
  on('#done', 'click', welcome);
}

// Kiosk: clear an abandoned order after 90 seconds without a touch
if (KIOSK) {
  let idle;
  const touch = () => {
    clearTimeout(idle);
    idle = setTimeout(() => { if (picker.open) picker.close(); order = fresh(); cart = []; welcome(); }, 90000);
  };
  ['pointerdown', 'keydown', 'input', 'scroll'].forEach(e => addEventListener(e, touch, true));
  touch();
}

welcome();
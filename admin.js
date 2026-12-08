const status = document.querySelector('#status');
const offsets = {users: 0, orders: 0};
const searches = {users: '', orders: ''};

async function load(kind) {
  const params = new URLSearchParams({offset: String(offsets[kind])});
  const response = await fetch(`/api/admin/${kind}?${params}`, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({q: searches[kind]}), cache: 'no-store', referrerPolicy: 'no-referrer'});
  if (!response.ok) throw new Error(response.status === 401 ? 'Please sign in first.' : response.status === 403 ? 'This account is not an administrator.' : 'Unable to load data.');
  const rows = (await response.json())[kind];
  const container = document.querySelector(`#${kind}`);
  for (const row of rows) {
    const item = document.createElement('p');
    item.textContent = kind === 'users'
      ? `${row.name || 'Unnamed'} · ${row.email || 'No email'} · User ID ${row.id} · Last seen ${row.last_seen_at}`
      : `${row.id} · ${row.status} · ${row.amount_minor == null ? 'Amount pending' : `${row.currency} ${(row.amount_minor / 100).toFixed(2)}`}${row.refunded_minor ? ` · Refunded ${(row.refunded_minor / 100).toFixed(2)}` : ''} · ${row.created_at}`;
    const button = document.createElement('button');
    button.type = 'button';
    if (kind === 'users') {
      button.textContent = 'View orders';
      button.addEventListener('click', () => {
        document.querySelector('#query-orders').value = row.id;
        document.querySelector('#search-orders').requestSubmit();
        document.querySelector('#query-orders').focus();
      });
    } else {
      button.textContent = 'Details';
      button.addEventListener('click', () => showOrder(row.id).catch(error => { status.textContent = error.message; }));
    }
    item.append(' ', button);
    container.append(item);
  }
  offsets[kind] += rows.length;
  document.querySelector(`#more-${kind}`).hidden = rows.length < 100;
}

async function showOrder(id) {
  const response = await fetch('/api/admin/order-detail', {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({q:id}), cache:'no-store', referrerPolicy:'no-referrer'});
  if (!response.ok) throw new Error('Unable to load order details.');
  const {order, events} = await response.json();
  const target = document.querySelector('#order-details');
  target.replaceChildren();
  const lines = [
    `Customer: ${order.user_name || 'Unnamed'} · ${order.user_email || 'No email'} · ${order.user_id || 'Unknown user'}`,
    `Order: ${order.id} · Provider order: ${order.provider_order_id || 'Not available'}`,
    `Status: ${order.status} · Amount: ${order.amount_minor == null ? 'Pending' : `${order.currency} ${(order.amount_minor / 100).toFixed(2)}`} · Refunded: ${order.currency} ${(order.refunded_minor / 100).toFixed(2)}`,
    `Created: ${order.created_at} · Updated: ${order.updated_at}`,
    ...(events.length ? events.map(event => `${event.received_at} · ${event.event_type}${event.refunded_minor != null ? ` · ${order.currency} ${(event.refunded_minor / 100).toFixed(2)}` : ''}`) : ['No payment events received yet.']),
  ];
  for (const line of lines) { const p = document.createElement('p'); p.textContent = line; target.append(p); }
  document.querySelector('#order-detail').hidden = false;
  document.querySelector('#close-order-detail').focus();
}
document.querySelector('#close-order-detail').addEventListener('click', () => { document.querySelector('#order-detail').hidden = true; });

for (const kind of ['users', 'orders']) {
  document.querySelector(`#more-${kind}`).addEventListener('click', () => load(kind).catch(error => { status.textContent = error.message; }));
  document.querySelector(`#search-${kind}`).addEventListener('submit', event => {
    event.preventDefault();
    searches[kind] = document.querySelector(`#query-${kind}`).value.trim();
    offsets[kind] = 0;
    document.querySelector(`#${kind}`).replaceChildren();
    load(kind).catch(error => { status.textContent = error.message; });
  });
}
Promise.all([load('users'), load('orders')]).then(() => { status.textContent = document.body.dataset.accountEnvironment === 'production' ? 'Account and order data' : 'Test data'; }).catch(error => { status.textContent = error.message; });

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
const failuresStatus = document.querySelector('#failures-status');
const failuresList = document.querySelector('#failures');
const refreshFailuresButton = document.querySelector('#refresh-failures');

function failureDetails(row) {
  let details = row?.props ?? row?.details ?? row;
  if (typeof details === 'string') {
    try { details = JSON.parse(details); } catch { details = {}; }
  }
  return details && typeof details === 'object' ? details : {};
}

function firstValue(...values) {
  return values.find(value => value !== undefined && value !== null && value !== '');
}

function normalizeFailure(row) {
  const details = failureDetails(row);
  const at = firstValue(row?.occurred_at, row?.at, row?.time, row?.created_at, details.occurred_at, details.at, details.time);
  const page = firstValue(row?.page, row?.page_path, row?.route, details.page, details.route);
  const engine = firstValue(row?.path, details.path);
  const format = firstValue(row?.format, details.format);
  const reason = firstValue(row?.reason, row?.reason_code, details.reason, details.reason_code);
  const step = firstValue(row?.step, row?.failure_step, details.step, details.failure_step);
  const duration = firstValue(row?.durationMs, row?.duration_ms, row?.ms, row?.duration, row?.elapsed_ms, details.durationMs, details.duration_ms, details.ms, details.duration, details.elapsed_ms);
  const sortTime = typeof at === 'number' ? at : Date.parse(at) || 0;
  return {at, page, engine, format, reason, step, duration, sortTime};
}

function formatDuration(value) {
  if (value === undefined) return '';
  const number = Number(value);
  if (!Number.isFinite(number)) return String(value);
  return `${Number.isInteger(number) ? number : number.toFixed(1)} ms`;
}

function renderFailures(rows) {
  failuresList.replaceChildren();
  const failures = [...rows].map(normalizeFailure).sort((a, b) => b.sortTime - a.sortTime);
  for (const failure of failures) {
    const item = document.createElement('p');
    const duration = formatDuration(failure.duration);
    const path = failure.engine && failure.engine !== 'unknown' ? ` · Path ${failure.engine}` : '';
    const format = failure.format && failure.format !== 'unknown' ? ` · Format ${failure.format}` : '';
    item.textContent = `${failure.at ?? 'Unknown time'} · Page ${failure.page ?? 'unknown'} · Reason ${failure.reason ?? 'unknown'} · Step ${failure.step ?? 'unknown'}${path}${format}${duration ? ` · Duration ${duration}` : ''}`;
    failuresList.append(item);
  }
  return failures.length;
}

async function loadFailures({refresh = false} = {}) {
  refreshFailuresButton.disabled = true;
  failuresStatus.textContent = refresh ? 'Refreshing…' : 'Loading…';
  try {
    const response = await fetch('/api/admin/failures', {method: 'GET', cache: 'no-store', headers: {'Accept': 'application/json'}, referrerPolicy: 'no-referrer'});
    if (!response.ok) throw new Error(response.status === 401 ? 'Please sign in first.' : response.status === 403 ? 'This account is not an administrator.' : 'Unable to load failures.');
    const data = await response.json();
    const rows = Array.isArray(data) ? data : data?.failures ?? data?.events ?? data?.rows ?? data?.records ?? [];
    const count = renderFailures(Array.isArray(rows) ? rows : []);
    failuresStatus.textContent = count ? `${count} recent failure${count === 1 ? '' : 's'}.` : 'No recent generation failures.';
  } catch (error) {
    failuresStatus.textContent = error.message || 'Unable to load failures.';
  } finally {
    refreshFailuresButton.disabled = false;
  }
}

refreshFailuresButton.addEventListener('click', () => loadFailures({refresh: true}));
loadFailures();
Promise.all([load('users'), load('orders')]).then(() => { status.textContent = document.body.dataset.accountEnvironment === 'production' ? 'Account and order data' : 'Test data'; }).catch(error => { status.textContent = error.message; });

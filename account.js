const status = document.querySelector('#status');
const button = document.querySelector('#support');
async function showOrders() {
  const response = await fetch('/api/account/orders', {cache: 'no-store'});
  if (!response.ok) throw new Error(response.status === 401 ? 'Please sign in first.' : 'Account service unavailable.');
  for (const order of (await response.json()).orders) {
    const row = document.createElement('p');
    const refunded = order.refunded_minor ? ` · Refunded ${order.currency} ${(order.refunded_minor / 100).toFixed(2)}` : '';
    row.textContent = `${order.status} · ${order.amount_minor == null ? 'Amount pending' : `${order.currency} ${(order.amount_minor / 100).toFixed(2)}`}${refunded} · ${order.created_at}`;
    document.querySelector('#orders').append(row);
  }
}
button.addEventListener('click', async () => {
  button.disabled = true;
  try {
    const response = await fetch('/api/test/waffo/checkout', {method: 'POST'});
    const result = await response.json();
    if (!response.ok) throw new Error(result.error);
    location.assign(result.checkoutUrl);
  } catch (error) { status.textContent = error.message; button.disabled = false; }
});
showOrders().catch(error => { status.textContent = error.message; });

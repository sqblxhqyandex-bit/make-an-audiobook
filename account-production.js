const status = document.querySelector('#status');
const button = document.querySelector('#support');
const orders = document.querySelector('#orders');

async function initialise() {
  const [settingsResponse, ordersResponse] = await Promise.all([
    fetch('/api/account/payment-config', {cache:'no-store'}),
    fetch('/api/account/orders', {cache:'no-store'}),
  ]);
  if (settingsResponse.status === 401 || ordersResponse.status === 401) throw new Error('Please sign in to view your account.');
  if (!settingsResponse.ok || !ordersResponse.ok) throw new Error('Account service is unavailable. Please try again later.');
  const settings = await settingsResponse.json();
  if (settings.mode === 'prod' && settings.checkoutEnabled === true) {
    button.disabled = false;
    button.textContent = 'Continue to Waffo';
    status.textContent = 'You can review the amount before paying.';
  } else {
    status.textContent = 'Support payments are not available right now.';
  }
  const data = await ordersResponse.json();
  if (!data.orders.length) orders.textContent = 'No orders yet.';
  for (const order of data.orders) {
    const line = document.createElement('p');
    const amount = order.amount_minor == null ? 'Amount pending' : `${order.currency} ${(order.amount_minor / 100).toFixed(2)}`;
    const refunded = order.refunded_minor ? ` · Refunded ${order.currency} ${(order.refunded_minor / 100).toFixed(2)}` : '';
    line.textContent = `${order.status} · ${amount}${refunded} · ${order.created_at}`;
    orders.append(line);
  }
}
button.addEventListener('click', async () => {
  button.disabled = true;
  try {
    const response = await fetch('/api/waffo/checkout', {method:'POST'});
    const data = await response.json();
    if (!response.ok) throw new Error('Unable to start checkout. Please try again later.');
    const destination = new URL(data.checkoutUrl);
    if (destination.protocol !== 'https:' || !['checkout.waffo.ai', 'pancake.waffo.ai'].includes(destination.hostname) || destination.username || destination.password || destination.port) throw new Error('Unable to open checkout.');
    location.assign(destination.href);
  } catch (error) {
    status.textContent = error.message;
    button.disabled = false;
  }
});
initialise().catch(error => { status.textContent = error.message; });

// Cliente mínimo para la API de Nave (Checkout)
// Doc: https://developer-portal-doc-mfe-website-mfe.ranty.io/nave/online-payments/checkout

const IS_PROD = process.env.NAVE_ENV === 'production';

const AUTH_URL = IS_PROD
  ? 'https://services.apinaranja.com/security-ms/api/security/auth0/b2b/m2msPrivate'
  : 'https://homoservices.apinaranja.com/security-ms/api/security/auth0/b2b/m2msPrivate';

const API_BASE = IS_PROD
  ? 'https://api.ranty.io/integrations'
  : 'https://api-sandbox.ranty.io/integrations';

// Hosts válidos para payment_check_url (evita que un aviso falso nos haga llamar a otro lado)
const ALLOWED_HOSTS = ['api.ranty.io', 'api-sandbox.ranty.io'];

let cachedToken = null; // { value, expiresAt }

async function getToken() {
  if (cachedToken && Date.now() < cachedToken.expiresAt) return cachedToken.value;

  const res = await fetch(AUTH_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      client_id: process.env.NAVE_CLIENT_ID,
      client_secret: process.env.NAVE_CLIENT_SECRET,
      audience: process.env.NAVE_AUDIENCE,
    }),
  });
  if (!res.ok) throw new Error(`Nave auth falló: ${res.status} ${await res.text()}`);

  const data = await res.json();
  const ttl = Number(data.expires_in || 86400) * 1000;
  // Renovamos 5 minutos antes de que venza
  cachedToken = { value: data.access_token, expiresAt: Date.now() + ttl - 5 * 60 * 1000 };
  return cachedToken.value;
}

async function naveFetch(url, options = {}, retries = 2) {
  const token = await getToken();
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, {
      ...options,
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        ...(options.headers || {}),
      },
    });
    // Nave recomienda reintentar; reintentamos solo errores 5xx
    if (res.status >= 500 && attempt < retries) {
      await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
      continue;
    }
    if (!res.ok) throw new Error(`Nave ${options.method || 'GET'} ${url} → ${res.status} ${await res.text()}`);
    return res.json();
  }
}

/**
 * Crea una intención de pago.
 * Devuelve { id, external_payment_id, checkout_url, qr_data }
 */
async function createPaymentRequest({ externalId, amount, description, callbackUrl, durationSeconds }) {
  const value = Number(amount).toFixed(2); // Nave pide siempre dos decimales
  return naveFetch(`${API_BASE}/payment_requests/ecommerce`, {
    method: 'POST',
    body: JSON.stringify({
      external_payment_id: String(externalId), // máx. 36 caracteres
      seller: { pos_id: process.env.NAVE_POS_ID },
      transactions: [
        {
          amount: { currency: 'ARS', value },
          // Mandamos el pedido como un solo ítem para que el total siempre cierre
          // (envío y descuentos incluidos)
          products: [
            {
              name: description,
              quantity: 1,
              unit_price: { currency: 'ARS', value },
            },
          ],
        },
      ],
      additional_info: callbackUrl ? { callback_url: callbackUrl } : undefined,
      duration_time: durationSeconds,
    }),
  });
}

/** Consulta un pago a partir del payment_check_url que manda la notificación. */
async function getPaymentFromCheckUrl(checkUrl) {
  const url = new URL(checkUrl.startsWith('http') ? checkUrl : `https://${checkUrl}`);
  if (!ALLOWED_HOSTS.includes(url.hostname)) {
    throw new Error(`payment_check_url con host no permitido: ${url.hostname}`);
  }
  return naveFetch(url.toString());
}

/** Consulta una intención de pago por su id (plan B si no llega la notificación). */
async function getPaymentRequest(paymentRequestId) {
  return naveFetch(`${API_BASE}/payment_requests/${encodeURIComponent(paymentRequestId)}`);
}

module.exports = { createPaymentRequest, getPaymentFromCheckUrl, getPaymentRequest };

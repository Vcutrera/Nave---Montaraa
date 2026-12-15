// Cliente mínimo para la Admin GraphQL API de Shopify.
// Auth: app del Dev Dashboard + client credentials grant (token de 24 h).
// Doc: https://shopify.dev/docs/apps/build/dev-dashboard/get-api-access-tokens

const SHOP = process.env.SHOPIFY_SHOP; // ej: "montara" (sin .myshopify.com)
const API_VERSION = process.env.SHOPIFY_API_VERSION || '2026-10';

let cachedToken = null; // { value, expiresAt }

async function getToken() {
  if (cachedToken && Date.now() < cachedToken.expiresAt) return cachedToken.value;

  const res = await fetch(`https://${SHOP}.myshopify.com/admin/oauth/access_token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: process.env.SHOPIFY_CLIENT_ID,
      client_secret: process.env.SHOPIFY_CLIENT_SECRET,
    }),
  });
  if (!res.ok) throw new Error(`Shopify auth falló: ${res.status} ${await res.text()}`);

  const data = await res.json();
  const ttl = Number(data.expires_in || 86399) * 1000;
  cachedToken = { value: data.access_token, expiresAt: Date.now() + ttl - 5 * 60 * 1000 };
  return cachedToken.value;
}

async function gql(query, variables) {
  const token = await getToken();
  const res = await fetch(`https://${SHOP}.myshopify.com/admin/api/${API_VERSION}/graphql.json`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Shopify-Access-Token': token },
    body: JSON.stringify({ query, variables }),
  });
  const json = await res.json();
  if (!res.ok || json.errors) throw new Error(`Shopify GraphQL: ${JSON.stringify(json.errors || json)}`);
  return json.data;
}

const orderGid = (id) => `gid://shopify/Order/${id}`;

/** Datos de la orden que necesitamos (sin datos personales del cliente). */
async function getOrder(orderId) {
  const data = await gql(
    `query ($id: ID!) {
      order(id: $id) {
        id
        legacyResourceId
        name
        cancelledAt
        displayFinancialStatus
        paymentGatewayNames
        totalOutstandingSet { shopMoney { amount currencyCode } }
        naveCheckout: metafield(namespace: "nave", key: "checkout") { value }
      }
      shop { primaryDomain { url } }
    }`,
    { id: orderGid(orderId) }
  );
  if (!data.order) return null;
  // URL de la tienda (no es dato protegido) para volver después de pagar
  return { ...data.order, shopUrl: data.shop.primaryDomain.url };
}

/** Guarda la intención de pago en la orden para reutilizarla si el cliente vuelve a entrar al link. */
async function saveCheckoutOnOrder(orderGidValue, payload) {
  const data = await gql(
    `mutation ($metafields: [MetafieldsSetInput!]!) {
      metafieldsSet(metafields: $metafields) { userErrors { field message } }
    }`,
    {
      metafields: [
        { ownerId: orderGidValue, namespace: 'nave', key: 'checkout', type: 'json', value: JSON.stringify(payload) },
      ],
    }
  );
  const errs = data.metafieldsSet.userErrors;
  if (errs.length) throw new Error(`metafieldsSet: ${JSON.stringify(errs)}`);
}

async function markOrderAsPaid(orderGidValue) {
  const data = await gql(
    `mutation ($input: OrderMarkAsPaidInput!) {
      orderMarkAsPaid(input: $input) {
        order { name displayFinancialStatus }
        userErrors { field message }
      }
    }`,
    { input: { id: orderGidValue } }
  );
  const { order, userErrors } = data.orderMarkAsPaid;
  if (userErrors.length) throw new Error(`orderMarkAsPaid: ${JSON.stringify(userErrors)}`);
  return order;
}

module.exports = { getOrder, saveCheckoutOnOrder, markOrderAsPaid, orderGid };

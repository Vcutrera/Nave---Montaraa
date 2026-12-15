// GET /api/pagar?order=<ID de la orden de Shopify>
// Es el link que recibe el cliente. Crea (o reutiliza) la intención de pago en Nave
// y lo redirige al checkout de Nave.

const { getOrder, saveCheckoutOnOrder } = require('../lib/shopify');
const { createPaymentRequest } = require('../lib/nave');

const GATEWAY_NAME = (process.env.SHOPIFY_GATEWAY_NAME || 'Nave').toLowerCase();
const DURATION_SECONDS = Number(process.env.NAVE_DURATION_SECONDS || 3 * 24 * 3600); // 3 días

function page(res, status, title, msg) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.end(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title><body style="font-family:system-ui;max-width:480px;margin:60px auto;padding:0 20px;text-align:center">
<h2>${title}</h2><p>${msg}</p></body>`);
}

module.exports = async (req, res) => {
  const orderId = String(req.query.order || '');
  if (!/^\d{1,20}$/.test(orderId)) return page(res, 400, 'Link inválido', 'Revisá el link que te llegó por mail.');

  try {
    const order = await getOrder(orderId);
    if (!order) return page(res, 404, 'Pedido no encontrado', 'Escribinos y te ayudamos.');

    const usesNave = order.paymentGatewayNames.some((g) => g.toLowerCase().includes(GATEWAY_NAME));
    if (!usesNave) return page(res, 400, 'Este pedido no se paga con Nave', 'Escribinos si necesitás ayuda.');
    if (order.cancelledAt) return page(res, 410, 'Pedido cancelado', 'Este pedido fue cancelado.');

    // Ya está pago → lo mandamos a la página de estado del pedido
    if (['PAID', 'PARTIALLY_REFUNDED', 'REFUNDED'].includes(order.displayFinancialStatus)) {
      res.writeHead(302, { Location: order.shopUrl });
      return res.end();
    }

    const { amount, currencyCode } = order.totalOutstandingSet.shopMoney;
    if (currencyCode !== 'ARS') return page(res, 400, 'Moneda no soportada', 'Nave solo cobra en pesos.');
    if (Number(amount) <= 0) {
      res.writeHead(302, { Location: order.shopUrl });
      return res.end();
    }

    // Reutilizamos la intención si sigue vigente y es por el mismo monto
    // (así no quedan dos links de pago activos para el mismo pedido)
    let saved = null;
    try { saved = order.naveCheckout ? JSON.parse(order.naveCheckout.value) : null; } catch {}
    const stillValid = saved && saved.amount === Number(amount).toFixed(2) && Date.now() < saved.expiresAt - 10 * 60 * 1000;

    let checkoutUrl;
    if (stillValid) {
      checkoutUrl = saved.checkoutUrl;
    } else {
      const intent = await createPaymentRequest({
        externalId: order.legacyResourceId, // ID numérico de la orden, < 36 caracteres
        amount,
        description: `Pedido ${order.name}`,
        // al aprobarse, Nave manda al cliente a /api/volver, que confirma el pago (plan B)
        callbackUrl: `https://${req.headers.host}/api/volver?order=${order.legacyResourceId}`,
        durationSeconds: DURATION_SECONDS,
      });
      checkoutUrl = intent.checkout_url;
      await saveCheckoutOnOrder(order.id, {
        paymentRequestId: intent.id,
        checkoutUrl,
        amount: Number(amount).toFixed(2),
        expiresAt: Date.now() + DURATION_SECONDS * 1000,
      });
    }

    res.writeHead(302, { Location: checkoutUrl });
    res.end();
  } catch (err) {
    console.error('[pagar]', err);
    page(res, 500, 'No pudimos generar el pago', 'Probá de nuevo en unos minutos o escribinos.');
  }
};

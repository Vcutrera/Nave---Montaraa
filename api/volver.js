// GET /api/volver?order=<ID de la orden de Shopify>
// Plan B: cuando el cliente vuelve de Nave, consultamos nosotros el estado del pago.
// Si está aprobado, marcamos la orden como pagada aunque la notificación de Nave no haya llegado.
// También sirve para confirmar a mano un pedido: abrí esta URL con el ID del pedido.

const { getOrder, saveCheckoutOnOrder, markOrderAsPaid } = require('../lib/shopify');
const { getPaymentRequest } = require('../lib/nave');

const PAID = ['PAID', 'PARTIALLY_REFUNDED', 'REFUNDED'];
const FINAL_FAIL = ['EXPIRED', 'BLOCKED', 'DISABLED'];

function page(res, { title, msg, button, href, refresh }) {
  res.statusCode = 200;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.end(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
${refresh ? `<meta http-equiv="refresh" content="${refresh}">` : ''}
<title>${title}</title>
<body style="font-family:system-ui;max-width:480px;margin:60px auto;padding:0 20px;text-align:center;color:#1a1a1a">
<h2>${title}</h2><p style="color:#4a4a4a;line-height:1.5">${msg}</p>
${button ? `<a href="${href}" style="display:inline-block;margin-top:16px;padding:14px 28px;background:#1a1a1a;color:#fff;border-radius:8px;text-decoration:none;font-weight:bold">${button}</a>` : ''}
</body>`);
}

module.exports = async (req, res) => {
  const orderId = String(req.query.order || '');
  if (!/^\d{1,20}$/.test(orderId)) {
    return page(res, { title: 'Link inválido', msg: 'Revisá el link o escribinos.' });
  }

  try {
    const order = await getOrder(orderId);
    if (!order) return page(res, { title: 'Pedido no encontrado', msg: 'Escribinos y te ayudamos.' });

    const done = { title: '¡Pago recibido! 🎉', msg: `Tu pedido ${order.name} está confirmado. Te avisamos por mail cuando salga para tu casa.`, button: 'Volver a la tienda', href: order.shopUrl };

    if (PAID.includes(order.displayFinancialStatus)) return page(res, done);

    let saved = null;
    try { saved = order.naveCheckout ? JSON.parse(order.naveCheckout.value) : null; } catch {}
    if (!saved || !saved.paymentRequestId) {
      return page(res, { title: 'Todavía no hay un pago iniciado', msg: 'Usá el botón "Pagar ahora" del mail de tu pedido.', button: 'Pagar ahora', href: `/api/pagar?order=${orderId}` });
    }

    const intent = await getPaymentRequest(saved.paymentRequestId);
    const status = intent?.status?.name;
    console.log('[volver] orden', order.name, 'intención', saved.paymentRequestId, 'estado', status);

    // Chequeos de seguridad: que la intención sea de esta orden y por el mismo monto
    const sameOrder = String(intent.external_payment_id) === String(order.legacyResourceId);
    const intentAmount = Number(intent?.transactions?.[0]?.amount?.value);
    const sameAmount = Math.abs(intentAmount - Number(saved.amount)) < 0.01;

    if (status === 'SUCCESS_PROCESSED' && sameOrder && sameAmount) {
      if (!order.cancelledAt) {
        const updated = await markOrderAsPaid(order.id);
        console.log('[volver] orden marcada como pagada', updated.name);
      }
      return page(res, done);
    }

    if (status === 'SUCCESS_PROCESSED') {
      console.warn('[volver] intención aprobada pero no coincide', { sameOrder, sameAmount, intentAmount, saved: saved.amount });
      return page(res, { title: 'Tenemos que revisar tu pago', msg: 'Recibimos el pago pero necesitamos confirmarlo a mano. Escribinos y lo resolvemos enseguida.' });
    }

    if (FINAL_FAIL.includes(status)) {
      // El link venció o se bloqueó: lo marcamos como vencido para que "Pagar ahora" genere uno nuevo
      await saveCheckoutOnOrder(order.id, { ...saved, expiresAt: 0 });
      return page(res, { title: 'El link de pago venció', msg: 'Generá uno nuevo y completá el pago.', button: 'Pagar ahora', href: `/api/pagar?order=${orderId}` });
    }

    if (status === 'FAILURE_PROCESSED') {
      return page(res, { title: 'El pago no se aprobó', msg: 'Podés intentar de nuevo con otra tarjeta o desde MODO.', button: 'Intentar de nuevo', href: `/api/pagar?order=${orderId}` });
    }

    // PENDING / PROCESSED: el pago se está procesando, reintentamos en unos segundos
    return page(res, { title: 'Estamos confirmando tu pago…', msg: 'Esto tarda unos segundos. Esta página se actualiza sola.', refresh: 5 });
  } catch (err) {
    console.error('[volver]', err);
    page(res, { title: 'No pudimos confirmar el pago', msg: 'Si ya pagaste, no te preocupes: lo revisamos y te avisamos por mail.' });
  }
};

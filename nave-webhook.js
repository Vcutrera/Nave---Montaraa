// POST /api/nave-webhook
// Esta es la URL de notificación que cargás en el formulario de Nave.
// Nave avisa acá cada vez que un pago cambia de estado.
//
// Body que manda Nave: { payment_id, payment_check_url, external_payment_id }
// Regla: el aviso NO se toma como verdad. Consultamos el pago en Nave y usamos esa respuesta.

const { getPaymentFromCheckUrl } = require('../lib/nave');
const { getOrder, markOrderAsPaid } = require('../lib/shopify');

module.exports = async (req, res) => {
  if (req.method !== 'POST') {
    res.statusCode = 405;
    return res.end('Method not allowed');
  }

  const body = typeof req.body === 'string' ? safeJson(req.body) : req.body || {};
  const { payment_id, payment_check_url, external_payment_id } = body;
  console.log('[nave-webhook] aviso', { payment_id, external_payment_id });

  if (!payment_check_url || !external_payment_id) {
    res.statusCode = 400;
    return res.end('Faltan datos');
  }

  try {
    // 1. Consultamos el estado real en Nave
    const payment = await getPaymentFromCheckUrl(payment_check_url);
    const status = payment?.status?.name;

    // 2. Chequeamos que el pago sea de esta orden
    if (String(payment.external_payment_id) !== String(external_payment_id)) {
      console.warn('[nave-webhook] external_payment_id no coincide', payment.external_payment_id, external_payment_id);
      res.statusCode = 200; // no tiene sentido que Nave reintente
      return res.end('ignorado');
    }

    console.log('[nave-webhook] estado', status, 'orden', external_payment_id);

    // 3. Solo actuamos si está aprobado
    if (status === 'APPROVED') {
      const order = await getOrder(external_payment_id);
      if (!order) throw new Error(`Orden ${external_payment_id} no encontrada`);

      // Idempotente: si ya está paga, no hacemos nada
      if (order.displayFinancialStatus !== 'PAID' && !order.cancelledAt) {
        const updated = await markOrderAsPaid(order.id);
        console.log('[nave-webhook] orden marcada como pagada', updated.name);
      }
    }
    // REJECTED / CANCELLED / REFUNDED / etc.: por ahora solo queda en el log.

    res.statusCode = 200; // Nave necesita 200 para no reintentar
    res.end('ok');
  } catch (err) {
    console.error('[nave-webhook] error', err);
    // Devolvemos 500 para que Nave reintente (10 s, 70 s, 490 s, ...)
    res.statusCode = 500;
    res.end('error');
  }
};

function safeJson(s) {
  try { return JSON.parse(s); } catch { return {}; }
}

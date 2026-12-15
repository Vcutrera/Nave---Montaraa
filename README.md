# Nave ↔ Shopify

Cobrar con Nave (Galicia) en Shopify en forma automática.

## Cómo funciona

1. El cliente compra en Shopify y elige el método manual **"Pagar con Nave"**.
2. En el mail de confirmación le llega un botón **"Pagar ahora"** que apunta a `/api/pagar?order=ID`.
3. `/api/pagar` busca la orden en Shopify, crea la intención de pago en Nave y redirige al checkout de Nave (QR en computadora, MODO o app bancaria en el celular).
4. Cuando el pago cambia de estado, Nave avisa a `/api/nave-webhook`.
5. El webhook consulta el pago en Nave. Si está `APPROVED`, marca la orden como **pagada** en Shopify.

No hace falta base de datos. La intención de pago se guarda en un metafield de la orden (`nave.checkout`), así que si el cliente vuelve a abrir el link reusa el mismo pago y no genera uno duplicado.

---

## Puesta en marcha

### 1. Deploy en Vercel
1. Subí esta carpeta a un repo de GitHub e importalo en Vercel. No necesita build ni dependencias.
2. Anotá la URL que te da Vercel, por ejemplo `https://nave-montara.vercel.app`.

### 2. Formulario de credenciales de Nave
- **Modalidad:** Redirección (checkout_url).
- **URL de notificación sandbox:** `https://nave-montara.vercel.app/api/nave-webhook`
- **URL de notificación producción:** la misma.

La variable `NAVE_ENV` define contra qué ambiente se consulta.

### 3. App de Shopify (Dev Dashboard)
1. En Shopify Admin andá a Configuración → Apps → Desarrollar apps → **Crear app en el Dev Dashboard**.
2. Scopes: `read_orders` y `write_orders`.
3. Instalala en tu tienda. La app y la tienda tienen que estar en la misma organización.
4. Copiá el **Client ID** y el **Client secret**. El código pide el token solo (client credentials grant, dura 24 h).

### 4. Variables de entorno en Vercel
Copiá `.env.example` y completá cada valor en Vercel → Settings → Environment Variables.
El `NAVE_POS_ID` sale de Nave → Integraciones → Sistema de gestión → descargar el archivo de IDs de punto de venta.

Después de cargar las variables, hacé **Redeploy**.

### 5. Método de pago en Shopify
Andá a Configuración → Pagos → Métodos de pago manuales → **Crear método de pago personalizado**.
- **Nombre:** `Pagar con Nave (tarjeta, QR o MODO)`. Tiene que contener la palabra de `SHOPIFY_GATEWAY_NAME`, que por defecto es "Nave".
- **Instrucciones de pago:** "Te enviamos el link de pago por mail. Tocá *Pagar ahora* para completar tu compra."

### 6. Botón en el mail de confirmación
Andá a Configuración → Notificaciones → **Confirmación del pedido** → Editar código.
Pegá esto donde quieras el botón (por ejemplo, arriba del resumen del pedido) y cambiá la URL por la tuya:

```liquid
{% assign usa_nave = false %}
{% for t in transactions %}
  {% if t.gateway contains 'Nave' %}{% assign usa_nave = true %}{% endif %}
{% endfor %}
{% if usa_nave and financial_status == 'pending' %}
  <table style="margin:24px 0"><tr><td style="background:#6B2BD9;border-radius:6px">
    <a href="https://nave-montara.vercel.app/api/pagar?order={{ order.id }}"
       style="display:inline-block;padding:14px 28px;color:#fff;font-weight:bold;text-decoration:none">
      Pagar ahora
    </a>
  </td></tr></table>
  <p>Podés pagar con tarjeta, MODO o la app de tu banco.</p>
{% endif %}
```

Probalo haciendo un pedido real en sandbox, porque la vista previa de la notificación no siempre trae transacciones.

### 7. Probar en sandbox
1. Hacé un pedido en la tienda eligiendo "Pagar con Nave".
2. Abrí el link del mail y pagá con una tarjeta de prueba de la doc de Nave, por ejemplo Visa `4025 2200 0000 0139`, que sale aprobada.
3. En Vercel → Logs tienen que aparecer `[nave-webhook] estado APPROVED` y `orden marcada como pagada`.
4. La orden pasa a **Pagado** en Shopify.

### 8. Salir a producción
Cambiá `NAVE_ENV=production` y reemplazá las credenciales de Nave por las de producción. Después, Redeploy.

---

## Notas
- **Seguridad:** el webhook no confía en el aviso. Siempre consulta el pago en Nave con tu token, solo acepta `payment_check_url` de `api.ranty.io` o `api-sandbox.ranty.io` y verifica que el pago corresponda a esa orden.
- El link `/api/pagar` toma el monto de Shopify, no del link, así que nadie puede cambiarlo.
- Si Shopify responde *access denied*, revisá que la app tenga `read_orders` y `write_orders` y que esté reinstalada después de cambiar los scopes.
- Los estados rechazado, devuelto y contracargo quedan en los logs, pero no se tocan en Shopify.

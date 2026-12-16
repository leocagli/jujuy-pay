// Mercado Pago Checkout Pro (ARS): un link de pago por el monto exacto de cada orden.
// Docs: https://www.mercadopago.com.ar/developers/es/reference/online-payments/checkout-pro-preferences/create-preference/post
import { config, live } from '../config.js';
import type { Order } from '../store.js';
import { demoUrl, type PayResult } from './index.js';

const API = 'https://api.mercadopago.com';

async function call(path: string, init: RequestInit = {}): Promise<any> {
  const r = await fetch(`${API}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${config.mpToken}`, 'Content-Type': 'application/json', ...init.headers },
    signal: AbortSignal.timeout(10000),
  });
  const j: any = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Mercado Pago ${r.status}: ${j.message ?? 'sin detalle'}`);
  return j;
}

export async function create(o: Order): Promise<PayResult> {
  if (!live.mp()) return { url: demoUrl(o), live: false };
  const body: Record<string, unknown> = {
    items: [{ id: o.itemId, title: o.itemName, quantity: o.qty, currency_id: 'ARS', unit_price: o.totalArs / o.qty }],
    external_reference: o.id,
  };
  // Mercado Pago solo acepta URLs https públicas. En localhost no las mandamos: la orden se confirma
  // igual, porque el servidor busca el pago por external_reference (findPayment).
  if (config.publicUrl.startsWith('https://')) {
    body.notification_url = `${config.publicUrl}/webhooks/mercadopago`;
    body.back_urls = {
      success: `${config.publicUrl}/pay/mp/return?order=${o.id}`,
      failure: `${config.publicUrl}/pay/${o.id}`,
      pending: `${config.publicUrl}/pay/${o.id}`,
    };
    body.auto_return = 'approved';
  }
  const pref = await call('/checkout/preferences', { method: 'POST', body: JSON.stringify(body) });
  if (!pref.init_point) throw new Error('Mercado Pago no devolvió el link de pago');
  return { url: pref.init_point, live: true, providerRef: pref.id };
}

// Un pago vale para la orden solo si está aprobado, en pesos, por el total y con su referencia.
const covers = (p: any, o: Order) =>
  p.status === 'approved' &&
  p.external_reference === o.id &&
  p.currency_id === 'ARS' &&
  Number(p.transaction_amount) >= o.totalArs;

// Busca en Mercado Pago el pago de una orden. Devuelve el id del pago, o null si todavía no está.
export async function findPayment(o: Order): Promise<string | null> {
  if (!live.mp()) return null;
  const q = new URLSearchParams({ external_reference: o.id, sort: 'date_created', criteria: 'desc' });
  const j = await call(`/v1/payments/search?${q}`);
  const hit = (j.results ?? []).find((p: any) => covers(p, o));
  return hit ? String(hit.id) : null;
}

// Aviso de Mercado Pago: solo trae un id, así que leemos el pago desde la API y devolvemos a qué orden apunta.
export async function orderIdOf(paymentId: string): Promise<string | null> {
  if (!live.mp()) return null;
  const p = await call(`/v1/payments/${encodeURIComponent(paymentId)}`);
  return p.external_reference ? String(p.external_reference) : null;
}

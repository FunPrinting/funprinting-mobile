/** Order status words, timeline and what the customer may do (pure). */
import type { Tone } from '../../shared/theme';

type OrderLike = {
  status: string;
  paymentStatus?: string;
  paymentMethod?: string;
  deliveryOption?: { type?: 'pickup' | 'delivery' };
};

export const STATUS_LABEL: Record<string, string> = {
  pending_payment: 'Waiting for payment',
  pending_cod_approval: 'Waiting for the shop to accept',
  paid: 'Paid',
  processing: 'Accepted by the shop',
  printing: 'Printing',
  printed: 'Printed',
  ready_for_pickup: 'Ready for pickup',
  dispatched: 'On the way',
  delivered: 'Delivered',
  completed: 'Completed',
  cancelled: 'Cancelled',
  refunded: 'Refunded',
};

export function statusTone(status: string): Tone {
  if (status === 'cancelled' || status === 'refunded') return 'danger';
  if (status === 'pending_payment' || status === 'pending_cod_approval') return 'warning';
  if (status === 'ready_for_pickup' || status === 'delivered' || status === 'completed') return 'success';
  return 'info';
}

export type TimelineStep = { key: string; label: string; state: 'done' | 'current' | 'todo' };

/** Steps from placing the order to collecting it (or delivery). */
export function timeline(order: OrderLike): TimelineStep[] {
  const delivery = order.deliveryOption?.type === 'delivery';
  const first = order.paymentMethod === 'cod' ? { key: 'placed', label: 'Order placed (cash on pickup)' } : { key: 'paid', label: 'Paid' };
  const steps = [
    first,
    { key: 'processing', label: 'Accepted by the shop' },
    { key: 'printing', label: 'Printing' },
    delivery ? { key: 'dispatched', label: 'On the way' } : { key: 'ready_for_pickup', label: 'Ready for pickup' },
    delivery ? { key: 'delivered', label: 'Delivered' } : { key: 'completed', label: 'Collected' },
  ];
  const rank: Record<string, number> = {
    pending_payment: -1,
    pending_cod_approval: order.paymentMethod === 'cod' ? 0 : -1,
    paid: 0,
    processing: 1,
    printing: 2,
    printed: 2.5,
    ready_for_pickup: 3,
    dispatched: 3,
    delivered: 4,
    completed: 4,
  };
  const at = rank[order.status];
  if (at === undefined) return steps.map((s) => ({ ...s, state: 'todo' as const }));
  return steps.map((s, i) => ({ ...s, state: i <= at ? (order.status === 'completed' || order.status === 'delivered' || i < at ? 'done' : 'current') : 'todo' }));
}

/** Pickup confirmation is only for paid pickup orders the shop has printed (server: collect-qr). */
export function canConfirmPickup(order: OrderLike): boolean {
  return order.deliveryOption?.type === 'pickup' && order.paymentStatus === 'completed' && (order.status === 'printed' || order.status === 'ready_for_pickup');
}

export function needsPayment(order: OrderLike): boolean {
  return order.status === 'pending_payment' && order.paymentMethod !== 'cod' && order.paymentStatus !== 'completed';
}

export function orderTitle(o: { orderId: string; originalFileName?: string; originalFileNames?: string[] }): string {
  const names = o.originalFileNames?.length ? o.originalFileNames : o.originalFileName ? [o.originalFileName] : [];
  if (!names.length) return `Order #${o.orderId}`;
  return names.length > 1 ? `${names[0]} +${names.length - 1} more` : names[0];
}

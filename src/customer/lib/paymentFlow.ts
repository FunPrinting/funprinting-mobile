/** Screens where the app must not restart or install an update: checkout (order being placed) and payment. */
export function isPaymentFlow(pathname: string | null | undefined): boolean {
  const p = (pathname || '').toLowerCase();
  return p === '/order/checkout' || p.startsWith('/order/checkout/') || p.startsWith('/payment/') || p === '/payment';
}

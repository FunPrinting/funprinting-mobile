/**
 * Typed calls to the website's APIs (shapes from FunPrinting-Web, integrate/phase-2).
 * Each returns { ok, status, data } or throws on network errors (see session.ts api()).
 */
import type { CatalogProduct, PublicShop } from './catalog';
import type { CheckoutBody } from './checkout';
import { geocodePath, parseGeocode, parseReverseGeocode, reverseGeocodePath, type GeoResult, type LatLng } from './geo';
import type { PhotoSheetRequest, PhotoSheetResponse } from './photoContract';
import { api, publicGet } from './session';

// --- Shops ----------------------------------------------------------------

export type ShopResponse = { success: boolean; error?: string; shop: PublicShop; products: CatalogProduct[] };

export const getShop = (code: string) => publicGet<ShopResponse>(`/api/shops/${encodeURIComponent(code)}`);

export type NearbyShop = {
  partnerId: string;
  shopId: string;
  code: string;
  name: string;
  businessName?: string;
  address?: PublicShop['address'];
  location?: PublicShop['location'];
  phone?: string | null;
  openHours?: string | null;
  distance?: number;
  pricingSummary?: { bwPage: number | null; colorPage: number | null; binding: number | null };
};

export type DeliveryPoint = { _id?: string; name: string; partnerId: string; businessName?: string; contactNumber?: string; distance?: number };

export type NearbyResponse = { success: boolean; error?: string; hasLocation?: boolean; shops: NearbyShop[]; deliveryPoints: DeliveryPoint[] };

export function getNearby(coords?: { lat: number; lng: number }) {
  const q = coords ? `?lat=${coords.lat}&lng=${coords.lng}&limit=30` : '?limit=30';
  return publicGet<NearbyResponse>(`/api/partners/nearby${q}`);
}

// --- Address search (geocoding through the website) ------------------------

/** GET /api/geo/geocode?q= (signed in; checkout only). Throws on network or server errors. */
export async function searchAddress(q: string): Promise<GeoResult[]> {
  const path = geocodePath(q);
  if (!path) return [];
  return parseGeocode(await api(path, { timeoutMs: 15_000 }));
}

/** GET /api/geo/reverse-geocode?lat&lng → the address at a map pin, or null. */
export async function addressAt(at: LatLng): Promise<GeoResult | null> {
  return parseReverseGeocode(await api(reverseGeocodePath(at), { timeoutMs: 15_000 }));
}

// --- Delivery, slots, COD -------------------------------------------------

export type SpeedTier = { id: 'standard' | 'express' | 'sameday'; label: string; description: string; deliveryCharge: number; estimatedDays: number; courierName: string };
export type DeliveryOptions = {
  success: boolean;
  error?: string;
  courier: SpeedTier[];
  shop: { fee: number; etaMinutes: number; radiusKm: number; distanceKm: number } | null;
  shopUnavailable?: 'not_offered' | 'need_location' | 'too_far';
  offersDelivery: boolean;
};

export function getDeliveryOptions(q: { partnerId: string; pinCode: string; weightKg: number; lat?: number; lng?: number }) {
  const p = new URLSearchParams({ partnerId: q.partnerId, pinCode: q.pinCode, weight: String(q.weightKg) });
  if (q.lat !== undefined && q.lng !== undefined) {
    p.set('lat', String(q.lat));
    p.set('lng', String(q.lng));
  }
  return publicGet<DeliveryOptions>(`/api/delivery/options?${p.toString()}`);
}

export type SlotAvailability = { id: string; label: string; startTime: string; endTime: string; target: 'store' | 'pickup_point'; maxOrders: number | null; bookedCount: number; remaining: number | null; isFull: boolean };
export type DayAvailability = { date: string; weekdayShort: string; dayNumber: string; monthShort: string; isToday: boolean; isTomorrow: boolean; slots: SlotAvailability[] };
export type SlotsResponse = { success: boolean; error?: string; target: 'store' | 'pickup_point'; days: DayAvailability[] };

export function getSlots(partnerId: string, pickupPoint?: string) {
  const p = new URLSearchParams({ target: pickupPoint ? 'pickup_point' : 'store' });
  if (pickupPoint) p.set('pickupPoint', pickupPoint);
  return publicGet<SlotsResponse>(`/api/partners/${encodeURIComponent(partnerId)}/slots?${p.toString()}`);
}

export type CodEligibility = { success: boolean; eligible: boolean; reason?: string; cashFee: number; maxOrderAmount: number; error?: string };

/** Signed in, so the server can check this customer's COD history. */
export function getCodEligibility(q: { partnerId: string; pickupPoint?: string; subtotal?: number }) {
  const p = new URLSearchParams({ partnerId: q.partnerId, deliveryType: 'pickup', subtotal: String(q.subtotal ?? 0) });
  if (q.pickupPoint) p.set('pickupPoint', q.pickupPoint);
  return api<CodEligibility>(`/api/cod/eligibility?${p.toString()}`);
}

// --- Photo sheets, checkout, payments --------------------------------------

export const makePhotoSheet = (body: PhotoSheetRequest) => api<PhotoSheetResponse & { error?: string }>('/api/photo-sheet', { method: 'POST', body, timeoutMs: 90_000 });

/** POST /api/checkout → CheckoutResult (amounts in paise). COD: paymentUrl is /orders/<orderId>. */
export type CheckoutResult = {
  success: boolean;
  error?: string;
  referenceId: string;
  paymentUrl: string;
  redirectUrl?: string;
  isCod?: boolean;
  orderId?: string;
  amounts: { subtotal: number; fee: number; total: number };
  expiresAt: string;
};

export const checkout = (body: CheckoutBody) => api<CheckoutResult>('/api/checkout', { method: 'POST', body, timeoutMs: 45_000 });

/** POST /api/orders/{id}/pay: reuse or create the payment link for an unpaid order. */
export const payOrder = (orderId: string) => api<CheckoutResult>(`/api/orders/${encodeURIComponent(orderId)}/pay`, { method: 'POST', body: {} });

export type PaymentStatus = 'created' | 'paid' | 'expired' | 'cancelled' | 'refunded' | 'partially_refunded';
export type PaymentInfo = {
  referenceId: string;
  status: PaymentStatus;
  orderId?: string;
  amounts: { subtotal: number; fee: number; total: number };
  paidAt?: string;
  expiresAt?: string;
  paymentUrl?: string;
  fulfilled?: boolean;
};

export const getPayment = (ref: string) => api<{ success: boolean; error?: string; payment: PaymentInfo }>(`/api/payments/${encodeURIComponent(ref)}`);

// --- Orders -----------------------------------------------------------------

export type OrderStatus = 'pending_payment' | 'pending_cod_approval' | 'paid' | 'processing' | 'printing' | 'printed' | 'ready_for_pickup' | 'dispatched' | 'delivered' | 'completed' | 'cancelled' | 'refunded';

export type Order = {
  _id: string;
  orderId: string;
  status: OrderStatus;
  paymentStatus?: 'pending' | 'cod_pending' | 'completed' | 'failed' | 'refunded';
  paymentMethod?: 'online' | 'cod';
  paymentRef?: string;
  amount?: number;
  pricing?: { subtotal?: number; fee?: number; total?: number; delivery?: number };
  createdAt?: string;
  updatedAt?: string;
  originalFileName?: string;
  originalFileNames?: string[];
  printingOptions?: { pageCount?: number; copies?: number; fileOptions?: { product?: string; pageSize?: string; color?: string; sided?: string; copies?: number; perSheet?: number }[] };
  deliveryOption?: {
    type: 'pickup' | 'delivery';
    partnerDeliveryPoint?: string;
    scheduledSlot?: { date: string; label?: string; startTime?: string; endTime?: string; target?: 'store' | 'pickup_point' };
    address?: string;
    city?: string;
    pinCode?: string;
    method?: 'courier' | 'shop';
  };
  partnerInfo?: { businessName?: string; phoneNumbers?: string[]; address?: { street?: string; city?: string; state?: string; zipCode?: string } } | null;
  shopId?: string;
  shopCode?: string;
};

export const getOrders = () => api<{ success: boolean; error?: string; orders: Order[] }>('/api/orders');
export const getOrder = (id: string) => api<{ success: boolean; error?: string; order: Order }>(`/api/orders/${encodeURIComponent(id)}`);
/** Confirms pickup of a paid order (the server refuses unsettled cash orders with 409). */
export const confirmPickup = (id: string) => api<{ success: boolean; error?: string; code?: string; alreadyCollected?: boolean }>(`/api/orders/${encodeURIComponent(id)}/collect-qr`, { method: 'POST', body: {} });

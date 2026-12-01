import { orderApi, ticketApi } from './client';

function unwrap(list) {
  return Array.isArray(list) ? list : (list?.content ?? list?.data ?? []);
}

// Unified order list (Buy / Sell / Pickup / Enquiry / Repair tabs)
export async function listMyOrders({ orderType, status } = {}) {
  return unwrap(await orderApi.get('/customer-orders', { query: { orderType, status } }));
}
export async function getMyOrder(id) {
  return await orderApi.get(`/customer-orders/${id}`);
}
// Checkout the cart into a BUY order (shows in My Orders → Buy tab).
export async function createBuyOrder({ items, totalAmount }) {
  return await orderApi.post('/customer-orders/buy', { body: { items, totalAmount } });
}

// Customer-side ticket read. Used by the My Orders → Service tab → View Details
// flow when the row is shop-created (payload.ticketId set). Backend masks the
// device security value before returning. skipAuthExpiry mirrors getRepairBooking
// so a 403 here doesn't bounce the customer to Login.
export async function getServiceTicket(id) {
  return await ticketApi.get(`/tickets/customer/${id}`, { skipAuthExpiry: true });
}

// Repair return delivery for the customer's own ticket: status, schedule, the
// assigned employee (after they accept) and the delivery OTP while the device is
// on its way (only ever shown here, never in a notification).
export async function getRepairDeliveryForCustomer(ticketId) {
  return await ticketApi.get(`/tickets/customer/${ticketId}/repair-delivery`, { skipAuthExpiry: true });
}

// Repair bookings
export async function createRepairBooking(payload) {
  return await orderApi.post('/repair-bookings', { body: payload });
}
export async function listRepairBookings(status) {
  return unwrap(await orderApi.get('/repair-bookings', { query: status ? { status } : undefined }));
}
export async function getRepairBooking(id) {
  return await orderApi.get(`/repair-bookings/${id}`);
}
// Device Photos on View Details: only the keys sent change; '' clears a slot.
export async function updateRepairBookingMedia(id, media) {
  return await orderApi.patch(`/repair-bookings/${id}/media`, { body: media });
}
export async function updateRepairBookingStatus(id, status) {
  return await orderApi.patch(`/repair-bookings/${id}/status`, { query: { status } });
}
export async function rescheduleRepairBooking(id, payload) {
  return await orderApi.post(`/repair-bookings/${id}/reschedule`, { body: payload });
}

// Shop/owner side: list the shop's customer repair bookings and post a
// service-timeline status the customer's History screen renders.
export async function listShopRepairBookings() {
  return unwrap(await orderApi.get('/repair-bookings/shop'));
}
export async function getShopRepairBooking(id) {
  return await orderApi.get(`/repair-bookings/shop/${id}`);
}
export async function postShopBookingStatus(id, payload) {
  return await orderApi.post(`/repair-bookings/${id}/shop-status`, { body: payload });
}
export async function confirmShopRepairBooking(id) {
  return await orderApi.post(`/repair-bookings/${id}/confirm-order`);
}
export async function assignPickupPerson(id, { pickupPersonId, pickupPersonName, pickupPersonPhone } = {}) {
  return await orderApi.post(`/repair-bookings/${id}/assign-pickup`, {
    body: { pickupPersonId, pickupPersonName, pickupPersonPhone },
  });
}
// Shop staff confirms a Reached-Shop pickup booking — physical hand-off.
// Hits ticket-service (where the pickup state machine lives) and returns
// { id, status, ticketId, receivedByName, ... }. Idempotent: re-tapping
// after the device was already received is a no-op success.
export async function markPickupReceivedAtShop(id, { receivedByName } = {}) {
  return await ticketApi.post(`/shop/pickup-bookings/${id}/receive-at-shop`, {
    body: { receivedByName },
  });
}
export async function cancelRepairBooking(id) {
  return await orderApi.post(`/repair-bookings/${id}/cancel`);
}
export async function approveRepairBooking(id) {
  return await orderApi.post(`/repair-bookings/${id}/customer-approval`);
}

// Sell orders
export async function createSellOrder(payload) {
  return await orderApi.post('/sell-orders', { body: payload });
}
// Unsubmitted (draft) sell records are never orders: drop them from every list.
export const isDraftSellStatus = (o) => /DRAFT/.test(String(o?.status || o?.payload?.status || '').toUpperCase());
export async function listSellOrders() {
  const list = unwrap(await orderApi.get('/sell-orders'));
  return Array.isArray(list) ? list.filter((o) => !isDraftSellStatus(o)) : list;
}
export async function getSellOrder(id) {
  return await orderApi.get(`/sell-orders/${id}`);
}
export async function getSellOrderQuotations(id) {
  return unwrap(await orderApi.get(`/sell-orders/${id}/quotations`));
}
export async function chooseSellQuotation(id, quotationId) {
  return await orderApi.post(`/sell-orders/${id}/choose-quotation`, { body: { quotationId } });
}
/** Decline one shop's quote (others stay open). */
export async function rejectSellQuotation(id, quotationId, note) {
  return await orderApi.post(`/sell-orders/${id}/quotations/${quotationId}/reject`, { body: { note: note || null } });
}
/** Ask the shop to revise its quote; its next quote replaces this one. */
export async function requestSellQuoteRevision(id, quotationId, note) {
  return await orderApi.post(`/sell-orders/${id}/quotations/${quotationId}/request-revision`, { body: { note } });
}
// Partner purchase workflow: pickup / inspection / revision / payout view, and
// the customer confirming the shop's payout (PAYMENT_PENDING → PAID).
export async function getSellPurchase(id) {
  return await orderApi.get(`/sell-orders/${id}/purchase`);
}
export async function confirmSellPayout(id) {
  return await orderApi.post(`/sell-orders/${id}/payout/confirm`);
}
// The shop's revised (final) price after inspection: the customer approves it
// (→ PRICE_CONFIRMED) or rejects it with a note (→ REVISION_REJECTED).
export async function approveSellRevision(id) {
  return await orderApi.post(`/sell-orders/${id}/revision/approve`);
}
export async function rejectSellRevision(id, note) {
  return await orderApi.post(`/sell-orders/${id}/revision/reject`, { body: { note: note || null } });
}
// Ask the shop to reconsider the final price (counter amount + note). Servers
// that offer it list NEGOTIATE_REVISION in the purchase view's allowedActions.
export async function negotiateSellRevision(id, { amount, note }) {
  return await orderApi.post(`/sell-orders/${id}/revision/negotiate`, { body: { amount: amount || null, note: note || null } });
}
export async function updateSellOrder(id, payload) {
  return await orderApi.put(`/sell-orders/${id}`, { body: payload });
}
/** Bookable slots for a day from the server (shop hours, closed days, capacity, past times). */
export async function getSellScheduleSlots(id, date) {
  return await orderApi.get(`/sell-orders/${id}/schedule/slots`, { query: { date } });
}
export async function scheduleSellOrder(id, { pickupDate, slotStart, slotEnd, fulfilment, addressId }) {
  return await orderApi.post(`/sell-orders/${id}/schedule`, { body: { pickupDate, slotStart, slotEnd, fulfilment, addressId } });
}
export async function cancelSellOrder(id) {
  return await orderApi.post(`/sell-orders/${id}/cancel`);
}

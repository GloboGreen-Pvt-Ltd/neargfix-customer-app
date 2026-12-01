// Quotations shown inline on Sell Device Details (expand / collapse on the same
// page). Reuses the Quotations Received data + rules (useSellOrder, quoteState,
// bestQuoteId) — real backend quotes only. Tap a card → Quote Details (accept /
// call / chat / price revision stay there); accepted quote → Track Sell Order.
import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Image, Linking, Pressable, Text, TextInput, View } from 'react-native';
import { Check, ChevronDown, ChevronRight, ChevronUp, Clock, Crown, MapPin, MessageCircle, PencilLine, Phone, Store, Truck, X } from 'lucide-react-native';
import { rf } from '../../../utils/responsive';
import { useSellOrder, money, quoteState, bestQuoteId, ago, fmtDateTime, quoteFulfilment, FULFILMENT_LABEL, orderLocked } from './useSellOrder';
import { chooseSellQuotation, rejectSellQuotation, requestSellQuoteRevision } from '../../../api/orders';
import { confirm, notify } from '../../../components/confirm';
import { markQuotesSeen } from '../../../utils/sellQuoteSeen';

const TEAL = '#035C6C';
const ORANGE = '#F09406';
const GREEN = '#15803D';
const INK = '#111111';
const MUTED = '#606E87';
const LINE = '#E5E7EB';

const STATUS = {
  open: { t: 'Pending', fg: '#B45309', bg: '#FEF3C7' },
  accepted: { t: 'Accepted', fg: GREEN, bg: '#DCFCE7' },
  rejected: { t: 'Declined', fg: '#B91C1C', bg: '#FEE2E2' },
  closed: { t: 'Expired', fg: MUTED, bg: '#F3F4F6' },
};

// Real distance only — a missing or 0.0 distance is never shown as "0.0 km".
const distanceText = (shop) => {
  const d = Number(shop?.distanceKm);
  return Number.isFinite(d) && d > 0 ? `${d.toFixed(1)} km` : null;
};

export default function SellQuotesInline({ sellOrderId, navigation, initiallyOpen = false, onTrack }) {
  const { order, quotes, shops, reload } = useSellOrder(sellOrderId, { poll: true });
  // Quotes show directly on Sell Device Details (no dropdown, no separate Quote Details page for
  // the normal actions). Extra info (remarks, shop address) expands per card.
  const open = true;
  const [tab, setTab] = useState('all');
  const [more, setMore] = useState(null); // quote id whose extra info is expanded
  const [revFor, setRevFor] = useState(null); // quote id with the revision note open
  const [revNote, setRevNote] = useState('');
  const [busy, setBusy] = useState(null); // quote id being acted on
  const lock = useRef(false);
  useEffect(() => { if (order?.id === sellOrderId) markQuotesSeen(sellOrderId, quotes.length); }, [order, quotes.length, sellOrderId]);

  // Accept / Reject / Request Revision — the same server endpoints as Quote Details, by this quote's id.
  const act = async (kind, q) => {
    if (lock.current || orderLocked(order)) return;
    if (kind === 'accept') {
      const ok = await confirm({ title: 'Accept this quote?', message: `Sell to ${q.shopName || 'this shop'} for ${money(q.quotationPrice)}? All other quotes will be declined.`, confirmText: 'Accept' });
      if (!ok) return;
    } else if (kind === 'reject') {
      const ok = await confirm({ title: 'Reject this quote?', message: 'The shop is told you declined. Other quotes stay open.', confirmText: 'Reject', destructive: true });
      if (!ok) return;
    } else if (!revNote.trim()) {
      notify('Add a note', 'Tell the shop what price or change you want.', { type: 'info' });
      return;
    }
    lock.current = true;
    setBusy(q.id);
    try {
      if (kind === 'accept') await chooseSellQuotation(sellOrderId, q.id);
      else if (kind === 'reject') await rejectSellQuotation(sellOrderId, q.id);
      else await requestSellQuoteRevision(sellOrderId, q.id, revNote.trim());
      notify(kind === 'accept' ? 'Quote accepted' : kind === 'reject' ? 'Quote rejected' : 'Revision requested', '', { type: 'success' });
      setRevFor(null);
      setRevNote('');
      // Accepted → pick the pickup / visit date & time next (same order page afterwards).
      if (kind === 'accept') navigation.navigate('SellSchedulePickup', { sellOrderId });
    } catch (e) {
      notify('Could not update the quote', e?.message || 'Please try again.', { type: 'error' });
    } finally {
      lock.current = false;
      setBusy(null);
      reload?.();
    }
  };
  if (!quotes?.length) return null;

  const best = bestQuoteId(order, quotes);
  const sorted = [...quotes].sort((a, b) => Number(b.quotationPrice || 0) - Number(a.quotationPrice || 0));
  const active = sorted.filter((q) => ['open', 'accepted'].includes(quoteState(order, q)));
  const showTabs = sorted.length > 1 && active.length !== sorted.length; // filters only when they differ
  const shown = showTabs && tab === 'active' ? active : sorted;

  return (
    <View style={{ marginTop: 8 }}>
      {open ? (
        <View style={{ marginTop: 6 }}>
          {showTabs ? (
            <View style={{ flexDirection: 'row', marginBottom: 8 }}>
              {[['all', `All Quotes (${sorted.length})`], ['active', `Active Only (${active.length})`]].map(([k, label], i) => {
                const on = tab === k;
                return (
                  <Pressable key={k} onPress={() => setTab(k)} accessibilityRole="tab" accessibilityState={{ selected: on }}
                    style={{ flex: 1, height: 30, marginLeft: i ? 6 : 0, borderRadius: 9, alignItems: 'center', justifyContent: 'center', backgroundColor: on ? TEAL : '#FFFFFF', borderWidth: 1, borderColor: on ? TEAL : LINE }}>
                    <Text style={{ fontSize: rf(11.5), fontWeight: '800', color: on ? '#FFFFFF' : INK }}>{label}</Text>
                  </Pressable>
                );
              })}
            </View>
          ) : null}

          {shown.map((q) => {
            const shop = shops?.[q.shopId];
            const st = quoteState(order, q);
            const s = STATUS[st] || STATUS.open;
            const isBest = q.id === best;
            const accepted = st === 'accepted';
            const place = [distanceText(shop), shop?.city || q.shopCity].filter(Boolean).join(' · ');
            const quoted = Number(q.quotationPrice || 0);
            const finalPrice = accepted ? Number(order?.finalPrice || q.revisedPrice || q.finalPrice || 0) : Number(q.revisedPrice || 0);
            return (
              <View key={q.id} style={{ borderRadius: 12, borderWidth: isBest || accepted ? 1.5 : 1, borderColor: isBest || accepted ? '#9ED3DB' : LINE, backgroundColor: '#FFFFFF', marginBottom: 6, overflow: 'hidden', opacity: ['rejected', 'closed'].includes(st) ? 0.65 : 1 }}>
                <Pressable onPress={() => setMore(more === q.id ? null : q.id)} accessibilityRole="button" accessibilityState={{ expanded: more === q.id }} style={{ paddingHorizontal: 8, paddingTop: 7, paddingBottom: 6 }}>
                  {isBest ? (
                    <View style={{ position: 'absolute', top: 0, right: 0, flexDirection: 'row', alignItems: 'center', backgroundColor: ORANGE, borderBottomLeftRadius: 10, borderTopRightRadius: 10, paddingHorizontal: 8, paddingVertical: 3 }}>
                      <Crown size={10} color={INK} strokeWidth={2.4} />
                      <Text style={{ marginLeft: 3, fontSize: rf(9.5), fontWeight: '800', color: INK }}>Best Offer</Text>
                    </View>
                  ) : null}
                  <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: isBest ? 12 : 0 }}>
                    {shop?.frontImageUrl ? (
                      <Image source={{ uri: shop.frontImageUrl }} style={{ width: 46, height: 46, borderRadius: 10, backgroundColor: '#F3F4F6' }} resizeMode="cover" />
                    ) : (
                      <View style={{ width: 46, height: 46, borderRadius: 10, backgroundColor: '#E5F3F5', alignItems: 'center', justifyContent: 'center' }}><Store size={18} color={TEAL} /></View>
                    )}
                    <View style={{ flex: 1.3, minWidth: 0, marginLeft: 8 }}>
                      <Text numberOfLines={1} style={{ fontSize: rf(13), fontWeight: '800', color: INK }}>{q.shopName || shop?.name || 'Shop'}</Text>
                      {place ? (
                        <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 1 }}>
                          <MapPin size={11} color={MUTED} />
                          <Text numberOfLines={1} style={{ marginLeft: 3, fontSize: rf(11), color: MUTED }}>{place}</Text>
                        </View>
                      ) : null}
                      <View style={{ alignSelf: 'flex-start', marginTop: 3, paddingHorizontal: 7, paddingVertical: 1, borderRadius: 999, backgroundColor: s.bg }}>
                        <Text style={{ fontSize: rf(10.5), fontWeight: '800', color: s.fg }}>{s.t}</Text>
                      </View>
                    </View>
                    <View style={{ flex: 1, paddingHorizontal: 6, borderLeftWidth: 1, borderLeftColor: LINE }}>
                      <Text numberOfLines={1} style={{ fontSize: rf(10), color: TEAL }}>Quoted Price</Text>
                      <Text numberOfLines={1} style={{ fontSize: rf(14), fontWeight: '800', color: INK }}>{money(quoted)}</Text>
                    </View>
                    {finalPrice > 0 ? (
                      <View style={{ flex: 1.15, paddingLeft: 6, borderLeftWidth: 1, borderLeftColor: LINE }}>
                        <Text numberOfLines={1} adjustsFontSizeToFit style={{ fontSize: rf(10), fontWeight: '700', color: GREEN }}>{accepted ? 'Final Accepted Price' : 'Revised Price'}</Text>
                        <Text numberOfLines={1} style={{ fontSize: rf(14), fontWeight: '800', color: GREEN }}>{money(finalPrice)}</Text>
                      </View>
                    ) : null}
                  </View>

                  <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 6 }}>
                    {quoteFulfilment(q) === 'SHOP_VISIT' ? <Store size={12} color={TEAL} /> : <Truck size={12} color={TEAL} />}
                    <Text style={{ marginLeft: 5, fontSize: rf(11.5), fontWeight: '800', color: TEAL }}>{FULFILMENT_LABEL[quoteFulfilment(q)] || 'Fulfilment not set'}</Text>
                    <View style={{ flex: 1 }} />
                    <Text style={{ fontSize: rf(11), fontWeight: '700', color: TEAL }}>{more === q.id ? 'Less' : 'More'}</Text>
                    {more === q.id ? <ChevronUp size={14} color={TEAL} /> : <ChevronDown size={14} color={TEAL} />}
                  </View>
                  {more === q.id ? (
                    <View style={{ marginTop: 6, padding: 8, borderRadius: 9, backgroundColor: '#F7F9FA' }}>
                      {shop?.address || shop?.addressLine ? <Text style={{ fontSize: rf(11.5), color: INK }}>{`Shop: ${shop.address || shop.addressLine}`}</Text> : null}
                      {q.note ? <Text style={{ fontSize: rf(11.5), color: INK, marginTop: 3 }}>{`Remarks: ${q.note}`}</Text> : null}
                      {!q.note && !(shop?.address || shop?.addressLine) ? <Text style={{ fontSize: rf(11.5), color: MUTED }}>No remarks from the shop.</Text> : null}
                    </View>
                  ) : null}

                  <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 7, paddingTop: 7, borderTopWidth: 1, borderTopColor: '#F1F2F4' }}>
                    <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center' }}>
                      {q.createdAt ? (
                        <>
                          <Clock size={11} color={MUTED} />
                          <Text numberOfLines={1} style={{ marginLeft: 4, fontSize: rf(10.5), color: MUTED }}>{`${fmtDateTime(q.createdAt) || ''} · ${ago(q.createdAt)}`}</Text>
                        </>
                      ) : null}
                    </View>
                    {(() => {
                      const phone = shop?.mobile || q.shopPhone;
                      const btn = (on) => ({ paddingHorizontal: 10, height: 28, borderRadius: 9, borderWidth: 1.2, borderColor: '#C9CED6', backgroundColor: '#FFFFFF', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', opacity: on ? 1 : 0.5 });
                      return (
                        <View style={{ flexDirection: 'row' }}>
                          <Pressable onPress={() => phone && Linking.openURL(`tel:${phone}`)} disabled={!phone} accessibilityRole="button" style={btn(!!phone)}>
                            <Phone size={12} color={TEAL} />
                            <Text style={{ marginLeft: 5, fontSize: rf(11), fontWeight: '800', color: INK }}>Call Shop</Text>
                          </Pressable>
                          <Pressable onPress={() => q.shopId && navigation.navigate('ShopChat', { shopId: q.shopId })} disabled={!q.shopId} accessibilityRole="button" style={[btn(!!q.shopId), { marginLeft: 6 }]}>
                            <MessageCircle size={12} color={TEAL} />
                            <Text style={{ marginLeft: 5, fontSize: rf(11), fontWeight: '800', color: INK }}>Chat</Text>
                          </Pressable>
                        </View>
                      );
                    })()}
                  </View>
                </Pressable>
                {st === 'open' && !orderLocked(order) ? (
                  <View style={{ paddingHorizontal: 8, paddingBottom: 8 }}>
                    {revFor === q.id ? (
                      <View style={{ borderRadius: 10, borderWidth: 1.2, borderColor: TEAL, padding: 8, marginBottom: 6 }}>
                        <TextInput value={revNote} onChangeText={setRevNote} placeholder="e.g. Can you offer ₹12,000?" maxLength={300} multiline
                          style={{ minHeight: 44, fontSize: rf(12.5), color: INK, textAlignVertical: 'top' }} accessibilityLabel="Revision note" />
                        <Pressable onPress={() => act('revision', q)} disabled={busy === q.id} accessibilityRole="button"
                          style={{ marginTop: 6, height: 34, borderRadius: 9, backgroundColor: TEAL, alignItems: 'center', justifyContent: 'center' }}>
                          <Text style={{ fontSize: rf(12.5), fontWeight: '800', color: '#FFFFFF' }}>Send Revision Request</Text>
                        </Pressable>
                      </View>
                    ) : null}
                    <View style={{ flexDirection: 'row' }}>
                      <Pressable onPress={() => act('accept', q)} disabled={busy === q.id} accessibilityRole="button"
                        style={{ flex: 1.2, height: 34, borderRadius: 9, backgroundColor: TEAL, flexDirection: 'row', alignItems: 'center', justifyContent: 'center' }}>
                        {busy === q.id ? <ActivityIndicator color="#FFFFFF" size="small" /> : <Check size={14} color="#FFFFFF" strokeWidth={2.6} />}
                        <Text style={{ marginLeft: 5, fontSize: rf(12), fontWeight: '800', color: '#FFFFFF' }}>Accept</Text>
                      </Pressable>
                      <Pressable onPress={() => { setRevFor(revFor === q.id ? null : q.id); setRevNote(''); }} disabled={busy === q.id || String(q.status).toUpperCase() === 'REVISION_REQUESTED'} accessibilityRole="button"
                        style={{ flex: 1.3, marginLeft: 6, height: 34, borderRadius: 9, borderWidth: 1.2, borderColor: TEAL, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', opacity: String(q.status).toUpperCase() === 'REVISION_REQUESTED' ? 0.5 : 1 }}>
                        <PencilLine size={13} color={TEAL} />
                        <Text style={{ marginLeft: 5, fontSize: rf(11.5), fontWeight: '800', color: TEAL }}>{String(q.status).toUpperCase() === 'REVISION_REQUESTED' ? 'Revision Sent' : 'Revision'}</Text>
                      </Pressable>
                      <Pressable onPress={() => act('reject', q)} disabled={busy === q.id} accessibilityRole="button"
                        style={{ flex: 1, marginLeft: 6, height: 34, borderRadius: 9, borderWidth: 1.2, borderColor: '#F5A9A6', backgroundColor: '#FEEBEA', flexDirection: 'row', alignItems: 'center', justifyContent: 'center' }}>
                        <X size={13} color="#F32C26" strokeWidth={2.6} />
                        <Text style={{ marginLeft: 4, fontSize: rf(11.5), fontWeight: '800', color: '#F32C26' }}>Reject</Text>
                      </Pressable>
                    </View>
                  </View>
                ) : null}
                {accepted ? (
                  <Pressable
                    onPress={() => (onTrack ? onTrack() : navigation.navigate('SellOrderDetails', { sellOrderId, focus: 'progress' }))}
                    accessibilityRole="button"
                    className="active:opacity-85"
                    style={{ marginHorizontal: 8, marginBottom: 7, height: 34, borderRadius: 9, backgroundColor: TEAL, flexDirection: 'row', alignItems: 'center', justifyContent: 'center' }}
                  >
                    <Truck size={15} color="#FFFFFF" />
                    <Text style={{ marginHorizontal: 6, fontSize: rf(12.5), fontWeight: '800', color: '#FFFFFF' }}>Track Sell Order</Text>
                    <ChevronRight size={15} color="#FFFFFF" />
                  </Pressable>
                ) : null}
              </View>
            );
          })}
        </View>
      ) : null}
    </View>
  );
}

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Calendar, CheckCircle2, ChevronRight, Clock, MapPin, Plus, Store, Truck, X } from 'lucide-react-native';
import { getSellScheduleSlots, scheduleSellOrder } from '../../../api/orders';
import { listAddresses } from '../../../api/customer';
import { addressLine } from '../../../components/AddressPick';
import { notify } from '../../../components/confirm';
import { rf, rlh } from '../../../utils/responsive';
import { fmtPickup } from './useSellOrder';

const TEAL = '#035C6C';
const MINT = '#E5F3F5';
const INK = '#111111';
const MUTED = '#6B7280';
const LINE = '#E5E7EB';
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const isoDay = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const dayLabel = (d) => `${DAYS[d.getDay()]}, ${String(d.getDate()).padStart(2, '0')} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
// "HH:mm[:ss]" / "10:00 AM" → minutes since midnight.
function toMin(t) {
  const m = /^(\d{1,2}):(\d{2})(?::\d{2})?\s*(AM|PM)?$/i.exec(String(t || '').trim());
  if (!m) return null;
  let h = Number(m[1]) % 24;
  if (m[3]) h = (h % 12) + (/PM/i.test(m[3]) ? 12 : 0);
  return h * 60 + Number(m[2]);
}
const hm = (min) => { const h = Math.floor(min / 60); return `${h % 12 || 12}:${String(min % 60).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; };
const hhmm = (min) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
const MIN_LEFT = 15; // the ongoing slot stays bookable while this many minutes remain (same as the server)

/** Fallback only when the server can't answer — same rules: 1-hour slots in shop hours, ongoing slot from "now". */
function localSlots(shop, date, now) {
  let from = toMin(shop?.pickupFromTime) ?? toMin(shop?.openingTime);
  let to = toMin(shop?.pickupToTime) ?? toMin(shop?.closingTime);
  if (from == null || to == null || to - from < 60) { from = 8 * 60; to = 21 * 60; }
  const today = isoDay(date) === isoDay(now);
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const out = [];
  for (let s = from; s + 30 <= to; s += 60) {
    const e = Math.min(s + 60, to);
    if (today && nowMin + MIN_LEFT > e) continue;
    out.push({ start: s, end: e, from: today && nowMin > s ? Math.ceil((nowMin + 1) / 5) * 5 : s });
  }
  return out;
}
const slotText = (s) => (s.from > s.start ? `${hm(s.start)} – ${hm(s.end)} (from ${hm(s.from)})` : `${hm(s.start)} – ${hm(s.end)}`);

function Row({ Icon, label, value, onPress, trailing, last }) {
  return (
    <Pressable onPress={onPress} disabled={!onPress} accessibilityRole={onPress ? 'button' : undefined}
      style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 11, borderBottomWidth: last ? 0 : 1, borderBottomColor: '#F1F2F4' }}>
      <Icon size={20} color={TEAL} />
      <View style={{ flex: 1, marginLeft: 12 }}>
        <Text style={{ fontSize: rf(12), fontWeight: '800', color: MUTED }}>{label}</Text>
        <Text style={{ marginTop: 2, fontSize: rf(14), lineHeight: rlh(19), fontWeight: '700', color: INK }}>{value}</Text>
      </View>
      {trailing || (onPress ? <ChevronRight size={20} color={TEAL} /> : null)}
    </Pressable>
  );
}

function Sheet({ visible, title, onClose, bottom, children }) {
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable onPress={onClose} style={{ flex: 1, backgroundColor: 'rgba(17,17,17,0.45)', justifyContent: 'flex-end' }}>
        <Pressable onPress={() => {}} style={{ maxHeight: '75%', backgroundColor: '#FFFFFF', borderTopLeftRadius: 22, borderTopRightRadius: 22, paddingHorizontal: 16, paddingTop: 12, paddingBottom: bottom + 10 }}>
          <View style={{ alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: LINE, marginBottom: 12 }} />
          <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 6 }}>
            <Text style={{ flex: 1, fontSize: rf(16), fontWeight: '800', color: INK }}>{title}</Text>
            <Pressable onPress={onClose} hitSlop={10} accessibilityLabel="Close"><X size={20} color={INK} /></Pressable>
          </View>
          <ScrollView>{children}</ScrollView>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

function Option({ text, on, onPress }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityState={{ selected: on }}
      style={{ flexDirection: 'row', alignItems: 'center', minHeight: 50, paddingHorizontal: 12, marginTop: 6, borderRadius: 12, backgroundColor: on ? MINT : '#FFFFFF', borderWidth: 1, borderColor: on ? TEAL : LINE }}>
      <Text style={{ flex: 1, fontSize: rf(14), fontWeight: on ? '800' : '600', color: on ? TEAL : INK }}>{text}</Text>
      {on ? <CheckCircle2 size={18} color={TEAL} /> : null}
    </Pressable>
  );
}

/**
 * Pickup / Shop Visit scheduling inside Sell Device Details (no separate page). Only the method the accepted
 * quote allows; today's date and live time; 1-hour slots from the server (shop hours, capacity, server time —
 * today's ongoing slot included, its appointment starts "now"); bottom sheets for date / time / address.
 * Saved on the server (POST /sell-orders/{id}/schedule) so Partner Assign Pickup / Shop Visit and the
 * Employee assignment show the same time.
 */
export default function SellScheduleCard({ sellOrderId, order, method, shopName, shop, address, navigation, onSaved, onLayout }) {
  const insets = useSafeAreaInsets();
  const isPickup = method !== 'SHOP_VISIT';
  const [editing, setEditing] = useState(!order?.pickupDate);
  useEffect(() => { if (order?.pickupDate) setEditing(false); }, [order?.pickupDate]);

  // Live clock (date + local time).
  const [now, setNow] = useState(() => new Date());
  useEffect(() => { const t = setInterval(() => setNow(new Date()), 30000); return () => clearInterval(t); }, []);
  const today = isoDay(now);
  const days = useMemo(() => Array.from({ length: 7 }, (_, i) => { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() + i); return d; }), [today]); // eslint-disable-line react-hooks/exhaustive-deps

  const [day, setDay] = useState(0);
  const pickedDay = useRef(false);
  const [slots, setSlots] = useState(null); // null = loading
  const [slotKey, setSlotKey] = useState(null);
  const [sheet, setSheet] = useState(null); // 'day' | 'slot' | 'address'
  const [addr, setAddr] = useState(null); // another saved address picked with Change Address
  const [addrs, setAddrs] = useState(null);
  const [busy, setBusy] = useState(false);
  const tick = Math.floor(now.getTime() / 300000); // refresh slots every 5 minutes (expired ones drop out)

  useEffect(() => {
    if (!editing || !sellOrderId) return undefined;
    let live = true;
    const d = days[day];
    getSellScheduleSlots(sellOrderId, isoDay(d))
      .then((list) => {
        if (!live) return;
        setSlots((Array.isArray(list) ? list : []).filter((x) => x?.available)
          .map((x) => ({ start: toMin(x.start), end: toMin(x.end), from: toMin(x.effectiveStart) ?? toMin(x.start) }))
          .filter((x) => x.start != null && x.end != null));
      })
      .catch(() => { if (live) setSlots(localSlots(shop, d, new Date())); });
    return () => { live = false; };
  }, [sellOrderId, day, days, editing, tick]); // eslint-disable-line react-hooks/exhaustive-deps

  // Nothing left today → start on tomorrow (unless the customer picked today).
  useEffect(() => { if (slots && !slots.length && day === 0 && !pickedDay.current) setDay(1); }, [slots, day]);

  const cur = (slots || []).find((s) => String(s.start) === slotKey) || (slots || [])[0] || null;
  const pickAddr = addr || address;
  const openAddresses = () => {
    setSheet('address');
    listAddresses().then((l) => setAddrs(Array.isArray(l) ? l : [])).catch(() => setAddrs([]));
  };

  const confirmIt = async () => {
    if (busy) return;
    if (!cur) { notify('Pick a time', 'Choose an available time slot.', { preset: 'error' }); return; }
    if (isPickup && !pickAddr?.id) { notify('Pickup address', 'Add your pickup address first.', { preset: 'error' }); return; }
    setBusy(true);
    try {
      await scheduleSellOrder(sellOrderId, {
        pickupDate: isoDay(days[day]), slotStart: hhmm(cur.start), slotEnd: hhmm(cur.end),
        fulfilment: isPickup ? 'PICKUP' : 'SHOP_VISIT', addressId: isPickup ? pickAddr.id : undefined,
      });
      notify(isPickup ? 'Pickup confirmed' : 'Visit confirmed', `${dayLabel(days[day])}, ${hm(cur.from)} – ${hm(cur.end)}`, { preset: 'done' });
      setEditing(false);
      onSaved?.();
    } catch (e) {
      notify('Could not save', e?.message || 'Please try again.', { preset: 'error', haptic: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const Icon = isPickup ? Truck : Store;
  const bottom = Math.max(insets.bottom, 12);
  const scheduled = fmtPickup(order);
  return (
    <View onLayout={onLayout} style={{ backgroundColor: '#FFFFFF', borderRadius: 16, borderWidth: 1, borderColor: LINE, padding: 12, marginTop: 10 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        <View style={{ height: 40, width: 40, borderRadius: 12, backgroundColor: MINT, alignItems: 'center', justifyContent: 'center' }}><Icon size={20} color={TEAL} /></View>
        <View style={{ flex: 1, marginLeft: 10 }}>
          <Text style={{ fontSize: rf(15), fontWeight: '800', color: INK }}>{isPickup ? 'Schedule Home Pickup' : 'Schedule Shop Visit'}</Text>
          <Text style={{ fontSize: rf(12), color: MUTED, marginTop: 1 }}>{isPickup ? `${shopName || 'The shop'} collects your device` : `Visit ${shopName || 'the shop'} to sell`}</Text>
        </View>
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 10, paddingHorizontal: 10, paddingVertical: 8, borderRadius: 10, backgroundColor: '#F7FAFB' }}>
        <Clock size={14} color={TEAL} />
        <Text style={{ marginLeft: 6, fontSize: rf(12), fontWeight: '700', color: INK }}>{`Now: ${dayLabel(now)} · ${hm(now.getHours() * 60 + now.getMinutes())}`}</Text>
      </View>

      {!editing ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 10, padding: 12, borderRadius: 12, backgroundColor: MINT }}>
          <CheckCircle2 size={18} color={TEAL} />
          <View style={{ flex: 1, marginLeft: 8 }}>
            <Text style={{ fontSize: rf(12), fontWeight: '800', color: TEAL }}>{isPickup ? 'Pickup scheduled' : 'Shop visit scheduled'}</Text>
            <Text style={{ fontSize: rf(13), fontWeight: '700', color: INK, marginTop: 2 }}>{scheduled || '—'}</Text>
            {isPickup && pickAddr ? <Text numberOfLines={2} style={{ fontSize: rf(12), color: MUTED, marginTop: 2 }}>{addressLine(pickAddr)}</Text> : null}
          </View>
          <Pressable onPress={() => { setSlots(null); setEditing(true); }} accessibilityRole="button" hitSlop={8}
            style={{ paddingHorizontal: 12, height: 32, borderRadius: 999, borderWidth: 1, borderColor: TEAL, justifyContent: 'center', backgroundColor: '#FFFFFF' }}>
            <Text style={{ fontSize: rf(12), fontWeight: '800', color: TEAL }}>Change</Text>
          </Pressable>
        </View>
      ) : (
        <>
          <View style={{ marginTop: 6 }}>
            <Row Icon={Calendar} label={isPickup ? 'Pickup Date' : 'Visit Date'} value={day === 0 ? `Today · ${dayLabel(days[0])}` : dayLabel(days[day])} onPress={() => setSheet('day')} />
            <Row Icon={Clock} label={isPickup ? 'Pickup Time' : 'Visit Time'}
              value={slots == null ? 'Loading slots…' : cur ? slotText(cur) : 'No slots left — pick another date'}
              onPress={slots && slots.length ? () => setSheet('slot') : undefined}
              trailing={slots == null ? <ActivityIndicator size="small" color={TEAL} /> : undefined}
              last={!isPickup} />
            {isPickup ? (
              <Row Icon={MapPin} label="Pickup Address" value={pickAddr ? addressLine(pickAddr) : 'Add a pickup address'} last
                trailing={(
                  <Pressable onPress={openAddresses} accessibilityRole="button" hitSlop={8}
                    style={{ paddingHorizontal: 10, height: 30, borderRadius: 999, borderWidth: 1, borderColor: TEAL, justifyContent: 'center' }}>
                    <Text style={{ fontSize: rf(11.5), fontWeight: '800', color: TEAL }}>{pickAddr ? 'Change Address' : 'Add Address'}</Text>
                  </Pressable>
                )} />
            ) : null}
          </View>
          <Pressable onPress={confirmIt} disabled={busy || !cur || (isPickup && !pickAddr?.id)} accessibilityRole="button"
            style={{ marginTop: 10, height: 48, borderRadius: 12, backgroundColor: TEAL, alignItems: 'center', justifyContent: 'center', opacity: busy || !cur || (isPickup && !pickAddr?.id) ? 0.5 : 1 }}>
            {busy ? <ActivityIndicator color="#FFFFFF" /> : (
              <Text style={{ fontSize: rf(14.5), fontWeight: '800', color: '#FFFFFF' }}>{isPickup ? 'Confirm Pickup' : 'Confirm Visit'}</Text>
            )}
          </Pressable>
        </>
      )}

      <Sheet visible={sheet === 'day'} title={isPickup ? 'Pickup Date' : 'Visit Date'} onClose={() => setSheet(null)} bottom={bottom}>
        {days.map((d, i) => (
          <Option key={isoDay(d)} text={i === 0 ? `Today · ${dayLabel(d)}` : dayLabel(d)} on={i === day}
            onPress={() => { pickedDay.current = true; setDay(i); setSlotKey(null); setSlots(null); setSheet(null); }} />
        ))}
      </Sheet>
      <Sheet visible={sheet === 'slot'} title={isPickup ? 'Pickup Time' : 'Visit Time'} onClose={() => setSheet(null)} bottom={bottom}>
        {(slots || []).map((s) => (
          <Option key={s.start} text={slotText(s)} on={cur?.start === s.start} onPress={() => { setSlotKey(String(s.start)); setSheet(null); }} />
        ))}
      </Sheet>
      <Sheet visible={sheet === 'address'} title="Pickup Address" onClose={() => setSheet(null)} bottom={bottom}>
        {addrs == null ? <ActivityIndicator color={TEAL} style={{ marginVertical: 16 }} /> : addrs.map((a) => (
          <Option key={a.id} text={addressLine(a)} on={pickAddr?.id === a.id} onPress={() => { setAddr(a); setSheet(null); }} />
        ))}
        <Pressable onPress={() => { setSheet(null); navigation.navigate('AddressForm', {}); }} accessibilityRole="button"
          style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', minHeight: 46, marginTop: 10, borderRadius: 12, borderWidth: 1.5, borderColor: TEAL }}>
          <Plus size={16} color={TEAL} />
          <Text style={{ marginLeft: 6, fontSize: rf(13.5), fontWeight: '800', color: TEAL }}>Add New Address</Text>
        </Pressable>
      </Sheet>
    </View>
  );
}

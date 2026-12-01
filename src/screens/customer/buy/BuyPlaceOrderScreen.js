import AsyncStorage from '@react-native-async-storage/async-storage';
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Image, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useSelector } from 'react-redux';
import { Loader } from '../../../components/ui';
import { notify } from '../../../components/confirm';
import { clearCart, getProduct, removeCartItem } from '../../../api/marketplace';
import { fulfilmentOf, placeBuyOrder } from '../../../api/buyOrders';
import { getShop } from '../../../api/shops';
import { listAddresses } from '../../../api/customer';
import { useFocusEffect } from '@react-navigation/native';
import { selectSession } from '../../../store/authSlice';
import { useCustomerLocation } from '../../../hooks/useCustomerLocation';
import { notifyShopsOfBuyOrder } from '../../../utils/buyOrderNotify';
import { checkAddressLocation } from '../../../utils/pinGeocode';
import { haversineKm, verifiedCoords, PICKUP_MAX_KM } from '../../../utils/pickupDistance';
import { resolveDeviceImageSource } from '../../../utils/images';
import { rf } from '../../../utils/responsive';
import { StaticTabBar } from '../../../navigation/CustomTabBar';

/**
 * Place Order — the step between Product Details / My Cart and Order Placed.
 * route.params: { items: [{ product: { id, title, price, imageUrl, shopId, shopName, ... }, quantity }], fromCart }
 *
 * Each item is placed with POST /customer/buy-orders: the server prices it,
 * reserves stock and is idempotent per key (one key per item per visit).
 * Home delivery (COD) is offered only when every item's listing allows it;
 * otherwise Visit Shop & Buy (pay at shop). No online payment yet.
 */
const TEAL = '#035C6C';
const GREEN = '#01AC77';
const INK = '#111111';
const MUTED = '#606E87';
const LINE = '#E8EAEE';
const TINT = '#E9F6F3';

// Delivery range check. Unlike the repair pickup check it ignores the shop's repair
// pickupEnabled flag and never blocks when either side lacks verified coords
// (the server only requires SHIPPING on the listing + a delivery address).
async function deliveryRangeOk(addr, shopId) {
  if (!addr || !shopId) return true;
  const loc = await checkAddressLocation(addr).catch(() => null);
  const o = loc?.trusted ? verifiedCoords(loc.coords) : null;
  if (!o) return true;
  const c = verifiedCoords(await getShop(shopId, {}).catch(() => null));
  if (!c) return true;
  const d = haversineKm(o, c);
  return !Number.isFinite(d) || d <= PICKUP_MAX_KM + 1e-9;
}

const inr =(n) => `₹${Number(n || 0).toLocaleString('en-IN')}`;
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
// Dates are IST calendar days (UTC fields read as IST), like RepairPickupSlot.
const dateLabel = (d) => `${String(d.getUTCDate()).padStart(2, '0')} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
const hm = (min) => { const h = Math.floor(min / 60); return `${h % 12 || 12}:${String(min % 60).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; };
// Two-hour windows, 10 AM – 6 PM (same rule as Sell's Schedule Pickup when a shop lists no hours).
const SLOT_MIN = [600, 720, 840, 960];
const SLOTS = SLOT_MIN.map((s) => `${hm(s)} – ${hm(s + 120)}`);
const istNow = () => new Date(Date.now() + 330 * 60000);
// Today's slot stays bookable until it ENDS (IST).
const slotExpired = (dayIdx, i) => {
  if (dayIdx > 0) return false;
  const t = istNow();
  return SLOT_MIN[i] + 120 <= t.getUTCHours() * 60 + t.getUTCMinutes();
};
const pidOf = (it) => it.product?.id || it.productId;

export default function BuyPlaceOrderScreen({ navigation, route }) {
  const insets = useSafeAreaInsets();
  const session = useSelector(selectSession);
  const { lat, lng } = useCustomerLocation();
  const items = useMemo(() => (route.params?.items || []).filter((it) => it?.product?.id || it?.productId), [route.params?.items]);
  const fromCart = !!route.params?.fromCart;
  const days = useMemo(() => { const t = istNow(); return Array.from({ length: 7 }, (_, i) => new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate() + i))); }, []);
  const firstOpen = SLOT_MIN.findIndex((_, i) => !slotExpired(0, i));

  const [shops, setShops] = useState({});
  const [loading, setLoading] = useState(true);
  const [day, setDay] = useState(firstOpen < 0 ? 1 : 0);
  const [slot, setSlot] = useState(firstOpen < 0 ? 0 : firstOpen);
  const [addrId, setAddrId] = useState(null); // saved address chosen for delivery
  const [sheet, setSheet] = useState(null); // 'date' | 'time'
  const [placing, setPlacing] = useState(false);
  const [fresh, setFresh] = useState({}); // productId -> current listing (price, stock, fulfilment)
  // Chosen on Select Fulfillment (route.params.mode); picked here only when opened directly (cart).
  const presetMode = route.params?.mode || null;
  const [mode, setMode] = useState(presetMode); // 'HOME_DELIVERY' | 'VISIT_SHOP'
  const [address, setAddress] = useState(session?.address || '');
  const [saved, setSaved] = useState([]); // saved addresses (ManageAddress)
  const [pickAddr, setPickAddr] = useState(false);
  const preUsed = useRef(false);
  const addrText = (a) => [a.addressLine, a.area || a.locality, a.taluk, a.district || a.city, a.state, a.pincode].filter(Boolean).join(', ');
  // Saved addresses: preselect the default; refresh after returning from ManageAddress.
  useFocusEffect(React.useCallback(() => {
    let live = true;
    listAddresses().then((list) => {
      if (!live || !Array.isArray(list)) return;
      setSaved(list);
      setAddress((cur) => {
        const hit = cur && list.find((a) => addrText(a) === cur);
        const pre = !preUsed.current && route.params?.addressId && list.find((a) => a.id === route.params.addressId); // chosen in Buy Now sheet
        preUsed.current = true;
        const d = pre || hit || list.find((a) => a.isDefault) || list[0];
        setAddrId(d ? d.id : null);
        return d ? addrText(d) : cur;
      });
    }).catch(() => {});
    return () => { live = false; };
  }, []));
  const lock = useRef(false); // a double tap can't place two orders
  const keys = useRef({}); // idempotency key per product for this visit
  const placed = useRef({}); // productId -> order already created (partial-failure retry)

  useLayoutEffect(() => {
    navigation.setOptions({
      headerRight: () => (
        <Pressable onPress={() => navigation.navigate('Notifications')} hitSlop={8} accessibilityRole="button" accessibilityLabel="Notifications" style={{ padding: 6 }}>
          <Ionicons name="notifications-outline" size={22} color={INK} />
        </Pressable>
      ),
    });
  }, [navigation]);

  // Seller shop(s) — with distance once the customer's location is known.
  useEffect(() => {
    let off = false;
    (async () => {
      const ids = [...new Set(items.map((it) => it.product?.shopId).filter(Boolean))];
      const loc = lat != null && lng != null ? { lat, lng } : {};
      const pids = [...new Set(items.map((it) => it.product?.id || it.productId))];
      const [rows, prods] = await Promise.all([
        Promise.all(ids.map((id) => getShop(id, loc).catch(() => null))),
        Promise.all(pids.map((id) => getProduct(id).catch(() => null))),
      ]);
      if (off) return;
      setShops(Object.fromEntries(ids.map((id, i) => [id, rows[i]]).filter(([, s]) => s)));
      setFresh(Object.fromEntries(pids.map((id, i) => [id, prods[i]]).filter(([, p]) => p)));
      setLoading(false);
    })();
    return () => { off = true; };
  }, [items, lat, lng]);

  const cur = (it) => fresh[it.product?.id || it.productId] || it.product || {};
  const priceOf = (it) => Number(cur(it).price) || 0;
  const stockOf = (it) => {
    const p = cur(it);
    return p.quantity == null ? null : Math.max(0, Number(p.quantity) - Number(p.soldQuantity || 0));
  };
  const canHome = items.length > 0 && items.every((it) => fulfilmentOf(cur(it)).home);
  // The server accepts VISIT_SHOP for any active listing, so Visit Shop is the fallback when home delivery isn't offered.
  const canShop = items.length > 0 && (items.every((it) => fulfilmentOf(cur(it)).shop) || !canHome);
  const chosen = mode || (canHome ? 'HOME_DELIVERY' : canShop ? 'VISIT_SHOP' : null);
  const outOfStock = items.some((it) => stockOf(it) != null && stockOf(it) < (it.quantity || 1));
  const total = items.reduce((s, it) => s + priceOf(it) * (it.quantity || 1), 0);
  const shopList = Object.entries(shops).map(([id, s]) => ({ id, ...s }));
  const pickupWhen = `${DAYS[days[day].getUTCDay()]}, ${dateLabel(days[day])}, ${SLOTS[slot]}`;

  const place = async () => {
    if (lock.current || !items.length || !chosen) return;
    if (chosen === 'HOME_DELIVERY' && !address.trim()) {
      notify('Address needed', 'Enter the delivery address.', { preset: 'error' });
      return;
    }
    if (chosen === 'VISIT_SHOP' && slotExpired(day, slot)) {
      notify('Slot expired', 'Choose a later visit time.', { preset: 'error' });
      return;
    }
    lock.current = true;
    setPlacing(true);
    try {
      const home = chosen === 'HOME_DELIVERY';
      // Live re-check before submitting: availability, price, delivery eligibility.
      const todo = items.filter((it) => !placed.current[pidOf(it)]);
      const live = await Promise.all(todo.map((it) => getProduct(pidOf(it)).catch(() => null)));
      setFresh((f) => ({ ...f, ...Object.fromEntries(todo.map((it, i) => [pidOf(it), live[i]]).filter(([, p]) => p)) }));
      const stop = (title, msg) => { const e = new Error(msg); e.title = title; throw e; };
      todo.forEach((it, i) => {
        const p = live[i];
        const name = p?.title || it.product?.title || 'This product';
        const left = p?.quantity == null ? null : Number(p.quantity) - Number(p.soldQuantity || 0);
        if (!p || (p.status && p.status !== 'ACTIVE') || !p.shopId || (left != null && left < (it.quantity || 1))) stop('Not available', `${name} is no longer available.`);
        if (!(Number(p.price) > 0)) stop('Price on request', `${name} has no fixed price. Contact the shop.`);
        if (Number(p.price) !== priceOf(it)) stop('Price updated', `${name} is now ${inr(p.price)}. Review and place again.`);
        if (home && !fulfilmentOf(p).home) stop('Home delivery unavailable', `${name} can only be bought at the shop.`);
      });
      if (home && addrId) {
        for (const sid of [...new Set(todo.map((it, i) => live[i].shopId))]) {
          const ok = await deliveryRangeOk(saved.find((x) => x.id === addrId), sid);
          if (!ok) stop('Delivery unavailable', `Delivery is available only within ${PICKUP_MAX_KM} km of the shop. Choose another address or Visit Shop & Buy.`);
        }
      }
      const orders = [];
      const failed = [];
      // One checkout group for the whole cart (kept until every item is placed) — the server stores it on
      // each order so the orders of one checkout can be grouped / tracked together.
      const groupStore = 'buyCheckoutGroup';
      const group = (await AsyncStorage.getItem(groupStore).catch(() => null)) || `cg-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      await AsyncStorage.setItem(groupStore, group).catch(() => {});
      const addrSel = home && addrId ? saved.find((x) => x.id === addrId) : null;
      for (const it of items) {
        const pid = it.product?.id || it.productId;
        // One idempotency key per product until it succeeds — kept on the device, so a retry after a
        // network drop or an app restart returns the same order instead of creating a second one.
        const keyStore = `buyCheckoutKey:${pid}`;
        try {
        if (!placed.current[pid]) {
          keys.current[pid] = keys.current[pid] || (await AsyncStorage.getItem(keyStore).catch(() => null))
            || `${pid}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
          await AsyncStorage.setItem(keyStore, keys.current[pid]).catch(() => {});
          placed.current[pid] = await placeBuyOrder({
            productId: pid,
            quantity: it.quantity || 1,
            expectedUnitPrice: priceOf(it),
            fulfilmentType: chosen,
            paymentMethod: home ? 'COD' : 'PAY_AT_SHOP',
            deliveryAddress: home ? address.trim() : undefined,
            customerPhone: session?.mobile || undefined,
            idempotencyKey: keys.current[pid],
            checkoutGroup: group,
            // Visit Shop: the chosen day / slot is stored on the order (server-validated).
            visitDate: home ? undefined : days[day].toISOString().slice(0, 10),
            visitSlot: home ? undefined : SLOTS[slot],
            // Home delivery: the saved address's location for the server's 20 km check.
            deliveryLat: addrSel?.latitude ?? addrSel?.lat ?? undefined,
            deliveryLng: addrSel?.longitude ?? addrSel?.lng ?? undefined,
          });
          AsyncStorage.removeItem(keyStore).catch(() => {});
          if (fromCart && it.id) await removeCartItem(it.id).catch(() => {});
        }
        orders.push({ item: it, order: placed.current[pid] });
        } catch (err) {
          // Keep going: every other item is still ordered; this one stays in the cart to retry.
          failed.push({ item: it, message: err?.message || 'Could not place this item' });
        }
      }
      if (!orders.length) throw new Error(failed[0]?.message || 'Could not place the order');
      const created = orders[0].order;
      const notifiedShops = await notifyShopsOfBuyOrder({
        order: created,
        cartItems: items,
        buyer: { fullName: session?.fullName, mobile: session?.mobile },
        fulfilment: home
          ? ['Fulfilment: Home delivery', `Address: ${address.trim()}`, 'Payment: Cash on delivery']
          : ['Fulfilment: Visit shop & buy', `Preferred visit: ${pickupWhen}`, 'Payment: at the shop'],
      }).catch(() => []);
      if (!failed.length) AsyncStorage.removeItem(groupStore).catch(() => {});
      if (fromCart && !failed.length) await clearCart().catch(() => {});
      const snap = (it, order) => ({
        id: it.id || it.product?.id,
        orderId: order?.id || null,
        orderNumber: order?.orderNumber || null,
        title: it.product?.title,
        price: priceOf(it),
        quantity: it.quantity || 1,
        imageUrl: resolveDeviceImageSource({ url: it.product?.imageUrl }) || null,
        storageLabel: it.product?.storageLabel,
        color: it.product?.color,
        shopName: it.product?.shopName,
      });
      const snapshot = orders.map(({ item, order }) => snap(item, order));
      const placedTotal = snapshot.reduce((n, x) => n + (Number(x.price) || 0) * (x.quantity || 1), 0);
      navigation.replace('BuyOrderSuccess', {
        order: created || {}, items: snapshot, total: placedTotal, notifiedShops, fixed: true, celebrate: true,
        failed: failed.map(({ item, message }) => ({ ...snap(item, null), message })),
      });
    } catch (e) {
      lock.current = false;
      // Re-read price/stock so the screen shows what the server just enforced.
      const pids = items.map((it) => it.product?.id || it.productId);
      Promise.all(pids.map((id) => getProduct(id).catch(() => null)))
        .then((ps) => setFresh(Object.fromEntries(pids.map((id, i) => [id, ps[i]]).filter(([, p]) => p))));
      // The toast shows only its title, so the server's reason goes there.
      if (e?.title) notify(`${e.title}: ${e.message}`, e.message, { preset: 'error' });
      else notify(e?.message ? `Order failed: ${e.message}` : 'Order failed', e?.status ? `HTTP ${e.status}` : 'Please try again.', { preset: 'error' });
    } finally {
      setPlacing(false);
    }
  };

  if (loading) return <Loader />;

  return (
    <View style={styles.page}>
      <ScrollView contentContainerStyle={{ padding: 14, paddingBottom: 20, width: '100%', maxWidth: 640, alignSelf: 'center' }}>
        {/* Selected device(s) */}
        {items.map((it, i) => {
          const img = resolveDeviceImageSource({ url: it.product?.imageUrl });
          return (
            <View key={it.id || it.product?.id || i} style={[styles.card, styles.row]}>
              <View style={styles.thumb}>
                {img ? <Image source={{ uri: img }} style={{ width: '100%', height: '100%' }} resizeMode="contain" /> : <Ionicons name="phone-portrait-outline" size={26} color={TEAL} />}
              </View>
              <View style={{ flex: 1, minWidth: 0, marginLeft: 12 }}>
                <Text style={styles.title} numberOfLines={2}>{it.product?.title || 'Product'}</Text>
                {it.product?.conditionLabel || it.product?.color ? (
                  <Text style={styles.sub} numberOfLines={1}>
                    {it.product?.conditionLabel ? <Text style={{ color: GREEN, fontWeight: '700' }}>{it.product.conditionLabel}</Text> : null}
                    {it.product?.conditionLabel && it.product?.color ? '  ·  ' : ''}
                    {it.product?.color || ''}
                  </Text>
                ) : null}
                {stockOf(it) != null ? (
                  <Text style={[styles.sub, stockOf(it) < (it.quantity || 1) ? { color: '#D92D20', fontWeight: '700' } : null]}>
                    {stockOf(it) < (it.quantity || 1) ? 'Out of stock' : `${stockOf(it)} in stock`}
                  </Text>
                ) : null}
                <Text style={styles.price}>{inr(priceOf(it) * (it.quantity || 1))}{(it.quantity || 1) > 1 ? <Text style={styles.sub}>  × {it.quantity}</Text> : null}</Text>
              </View>
            </View>
          );
        })}

        {/* Delivery / pickup */}
        {!presetMode ? <Text style={styles.section}>Delivery / Pickup</Text> : null}
        {!presetMode ? (<>
        <Pressable
          onPress={() => canHome && setMode('HOME_DELIVERY')}
          disabled={!canHome}
          style={[styles.option, chosen === 'HOME_DELIVERY' ? styles.optionOn : null, !canHome ? { opacity: 0.55 } : null]}
          accessibilityRole="radio"
          accessibilityState={{ selected: chosen === 'HOME_DELIVERY', disabled: !canHome }}
        >
          <Ionicons name={chosen === 'HOME_DELIVERY' ? 'radio-button-on' : 'radio-button-off'} size={22} color={chosen === 'HOME_DELIVERY' ? GREEN : MUTED} />
          <View style={{ flex: 1, marginLeft: 10 }}>
            <Text style={styles.optTitle}>Home Delivery</Text>
            <Text style={styles.sub}>{canHome ? 'Shop employee delivers · Cash on delivery' : 'Not offered for this product'}</Text>
          </View>
        </Pressable>
        <Pressable
          onPress={() => canShop && setMode('VISIT_SHOP')}
          disabled={!canShop}
          style={[styles.option, chosen === 'VISIT_SHOP' ? styles.optionOn : null, !canShop ? { opacity: 0.55 } : null]}
          accessibilityRole="radio"
          accessibilityState={{ selected: chosen === 'VISIT_SHOP', disabled: !canShop }}
        >
          <Ionicons name={chosen === 'VISIT_SHOP' ? 'radio-button-on' : 'radio-button-off'} size={22} color={chosen === 'VISIT_SHOP' ? GREEN : MUTED} />
          <View style={{ flex: 1, minWidth: 0, marginLeft: 10 }}>
            <Text style={styles.optTitle}>I Will Collect from Shop</Text>
            {shopList.length ? shopList.map((s) => (
              <Text key={s.id} style={styles.sub} numberOfLines={2}>
                {s.name || items[0]?.product?.shopName || 'Seller shop'}
                {s.distanceKm != null ? `\n${Number(s.distanceKm).toFixed(1)} km away` : s.city ? `\n${s.city}` : ''}
              </Text>
            )) : <Text style={styles.sub}>{items[0]?.product?.shopName || 'The seller shop'}</Text>}
          </View>
        </Pressable>
        </>) : null}

        {chosen === 'HOME_DELIVERY' ? (
          <>
            <Text style={styles.section}>Delivery Address</Text>
            {saved.length ? (
              <View style={[styles.card, { flexDirection: 'row', alignItems: 'center' }]}>
                <Ionicons name="location-outline" size={18} color={TEAL} />
                <Text style={{ flex: 1, marginHorizontal: 8, fontSize: rf(13), color: INK }}>{address || 'Select an address'}</Text>
                <Pressable onPress={() => setPickAddr(true)} hitSlop={8} accessibilityRole="button" accessibilityLabel="Change address">
                  <Text style={{ fontSize: rf(13), fontWeight: '800', color: TEAL }}>Change</Text>
                </Pressable>
              </View>
            ) : <TextInput
              value={address}
              onChangeText={setAddress}
              placeholder="House no, street, area, city, pincode"
              placeholderTextColor={MUTED}
              multiline
              style={[styles.card, { minHeight: 70, textAlignVertical: 'top', fontSize: rf(13), color: INK }]}
            />}
          </>
        ) : null}

        {/* Preferred visit time — sent to the shop with the order */}
        {chosen === 'VISIT_SHOP' ? <Text style={styles.section}>Visit Details</Text> : null}
        {chosen === 'VISIT_SHOP' ? <View style={styles.card}>
          <Pressable onPress={() => setSheet('date')} style={[styles.row, styles.pickRow]} accessibilityRole="button" accessibilityLabel="Select date">
            <Ionicons name="calendar-outline" size={20} color={TEAL} />
            <View style={{ flex: 1, marginLeft: 10 }}>
              <Text style={styles.optTitle}>Select Date</Text>
              <Text style={styles.sub}>{day === 0 ? `Today, ${dateLabel(days[0])}` : dateLabel(days[day])}</Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color={MUTED} />
          </Pressable>
          <View style={{ height: 1, backgroundColor: LINE }} />
          <Pressable onPress={() => setSheet('time')} style={[styles.row, styles.pickRow]} accessibilityRole="button" accessibilityLabel="Select time">
            <Ionicons name="time-outline" size={20} color={TEAL} />
            <View style={{ flex: 1, marginLeft: 10 }}>
              <Text style={styles.optTitle}>Select Time</Text>
              <Text style={styles.sub}>{SLOTS[slot]}</Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color={MUTED} />
          </Pressable>
        </View> : null}

        {/* Payment — only what the server verifies today */}
        <Text style={styles.section}>Payment Method</Text>
        {/* Online payment has no server verification yet, so UPI and Card are shown but not selectable. */}
        {[
          { key: 'UPI', title: 'UPI (GPay, PhonePe)', ok: false },
          { key: 'CARD', title: 'Card (Debit / Credit)', ok: false },
          { key: 'CASH', title: chosen === 'VISIT_SHOP' ? 'Pay at Shop (Cash)' : 'Cash on Delivery (COD)', ok: true },
        ].map((m) => (
          <View key={m.key} style={[styles.option, m.ok ? styles.optionOn : { opacity: 0.55 }]} accessibilityRole="radio" accessibilityState={{ selected: m.ok, disabled: !m.ok }}>
            <Ionicons name={m.ok ? 'radio-button-on' : 'radio-button-off'} size={22} color={m.ok ? GREEN : MUTED} />
            <View style={{ flex: 1, marginLeft: 10 }}>
              <Text style={styles.optTitle}>{m.title}</Text>
              {!m.ok ? <Text style={styles.sub}>Coming soon</Text> : null}
            </View>
          </View>
        ))}

        {/* Price details */}
        <Text style={styles.section}>Price Details</Text>
        <View style={styles.card}>
          <View style={styles.kv}>
            <Text style={styles.kvKey}>Product Price</Text>
            <Text style={styles.kvVal}>{inr(total)}</Text>
          </View>
          <View style={styles.kv}>
            <Text style={styles.kvKey}>{chosen === 'HOME_DELIVERY' ? 'Delivery Charges' : 'Pickup Charges'}</Text>
            <Text style={[styles.kvVal, { color: GREEN }]}>{inr(0)}</Text>
          </View>
          <View style={[styles.kv, { borderTopWidth: 1, borderTopColor: LINE, paddingTop: 10, marginTop: 8 }]}>
            <Text style={[styles.title, { flex: 1 }]}>Total Payable</Text>
            <Text style={[styles.title, { color: TEAL, fontSize: rf(16) }]}>{inr(total)}</Text>
          </View>
        </View>
        <Text style={[styles.sub, { marginTop: 8 }]}>{chosen === 'HOME_DELIVERY' ? 'Pay the delivery person in cash and share your order OTP on delivery.' : 'Pay at the shop and show your order OTP to collect the device.'}</Text>
      </ScrollView>

      <View style={styles.bar}>
        <Pressable onPress={place} disabled={placing || !items.length || !chosen || outOfStock} accessibilityRole="button" style={[styles.cta, placing || !items.length || !chosen || outOfStock ? { opacity: 0.6 } : null]}>
          {placing ? <ActivityIndicator color="#FFFFFF" /> : <Text style={styles.ctaText}>{outOfStock ? 'Out of Stock' : !chosen ? 'Not Available' : 'Place Order'}</Text>}
        </Pressable>
      </View>
      <StaticTabBar navigation={navigation} active="Buy" />

      {/* Date / time picker sheet */}
      <Modal visible={pickAddr} transparent animationType="slide" onRequestClose={() => setPickAddr(false)}>
        <Pressable style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.35)', justifyContent: 'flex-end' }} onPress={() => setPickAddr(false)}>
          <Pressable style={{ backgroundColor: '#FFFFFF', borderTopLeftRadius: 18, borderTopRightRadius: 18, padding: 16, paddingBottom: 16 + insets.bottom, maxHeight: '75%' }}>
            <Text style={styles.section}>Choose delivery address</Text>
            <ScrollView>
              {saved.map((a) => {
                const t = addrText(a);
                return (
                  <Pressable key={a.id} onPress={() => { setAddress(t); setAddrId(a.id); setPickAddr(false); }} accessibilityRole="button" style={[styles.card, { flexDirection: 'row', alignItems: 'center', borderColor: t === address ? TEAL : undefined }]}>
                    <Ionicons name={t === address ? 'radio-button-on' : 'radio-button-off'} size={18} color={TEAL} />
                    <Text style={{ flex: 1, marginLeft: 8, fontSize: rf(13), color: INK }}>{a.label ? `${a.label}${a.isDefault ? ' (Default)' : ''}
` : ''}{t}</Text>
                  </Pressable>
                );
              })}
            </ScrollView>
            <Pressable onPress={() => { setPickAddr(false); navigation.navigate('ManageAddress'); }} accessibilityRole="button" style={{ paddingVertical: 10, alignItems: 'center' }}>
              <Text style={{ fontSize: rf(13), fontWeight: '800', color: TEAL }}>Add / manage addresses</Text>
            </Pressable>
          </Pressable>
        </Pressable>
      </Modal>
      <Modal visible={!!sheet} transparent animationType="slide" onRequestClose={() => setSheet(null)}>
        <Pressable style={styles.backdrop} onPress={() => setSheet(null)}>
          <Pressable style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, 12) + 12 }]} onPress={() => {}}>
            <Text style={[styles.title, { marginBottom: 8 }]}>{sheet === 'date' ? 'Select Date' : 'Select Time'}</Text>
            {(sheet === 'date' ? days.map((d, i) => (i === 0 ? `Today, ${dateLabel(d)}` : `${DAYS[d.getUTCDay()]}, ${dateLabel(d)}`)) : SLOTS).map((label, i) => {
              const on = (sheet === 'date' ? day : slot) === i;
              return (
                <Pressable key={label} disabled={sheet === 'time' && slotExpired(day, i)} onPress={() => { if (sheet === 'date') { setDay(i); const o = SLOT_MIN.findIndex((_, k) => !slotExpired(i, k)); if (slotExpired(i, slot) && o >= 0) setSlot(o); } else setSlot(i); setSheet(null); }} style={[styles.row, styles.sheetRow, on ? { backgroundColor: TINT } : null, sheet === 'time' && slotExpired(day, i) ? { opacity: 0.4 } : null]} accessibilityRole="radio" accessibilityState={{ selected: on }}>
                  <Text style={[styles.optTitle, { flex: 1, fontWeight: on ? '800' : '600' }]}>{label}</Text>
                  {on ? <Ionicons name="checkmark-circle" size={20} color={GREEN} /> : null}
                </Pressable>
              );
            })}
          </Pressable>
        </Pressable>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: '#FFFFFF' },
  card: { backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: LINE, borderRadius: 14, padding: 12, marginBottom: 8, shadowColor: INK, shadowOpacity: 0.04, shadowRadius: 6, shadowOffset: { width: 0, height: 2 }, elevation: 1 },
  row: { flexDirection: 'row', alignItems: 'center' },
  thumb: { width: 72, height: 72, borderRadius: 12, backgroundColor: '#F4F2FA', alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  title: { fontSize: rf(14), fontWeight: '800', color: INK },
  sub: { fontSize: rf(12), color: MUTED, marginTop: 2, lineHeight: rf(17) },
  price: { fontSize: rf(17), fontWeight: '800', color: TEAL, marginTop: 4 },
  section: { fontSize: rf(14), fontWeight: '800', color: INK, marginTop: 10, marginBottom: 8 },
  option: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: LINE, borderRadius: 14, padding: 12, marginBottom: 8, backgroundColor: '#FFFFFF' },
  optionOn: { borderColor: '#BFE5DA', backgroundColor: TINT },
  optTitle: { fontSize: rf(13.5), fontWeight: '700', color: INK },
  pickRow: { paddingVertical: 8 },
  kv: { flexDirection: 'row', alignItems: 'center', marginTop: 4 },
  kvKey: { flex: 1, fontSize: rf(12.5), color: MUTED },
  kvVal: { fontSize: rf(12.5), fontWeight: '700', color: INK },
  bar: { paddingHorizontal: 14, paddingTop: 10, paddingBottom: 10, borderTopWidth: 1, borderTopColor: LINE, backgroundColor: '#FFFFFF' },
  cta: { height: 50, borderRadius: 999, backgroundColor: TEAL, alignItems: 'center', justifyContent: 'center' },
  ctaText: { color: '#FFFFFF', fontSize: rf(15), fontWeight: '800' },
  backdrop: { flex: 1, backgroundColor: 'rgba(17,17,17,0.45)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: '#FFFFFF', borderTopLeftRadius: 22, borderTopRightRadius: 22, padding: 16, width: '100%', maxWidth: 640, alignSelf: 'center' },
  sheetRow: { paddingVertical: 12, paddingHorizontal: 10, borderRadius: 12 },
});

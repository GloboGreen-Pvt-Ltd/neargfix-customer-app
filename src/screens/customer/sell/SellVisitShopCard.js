import React from 'react';
import { Image, Linking, Pressable, Text, View } from 'react-native';
import { Calendar, MapPin, Navigation, Phone, Store } from 'lucide-react-native';
import { rf } from '../../../utils/responsive';
import { fmtPickup } from './useSellOrder';

let MapView = null;
let Marker = null;
try { ({ default: MapView, Marker } = require('react-native-maps')); } catch (_) { MapView = null; }

const TEAL = '#035C6C';
const INK = '#111111';
const MUTED = '#6B7280';
const LINE = '#E5E7EB';

const num = (v) => (v == null || v === '' || Number.isNaN(Number(v)) ? null : Number(v));

/**
 * Visit Shop (accepted quote with fulfilment SHOP_VISIT): everything the customer needs to reach the shop,
 * on the Sell Device Details page — shop photo, name, phone, full address, the shop's saved exact
 * coordinates with a map preview, Get Directions to those coordinates (not an address search), and the
 * one action for the current stage (pick a visit time / change it). No pickup person or handover here.
 */
export default function SellVisitShopCard({ shop, quote, order, saved, navigation, sellOrderId }) {
  const name = quote?.shopName || shop?.name || 'Shop';
  const phone = shop?.mobile || quote?.shopPhone || null;
  const image = shop?.frontImageUrl || shop?.imageUrl || null;
  const address = [shop?.addressLine || shop?.address, shop?.area, shop?.city || quote?.shopCity, shop?.state, shop?.pincode].filter(Boolean).join(', ');
  const lat = num(shop?.latitude ?? shop?.lat);
  const lng = num(shop?.longitude ?? shop?.lng);
  const hasPin = lat != null && lng != null && !(lat === 0 && lng === 0);
  const scheduled = fmtPickup(order, saved);
  const directions = () => {
    const dest = hasPin ? `${lat},${lng}` : address;
    if (dest) Linking.openURL(`https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(dest)}&travelmode=driving`).catch(() => {});
  };

  return (
    <View style={{ backgroundColor: '#FFFFFF', borderRadius: 16, borderWidth: 1, borderColor: LINE, padding: 12, marginTop: 10 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        {image ? (
          <Image source={{ uri: image }} style={{ width: 56, height: 56, borderRadius: 12, backgroundColor: '#F3F4F6' }} resizeMode="cover" />
        ) : (
          <View style={{ width: 56, height: 56, borderRadius: 12, backgroundColor: '#E5F3F5', alignItems: 'center', justifyContent: 'center' }}><Store size={22} color={TEAL} /></View>
        )}
        <View style={{ flex: 1, marginLeft: 10, minWidth: 0 }}>
          <Text style={{ fontSize: rf(10.5), fontWeight: '800', color: TEAL, letterSpacing: 0.4 }}>VISIT SHOP</Text>
          <Text numberOfLines={1} style={{ fontSize: rf(15), fontWeight: '800', color: INK }}>{name}</Text>
          {phone ? <Text style={{ fontSize: rf(12), color: MUTED, marginTop: 1 }}>{phone}</Text> : null}
        </View>
        {phone ? (
          <Pressable onPress={() => Linking.openURL(`tel:${phone}`).catch(() => {})} accessibilityRole="button" accessibilityLabel="Call shop"
            style={{ height: 40, width: 40, borderRadius: 20, backgroundColor: '#E5F3F5', alignItems: 'center', justifyContent: 'center' }}>
            <Phone size={18} color={TEAL} />
          </Pressable>
        ) : null}
      </View>

      {address ? (
        <View style={{ flexDirection: 'row', alignItems: 'flex-start', marginTop: 10 }}>
          <MapPin size={15} color={TEAL} style={{ marginTop: 1 }} />
          <Text style={{ flex: 1, marginLeft: 6, fontSize: rf(12.5), color: INK }}>{address}</Text>
        </View>
      ) : null}
      {hasPin ? <Text style={{ fontSize: rf(11), color: MUTED, marginTop: 3, marginLeft: 21 }}>{`${lat.toFixed(6)}, ${lng.toFixed(6)}`}</Text> : null}

      {hasPin && MapView ? (
        <View style={{ height: 150, borderRadius: 12, overflow: 'hidden', marginTop: 10, backgroundColor: '#F3F4F6' }}>
          <MapView
            style={{ flex: 1 }}
            liteMode
            pointerEvents="none"
            initialRegion={{ latitude: lat, longitude: lng, latitudeDelta: 0.01, longitudeDelta: 0.01 }}
          >
            {Marker ? <Marker coordinate={{ latitude: lat, longitude: lng }} title={name} /> : null}
          </MapView>
        </View>
      ) : null}

      <Pressable onPress={directions} disabled={!hasPin && !address} accessibilityRole="button"
        style={{ marginTop: 10, height: 42, borderRadius: 12, backgroundColor: TEAL, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', opacity: hasPin || address ? 1 : 0.5 }}>
        <Navigation size={16} color="#FFFFFF" />
        <Text style={{ marginLeft: 8, fontSize: rf(13.5), fontWeight: '800', color: '#FFFFFF' }}>Get Directions</Text>
      </Pressable>

      {/* The one action for this stage: choose / change the visit time (server-checked slots). */}
      <Pressable onPress={() => navigation.navigate('SellSchedulePickup', { sellOrderId })} accessibilityRole="button"
        style={{ marginTop: 8, minHeight: 42, borderRadius: 12, borderWidth: 1.5, borderColor: TEAL, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 10 }}>
        <Calendar size={16} color={TEAL} />
        <Text style={{ marginLeft: 8, fontSize: rf(13), fontWeight: '800', color: TEAL }}>
          {scheduled ? `Visit: ${scheduled} · Change` : 'Select Visit Date & Time'}
        </Text>
      </Pressable>
    </View>
  );
}

import { useEffect } from 'react';
import { Loader } from '../../../components/rnr';

// Scheduling now lives inside Sell Device Details (SellScheduleCard) — no separate Schedule Pickup / Visit page.
// This route stays only so older links (quote screens, notifications) land on the order page's scheduling card.
export default function SellSchedulePickupScreen({ navigation, route }) {
  const sellOrderId = route?.params?.sellOrderId;
  useEffect(() => {
    navigation.replace('SellOrderDetails', { sellOrderId, focus: 'schedule' });
  }, [navigation, sellOrderId]);
  return <Loader label="Opening order..." />;
}

import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import { inOrder, notificationPermission, type NotificationPermission } from './notifications';
import type { PushRequest } from './push-message';

/** The same id as PUSH_CHANNEL_ID in supabase/functions/_shared/push.ts. */
const CHANNEL_ID = 'updates';
const CHANNEL_NAME = { en: 'Updates', ar: 'التحديثات' };

export interface PushStatus {
  permission: NotificationPermission;
  /** This phone's Apple or Google address, when push is on. The portal saves it for the signed-in patient. */
  token: string | null;
}

async function apply({ on, language }: PushRequest): Promise<PushStatus> {
  if (!on) {
    // Apple or Google stop delivering to this phone, also when our server could not be told.
    await Notifications.unregisterForNotificationsAsync();
    return { permission: await notificationPermission(false), token: null };
  }
  if (Platform.OS === 'android') {
    // Android 13 and later only ask for permission once a channel exists.
    await Notifications.setNotificationChannelAsync(CHANNEL_ID, {
      name: CHANNEL_NAME[language],
      importance: Notifications.AndroidImportance.DEFAULT,
    });
  }
  const permission = await notificationPermission(true);
  if (permission !== 'granted') return { permission, token: null };
  const { data } = await Notifications.getDevicePushTokenAsync();
  return { permission, token: String(data) };
}

export const setPush = (request: PushRequest): Promise<PushStatus> => inOrder(() => apply(request));

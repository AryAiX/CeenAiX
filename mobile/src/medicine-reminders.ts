import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import type { MedicineRemindersRequest } from './medicine-reminders-message';
import { inOrder, notificationPermission, type NotificationPermission } from './notifications';

const ID_PREFIX = 'medicine-reminder-';
const CHANNEL_ID = 'medicine-reminders';

const TEXT = {
  en: { title: 'Time for your medicine', body: 'Open CeenAiX to see which one.', channel: 'Medicine reminders' },
  ar: { title: 'حان وقت دوائك', body: 'افتح CeenAiX لمعرفة أي دواء.', channel: 'تذكيرات الأدوية' },
};

export interface RemindersStatus {
  permission: NotificationPermission;
  /** How many times of day this phone will ring. */
  scheduled: number;
}

async function apply({ times, language }: MedicineRemindersRequest): Promise<RemindersStatus> {
  const text = TEXT[language];
  if (Platform.OS === 'android' && times.length > 0) {
    // Android 13 and later only ask for permission once a channel exists.
    await Notifications.setNotificationChannelAsync(CHANNEL_ID, {
      name: text.channel,
      importance: Notifications.AndroidImportance.HIGH,
    });
  }

  const permission = await notificationPermission(times.length > 0);
  const wanted = permission === 'granted' ? times : [];
  // The new times are set before the old ones go, so a failure half way never leaves the phone silent.
  for (const time of wanted) {
    const [hour, minute] = time.split(':').map(Number);
    await Notifications.scheduleNotificationAsync({
      identifier: `${ID_PREFIX}${time}`,
      content: { title: text.title, body: text.body, sound: true, data: { medicineReminder: true } },
      trigger: {
        type: Notifications.SchedulableTriggerInputTypes.DAILY,
        hour,
        minute,
        channelId: CHANNEL_ID,
      },
    });
  }
  const keep = new Set(wanted.map((time) => `${ID_PREFIX}${time}`));
  const existing = await Notifications.getAllScheduledNotificationsAsync();
  for (const { identifier } of existing) {
    if (identifier.startsWith(ID_PREFIX) && !keep.has(identifier)) {
      await Notifications.cancelScheduledNotificationAsync(identifier);
    }
  }
  return { permission, scheduled: wanted.length };
}

/** Makes the phone ring at exactly these times every day. Requests run one after another; the last one wins. */
export const setMedicineReminders = (request: MedicineRemindersRequest): Promise<RemindersStatus> => inOrder(() => apply(request));

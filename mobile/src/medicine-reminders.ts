import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import { WEB_URL } from './config';
import type { MedicineRemindersRequest } from './medicine-reminders-message';

const ID_PREFIX = 'medicine-reminder-';
const CHANNEL_ID = 'medicine-reminders';

/** Where a tap on a reminder goes: today's doses, where each one can be marked as taken. */
const REMINDER_PATH = '/patient/prescriptions?tab=schedule';

const TEXT = {
  en: { title: 'Time for your medicine', body: 'Open CeenAiX to see which one.', channel: 'Medicine reminders' },
  ar: { title: 'حان وقت دوائك', body: 'افتح CeenAiX لمعرفة أي دواء.', channel: 'تذكيرات الأدوية' },
};

/** 'failed' means the phone refused the times, so nothing can be promised. */
export type RemindersPermission = 'granted' | 'denied' | 'undetermined' | 'failed';

export interface RemindersStatus {
  permission: RemindersPermission;
  /** How many times of day this phone will ring. */
  scheduled: number;
}

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

const permissionOf = (response: Notifications.NotificationPermissionsStatus): RemindersPermission =>
  response.granted ? 'granted' : response.status === 'undetermined' ? 'undetermined' : 'denied';

async function apply({ times, language }: MedicineRemindersRequest): Promise<RemindersStatus> {
  const text = TEXT[language];
  if (Platform.OS === 'android' && times.length > 0) {
    // Android 13 and later only ask for permission once a channel exists.
    await Notifications.setNotificationChannelAsync(CHANNEL_ID, {
      name: text.channel,
      importance: Notifications.AndroidImportance.HIGH,
    });
  }

  let permission = permissionOf(await Notifications.getPermissionsAsync());
  if (permission === 'undetermined' && times.length > 0) {
    permission = permissionOf(await Notifications.requestPermissionsAsync());
  }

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

let queue: Promise<unknown> = Promise.resolve();

/** Makes the phone ring at exactly these times every day. Requests run one after another; the last one wins. */
export function setMedicineReminders(request: MedicineRemindersRequest): Promise<RemindersStatus> {
  const result = queue.then(() => apply(request));
  queue = result.catch(() => undefined);
  return result;
}

const urlFor = (response: Notifications.NotificationResponse | null): string | null =>
  response?.notification.request.content.data?.medicineReminder === true ? `${WEB_URL}${REMINDER_PATH}` : null;

/** The page to open when a tap on a reminder started the app. */
export function reminderUrlAtLaunch(): string | null {
  const url = urlFor(Notifications.getLastNotificationResponse());
  if (url) Notifications.clearLastNotificationResponse();
  return url;
}

/** Calls back with the page to open when a reminder is tapped while the app is running. */
export function onReminderTapped(open: (url: string) => void): () => void {
  const subscription = Notifications.addNotificationResponseReceivedListener((response) => {
    const url = urlFor(response);
    if (url) open(url);
  });
  return () => subscription.remove();
}

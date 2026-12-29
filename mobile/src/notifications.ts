import * as Notifications from 'expo-notifications';
import { WEB_URL } from './config';

/** What medicine reminders and push notifications share: the phone's permission, an order of work, and taps. */

/** 'failed' means the phone refused the request itself, so nothing can be promised. */
export type NotificationPermission = 'granted' | 'denied' | 'undetermined' | 'failed';

/** Where a tap on a reminder goes: today's doses, where each one can be marked as taken. */
const REMINDER_PATH = '/patient/prescriptions?tab=schedule';
/** Where a tap on a push goes. The push itself never says what it is about (QA-632). */
const PUSH_PATH = '/patient/notifications';

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

const permissionOf = (response: Notifications.NotificationPermissionsStatus): NotificationPermission =>
  response.granted ? 'granted' : response.status === 'undetermined' ? 'undetermined' : 'denied';

/** The phone's answer. With `ask`, a person who was never asked sees the phone's own question first. */
export async function notificationPermission(ask: boolean): Promise<NotificationPermission> {
  const permission = permissionOf(await Notifications.getPermissionsAsync());
  return permission === 'undetermined' && ask ? permissionOf(await Notifications.requestPermissionsAsync()) : permission;
}

let queue: Promise<unknown> = Promise.resolve();

/** Runs one request after another, so the phone asks for permission once and the last request wins. */
export function inOrder<T>(work: () => Promise<T>): Promise<T> {
  const result = queue.then(work);
  queue = result.catch(() => undefined);
  return result;
}

const urlFor = (response: Notifications.NotificationResponse | null): string | null => {
  const data = response?.notification.request.content.data;
  if (data?.medicineReminder === true) return `${WEB_URL}${REMINDER_PATH}`;
  if (data?.open === 'notifications') return `${WEB_URL}${PUSH_PATH}`;
  return null;
};

/** The page to open when a tap on a notification started the app. */
export function notificationUrlAtLaunch(): string | null {
  const url = urlFor(Notifications.getLastNotificationResponse());
  if (url) Notifications.clearLastNotificationResponse();
  return url;
}

/** Calls back with the page to open when a notification is tapped while the app is running. */
export function onNotificationTapped(open: (url: string) => void): () => void {
  const subscription = Notifications.addNotificationResponseReceivedListener((response) => {
    const url = urlFor(response);
    if (url) open(url);
  });
  return () => subscription.remove();
}

import {
  BarChart2,
  Bell,
  CircleDollarSign,
  ClipboardList,
  MessageSquare,
  Package,
  Pill,
  Settings as SettingsIcon,
  Store,
} from 'lucide-react';
import type { TFunction } from 'i18next';
import type { OpsShellNavItem } from '../../components/OpsShell';
import type { PharmacyQueuePrescriptionItem } from '../../hooks';
import { inferPrescriptionWorkflowStatus } from './prescription-status';

export interface PharmacyNavCounts {
  prescriptions?: number;
  inventory?: number;
  messages?: number;
}

/**
 * QA-273: the menu badges, counted the same way on every pharmacy page (they used to differ from
 * page to page, so a badge changed or vanished while moving around):
 *   - Prescriptions: prescriptions (not medicines) that are new or on hold;
 *   - Inventory: stock alerts (low, out, expiring soon, expired units);
 *   - Messages: unread messages in the real conversations (QA-275: from usePharmacyUnreadMessages,
 *     not the old demo table).
 */
export const pharmacyNavCounts = (
  data?: {
    queue?: PharmacyQueuePrescriptionItem[];
    lowStockAlerts?: number;
  } | null,
  unreadMessages?: number
): PharmacyNavCounts => {
  const byPrescription = new Map<string, PharmacyQueuePrescriptionItem[]>();
  for (const item of data?.queue ?? []) {
    byPrescription.set(item.prescriptionId, [...(byPrescription.get(item.prescriptionId) ?? []), item]);
  }
  let waiting = 0;
  for (const group of byPrescription.values()) {
    const status = inferPrescriptionWorkflowStatus(group);
    if (status === 'new' || status === 'on_hold') waiting += 1;
  }
  return {
    prescriptions: waiting || undefined,
    inventory: data?.lowStockAlerts || undefined,
    messages: unreadMessages || undefined,
  };
};

// QA-310: labels in the page language (only Inventory was translated), and the waiting-prescriptions
// badge only on Prescriptions (Dashboard showed the same number again).
export const PHARMACY_NAV_ITEMS = (t: TFunction, counts: PharmacyNavCounts = {}): OpsShellNavItem[] => [
  {
    href: '/pharmacy/dashboard',
    label: t('pharmacy.nav.dashboard', { defaultValue: 'Dashboard' }),
    icon: Pill,
    section: 'main',
  },
  {
    href: '/pharmacy/dispensing',
    label: t('pharmacy.nav.prescriptions', { defaultValue: 'Prescriptions' }),
    icon: ClipboardList,
    section: 'main',
    badge: counts.prescriptions,
    badgeTone: 'blue',
  },
  {
    href: '/pharmacy/inventory',
    label: t('pharmacy.nav.inventory', { defaultValue: 'Inventory' }),
    icon: Package,
    section: 'main',
    badge: counts.inventory,
    badgeTone: 'amber',
  },
  {
    href: '/pharmacy/messages',
    label: t('pharmacy.nav.messages', { defaultValue: 'Messages' }),
    icon: MessageSquare,
    section: 'main',
    badge: counts.messages,
    badgeTone: 'amber',
  },
  {
    href: '/pharmacy/reports',
    label: t('pharmacy.nav.reports', { defaultValue: 'Reports' }),
    icon: BarChart2,
    section: 'analytics',
  },
  {
    href: '/pharmacy/revenue',
    label: t('pharmacy.nav.revenue', { defaultValue: 'Revenue' }),
    icon: CircleDollarSign,
    section: 'analytics',
  },
  {
    // QA-316: Notifications in the menu, with the unread count kept up to date by the frame.
    href: '/pharmacy/notifications',
    label: t('pharmacy.nav.notifications', { defaultValue: 'Notifications' }),
    icon: Bell,
    section: 'account',
    liveBadge: 'pharmacyNotifications',
  },
  {
    href: '/pharmacy/profile',
    label: t('pharmacy.nav.profile', { defaultValue: 'My Pharmacy' }),
    icon: Store,
    section: 'account',
  },
  {
    href: '/pharmacy/settings',
    label: t('pharmacy.nav.settings', { defaultValue: 'Settings' }),
    icon: SettingsIcon,
    section: 'account',
  },
];

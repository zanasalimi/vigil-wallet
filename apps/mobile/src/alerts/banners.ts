import { alertsCopy } from '../copy/alerts';
import type { NotificationPermission } from '../push/port';
import type { AlertsState } from './controller';
import { nameOf } from './present';
import type { Alert } from './types';

export type AlertBannerAction = 'open-alerts' | 'turn-on' | 'review-approvals';

export interface AlertBanner {
  id: 'danger' | 'limited' | 'late' | 'gap' | 'permission';
  variant: 'danger' | 'warning' | 'limited-protection' | 'info';
  title: string;
  message: string;
  action?: AlertBannerAction;
  actionLabel?: string;
}

export interface BannerInput {
  state: AlertsState;
  permission: NotificationPermission;
  /** The newest open red alert, for its name in the danger banner. */
  topRed: Alert | null;
  /** Home carries the danger banner; the Alerts screen already shows the cards. */
  surface: 'home' | 'alerts';
}

function agoText(lagMs: number): string {
  return `${String(Math.max(1, Math.round(lagMs / 60_000)))} min`;
}

/**
 * Every banner the alert system can raise, in the order the user should read them. Each says
 * what is wrong in words, so none depends on colour.
 */
export function bannersFor(input: BannerInput): AlertBanner[] {
  const { state } = input;
  const banners: AlertBanner[] = [];
  if (input.surface === 'home' && state.redOpen > 0 && input.topRed !== null) {
    banners.push({
      id: 'danger',
      variant: 'danger',
      title: alertsCopy.banner.title(state.redOpen),
      message: alertsCopy.banner.reported(nameOf(input.topRed)),
      action: 'open-alerts',
      actionLabel: alertsCopy.banner.open,
    });
  }
  if (state.feed === 'limited') {
    banners.push({
      id: 'limited',
      variant: 'limited-protection',
      title: alertsCopy.watcher.limitedTitle,
      message: alertsCopy.watcher.limitedBody,
    });
  } else if (state.watcher.status === 'late' && state.watcher.lagMs !== null) {
    banners.push({
      id: 'late',
      variant: 'warning',
      title: alertsCopy.watcher.lateTitle,
      message: alertsCopy.watcher.lateBody(agoText(state.watcher.lagMs)),
    });
  }
  if (state.gap) {
    banners.push({
      id: 'gap',
      variant: 'warning',
      title: alertsCopy.missed.title,
      message: alertsCopy.missed.body,
      action: 'review-approvals',
      actionLabel: alertsCopy.missed.action,
    });
  }
  if (input.permission !== 'granted') {
    banners.push({
      id: 'permission',
      variant: 'info',
      title: alertsCopy.permission.title,
      message: alertsCopy.permission.body,
      // A build without a notification service has nothing to turn on.
      ...(input.permission === 'unsupported'
        ? {}
        : { action: 'turn-on' as const, actionLabel: alertsCopy.permission.turnOn }),
    });
  }
  return banners;
}

import { alertsCopy } from '../copy/alerts';
import type { NotificationPermission } from '../push/port';
import type { AlertsState } from './controller';

export type AlertBannerAction = 'turn-on' | 'review-approvals';

export interface AlertBanner {
  id: 'limited' | 'late' | 'gap' | 'permission';
  variant: 'warning' | 'limited-protection' | 'info';
  title: string;
  message: string;
  action?: AlertBannerAction;
  actionLabel?: string;
}

export interface BannerInput {
  state: AlertsState;
  /** Null until the system has answered, so a wrong guess is never drawn and then taken back. */
  permission: NotificationPermission | null;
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
  if (input.permission !== null && input.permission !== 'granted') {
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

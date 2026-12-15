import { memo, useMemo, useState } from 'react';

import { AppText } from '../components/AppText';
import { BannerStack, type StackedBanner } from '../components/BannerStack';
import { Button } from '../components/Button';
import { Sheet } from '../components/Sheet';
import { alertsCopy } from '../copy/alerts';
import { homeCopy } from '../copy/home';
import type { HomeBannerAction, HomeBannerSpec } from './banners';
import { useHomeBanners, type HomeBanners as HomeBannerState } from './useHomeBanners';
import type { WalletAccount } from '../wallet/services';

export interface HomeBannersProps {
  account: WalletAccount;
  unreachable: readonly string[];
  offline: boolean;
  /** True while a retry is running, so the action says so instead of looking idle. */
  retrying: boolean;
  onBackUp: () => void;
  onApprovals: () => void;
  onAlerts: () => void;
  onProtection: () => void;
  onRetry: () => void;
}

function stacked(
  spec: HomeBannerSpec,
  retrying: boolean,
  run: (kind: HomeBannerAction, id: string) => void,
  dismiss: HomeBannerState['dismiss'],
): StackedBanner {
  const checking = spec.action?.kind === 'retry' && retrying;
  const base = {
    id: spec.id,
    title: spec.title,
    message: spec.message,
    ...(spec.action === undefined
      ? {}
      : {
          actionLabel: checking ? homeCopy.banners.checking : spec.action.label,
          onAction: () => {
            if (!checking) run(spec.action?.kind ?? 'details', spec.id);
          },
        }),
  };
  const close = spec.dismiss;
  switch (spec.variant) {
    case 'info':
    case 'warning':
    case 'delay-note':
    case 'permission':
      return {
        ...base,
        variant: spec.variant,
        ...(close === undefined
          ? {}
          : {
              onDismiss: () => {
                dismiss(close);
              },
            }),
      };
    case 'backup':
    case 'danger':
    case 'device':
    case 'limited-protection':
      return { ...base, variant: spec.variant };
  }
}

/** The one banner Home shows at a time, plus the sheet that turns notifications on. */
export const HomeBanners = memo(function HomeBanners({
  account,
  unreachable,
  offline,
  retrying,
  onBackUp,
  onApprovals,
  onAlerts,
  onProtection,
  onRetry,
}: HomeBannersProps) {
  const [asking, setAsking] = useState(false);
  const state = useHomeBanners(account, unreachable, offline);
  const { permission, turnOn, openSettings } = state.permission;
  const { banners, dismiss } = state;

  const items = useMemo(() => {
    const run = (kind: HomeBannerAction, id: string) => {
      if (kind === 'back-up') onBackUp();
      else if (kind === 'review-approvals') onApprovals();
      else if (kind === 'open-alerts') onAlerts();
      else if (kind === 'retry') onRetry();
      else if (kind === 'turn-on') setAsking(true);
      else if (kind === 'settings' && id.includes('alerts_off')) openSettings();
      else onProtection();
    };
    return banners.map((spec) => stacked(spec, retrying, run, dismiss));
  }, [
    banners,
    retrying,
    dismiss,
    onBackUp,
    onApprovals,
    onAlerts,
    onProtection,
    onRetry,
    openSettings,
  ]);

  return (
    <>
      <BannerStack banners={items} />
      <Sheet
        visible={asking}
        title={
          permission === 'settings' ? alertsCopy.permission.title : alertsCopy.permission.sheetTitle
        }
        onDismiss={() => {
          setAsking(false);
        }}
        actions={
          <>
            {permission === 'settings' ? (
              <Button
                label={alertsCopy.permission.openSettings}
                onPress={() => {
                  openSettings();
                  setAsking(false);
                }}
              />
            ) : (
              <Button
                label={alertsCopy.permission.turnOn}
                onPress={() => {
                  void turnOn().then((next) => {
                    // A refusal keeps the sheet open so it can say what to do next.
                    if (next !== 'settings') setAsking(false);
                  });
                }}
              />
            )}
            <Button
              label={alertsCopy.permission.notNow}
              variant="ghost"
              onPress={() => {
                setAsking(false);
              }}
            />
          </>
        }
      >
        <AppText variant="body" color="secondary">
          {permission === 'settings'
            ? alertsCopy.permission.blocked
            : alertsCopy.permission.sheetBody}
        </AppText>
      </Sheet>
    </>
  );
});

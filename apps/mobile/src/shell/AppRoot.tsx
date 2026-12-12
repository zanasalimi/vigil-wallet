import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { AccessibilityInfo, AppState, View, StyleSheet } from 'react-native';

import { bindSession, type BaseServices } from '../app/createServices';
import { EmptyState } from '../components/EmptyState';
import { copy } from '../copy/copy';
import { OnboardingFlow } from '../onboarding/OnboardingFlow';
import { Screen } from '../screens/Screen';
import { markFileExported, markPhraseChecked, markPhraseImported } from '../store/persona';
import { useStore } from '../store/store';
import { theme } from '../theme';
import type { Vault } from '../vault/vault';
import { WalletProvider } from '../wallet/context';
import type { AppActivity, Shell } from './controller';
import { LockScreen } from './LockScreen';
import { isOwnSheet } from './ownSheet';
import { PrivacyCover } from './PrivacyCover';
import { Splash } from './Splash';

export interface AppRootProps {
  shell: Shell;
  vault: Vault;
  base: BaseServices;
  openSystemSettings: () => void;
  /** The wallet itself: the navigator, rendered only while a persona is unlocked. */
  children: ReactNode;
}

function activityOf(state: string): AppActivity | null {
  return state === 'active' || state === 'inactive' || state === 'background' ? state : null;
}

/** Decides what the user sees from the shell's phase, and reports foreground changes to it. */
export function AppRoot({ shell, vault, base, openSystemSettings, children }: AppRootProps) {
  const phase = useStore(shell.phase, (value) => value);
  const [foreground, setForeground] = useState(AppState.currentState === 'active');

  useEffect(() => {
    shell.start();
    const subscription = AppState.addEventListener('change', (next) => {
      // A pause caused by the app's own share sheet keeps the screen as it is until return.
      if (next === 'active') setForeground(true);
      else if (!isOwnSheet()) setForeground(false);
      const activity = activityOf(next);
      if (activity !== null) void shell.appState(activity);
    });
    return () => {
      subscription.remove();
    };
  }, [shell]);

  const session = phase.kind === 'unlocked' ? phase.session : null;
  const services = useMemo(
    () => (session === null ? null : bindSession(base, session, shell)),
    [base, session, shell],
  );

  useEffect(() => {
    if (session !== null)
      AccessibilityInfo.announceForAccessibility(copy.lock.unlockedAnnouncement);
  }, [session]);

  return (
    <View style={styles.fill}>
      <Content
        phase={phase}
        shell={shell}
        vault={vault}
        services={services}
        openSystemSettings={openSystemSettings}
      >
        {children}
      </Content>
      <PrivacyCover visible={!foreground} />
    </View>
  );
}

interface ContentProps extends Pick<AppRootProps, 'shell' | 'vault' | 'openSystemSettings'> {
  phase: ReturnType<Shell['phase']['get']>;
  services: ReturnType<typeof bindSession> | null;
  children: ReactNode;
}

function Content({ phase, shell, vault, services, openSystemSettings, children }: ContentProps) {
  switch (phase.kind) {
    case 'booting':
      return <Splash />;
    case 'onboarding':
      return (
        <OnboardingFlow
          vault={vault}
          entry={phase.entry}
          openSettings={openSystemSettings}
          onFinished={(outcome) => {
            void shell.finishSetup((persona) => {
              let backup = persona.backup;
              if (outcome.phrase === 'checked') backup = markPhraseChecked(backup, Date.now());
              if (outcome.phrase === 'imported') backup = markPhraseImported(backup);
              if (outcome.fileAtMs !== null) backup = markFileExported(backup, outcome.fileAtMs);
              return {
                ...persona,
                backup,
                duressSet: outcome.duressSet,
                recoveryPending: outcome.restored,
              };
            });
          }}
        />
      );
    case 'locked':
    case 'unlocking':
      return <LockScreen shell={shell} vault={vault} />;
    case 'unlocked':
      return services === null ? null : (
        <WalletProvider services={services}>{children}</WalletProvider>
      );
    case 'unavailable':
      return (
        <Screen>
          <EmptyState
            icon="warning"
            title={copy.lock.unavailableTitle}
            body={copy.lock.unavailableBody}
            testID="shell-unavailable"
          />
        </Screen>
      );
    case 'unreadable':
      return (
        <Screen>
          <EmptyState
            icon="warning"
            title={copy.lock.unreadableTitle}
            body={copy.lock.unreadableBody}
            actionLabel={copy.common.retry}
            onAction={() => {
              shell.start();
            }}
            testID="shell-unreadable"
          />
        </Screen>
      );
  }
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: theme.color.background.canvas },
});

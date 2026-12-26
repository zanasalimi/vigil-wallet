import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { AccessibilityInfo, AppState, StyleSheet, View } from 'react-native';

import { bindSession, followOwnNodes, type BaseServices } from '../app/createServices';
import { lockCopy } from '../copy/lock';
import { OnboardingFlow } from '../onboarding/OnboardingFlow';
import { markFileExported, markPhraseChecked, markPhraseImported } from '../store/persona';
import { useStore } from '../store/store';
import { theme } from '../theme';
import type { Vault } from '../vault/vault';
import { WalletProvider } from '../wallet/context';

type ScenarioModule = typeof import('../dev/ScenarioProvider');

// Debug builds only: Metro drops this require, and the module with it, from release bundles.
const Scenario = __DEV__
  ? // eslint-disable-next-line @typescript-eslint/no-require-imports
    (require('../dev/ScenarioProvider') as ScenarioModule).ScenarioProvider
  : null;
import { linkInbox, type LinkInbox } from '../walletconnect/links';
import { PasswordMigration } from '../onboarding/PasswordMigration';
import type { AppActivity, Shell } from './controller';
import { DeviceWarning, SigningUnavailable, WalletUnreadable } from './DeviceStates';
import { ErasedPage } from './ErasedPage';
import { nativeDeviceFacts, useDeviceGate, type DeviceFacts } from './deviceNotice';
import { ForgotSheet } from './ForgotSheet';
import { LockScreen } from './LockScreen';
import { isOwnSheet } from './ownSheet';
import { Splash } from './Splash';

/** How long the app waits for the shell before it says it cannot open the wallet data. */
export const bootTimeoutMs = 6000;

export interface AppRootProps {
  shell: Shell;
  vault: Vault;
  base: BaseServices;
  openSystemSettings: () => void;
  /** The phone has no connection. Setup says so and carries on. */
  offline?: boolean;
  /** Where the device-warning record is kept between launches; the signer's own slot unless a test gives one. */
  deviceFacts?: DeviceFacts;
  /** Where an opened connection link waits while the wallet is locked. */
  inbox?: LinkInbox;
  /** The wallet itself: the navigator, rendered only while a persona is unlocked. */
  children: ReactNode;
}

function activityOf(state: string): AppActivity | null {
  return state === 'active' || state === 'inactive' || state === 'background' ? state : null;
}

/**
 * Decides what the person sees from the shell's phase and reports foreground changes to it. The
 * app-switcher cover is drawn natively, before the snapshot, so nothing here draws it.
 */
export function AppRoot({
  shell,
  vault,
  base,
  openSystemSettings,
  offline = false,
  deviceFacts,
  inbox = linkInbox,
  children,
}: AppRootProps) {
  const phase = useStore(shell.phase, (value) => value);
  const facts = useMemo(() => deviceFacts ?? nativeDeviceFacts(vault), [deviceFacts, vault]);
  const gate = useDeviceGate(vault, facts);
  const subscribeInbox = useCallback((listener: () => void) => inbox.subscribe(listener), [inbox]);
  const linkPending = useCallback(() => inbox.pending(), [inbox]);
  const linkWaiting = useSyncExternalStore(subscribeInbox, linkPending, linkPending);
  const [splashDone, setSplashDone] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const [timedOut, setTimedOut] = useState(false);

  // The phone locking closes the wallet natively first; this brings the screens along at once.
  useEffect(() => vault.onDeviceLock(() => void shell.lock()), [vault, shell]);

  useEffect(() => {
    // A relaunched Android activity mounts a second root on the same shell. The shell is already
    // past booting then, and starting it again would open the store a second time.
    if (shell.phase.get().kind === 'booting') shell.start();
    const subscription = AppState.addEventListener('change', (next) => {
      // A pause caused by the app's own share sheet is the person's own action, not a trip away.
      if (next === 'background' && isOwnSheet()) return;
      const activity = activityOf(next);
      if (activity !== null) void shell.appState(activity);
    });
    return () => {
      subscription.remove();
    };
  }, [shell]);

  useEffect(() => {
    if (phase.kind !== 'booting') {
      setTimedOut(false);
      return undefined;
    }
    const timer = setTimeout(() => {
      setTimedOut(true);
    }, bootTimeoutMs);
    return () => {
      clearTimeout(timer);
    };
  }, [phase.kind]);

  const session = phase.kind === 'unlocked' ? phase.session : null;
  const services = useMemo(
    () => (session === null ? null : bindSession(base, session, shell)),
    [base, session, shell],
  );

  useEffect(
    () => (session === null ? undefined : followOwnNodes(base.access, session.persona)),
    [base, session],
  );

  useEffect(() => {
    if (session !== null) AccessibilityInfo.announceForAccessibility(lockCopy.unlockedAnnouncement);
  }, [session]);

  const ready = phase.kind !== 'booting' && gate.ready;
  const destination = phase.kind === 'locked' || phase.kind === 'unlocking' ? 'lock' : 'other';
  const onReveal = useCallback(() => {
    setRevealed(true);
  }, []);
  const onDone = useCallback(() => {
    setSplashDone(true);
  }, []);

  return (
    <View style={styles.fill}>
      <Content
        phase={phase}
        shell={shell}
        vault={vault}
        services={services}
        gate={gate}
        revealed={revealed || splashDone}
        timedOut={timedOut}
        offline={offline}
        linkWaiting={linkWaiting}
        openSystemSettings={openSystemSettings}
      >
        {children}
      </Content>
      {splashDone || timedOut ? null : (
        <Splash ready={ready} destination={destination} onReveal={onReveal} onDone={onDone} />
      )}
    </View>
  );
}

interface ContentProps extends Pick<AppRootProps, 'shell' | 'vault' | 'openSystemSettings'> {
  phase: ReturnType<Shell['phase']['get']>;
  services: ReturnType<typeof bindSession> | null;
  gate: ReturnType<typeof useDeviceGate>;
  revealed: boolean;
  timedOut: boolean;
  offline: boolean;
  /** A connection link was opened while locked and waits for the password. */
  linkWaiting: boolean;
  children: ReactNode;
}

function Content({
  phase,
  shell,
  vault,
  services,
  gate,
  revealed,
  timedOut,
  offline,
  linkWaiting,
  openSystemSettings,
  children,
}: ContentProps) {
  const [restoring, setRestoring] = useState(false);
  const [erasedSeen, setErasedSeen] = useState(false);
  const warned = gate.interstitial && gate.notice !== null;

  if (timedOut) {
    return (
      <>
        <WalletUnreadable
          onRetry={() => {
            shell.start();
            return Promise.resolve();
          }}
          onRestore={() => {
            setRestoring(true);
          }}
        />
        <ForgotSheet
          visible={restoring}
          shell={shell}
          onDismiss={() => {
            setRestoring(false);
          }}
        />
      </>
    );
  }

  switch (phase.kind) {
    case 'booting':
      return null;
    case 'onboarding':
      if (phase.erased === true && !erasedSeen) {
        return (
          <ErasedPage
            onContinue={() => {
              setErasedSeen(true);
            }}
          />
        );
      }
      if (warned && gate.notice !== null) {
        return (
          <DeviceWarning
            vault={vault}
            kind={gate.notice.kind}
            signals={gate.notice.signals}
            onContinue={gate.dismiss}
          />
        );
      }
      return (
        <OnboardingFlow
          vault={vault}
          entry={phase.entry}
          offline={offline}
          openSettings={openSystemSettings}
          onFinished={(outcome) => {
            void shell.finishSetup((persona) => {
              let backup = persona.backup;
              if (outcome.phrase === 'checked') backup = markPhraseChecked(backup, Date.now());
              if (outcome.phrase === 'imported') backup = markPhraseImported(backup);
              if (outcome.fileAtMs !== null) backup = markFileExported(backup, outcome.fileAtMs);
              return { ...persona, backup, recoveryPending: outcome.restored };
            });
          }}
        />
      );
    case 'locked':
    case 'unlocking':
      if (warned && gate.notice !== null) {
        return (
          <DeviceWarning
            vault={vault}
            kind={gate.notice.kind}
            signals={gate.notice.signals}
            onContinue={gate.dismiss}
          />
        );
      }
      return (
        <LockScreen
          shell={shell}
          vault={vault}
          revealed={revealed}
          notice={gate.notice !== null ? 'device' : linkWaiting ? 'connection' : null}
          onDeviceDetails={gate.reopen}
        />
      );
    case 'migrating':
      return <PasswordMigration shell={shell} vault={vault} />;
    case 'unlocked':
      if (services === null) return null;
      return Scenario === null ? (
        <WalletProvider services={services}>{children}</WalletProvider>
      ) : (
        <Scenario services={services}>{children}</Scenario>
      );
    case 'unavailable':
      return (
        <SigningUnavailable
          onRetry={() => {
            shell.start();
          }}
        />
      );
    case 'unreadable':
      return (
        <>
          <WalletUnreadable
            onRetry={() => {
              shell.start();
              return Promise.resolve();
            }}
            onRestore={() => {
              setRestoring(true);
            }}
          />
          <ForgotSheet
            visible={restoring}
            shell={shell}
            onDismiss={() => {
              setRestoring(false);
            }}
          />
        </>
      );
  }
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: theme.color.background.canvas },
});

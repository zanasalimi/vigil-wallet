import { StyleSheet, View } from 'react-native';

import { Banner, Button, GuardianMark, Sheet } from '../../components';
import { FactCard, type Fact } from '../../components/FactCard';
import { SheetHero } from '../../components/SheetHero';
import { theme } from '../../theme';
import { knownChainName } from '../chains';
import { refusalBlocked, refusalCopy, refusalDismiss, refusalFacts } from '../copy';
import { shortAddress } from '../format';
import type { RefusalInfo } from '../requests';

export interface RefusalSheetProps {
  visible: boolean;
  info: RefusalInfo;
  /** The wallet worded as "Main · 0x8F3a…4e2B", when it is known; otherwise the short address is shown. */
  from?: string;
  onDismiss: () => void;
}

// A failed send was signed and broadcast, so the blocked banner would be wrong for it.
const signedAnyway = new Set<RefusalInfo['code']>(['send_failed']);

function facts(info: RefusalInfo, from: string | undefined): Fact[] {
  const rows: Fact[] = [{ label: refusalFacts.app, value: info.domain }];
  if (info.account !== undefined) {
    rows.push({ label: refusalFacts.from, value: from ?? shortAddress(info.account) });
  }
  if (info.code === 'chain_unsupported') {
    const known = info.chainId === undefined ? null : knownChainName(info.chainId);
    rows.push({ label: refusalFacts.network, value: known ?? refusalFacts.notSupported });
  }
  if (info.signed !== undefined) {
    rows.push({ label: refusalFacts.asked, value: shortAddress(info.signed), mono: true });
  }
  return rows;
}

/** Tells the user a request was declined and why. There is nothing here to approve. */
export function RefusalSheet({ visible, info, from, onDismiss }: RefusalSheetProps) {
  const copy = refusalCopy(info.code, info.domain, info.chainId);
  const blocked = !signedAnyway.has(info.code);
  return (
    <Sheet
      visible={visible}
      bare
      title={copy.title}
      onDismiss={onDismiss}
      testID="wc-refusal-sheet"
      actions={
        <Button
          label={refusalDismiss}
          variant="secondary"
          size="lg"
          onPress={onDismiss}
          testID="wc-close"
        />
      }
    >
      <View style={styles.content}>
        <SheetHero
          lead={<GuardianMark mood={blocked ? 'alarm' : 'warn'} size="sheet" decorative />}
          title={copy.title}
          body={copy.message}
        />
        <FactCard facts={facts(info, from)} testID="wc-refusal-facts" />
        {blocked ? (
          <Banner
            variant="danger"
            icon="blocked"
            title={refusalBlocked.title}
            message={refusalBlocked.body}
            testID="wc-refusal-blocked"
          />
        ) : null}
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  content: { gap: theme.space['3'] },
});

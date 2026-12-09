import { render, screen } from '@testing-library/react-native';

import { copy } from '../../copy/copy';
import type { HomeRow } from '../../home/model';
import type { FeeEstimate } from '../../send/useFeeEstimate';
import { AmountStep, type AmountStepProps } from './AmountStep';

const eth: HomeRow = {
  key: 'eth',
  chainId: 11155111,
  chainName: 'Sepolia',
  token: null,
  symbol: 'ETH',
  name: 'Ether',
  displayName: 'Ether',
  decimals: 18,
  balance: 2_000_000_000_000_000_000n,
  amount: '2',
  fiat: null,
  fiatE18: null,
  listed: true,
  hiddenReason: null,
  lookalikeOf: null,
  rawName: 'Ether',
};

function props(overrides: Partial<AmountStepProps> = {}): AmountStepProps {
  const fee: FeeEstimate = { kind: 'ready', maxFee: 1_000_000_000_000_000n };
  return {
    assets: [eth],
    asset: eth,
    onAsset: jest.fn(),
    nativeBalance: eth.balance,
    text: '',
    onChangeText: jest.fn(),
    fee,
    chainName: 'Sepolia',
    nativeSymbol: 'ETH',
    offline: false,
    reviewing: false,
    problem: null,
    onReview: jest.fn(),
    ...overrides,
  };
}

describe('AmountStep disabled review', () => {
  it('says an amount is missing', async () => {
    await render(<AmountStep {...props()} />);
    expect(screen.getByTestId('send-review')).toHaveProp(
      'accessibilityHint',
      copy.send.reviewNeedsAmount,
    );
  });

  it('says why when the amount is too large', async () => {
    await render(<AmountStep {...props({ text: '5' })} />);
    expect(screen.getByTestId('send-review').props['accessibilityHint']).toMatch(/balance|more/i);
  });

  it('says the phone is offline, and shows it as a banner rather than a loose line', async () => {
    await render(<AmountStep {...props({ text: '1', offline: true })} />);
    expect(screen.getByTestId('send-review')).toHaveProp('accessibilityHint', copy.send.offline);
    expect(screen.getByLabelText(/^Warning. Offline/)).toBeOnTheScreen();
  });

  it('says the network is down, as a banner', async () => {
    await render(<AmountStep {...props({ text: '1', fee: { kind: 'down' } })} />);
    expect(screen.getByTestId('send-review')).toHaveProp(
      'accessibilityHint',
      copy.send.networkDown,
    );
    expect(screen.getByTestId('network-down')).toBeOnTheScreen();
  });

  it('has no hint when review is available', async () => {
    await render(<AmountStep {...props({ text: '1' })} />);
    expect(screen.getByTestId('send-review')).not.toHaveProp('accessibilityHint');
  });
});

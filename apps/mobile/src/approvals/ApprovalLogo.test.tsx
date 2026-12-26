import { render, screen } from '@testing-library/react-native';

import type { ApprovalRow } from './rows';
import { ApprovalLogo, approvalFlag } from './ApprovalLogo';

const hidden = { includeHiddenElements: true } as const;

function row(overrides: Partial<ApprovalRow> = {}): ApprovalRow {
  return {
    key: 'k',
    chainId: 8453,
    token: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
    spender: '0x7a9F5b1C3e8D2a406F7b9C1d3E5f70a802cE02cE',
    standard: 'erc20',
    tokenId: null,
    amount: 5_000_000n,
    confirmed: true,
    revocable: true,
    tokenListed: true,
    approvedAtMs: 1,
    risk: { level: 'safe', badge: 'verified', reasons: [] },
    symbol: 'USDC',
    decimals: 6,
    ...overrides,
  };
}

const unlimited = 2n ** 256n - 1n;

describe('approvalFlag', () => {
  it('flags a danger word always, and a warning word only on an unlimited grant', () => {
    expect(approvalFlag(row(), 'danger')).toBe('danger');
    expect(approvalFlag(row({ amount: unlimited }), 'warning')).toBe('warning');
    expect(approvalFlag(row(), 'warning')).toBeNull();
  });

  it('flags nothing that is verified or not checked', () => {
    expect(approvalFlag(row({ amount: unlimited }), 'safe')).toBeNull();
    expect(approvalFlag(row({ amount: unlimited }), 'neutral')).toBeNull();
  });
});

describe('ApprovalLogo', () => {
  it('draws the token logo of a listed token with its network, and no dot', async () => {
    await render(<ApprovalLogo row={row()} flag={null} />);
    expect(screen.getByTestId('token-avatar-logo', hidden)).toBeOnTheScreen();
    expect(screen.getByTestId('token-avatar-network', hidden)).toBeOnTheScreen();
    expect(screen.queryByTestId('approval-flag', hidden)).toBeNull();
  });

  it('puts the status dot in the corner the network badge would take', async () => {
    await render(<ApprovalLogo row={row()} flag="warning" />);
    expect(screen.getByTestId('approval-flag', hidden)).toBeOnTheScreen();
    expect(screen.queryByTestId('token-avatar-network', hidden)).toBeNull();
  });

  it('falls back to the monogram for a token outside the list', async () => {
    await render(
      <ApprovalLogo
        row={row({
          tokenListed: false,
          token: '0x0000000000000000000000000000000000000abc',
          symbol: 'ZZZ',
        })}
        flag={null}
      />,
    );
    expect(screen.queryByTestId('token-avatar-logo', hidden)).toBeNull();
    expect(screen.getByText('Z', hidden)).toBeOnTheScreen();
  });
});

import { createStore } from '../store/store';
import { emptyPersona, tokenKey } from '../store/persona';
import { accessWith } from '../../test/fakes/services';
import type { ChainReader } from '../rpc/reader';
import { createTokenGateway } from './tokenGateway';

const sepolia = 11155111;
const token = '0xFE08e0fDedfA79975cccf8632c61579c6De280E8';

function reader(metadata: ChainReader['tokenMetadata']): ChainReader {
  return { tokenMetadata: metadata } as unknown as ChainReader;
}

describe('WalletConnect token gateway', () => {
  it('reads symbol, name and decimals from the contract', async () => {
    const gateway = createTokenGateway({
      access: accessWith([
        reader(() => Promise.resolve({ symbol: 'VDEMO', name: 'V', decimals: 18 })),
      ]),
      persona: createStore(emptyPersona),
    });
    expect(await gateway.onChainInfo(sepolia, token)).toEqual({
      symbol: 'VDEMO',
      name: 'V',
      decimals: 18,
    });
  });

  it('says "not a token" when the contract has no metadata or the chain is unknown', async () => {
    const none = createTokenGateway({
      access: accessWith([reader(() => Promise.resolve(null))]),
      persona: createStore(emptyPersona),
    });
    expect(await none.onChainInfo(sepolia, token)).toBeNull();
    expect(await none.onChainInfo(999_999, token)).toBeNull();
  });

  it('says "not a token" when no endpoint answers', async () => {
    const down = createTokenGateway({
      access: accessWith([reader(() => Promise.reject(new Error('down')))]),
      persona: createStore(emptyPersona),
    });
    expect(await down.onChainInfo(sepolia, token)).toBeNull();
  });

  it('finds a token on the bundled lists, ignoring address case', async () => {
    const gateway = createTokenGateway({
      access: accessWith([]),
      persona: createStore(emptyPersona),
    });
    const usdc = '0xA0B86991C6218B36C1D19D4A2E9EB0CE3606EB48';
    expect(await gateway.listedToken(1, usdc)).toEqual({ symbol: 'USDC' });
    expect(await gateway.listedToken(1, token)).toBeNull();
  });

  it('records the user choice for the token', async () => {
    const persona = createStore(emptyPersona);
    const gateway = createTokenGateway({ access: accessWith([]), persona });
    await gateway.add(sepolia, token, true);
    await gateway.add(sepolia, '0x1111111111111111111111111111111111111111', false);
    expect(persona.get().tokenChoices[tokenKey(sepolia, token)]).toBe('hidden');
    expect(
      persona.get().tokenChoices[tokenKey(sepolia, '0x1111111111111111111111111111111111111111')],
    ).toBe('shown');
  });
});

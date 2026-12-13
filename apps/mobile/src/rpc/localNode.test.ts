import { readLocalNodes } from './localNode';

const setting = { localRpc: '11155111=8545,18545; 84532=8546,18546' };

describe('readLocalNodes', () => {
  it('maps each chain to its two local ports', () => {
    expect(readLocalNodes(setting, true)).toEqual({
      11155111: ['http://127.0.0.1:8545', 'http://127.0.0.1:18545'],
      84532: ['http://127.0.0.1:8546', 'http://127.0.0.1:18546'],
    });
  });

  it('is ignored outside a development build', () => {
    expect(readLocalNodes(setting, false)).toEqual({});
  });

  it('is empty when unset or not text', () => {
    expect(readLocalNodes(undefined, true)).toEqual({});
    expect(readLocalNodes({ localRpc: {} }, true)).toEqual({});
  });

  it.each([
    '11155111=8545',
    '11155111=8545,8545',
    '11155111=8545,18545,28545',
    '11155111=http://localhost:8545',
    '11155111=evil.example:8545,18545',
    '11155111=8545,18545/path',
    'sepolia=8545,18545',
    '11155111=8545,99999',
    '11155111=00,8545',
  ])('takes nothing but two distinct ports: %s', (localRpc) => {
    expect(readLocalNodes({ localRpc }, true)).toEqual({});
  });
});

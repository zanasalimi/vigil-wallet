import type { ChainAccess } from '../rpc/access';
import { emptyPersona } from '../store/persona';
import { createStore } from '../store/store';
import { followOwnNodes } from './createServices';

jest.mock('../api/nativeProtection', () => ({ nativeProtection: jest.fn() }));
jest.mock('../approvals/coreRevoke', () => ({ coreRevokeBuilder: jest.fn() }));
jest.mock('../vaults/core', () => ({ coreVault: jest.fn() }));
jest.mock('../alerts/coreMatch', () => ({ coreMatcher: jest.fn() }));

const own = { ...emptyPersona, rpcUrls: { '11155111': 'https://mine.example' } };

describe('followOwnNodes', () => {
  it('follows edits, then forgets the nodes and stops listening', () => {
    const setUserUrls = jest.fn<undefined, [Readonly<Record<number, string>>]>();
    const persona = createStore(emptyPersona);
    const stop = followOwnNodes({ setUserUrls } as unknown as ChainAccess, persona);
    persona.set(() => own);
    expect(setUserUrls).toHaveBeenLastCalledWith({ 11155111: 'https://mine.example' });

    stop();
    expect(setUserUrls).toHaveBeenLastCalledWith({});
    setUserUrls.mockClear();
    persona.set((data) => ({ ...data }));
    expect(setUserUrls).not.toHaveBeenCalled();
  });
});

import { checkPairing } from './pairing';

const mockCheck = jest.fn<{ topic: string }, [string]>();

jest.mock('@vigil/core-ffi', () => ({
  checkPairingUri: (uri: string): { topic: string } => mockCheck(uri),
}));

describe('checkPairing', () => {
  beforeEach(() => {
    mockCheck.mockReset();
  });

  it('accepts what the Rust parser accepts and passes the link through unchanged', () => {
    mockCheck.mockReturnValue({ topic: 'a'.repeat(64) });
    expect(checkPairing('wc:link')).toEqual({ ok: true });
    expect(mockCheck).toHaveBeenCalledWith('wc:link');
  });

  it.each(['Invalid', 'Expired', 'Internal'])('refuses when the parser throws %s', (name) => {
    mockCheck.mockImplementation(() => {
      throw new Error(name);
    });
    expect(checkPairing('wc:link')).toEqual({ ok: false });
  });
});

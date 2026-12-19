type Sizes = typeof import('./secretFieldSizes');

function load(os: 'ios' | 'android'): Sizes {
  let sizes: Sizes | undefined;
  jest.isolateModules(() => {
    jest.doMock('react-native', () => ({ Platform: { OS: os } }));
    sizes = jest.requireActual<Sizes>('./secretFieldSizes');
  });
  if (sizes === undefined) throw new Error('sizes did not load');
  return sizes;
}

describe('secret field sizes', () => {
  afterEach(() => {
    jest.dontMock('react-native');
  });

  it('gives iOS more room than Android for the same rows', () => {
    expect(load('ios').secretPairHeight).toBeGreaterThan(load('android').secretPairHeight);
  });

  it('grows with each extra rule and with the current-password row', () => {
    const sizes = load('ios');
    expect(sizes.secretPairDifferentHeight).toBeGreaterThan(sizes.secretPairHeight);
    expect(sizes.secretReplaceHeight).toBeGreaterThan(sizes.secretPairHeight);
  });
});

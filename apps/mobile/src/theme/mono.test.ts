describe('the monospace face', () => {
  afterEach(() => {
    jest.resetModules();
  });

  function load(os: 'ios' | 'android') {
    let loaded: typeof import('./mono') | undefined;
    jest.isolateModules(() => {
      // The platform is read when the module loads, so it is set on this copy of react-native.
      jest.requireActual<typeof import('react-native')>('react-native').Platform.OS = os;
      loaded = jest.requireActual<typeof import('./mono')>('./mono');
    });
    if (loaded === undefined) throw new Error('mono did not load');
    return loaded;
  }

  it('is Menlo on iOS', () => {
    expect(load('ios').monoFamily).toBe('Menlo');
  });

  it('is the platform monospace on Android', () => {
    expect(load('android').monoFamily).toBe('monospace');
  });

  it('sets inline monospace at 92% of the text around it, with fixed-width digits', () => {
    const { monoScale, monoStyle } = load('ios');
    expect(monoScale).toBe(0.92);
    expect(monoStyle(14 * monoScale, '500')).toMatchObject({
      fontFamily: 'Menlo',
      fontWeight: '500',
      fontVariant: ['tabular-nums'],
    });
  });
});

// The lock screen's eyes follow the password as it is typed. What they follow must never be
// visible to JavaScript, so these tests pin what the view is given and what it can send back.
import { render } from '@testing-library/react-native';
import type { ComponentType } from 'react';

interface Seen {
  props: Record<string, unknown>;
}

function loadWith(signerPresent: boolean): {
  eyes: typeof import('../guardianEyes');
  field: typeof import('../secretField');
  seen: Seen[];
} {
  const seen: Seen[] = [];
  let loaded: ReturnType<typeof loadWith> | undefined;
  // The isolated registry would load a second React, whose hooks the renderer does not serve.
  const react = jest.requireActual<typeof import('react')>('react');
  jest.isolateModules(() => {
    jest.doMock('react', () => react);
    jest.doMock('expo', () => ({
      requireOptionalNativeModule: () => (signerPresent ? {} : null),
      requireNativeView: (): ComponentType<Record<string, unknown>> => {
        const { View } = jest.requireActual<typeof import('react-native')>('react-native');
        return function Native(props: Record<string, unknown>) {
          seen.push({ props });
          return <View testID="native" />;
        };
      },
    }));
    loaded = {
      eyes: jest.requireActual<typeof import('../guardianEyes')>('../guardianEyes'),
      field: jest.requireActual<typeof import('../secretField')>('../secretField'),
      seen,
    };
  });
  if (loaded === undefined) throw new Error('modules did not load');
  return loaded;
}

afterEach(() => {
  jest.dontMock('expo');
  jest.dontMock('react');
});

describe('VigilGuardianEyes', () => {
  it('renders nothing and reports itself unavailable without the native signer', async () => {
    const { eyes, seen } = loadWith(false);
    const screen = await render(<eyes.VigilGuardianEyes mood="idle" width={168} height={92} />);
    expect(screen.toJSON()).toBeNull();
    expect(eyes.nativeEyesAvailable()).toBe(false);
    expect(seen).toEqual([]);
  });

  it('gives the native eyes a mood, a size and nothing that listens or looks', async () => {
    const { eyes, seen } = loadWith(true);
    await render(<eyes.VigilGuardianEyes mood="warn" width={168} height={93} testID="face" />);
    expect(eyes.nativeEyesAvailable()).toBe(true);
    const props = seen[0]?.props ?? {};
    expect(Object.keys(props).sort()).toEqual([
      'accessibilityElementsHidden',
      'importantForAccessibility',
      'mood',
      'style',
      'testID',
    ]);
    expect(Object.values(props).filter((value) => typeof value === 'function')).toEqual([]);
    expect(props['style']).toEqual({ width: 168, height: 93 });
  });

  it('hides the eyes from screen readers on both platforms', async () => {
    const { eyes, seen } = loadWith(true);
    await render(<eyes.VigilGuardianEyes mood="idle" width={168} height={93} />);
    expect(seen[0]?.props['accessibilityElementsHidden']).toBe(true);
    expect(seen[0]?.props['importantForAccessibility']).toBe('no-hide-descendants');
  });

  it('stays the same for every mood, so nothing else can ride on a prop', async () => {
    const { eyes, seen } = loadWith(true);
    for (const mood of ['idle', 'happy', 'warn', 'sleep'] as const) {
      await render(<eyes.VigilGuardianEyes mood={mood} width={168} height={93} />);
    }
    const shapes = new Set(seen.map((entry) => Object.keys(entry.props).sort().join()));
    expect(shapes.size).toBe(1);
  });
});

describe('VigilSecretField, with the eyes beside it', () => {
  it('still listens for exactly three things and none of them is a keystroke', async () => {
    const { field, seen } = loadWith(true);
    await render(<field.VigilSecretField purpose="unlock" submitLabel="unlock" />);
    const handlers = Object.entries(seen[0]?.props ?? {})
      .filter(([, value]) => typeof value === 'function')
      .map(([name]) => name)
      .sort();
    expect(handlers).toEqual(['onResult', 'onState', 'onSubmitting']);
  });

  it('answers a message of any size from the native side with only the outcome', async () => {
    const { field, seen } = loadWith(true);
    const onResult = jest.fn();
    const onState = jest.fn();
    await render(
      <field.VigilSecretField
        purpose="unlock"
        submitLabel="unlock"
        onResult={onResult}
        onState={onState}
      />,
    );
    const native = seen[0]?.props as {
      onResult: (event: { nativeEvent: unknown }) => void;
      onState: (event: { nativeEvent: unknown }) => void;
    };
    // Things a hostile or buggy native side might add: how long the password is, where the eyes look.
    native.onResult({ nativeEvent: { outcome: 'wrong', length: 40, gaze: 1, caret: 12 } });
    native.onState({ nativeEvent: { empty: false, length: 5, gaze: -1 } });
    expect(onResult).toHaveBeenCalledWith({ outcome: 'wrong' });
    expect(onState).toHaveBeenCalledWith({ empty: false });
  });
});

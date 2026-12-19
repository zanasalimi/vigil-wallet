import { readFileSync } from 'fs';
import { join } from 'path';

import { act } from '@testing-library/react-native';
import { Platform } from 'react-native';

import { setReduceMotion } from './reduceMotion';
import {
  menuRowDelay,
  menuRowIn,
  menuRowRise,
  morphDistance,
  morphIn,
  morphOut,
  growIn,
  morphScale,
  popIn,
  popOut,
  popShape,
  riseDistance,
  riseIn,
  riseOut,
  slideDistance,
  slideIn,
  shrinkOut,
  stampIn,
} from './rise';

afterEach(async () => {
  await act(() => {
    setReduceMotion(false);
  });
});

describe('riseIn', () => {
  it('starts faded and a few points above its place, then settles', () => {
    const animation = riseIn();
    expect(animation.initialValues).toEqual({
      opacity: 0,
      transform: [{ translateY: -riseDistance }],
    });
    expect(Object.keys(animation.animations)).toEqual(['opacity', 'transform']);
  });

  it('only fades under reduced motion', async () => {
    await act(() => {
      setReduceMotion(true);
    });
    const animation = riseIn();
    expect(animation.initialValues).toEqual({ opacity: 0 });
    expect(Object.keys(animation.animations)).toEqual(['opacity']);
  });
});

describe('riseOut', () => {
  it('lifts and fades from where it sits', () => {
    const animation = riseOut();
    expect(animation.initialValues).toEqual({ opacity: 1, transform: [{ translateY: 0 }] });
    expect(Object.keys(animation.animations)).toEqual(['opacity', 'transform']);
  });

  it('only fades under reduced motion', async () => {
    await act(() => {
      setReduceMotion(true);
    });
    expect(Object.keys(riseOut().animations)).toEqual(['opacity']);
  });
});

describe('morphIn and morphOut', () => {
  it('bring a layer in from 10 points below at 96 percent, and send the old one up', () => {
    expect(morphIn().initialValues).toEqual({
      opacity: 0,
      transform: [{ translateY: morphDistance }, { scale: morphScale }],
    });
    expect(morphOut().initialValues).toEqual({
      opacity: 1,
      transform: [{ translateY: 0 }, { scale: 1 }],
    });
    expect(Object.keys(morphIn().animations)).toEqual(['opacity', 'transform']);
    expect(Object.keys(morphOut().animations)).toEqual(['opacity', 'transform']);
  });

  it('only fades under reduced motion', async () => {
    await act(() => {
      setReduceMotion(true);
    });
    expect(Object.keys(morphIn().animations)).toEqual(['opacity']);
    expect(Object.keys(morphOut().animations)).toEqual(['opacity']);
  });
});

describe('popShape', () => {
  it('opens on Android as a drop that grows down from 70 percent on the smooth spring', () => {
    expect(popShape('android')).toEqual({
      axis: 'scaleY',
      from: 0.7,
      openSpring: 'smooth',
      closeSpring: 'snappy',
    });
  });

  it('opens on iOS from 35 percent on the bouncy spring', () => {
    expect(popShape('ios')).toEqual({
      axis: 'scale',
      from: 0.35,
      openSpring: 'bouncy',
      closeSpring: 'snappy',
    });
  });

  it('hands the open and close animations a transform on that axis', () => {
    const { axis, from } = popShape(Platform.OS === 'android' ? 'android' : 'ios');
    expect(popIn().initialValues).toEqual({ opacity: 0, transform: [{ [axis]: from }] });
    expect(Object.keys(popOut().animations)).toEqual(['opacity', 'transform']);
  });

  it('only fades under reduced motion', async () => {
    await act(() => {
      setReduceMotion(true);
    });
    expect(Object.keys(popIn().animations)).toEqual(['opacity']);
    expect(Object.keys(popOut().animations)).toEqual(['opacity']);
  });
});

describe('growIn and shrinkOut', () => {
  it('grows a new character from nothing to its width, sliding in from the direction of the change', () => {
    const up = growIn(1)({ targetWidth: 20, targetHeight: 50 });
    expect(up.initialValues).toEqual({ width: 0, opacity: 0, transform: [{ translateY: 10 }] });
    expect(Object.keys(up.animations)).toEqual(['width', 'opacity', 'transform']);
    const down = growIn(-1)({ targetWidth: 20, targetHeight: 50 });
    expect(down.initialValues).toEqual({ width: 0, opacity: 0, transform: [{ translateY: -10 }] });
  });

  it('collapses a removed character to nothing from the width it had', () => {
    const gone = shrinkOut({ currentWidth: 20 });
    expect(gone.initialValues).toEqual({ width: 20, opacity: 1 });
    expect(Object.keys(gone.animations)).toEqual(['width', 'opacity']);
  });

  it('only fades under reduced motion', async () => {
    await act(() => {
      setReduceMotion(true);
    });
    expect(Object.keys(growIn(1)({ targetWidth: 20, targetHeight: 50 }).animations)).toEqual([
      'opacity',
    ]);
    expect(Object.keys(shrinkOut({ currentWidth: 20 }).animations)).toEqual(['opacity']);
  });
});

describe('stampIn', () => {
  it('drops a confirming icon in from 30 percent size and a tilt on the bouncy spring', () => {
    const animation = stampIn();
    expect(animation.initialValues).toEqual({
      opacity: 0,
      transform: [{ scale: 0.3 }, { rotate: '-30deg' }],
    });
    expect(Object.keys(animation.animations)).toEqual(['opacity', 'transform']);
  });

  it('only fades under reduced motion', async () => {
    await act(() => {
      setReduceMotion(true);
    });
    expect(Object.keys(stampIn().animations)).toEqual(['opacity']);
  });
});

describe('slideIn', () => {
  it('brings a result in from eight points to the left, as the kit does for a finished check', () => {
    const animation = slideIn();
    expect(animation.initialValues).toEqual({
      opacity: 0,
      transform: [{ translateX: -slideDistance }],
    });
    expect(Object.keys(animation.animations)).toEqual(['opacity', 'transform']);
  });

  it('only fades under reduced motion', async () => {
    await act(() => {
      setReduceMotion(true);
    });
    expect(Object.keys(slideIn().animations)).toEqual(['opacity']);
  });
});

describe('menuRowIn', () => {
  it('staggers rows 25 ms apart after 30 ms', () => {
    expect([0, 1, 4].map(menuRowDelay)).toEqual([30, 55, 130]);
  });

  it('starts faded and above its place, then settles', () => {
    const animation = menuRowIn(2)();
    expect(animation.initialValues).toEqual({
      opacity: 0,
      transform: [{ translateY: -menuRowRise }],
    });
    expect(Object.keys(animation.animations)).toEqual(['opacity', 'transform']);
  });

  it('only fades, with no stagger, under reduced motion', async () => {
    await act(() => {
      setReduceMotion(true);
    });
    const animation = menuRowIn(5)();
    expect(animation.initialValues).toEqual({ opacity: 0 });
    expect(Object.keys(animation.animations)).toEqual(['opacity']);
  });
});

describe('worklet helpers', () => {
  // A plain function called from a worklet throws "Tried to synchronously call a Remote Function"
  // on the UI runtime, so every helper a layout animation calls must carry the directive.
  it('marks menuRowDelay as a worklet', () => {
    const source = readFileSync(join(__dirname, 'rise.ts'), 'utf8');
    const body = source.slice(source.indexOf('export function menuRowDelay'));
    expect(body.slice(0, body.indexOf('}'))).toContain("'worklet'");
  });
});

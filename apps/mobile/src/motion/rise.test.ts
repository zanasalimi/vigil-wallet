import { act } from '@testing-library/react-native';

import { setReduceMotion } from './reduceMotion';
import {
  morphDistance,
  morphIn,
  morphOut,
  morphScale,
  riseDistance,
  riseIn,
  riseOut,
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

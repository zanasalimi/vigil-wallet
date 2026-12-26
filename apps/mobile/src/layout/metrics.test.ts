import { Platform } from 'react-native';

import { theme } from '../theme';
import {
  clearanceAboveTabBar,
  columnWidth,
  footerInset,
  isCompactHeight,
  maxContentWidth,
  pageTop,
  sheetClamp,
  sheetDetentHeight,
  sideInset,
  windowClassFor,
} from './metrics';

const none = { top: 0, bottom: 0, left: 0, right: 0 };

describe('windowClassFor', () => {
  it.each([
    [344, 'narrow'],
    [360, 'narrow'],
    [361, 'standard'],
    [599, 'standard'],
    [600, 'medium'],
    [839, 'medium'],
    [840, 'expanded'],
    [1280, 'expanded'],
  ] as const)('puts %d dp in %s', (width, expected) => {
    expect(windowClassFor(width)).toBe(expected);
  });
});

describe('isCompactHeight', () => {
  it('flags a 640 dp window and not a 700 dp one', () => {
    expect(isCompactHeight(640)).toBe(true);
    expect(isCompactHeight(699)).toBe(true);
    expect(isCompactHeight(700)).toBe(false);
  });
});

describe('maxContentWidth', () => {
  it('is 560 for screens and 480 for sheets, dialogs and the lock screen', () => {
    expect(maxContentWidth('screen')).toBe(560);
    expect(maxContentWidth('sheet')).toBe(480);
  });
});

describe('columnWidth', () => {
  it('uses the whole window below the cap and centres the capped column above it', () => {
    expect(columnWidth(390, 'screen')).toBe(390);
    expect(columnWidth(900, 'screen')).toBe(560);
    expect(columnWidth(900, 'sheet')).toBe(480);
  });
});

describe('sideInset', () => {
  it('never drops below the gutter', () => {
    expect(sideInset(none)).toBe(theme.space['screen-gutter']);
  });

  it('follows the larger of the two sides when a cutout is wider than the gutter', () => {
    expect(sideInset({ ...none, left: 47, right: 0 })).toBe(47);
    expect(sideInset({ ...none, left: 0, right: 52 })).toBe(52);
  });
});

describe('pageTop', () => {
  const original = Platform.OS;
  afterEach(() => {
    Platform.OS = original;
  });

  it('keeps the kit status bar on Android when the device bar is shorter', () => {
    Platform.OS = 'android';
    expect(pageTop(24, false)).toBe(40);
    expect(pageTop(0, false)).toBe(40);
  });

  it('keeps the kit status bar on iPhone when there is no notch', () => {
    Platform.OS = 'ios';
    expect(pageTop(20, false)).toBe(54);
  });

  it('starts at the kit bar on iPhones with a Dynamic Island, whose inset is taller than the bar', () => {
    Platform.OS = 'ios';
    expect(pageTop(59, false)).toBe(54);
    expect(pageTop(62, false)).toBe(54);
  });

  it('follows a taller system inset on Android, such as a tall punch hole', () => {
    Platform.OS = 'android';
    expect(pageTop(48, false)).toBe(48);
  });

  it('uses only the system inset when the window is short, so a landscape phone keeps its room', () => {
    Platform.OS = 'android';
    expect(pageTop(0, true)).toBe(0);
    expect(pageTop(24, true)).toBe(24);
  });
});

describe('footerInset', () => {
  it('keeps the gutter under a button when there is no system inset', () => {
    expect(footerInset(0)).toBe(theme.space['4']);
  });

  it('uses the system inset when it is larger', () => {
    expect(footerInset(34)).toBe(34);
  });

  it('lifts the button to the screen clearance when the inset is smaller', () => {
    expect(footerInset(28, 34)).toBe(34);
    expect(footerInset(48, 34)).toBe(48);
  });
});

describe('clearanceAboveTabBar', () => {
  it('is the measured bar, the bottom inset and the section gap', () => {
    expect(clearanceAboveTabBar(64, 34)).toBe(64 + 34 + theme.space['6']);
  });

  it('grows with a taller bar so large text never hides the last row', () => {
    expect(clearanceAboveTabBar(96, 0)).toBe(96 + theme.space['6']);
  });
});

describe('sheet detents', () => {
  it('clamps to the window less the top inset and 8 dp', () => {
    expect(sheetClamp(800, 47)).toBe(800 - 47 - 8);
  });

  it('lets a content sheet size itself', () => {
    expect(sheetDetentHeight('content', 800, 47)).toBeUndefined();
  });

  it('makes medium half the window on a tall one', () => {
    expect(sheetDetentHeight('medium', 800, 47)).toBe(400);
  });

  it('clamps medium and large when the window is short', () => {
    expect(sheetDetentHeight('medium', 640, 24)).toBe(640 - 24 - 8);
    expect(sheetDetentHeight('large', 640, 24)).toBe(640 - 24 - 8);
  });

  it('makes large the clamp on a tall window', () => {
    expect(sheetDetentHeight('large', 900, 47)).toBe(900 - 47 - 8);
  });
});

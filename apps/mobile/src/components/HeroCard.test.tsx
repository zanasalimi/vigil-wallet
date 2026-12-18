import { render, screen } from '@testing-library/react-native';

import { theme } from '../theme';
import { HeroCard, heroCardTones, type HeroCardTone } from './HeroCard';

jest.mock('./GuardianMark', () => {
  const { View } = jest.requireActual<typeof import('react-native')>('react-native');
  return {
    GuardianMark: ({ mood, testID }: { mood: string; testID: string }) => (
      <View testID={testID} accessibilityValue={{ text: mood }} />
    ),
  };
});

const background: Record<HeroCardTone, string> = {
  neutral: theme.color.background['surface-1'],
  warning: theme.color.status['warning-bg'],
};

describe('HeroCard', () => {
  it.each(heroCardTones)('draws the %s card on its surface', async (tone) => {
    await render(
      <HeroCard
        tone={tone}
        lead={{ kind: 'eyes', mood: 'happy' }}
        title="Your wallet is backed up"
        subtitle="Words written down 2 Dec 2026"
        testID="hero"
      />,
    );
    expect(screen.getByTestId('hero')).toHaveStyle({
      backgroundColor: background[tone],
      borderRadius: theme.radius.hero,
    });
  });

  it('shows the guardian in the mood it is given', async () => {
    await render(
      <HeroCard lead={{ kind: 'eyes', mood: 'warn' }} title="Not backed up yet" subtitle="Soon" />,
    );
    expect(screen.getByTestId('hero-eyes', { includeHiddenElements: true })).toHaveProp(
      'accessibilityValue',
      { text: 'warn' },
    );
  });

  it('shows a chip with an icon for a status that is not about the guardian', async () => {
    await render(
      <HeroCard
        lead={{ kind: 'chip', icon: 'check', tone: 'safe' }}
        title="Backed up"
        subtitle="Words on paper"
        testID="hero"
      />,
    );
    expect(screen.getByTestId('hero-chip')).toHaveStyle({
      backgroundColor: theme.color.status.safe,
    });
  });

  it('reads as one item, title then line', async () => {
    await render(
      <HeroCard
        lead={{ kind: 'eyes', mood: 'happy' }}
        title="Title"
        subtitle="Line"
        testID="hero"
      />,
    );
    expect(screen.getByLabelText('Title. Line')).toBeOnTheScreen();
  });

  it('tints the line under the title amber on a warning card', async () => {
    await render(
      <HeroCard
        tone="warning"
        lead={{ kind: 'eyes', mood: 'warn' }}
        title="Title"
        subtitle="Line"
      />,
    );
    expect(screen.getByText('Line')).toHaveStyle({ color: theme.color.status['warning-text'] });
  });
});

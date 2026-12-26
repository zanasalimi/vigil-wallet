import { render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { Text } from 'react-native';

import { theme } from '../theme';
import { SettingsGroup } from './SettingsGroup';

describe('SettingsGroup', () => {
  it('keeps every row and separates them with a hairline, not the first', async () => {
    await render(
      <SettingsGroup testID="group">
        <Text>One</Text>
        <Text>Two</Text>
      </SettingsGroup>,
    );
    expect(screen.getByText('One')).toBeOnTheScreen();
    expect(screen.getByText('Two')).toBeOnTheScreen();
    // Two rows with one hairline between them.
    expect(screen.getByTestId('group').children).toHaveLength(3);
    expect(screen.getAllByTestId('settings-divider')).toHaveLength(1);
  });

  it('insets the hairline 16 from each side, as the kit draws it', async () => {
    await render(
      <SettingsGroup testID="group">
        <Text>One</Text>
        <Text>Two</Text>
      </SettingsGroup>,
    );
    const style = StyleSheet.flatten(screen.getByTestId('settings-divider').props['style']) as {
      backgroundColor: string;
      height: number;
      marginHorizontal: number;
    };
    expect(style.marginHorizontal).toBe(theme.space['4']);
    expect(style.backgroundColor).toBe(theme.color.border.hairline);
    expect(style.height).toBe(StyleSheet.hairlineWidth);
  });

  it('draws no hairline for a single row', async () => {
    await render(
      <SettingsGroup testID="group">
        <Text>One</Text>
      </SettingsGroup>,
    );
    expect(screen.queryByTestId('settings-divider')).toBeNull();
  });

  it('sits on the surface with the kit radius', async () => {
    await render(
      <SettingsGroup testID="group">
        <Text>One</Text>
      </SettingsGroup>,
    );
    const style = StyleSheet.flatten(screen.getByTestId('group').props['style']) as {
      backgroundColor: string;
      borderRadius: number;
    };
    expect(style.backgroundColor).toBe(theme.color.background['surface-1']);
    expect(style.borderRadius).toBe(theme.radius.tile);
  });
});

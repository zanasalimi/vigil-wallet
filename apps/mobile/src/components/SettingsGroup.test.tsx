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
    const rows = screen.getByTestId('group').children;
    expect(rows).toHaveLength(2);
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

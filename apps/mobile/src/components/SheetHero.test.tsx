import { render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';

import { SheetHero } from './SheetHero';

describe('SheetHero', () => {
  it('shows the lead, a heading and the sentence under it', async () => {
    await render(<SheetHero lead={<Text>lead</Text>} title="Add PEPE as hidden?" body="Why." />);
    expect(screen.getByText('lead')).toBeOnTheScreen();
    expect(screen.getByRole('header', { name: 'Add PEPE as hidden?' })).toBeOnTheScreen();
    expect(screen.getByText('Why.')).toBeOnTheScreen();
  });

  it('leaves the sentence out when there is none', async () => {
    await render(<SheetHero lead={<Text>lead</Text>} title="Only a title" />);
    expect(screen.getByRole('header', { name: 'Only a title' })).toBeOnTheScreen();
    expect(screen.queryByText('Why.')).toBeNull();
  });

  it('centres the title and the sentence', async () => {
    await render(<SheetHero lead={<Text>lead</Text>} title="Centred" body="Body" />);
    expect(screen.getByText('Centred')).toHaveStyle({ textAlign: 'center' });
    expect(screen.getByText('Body')).toHaveStyle({ textAlign: 'center' });
  });
});

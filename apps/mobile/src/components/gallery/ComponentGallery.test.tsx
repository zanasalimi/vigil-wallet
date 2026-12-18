import { fireEvent, render, screen } from '@testing-library/react-native';

import {
  bannerVariants,
  buttonSizes,
  buttonStates,
  buttonVariants,
  holdButtonSizes,
  holdButtonStates,
  holdButtonVariants,
  rowStates,
  rowVariants,
  textFieldStates,
} from '..';
import { ComponentGallery } from './ComponentGallery';

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: ({ children }: { children: React.ReactNode }) => children,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

// The gallery draws every variant in every state, so one render is heavy and several workers
// rendering it at once go well past the default 5 seconds.
jest.setTimeout(60_000);

const sections = [
  'Button',
  'Hold to confirm',
  'Row',
  'Text field',
  'Banner',
  'Guardian mark',
  'Skeleton',
  'Toast',
  'Sheet',
];

describe('ComponentGallery', () => {
  it('has every section', async () => {
    await render(<ComponentGallery />);
    for (const name of sections) {
      expect(screen.getByRole('header', { name })).toBeOnTheScreen();
    }
  });

  it('shows every button variant in every size and state', async () => {
    await render(<ComponentGallery />);
    for (const variant of buttonVariants) {
      expect(screen.getAllByRole('button', { name: `Button ${variant}` })).toHaveLength(
        buttonSizes.length * buttonStates.length,
      );
    }
  });

  it('shows every hold button variant in every size and state', async () => {
    await render(<ComponentGallery />);
    expect(screen.getAllByTestId('hold-progress')).toHaveLength(
      holdButtonVariants.length * holdButtonSizes.length * holdButtonStates.length,
    );
  });

  it('shows every row variant in every state', async () => {
    await render(<ComponentGallery />);
    for (const variant of rowVariants) {
      for (const state of rowStates) {
        expect(screen.getByText(`Row ${variant} ${state}`)).toBeOnTheScreen();
      }
    }
  });

  it('shows every text field state', async () => {
    await render(<ComponentGallery />);
    for (const state of textFieldStates) {
      expect(screen.getByLabelText(`Field ${state}`)).toBeOnTheScreen();
    }
  });

  it('shows every banner variant', async () => {
    await render(<ComponentGallery />);
    for (const variant of bannerVariants) {
      expect(screen.getByText(`Banner ${variant}`)).toBeOnTheScreen();
    }
  });

  it('opens a toast and a sheet on demand', async () => {
    await render(<ComponentGallery />);
    await fireEvent.press(screen.getByRole('button', { name: 'Show toast' }));
    expect(screen.getByTestId('toast')).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: 'Open sheet' }));
    expect(screen.getByTestId('sheet')).toBeOnTheScreen();
  });
});

describe('ComponentGallery newer components', () => {
  it('shows selection, vault and permission components', async () => {
    await render(<ComponentGallery />);
    expect(screen.getByText('Selection')).toBeOnTheScreen();
    expect(screen.getByText('Vaults')).toBeOnTheScreen();
    expect(screen.getByTestId('gallery-switch')).toBeOnTheScreen();
    expect(screen.getByTestId('gallery-vault-loading')).toBeOnTheScreen();
    expect(screen.getAllByRole('button', { name: 'Open settings' })).toHaveLength(2);
  });
});

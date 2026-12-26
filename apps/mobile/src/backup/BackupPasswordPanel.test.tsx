import { act, render, screen } from '@testing-library/react-native';

import { secretFieldHarness } from '../../test/fakes/secretField';
import { backupPasswordCopy } from '../copy/backup';
import { BackupPasswordPanel } from './BackupPasswordPanel';

jest.mock('../../modules/signer/secretField', () => ({
  VigilSecretField: jest.requireActual<typeof import('../../test/fakes/secretField')>(
    '../../test/fakes/secretField',
  ).FakeSecretField,
}));

beforeEach(() => {
  secretFieldHarness.reset();
});

async function mount(overrides: Partial<Parameters<typeof BackupPasswordPanel>[0]> = {}) {
  const props = {
    submitSignal: 0,
    frozen: false,
    onScore: jest.fn(),
    onAccepted: jest.fn(),
    onRefused: jest.fn(),
    ...overrides,
  };
  const view = await render(<BackupPasswordPanel {...props} />);
  return { props, view };
}

describe('BackupPasswordPanel', () => {
  it('asks the native field for the backup password with no button of its own', async () => {
    await mount({ submitSignal: 2 });
    expect(secretFieldHarness.latest()).toMatchObject({ purpose: 'backup_file', submitSignal: 2 });
    expect(secretFieldHarness.latest().submitLabel).toBeUndefined();
  });

  it('starts at the first words and follows the score the field reports', async () => {
    const { props } = await mount();
    expect(screen.getByText(backupPasswordCopy.strength[0])).toBeOnTheScreen();
    await act(() => {
      secretFieldHarness.state(false, 3);
    });
    expect(screen.getByText(backupPasswordCopy.strength[3])).toBeOnTheScreen();
    expect(props.onScore).toHaveBeenLastCalledWith(3);
  });

  it('keeps the meter still while the save runs and the field empties', async () => {
    const { props } = await mount({ frozen: true });
    await act(() => {
      secretFieldHarness.state(true, 0);
    });
    expect(props.onScore).not.toHaveBeenCalled();
  });

  it('starts over once a finished save lets go of the meter', async () => {
    const { props, view } = await mount({ frozen: false });
    await act(() => {
      secretFieldHarness.state(false, 4);
    });
    await view.rerender(<BackupPasswordPanel {...props} frozen />);
    await view.rerender(<BackupPasswordPanel {...props} frozen={false} />);
    expect(screen.getByText(backupPasswordCopy.strength[0])).toBeOnTheScreen();
    expect(props.onScore).toHaveBeenLastCalledWith(0);
  });

  it('says accepted on done and refused on anything else', async () => {
    const { props } = await mount();
    await act(() => {
      secretFieldHarness.emit({ outcome: 'done' });
    });
    expect(props.onAccepted).toHaveBeenCalledTimes(1);
    await act(() => {
      secretFieldHarness.emit({ outcome: 'weak' });
    });
    expect(props.onRefused).toHaveBeenCalledTimes(1);
  });

  it('never gives the page anything but a score and an outcome', async () => {
    await mount();
    expect(
      Object.keys(secretFieldHarness.latest()).some((key) =>
        /value|text|password|length/i.test(key),
      ),
    ).toBe(false);
  });
});

import { renderHook } from '@testing-library/react-native';

import { useRefreshOnFocus } from './useRefreshOnFocus';

describe('useRefreshOnFocus', () => {
  it('does not refresh on the first render, because the scan has just started', async () => {
    const refresh = jest.fn();
    await renderHook(() => {
      useRefreshOnFocus(refresh, true);
    });
    expect(refresh).not.toHaveBeenCalled();
  });

  it('refreshes each time the tab comes back into focus', async () => {
    const refresh = jest.fn();
    const view = await renderHook(
      ({ focused }: { focused: boolean }) => {
        useRefreshOnFocus(refresh, focused);
      },
      {
        initialProps: { focused: true },
      },
    );
    await view.rerender({ focused: false });
    expect(refresh).not.toHaveBeenCalled();
    await view.rerender({ focused: true });
    expect(refresh).toHaveBeenCalledTimes(1);
    await view.rerender({ focused: false });
    await view.rerender({ focused: true });
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it('refreshes when the first render was unfocused and focus arrives later', async () => {
    const refresh = jest.fn();
    const view = await renderHook(
      ({ focused }: { focused: boolean }) => {
        useRefreshOnFocus(refresh, focused);
      },
      {
        initialProps: { focused: false },
      },
    );
    await view.rerender({ focused: true });
    expect(refresh).toHaveBeenCalledTimes(1);
  });
});

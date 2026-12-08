import { act, renderHook } from '@testing-library/react-native';

import { createStore, useStore } from './store';

describe('createStore', () => {
  it('holds a value and notifies subscribers once per change', () => {
    const store = createStore({ count: 0 });
    const seen: number[] = [];
    const stop = store.subscribe(() => seen.push(store.get().count));
    store.set({ count: 1 });
    store.set((previous) => ({ count: previous.count + 1 }));
    stop();
    store.set({ count: 9 });
    expect(seen).toEqual([1, 2]);
  });

  it('skips notifying when the value is the same object', () => {
    const initial = { count: 0 };
    const store = createStore(initial);
    const listener = jest.fn();
    store.subscribe(listener);
    store.set(initial);
    expect(listener).not.toHaveBeenCalled();
  });

  it('passes every new value to the persistence hook', () => {
    const persisted: number[] = [];
    const store = createStore({ count: 0 }, (value) => persisted.push(value.count));
    store.set({ count: 4 });
    expect(persisted).toEqual([4]);
  });
});

describe('useStore', () => {
  it('re-renders only when the selected slice changes', async () => {
    const store = createStore({ a: 1, b: 1 });
    let renders = 0;
    const { result } = await renderHook(() => {
      renders += 1;
      return useStore(store, (value) => value.a);
    });
    expect(result.current).toBe(1);
    await act(() => {
      store.set({ a: 1, b: 2 });
    });
    expect(renders).toBe(1);
    await act(() => {
      store.set({ a: 2, b: 2 });
    });
    expect(result.current).toBe(2);
  });
});

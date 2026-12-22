import { createHolder } from './appHolder';

describe('createHolder', () => {
  it('builds once and returns the same value to every later mount', () => {
    const create = jest.fn(() => ({ shell: {} }));
    const get = createHolder(create);
    expect(get()).toBe(get());
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('keeps a falsy value instead of building it again', () => {
    const create = jest.fn(() => 0);
    const get = createHolder(create);
    get();
    get();
    expect(create).toHaveBeenCalledTimes(1);
  });
});

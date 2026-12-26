import { singleFlight } from './singleFlight';

function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe('singleFlight', () => {
  it('joins a second identical call to the one in flight', async () => {
    const gate = deferred<number>();
    const run = jest.fn<Promise<number>, [string]>(() => gate.promise);
    const call = singleFlight(run, (key: string) => key);
    const first = call('a');
    const second = call('a');
    expect(run).toHaveBeenCalledTimes(1);
    gate.resolve(7);
    await expect(Promise.all([first, second])).resolves.toEqual([7, 7]);
  });

  it('keeps different keys apart', () => {
    const run = jest.fn<Promise<number>, [string]>(() => new Promise<number>(() => undefined));
    const call = singleFlight(run, (key: string) => key);
    void call('a');
    void call('b');
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('starts again once the call has finished, whether it succeeded or failed', async () => {
    const run = jest
      .fn<Promise<number>, [string]>()
      .mockRejectedValueOnce(new Error('down'))
      .mockResolvedValue(2);
    const call = singleFlight(run, (key: string) => key);
    await expect(call('a')).rejects.toThrow('down');
    await expect(call('a')).resolves.toBe(2);
    expect(run).toHaveBeenCalledTimes(2);
  });
});

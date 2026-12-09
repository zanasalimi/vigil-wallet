import { parseImplementations } from './implementationList';

const proxy = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';
const implementation = '0x7b79995e5f793A07Bc00c21412e50Ecae098E7f9';
const body = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));

describe('parseImplementations', () => {
  it('reads proxy and implementation pairs', () => {
    expect(parseImplementations(body({ implementations: [{ proxy, implementation }] }))).toEqual([
      { proxy, implementation },
    ]);
  });

  it('keeps the mark of a delegation and ignores any other kind', () => {
    expect(
      parseImplementations(
        body({
          implementations: [
            { proxy, implementation, kind: 'delegation' },
            { proxy, implementation, kind: 'other' },
          ],
        }),
      ),
    ).toEqual([
      { proxy, implementation, kind: 'delegation' },
      { proxy, implementation },
    ]);
  });

  it('skips malformed entries and tolerates a missing field', () => {
    expect(
      parseImplementations(
        body({
          implementations: [{ proxy: 'x', implementation }, null, { proxy, implementation }],
        }),
      ),
    ).toHaveLength(1);
    expect(parseImplementations(body({}))).toEqual([]);
    expect(parseImplementations(new TextEncoder().encode('nope'))).toEqual([]);
  });
});

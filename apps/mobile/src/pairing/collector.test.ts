import { createCollector } from './collector';

const part = (index: number, total: number, body = 'AAAA') =>
  `vgp1:${String(index)}/${String(total)}:${body}`;

describe('frame part collector', () => {
  it('completes a single-part frame at once', () => {
    const collector = createCollector();
    expect(collector.add(part(1, 1))).toEqual({ kind: 'complete', parts: [part(1, 1)] });
  });

  it('reports progress while parts of a longer frame arrive in any order', () => {
    const collector = createCollector();
    expect(collector.add(part(2, 3))).toEqual({ kind: 'partial', have: 1, total: 3 });
    expect(collector.add(part(2, 3))).toEqual({ kind: 'partial', have: 1, total: 3 });
    expect(collector.add(part(3, 3))).toEqual({ kind: 'partial', have: 2, total: 3 });
    const done = collector.add(part(1, 3));
    expect(done).toEqual({ kind: 'complete', parts: [part(1, 3), part(2, 3), part(3, 3)] });
  });

  it('starts again when a part belongs to a frame of another size', () => {
    const collector = createCollector();
    collector.add(part(1, 3));
    expect(collector.add(part(1, 2))).toEqual({ kind: 'partial', have: 1, total: 2 });
  });

  it('ignores text that is not a frame part, without losing what it has', () => {
    const collector = createCollector();
    collector.add(part(1, 2));
    expect(collector.add('https://example.com')).toEqual({ kind: 'ignored' });
    expect(collector.add('vgp2:1/2:AAAA')).toEqual({ kind: 'ignored' });
    expect(collector.add('vgp1:0/2:AAAA')).toEqual({ kind: 'ignored' });
    expect(collector.add('vgp1:3/2:AAAA')).toEqual({ kind: 'ignored' });
    expect(collector.add('vgp1:2/2:AAAA')).toEqual({
      kind: 'complete',
      parts: [part(1, 2), 'vgp1:2/2:AAAA'],
    });
  });

  it('refuses frames with more parts than the format allows', () => {
    const collector = createCollector();
    expect(collector.add('vgp1:1/9:AAAA')).toEqual({ kind: 'ignored' });
  });

  it('treats a repeat of a part with different content as a different frame', () => {
    const collector = createCollector();
    collector.add(part(1, 2, 'AAAA'));
    expect(collector.add(part(1, 2, 'BBBB'))).toEqual({ kind: 'partial', have: 1, total: 2 });
  });

  it('forgets everything on reset', () => {
    const collector = createCollector();
    collector.add(part(1, 2));
    collector.reset();
    expect(collector.add(part(2, 2))).toEqual({ kind: 'partial', have: 1, total: 2 });
  });
});

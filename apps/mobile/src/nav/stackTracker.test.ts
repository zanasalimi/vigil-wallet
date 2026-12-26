import { createStackTracker } from './stackTracker';

describe('stack tracker', () => {
  it('records the path of each screen opened', () => {
    const tracker = createStackTracker();
    tracker.visit('/');
    tracker.visit('/send');
    tracker.visit('/send/review');
    expect(tracker.get()).toEqual(['/', '/send', '/send/review']);
  });

  it('pops when the person goes back to the screen below', () => {
    const tracker = createStackTracker();
    ['/', '/send', '/send/review', '/send'].forEach((path) => {
      tracker.visit(path);
    });
    expect(tracker.get()).toEqual(['/', '/send']);
  });

  it('ignores a repeat of the current path', () => {
    const tracker = createStackTracker();
    tracker.visit('/');
    tracker.visit('/');
    expect(tracker.get()).toEqual(['/']);
  });

  it('starts over after a clear', () => {
    const tracker = createStackTracker();
    tracker.visit('/');
    tracker.visit('/send');
    tracker.clear();
    expect(tracker.get()).toEqual([]);
  });
});

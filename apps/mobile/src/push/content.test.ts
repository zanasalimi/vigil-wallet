import { readFileSync, readdirSync } from 'fs';
import { join } from 'path';

import { alertNotification } from './content';

describe('alert notification', () => {
  it('is one fixed string with no room for an alert detail', () => {
    expect(alertNotification).toEqual({
      title: 'Vigil',
      body: 'Vigil has a new alert',
      channelId: 'security-alerts',
      channelName: 'Security alerts',
    });
    expect(Object.isFrozen(alertNotification)).toBe(true);
  });

  it('is never built from a template or a call in the push modules', () => {
    const files = readdirSync(__dirname).filter(
      (name) => name.endsWith('.ts') && !name.endsWith('.test.ts'),
    );
    for (const name of files) {
      const source = readFileSync(join(__dirname, name), 'utf8');
      expect(source).not.toMatch(/showAlertNotification\([^)]/);
      expect(source).not.toMatch(/body:\s*`/);
    }
  });
});

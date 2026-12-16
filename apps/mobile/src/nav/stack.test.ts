import { holdsSecret, isKnownRoute, parentOf } from './routes';
import { maxSavedRoutes, stackToRestore, stackToSave } from './stack';

describe('saved stack', () => {
  it('drops screens that hold a secret or a signing request', () => {
    expect(stackToSave(['/', '/pair', '/settings', '/handover'])).toEqual(['/', '/settings']);
  });

  it('drops routes the table does not know, so a stored value cannot open a screen', () => {
    expect(stackToSave(['/', '/gallery', '/settings'])).toEqual(['/', '/settings']);
  });

  it('keeps a fixed number of routes, the newest', () => {
    const many = Array.from({ length: 12 }, () => '/token');
    expect(stackToSave(many)).toHaveLength(maxSavedRoutes);
  });

  it('always restores a stack that begins at Home', () => {
    expect(stackToRestore([])).toEqual(['/']);
    expect(stackToRestore(['/settings', '/backup'])).toEqual(['/', '/settings', '/backup']);
  });

  it('refuses anything stored that is not a known, safe route', () => {
    expect(stackToRestore(['/pair', 'javascript:1', '/wc', '/token'])).toEqual(['/', '/token']);
  });

  it('gives the same shape for an empty store as for a full one', () => {
    expect(stackToRestore([])[0]).toBe(stackToRestore(['/token'])[0]);
  });
});

describe('route table', () => {
  it('knows its parents and marks secret routes', () => {
    expect(isKnownRoute('/backup')).toBe(true);
    expect(isKnownRoute('/nope')).toBe(false);
    expect(holdsSecret('/handover')).toBe(true);
    expect(holdsSecret('/token')).toBe(false);
    expect(parentOf('/second-password')).toBe('/advanced-security');
    expect(parentOf('/second-password-new')).toBe('/second-password');
    expect(parentOf('/second-wallet')).toBe('/advanced-security');
    expect(parentOf('/change-password')).toBe('/settings');
    expect(holdsSecret('/second-password-new')).toBe(true);
    expect(holdsSecret('/second-password-set')).toBe(true);
    expect(holdsSecret('/second-password')).toBe(false);
    expect(parentOf('/')).toBeNull();
    expect(parentOf('/nope')).toBe('/');
  });
});

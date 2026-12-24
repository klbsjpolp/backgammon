import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadMode, saveMode } from './savedMode';

beforeEach(() => localStorage.clear());
afterEach(() => vi.restoreAllMocks());

describe('the saved mode', () => {
  it('reopens a shared game, and the AI after anything else', () => {
    expect(loadMode()).toBe('local');
    saveMode('shared');
    expect(loadMode()).toBe('shared');
    saveMode('online');
    expect(loadMode()).toBe('local');
  });

  it('opens on the AI when storage refuses to be read', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError');
    });
    expect(loadMode()).toBe('local');
  });

  it('carries on when storage refuses to be written', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('quota', 'QuotaExceededError');
    });
    expect(() => saveMode('shared')).not.toThrow();
  });
});

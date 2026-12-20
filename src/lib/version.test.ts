import { describe, expect, it } from 'vitest'
import { versionDate, versionStatus } from './version'

describe('app version', () => {
  it('is the latest when the site serves the same version', () => {
    expect(versionStatus('7ce4ab5', { version: '7ce4ab5', builtAt: '2026-12-20T19:42:00Z' })).toBe('latest')
  })

  it('is out of date when the site serves a different one', () => {
    expect(versionStatus('7ce4ab5', { version: 'a1b2c3d' })).toBe('outdated')
  })

  it("doesn't know when it can't tell", () => {
    for (const served of [null, {}, { version: '' }, { version: 42 }, '<!doctype html>', { version: 'unknown' }]) {
      expect(versionStatus('7ce4ab5', served)).toBe('unknown')
    }
    expect(versionStatus('unknown', { version: '7ce4ab5' })).toBe('unknown')
  })

  it('shows when the version was built', () => {
    expect(versionDate('2026-12-20T19:42:00')).toBe('20 Dec, 19:42')
    expect(versionDate('nonsense')).toBe('')
  })
})

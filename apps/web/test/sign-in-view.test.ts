import { describe, expect, it } from 'vitest'
import { passkeyHint, passwordOnly } from '../app/utils/sign-in-view'

describe('Settings, Sign-in: what to show', () => {
  const nothing = { google: 'off' as const, address: null, problem: null, passkeys: 0 }

  it('is one line when the password is the only way in and nothing is half set up', () => {
    expect(passwordOnly(nothing)).toBe(true)
  })

  it('shows the list as soon as anything else is on, broken or left over', () => {
    expect(passwordOnly({ ...nothing, google: 'on' })).toBe(false)
    expect(passwordOnly({ ...nothing, google: 'problem' })).toBe(false)
    expect(passwordOnly({ ...nothing, address: 'https://relio.example' })).toBe(false)
    expect(passwordOnly({ ...nothing, problem: 'PUBLIC_URL must be an address such as https://relio.example, with nothing after it.' })).toBe(false)
    // A passkey made before PUBLIC_URL was taken away can still be removed.
    expect(passwordOnly({ ...nothing, passkeys: 1 })).toBe(false)
  })

  it('says what stops a passkey being added, naming the setting to change', () => {
    const at = { address: 'https://relio.example', problem: null, here: 'https://relio.example', supported: true }
    expect(passkeyHint(at)).toBeNull()
    expect(passkeyHint({ ...at, address: null })).toBe('Passkeys need PUBLIC_URL set to an https address.')
    expect(passkeyHint({ ...at, here: 'http://127.0.0.1:3100' })).toBe('Passkeys work when Relio is opened at https://relio.example.')
    expect(passkeyHint({ ...at, supported: false })).toBe('This browser cannot use passkeys.')
    expect(passkeyHint({ ...at, address: null, problem: 'PUBLIC_URL is wrong.' })).toBe('PUBLIC_URL is wrong.')
  })

  it('stays quiet until the page knows its own address', () => {
    expect(passkeyHint({ address: 'https://relio.example', problem: null, here: null, supported: true })).toBeNull()
  })
})

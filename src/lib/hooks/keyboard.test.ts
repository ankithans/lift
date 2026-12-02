import { describe, expect, it } from 'vitest'
import { isBareKey, keyboardInset } from './keyboard'

describe('keyboardInset', () => {
  it('is the part of the window the keyboard covers', () => {
    expect(keyboardInset({ innerHeight: 800, height: 480, offsetTop: 0 })).toBe(320)
    expect(keyboardInset({ innerHeight: 800, height: 480, offsetTop: 40 })).toBe(280)
  })
  it('ignores a browser bar sliding in, and a browser with no visual viewport', () => {
    expect(keyboardInset({ innerHeight: 800, height: 760, offsetTop: 0 })).toBe(0)
    expect(keyboardInset(null)).toBe(0)
  })
})

describe('isBareKey', () => {
  const press = (over: Partial<Parameters<typeof isBareKey>[0]>) => ({
    key: 'q',
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    target: { tagName: 'BODY' },
    ...over,
  })
  it('takes the key on the page, in either case', () => {
    expect(isBareKey(press({}), 'q')).toBe(true)
    expect(isBareKey(press({ key: 'Q' }), 'q')).toBe(true)
  })
  it('leaves typing and shortcuts alone', () => {
    expect(isBareKey(press({ target: { tagName: 'INPUT' } }), 'q')).toBe(false)
    expect(isBareKey(press({ target: { tagName: 'DIV', isContentEditable: true } }), 'q')).toBe(false)
    expect(isBareKey(press({ metaKey: true }), 'q')).toBe(false)
    expect(isBareKey(press({ key: 'w' }), 'q')).toBe(false)
  })
})

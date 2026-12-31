import { reloadFont } from './FontFunctions'

describe('reloadFont', () => {
  const propertyName = '--sn-stylekit-editor-font-family'

  beforeEach(() => {
    document.documentElement.style.removeProperty(propertyName)
    document.documentElement.classList.remove('monospace-font')
  })

  it('applies the monospace font and class', () => {
    reloadFont(true)

    expect(document.documentElement.style.getPropertyValue(propertyName)).toBe('var(--sn-stylekit-monospace-font)')
    expect(document.documentElement.classList.contains('monospace-font')).toBe(true)
  })

  it('applies the sans-serif font for undefined/false without the monospace class', () => {
    reloadFont(true)
    reloadFont(undefined)

    expect(document.documentElement.style.getPropertyValue(propertyName)).toBe('var(--sn-stylekit-sans-serif-font)')
    expect(document.documentElement.classList.contains('monospace-font')).toBe(false)

    reloadFont(false)
    expect(document.documentElement.style.getPropertyValue(propertyName)).toBe('var(--sn-stylekit-sans-serif-font)')
    expect(document.documentElement.classList.contains('monospace-font')).toBe(false)
  })

  it('does not rewrite the DOM when the font has not changed', () => {
    const setPropertySpy = jest.spyOn(document.documentElement.style, 'setProperty')
    const toggleSpy = jest.spyOn(document.documentElement.classList, 'toggle')

    reloadFont(true)
    reloadFont(true)
    reloadFont(true)

    expect(setPropertySpy).toHaveBeenCalledTimes(1)
    expect(toggleSpy).toHaveBeenCalledTimes(1)

    reloadFont(false)
    reloadFont(false)

    expect(setPropertySpy).toHaveBeenCalledTimes(2)
    expect(toggleSpy).toHaveBeenCalledTimes(2)
  })
})

import { readFileSync } from 'fs'
import { join } from 'path'

const Z_INDEX_NAMES = [
  'editor-content',
  'editor-title-bar',
  'resizer-overlay',
  'component-view',
  'panel-resizer',
  'dropdown-menu',
  'footer-bar',
  'footer-bar-item',
  'footer-bar-item-panel',
  'preferences',
  'purchase-flow',
  'lock-screen',
  'modal',
  'toast',
  'tooltip',
]

const tailwindCss = readFileSync(join(__dirname, 'tailwind.css'), 'utf8')
const mainScss = readFileSync(join(__dirname, '_main.scss'), 'utf8')

describe('tailwind z-index utilities', () => {
  it('does not define self-referential --z-index-* vars', () => {
    const selfReferential = tailwindCss.match(/--z-index-[a-z-]+:\s*var\(--z-index-[a-z-]+\)/g) ?? []
    expect(selfReferential).toEqual([])
  })

  it('does not hardcode --z-index-* values in the Tailwind theme', () => {
    const literals = tailwindCss.match(/--z-index-[a-z-]+:\s*\d+/g) ?? []
    expect(literals).toEqual([])
  })

  it.each(Z_INDEX_NAMES)('maps z-%s to the _main.scss var', (name) => {
    expect(tailwindCss).toContain(`@utility z-${name}`)
    expect(tailwindCss).toContain(`z-index: var(--z-index-${name})`)
    expect(mainScss).toMatch(new RegExp(`--z-index-${name}:\\s*\\d+;`))
  })
})

export const reloadFont = (monospaceFont?: boolean) => {
  const root = document.querySelector(':root') as HTMLElement
  const propertyName = '--sn-stylekit-editor-font-family'
  const desiredValue = monospaceFont ? 'var(--sn-stylekit-monospace-font)' : 'var(--sn-stylekit-sans-serif-font)'

  /**
   * Only touch the DOM when the applied font actually changes. Writing the
   * same custom property/class to :root forces a full-document style
   * recalculation, which made every note switch recalculate styles twice
   * (sans-serif first, then the real preference).
   */
  if (root.style.getPropertyValue(propertyName) !== desiredValue) {
    root.style.setProperty(propertyName, desiredValue)
  }

  const desiredClass = monospaceFont === true
  if (document.documentElement.classList.contains('monospace-font') !== desiredClass) {
    document.documentElement.classList.toggle('monospace-font', desiredClass)
  }
}

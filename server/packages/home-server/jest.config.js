// eslint-disable-next-line @typescript-eslint/no-var-requires
const base = require('../../jest.config')
const { defaults: tsjPreset } = require('ts-jest/presets')

module.exports = {
  ...base,
  transform: {
    ...tsjPreset.transform,
  },
  coverageThreshold: {
    global: {
      branches: 80,
      functions: 100,
      lines: 85,
      statements: 85,
    },
  },
  coveragePathIgnorePatterns: ['/Bootstrap/', '/Infra/'],
}

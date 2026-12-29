module.exports = function (api) {
  api.cache.forever()

  return {
    presets: [['@babel/preset-env', { targets: { chrome: '80', safari: '11' } }]],
  }
}

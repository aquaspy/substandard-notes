module.exports = () => {
  return {
    entry: './src/index.ts',
    mode: 'production',
    devtool: 'source-map',
    optimization: {
      minimize: false,
    },
    output: {
      filename: 'index.js',
      libraryTarget: 'umd',
      umdNamedDefine: true,
    },
    resolve: {
      fallback: {
        crypto: false,
        path: false,
      },
      extensions: ['.js', '.jsx', '.ts'],
    },
    module: {
      rules: [
        {
          loader: 'babel-loader',
          options: {
            presets: [['@babel/preset-env', { targets: { chrome: '80', safari: '11' } }], ['@babel/preset-react', { runtime: 'classic' }]],
          },
        },
        {
          test: /\.svg$/i,
          use: [{ loader: '@svgr/webpack', options: { babel: false } }],
        },
      ],
    },
  }
}

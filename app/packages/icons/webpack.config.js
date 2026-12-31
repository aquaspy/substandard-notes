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
    /**
     * SVGR-generated icon components import react. Keep it external so the
     * icons bundle does not embed a second copy of React: consuming bundlers
     * (web/desktop/mobile webpack builds) supply their single React via the
     * CommonJS/AMD branch, and script-tag consumers get the React global.
     */
    externals: {
      react: {
        commonjs: 'react',
        commonjs2: 'react',
        amd: 'react',
        root: 'React',
      },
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

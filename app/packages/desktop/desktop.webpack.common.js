const env = process.env.NODE_ENV ?? 'production'
require('dotenv').config({
  path: `.env.public.${env}`,
})

const path = require('path')
const CopyPlugin = require('copy-webpack-plugin')
const webpack = require('webpack')
const { DefinePlugin } = require('webpack')
const TerserPlugin = require('terser-webpack-plugin')

module.exports = function ({ onlyTranspileTypescript = false, experimentalFeatures = false } = {}) {
  const moduleConfig = {
    rules: [
      {
        test: /\.ts$/,
        use: [
          'babel-loader',
          {
            loader: 'ts-loader',
            options: {
              transpileOnly: onlyTranspileTypescript,
            },
          },
        ],
      },
      {
        test: /\.js$/,
        exclude: /node_modules/,
        loader: 'babel-loader',
      },
      {
        sideEffects: true,
        test: /\.(png|html)$/i,
        loader: 'file-loader',
        options: {
          name: '[name].[ext]',
        },
      },
    ],
  }

  const resolve = {
    extensions: ['.ts', '.js'],
    alias: {
      'node:crypto': path.resolve(__dirname, '../../shims/node-crypto.cjs'),
      '@web': path.resolve(__dirname, '../web/src/javascripts'),
    },
  }

  const EXPERIMENTAL_FEATURES = JSON.stringify(experimentalFeatures)

  const electronMainConfig = {
    entry: {
      index: './app/index.ts',
    },
    output: {
      path: path.resolve(__dirname, 'app', 'dist'),
      filename: 'index.js',
    },
    devtool: 'inline-cheap-source-map',
    target: 'electron-main',
    node: {
      __dirname: false,
    },
    resolve,
    module: moduleConfig,
    optimization: {
      minimizer: [
        new TerserPlugin({
          exclude: ['web', 'node_modules'],
        }),
      ],
    },
    plugins: [
      new DefinePlugin({
        EXPERIMENTAL_FEATURES,
      }),
      new CopyPlugin({
        patterns: [
          {
            from: '../web/dist',
            to: 'web',
            // copy-webpack-plugin v14 does not honor globOptions.ignore here
            // (9.1 MB of .map files leaked into app/dist/web and the app.asar),
            // so filter the resource path directly.
            filter: (resourcePath) => !resourcePath.endsWith('.map'),
          },
          {
            from: 'app/stylesheets/renderer.css',
            to: 'stylesheets/renderer.css',
          },
          {
            from: 'app/icon',
            to: 'icon',
          },
          {
            from: 'locales',
            to: 'locales',
          },
        ],
      }),
    ],
  }

  const rendererOutputPath = path.resolve(__dirname, 'app', 'dist', 'javascripts', 'renderer')

  const createRendererDefinePlugin = () =>
    new webpack.DefinePlugin({
      DEFAULT_SYNC_SERVER: JSON.stringify(process.env.DEFAULT_SYNC_SERVER || 'https://substandardnotes.com/api'),
      PURCHASE_URL: JSON.stringify(process.env.PURCHASE_URL),
      PLANS_URL: JSON.stringify(process.env.PLANS_URL),
      DASHBOARD_URL: JSON.stringify(process.env.DASHBOARD_URL),
      EXPERIMENTAL_FEATURES,
      WEBSOCKET_URL: JSON.stringify(process.env.WEBSOCKET_URL),
      ENABLE_UNFINISHED_FEATURES: JSON.stringify(process.env.ENABLE_UNFINISHED_FEATURES),
    })

  // The preload runs in Node-capable context and requires 'electron' directly,
  // so it keeps the electron-preload target with the electron external.
  const electronPreloadConfig = {
    entry: {
      preload: './app/javascripts/Renderer/Preload.ts',
    },
    output: {
      path: rendererOutputPath,
      publicPath: '/',
    },
    target: 'electron-preload',
    devtool: 'inline-cheap-source-map',
    node: {
      __dirname: false,
    },
    resolve,
    module: moduleConfig,
    externals: {
      electron: 'commonjs electron',
    },
    plugins: [createRendererDefinePlugin()],
  }

  // The renderer runs sandboxed with nodeIntegration disabled, so its bundle
  // must never contain a free require(). The electron-renderer target would
  // externalize node:* built-ins before resolve.alias can shim them, so use
  // the web target: the node:crypto alias applies and no electron external
  // is emitted.
  const electronRendererConfig = {
    entry: {
      renderer: './app/javascripts/Renderer/Renderer.ts',
      'buffer-polyfill': './app/javascripts/Renderer/BufferPolyfill.ts',
    },
    output: {
      path: rendererOutputPath,
      publicPath: '/',
    },
    target: 'web',
    devtool: 'inline-cheap-source-map',
    node: {
      __dirname: false,
    },
    resolve,
    module: moduleConfig,
    plugins: [createRendererDefinePlugin()],
  }
  return [electronMainConfig, electronPreloadConfig, electronRendererConfig]
}

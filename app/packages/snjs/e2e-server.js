#!/usr/bin/env node

/* Used for running mocha tests and golden browser checks */
const connect = require('connect')
const serveStatic = require('serve-static')
const path = require('path')

const LOCAL_VENDOR_FILES = {
  '/mocha/vendor/chai.js': require.resolve('chai/chai.js'),
  '/mocha/vendor/chai-subset.js': require.resolve('chai-subset/lib/chai-subset.js'),
  '/mocha/vendor/mocha.js': require.resolve('mocha/mocha.js'),
  '/mocha/vendor/regenerator-runtime.js': require.resolve('regenerator-runtime/runtime.js'),
  '/mocha/vendor/sinon.js': require.resolve('sinon/pkg/sinon.js'),
  '/mocha/vendor/sncrypto-web.js': path.resolve(__dirname, '../sncrypto-web/dist/sncrypto-web.js'),
}

function createTestServer() {
  const app = connect()

  app.use((request, response, next) => {
    const urlPath = decodeURIComponent(new URL(request.url, 'http://localhost').pathname)
    const filePath = LOCAL_VENDOR_FILES[urlPath]
    if (!filePath) {
      next()
      return
    }
    response.setHeader('Cache-Control', 'no-store')
    require('fs').createReadStream(filePath)
      .on('error', () => {
        response.statusCode = 404
        response.end('not found')
      })
      .pipe(response)
  })

  app.use(serveStatic(__dirname))
  return app
}

module.exports = { createTestServer, LOCAL_VENDOR_FILES }

if (require.main === module) {
  const isDev = process.argv[2] === '--dev'
  const port = isDev ? 9002 : 9001

  createTestServer().listen(port, () => {
    const url = `http://localhost:${port}/mocha/test.html`
    console.log(`Test Server Started on ${url}`)
    if (!isDev) {
      const start = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'start' : 'xdg-open'
      require('child_process').exec(start + ' ' + url)
    }
  })
}

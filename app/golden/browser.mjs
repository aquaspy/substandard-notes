import { createRequire } from 'node:module'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
export const APP_ROOT = path.resolve(HERE, '..')
const REPO_ROOT = path.resolve(APP_ROOT, '..')

const require = createRequire(import.meta.url)
const { chromium } = require(path.join(REPO_ROOT, 'scripts/e2e/node_modules/playwright-core'))

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
}

const ALLOWED_PREFIXES = [
  '/golden/',
  '/packages/sncrypto-web/dist/',
  '/packages/snjs/dist/',
  '/packages/snjs/mocha/lib/',
]

export async function startStaticServer() {
  const server = http.createServer((request, response) => {
    const urlPath = decodeURIComponent(new URL(request.url, 'http://localhost').pathname)
    if (!ALLOWED_PREFIXES.some((prefix) => urlPath.startsWith(prefix))) {
      response.writeHead(404)
      response.end('not found')
      return
    }

    const filePath = path.resolve(APP_ROOT, `.${urlPath}`)
    if (!filePath.startsWith(APP_ROOT + path.sep)) {
      response.writeHead(403)
      response.end('forbidden')
      return
    }

    fs.readFile(filePath, (error, data) => {
      if (error) {
        response.writeHead(404)
        response.end('not found')
        return
      }
      response.writeHead(200, {
        'content-type': MIME[path.extname(filePath)] || 'application/octet-stream',
        'cache-control': 'no-store',
      })
      response.end(data)
    })
  })

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  return {
    origin: `http://localhost:${address.port}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  }
}

function resolveChromePath() {
  const candidates = [
    process.env.CHROME_PATH,
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/opt/google/chrome/chrome',
  ].filter(Boolean)
  const found = candidates.find((candidate) => fs.existsSync(candidate))
  if (!found) {
    throw new Error(`No Chromium/Chrome executable found. Tried: ${candidates.join(', ')}`)
  }
  return found
}

export async function launchBrowser() {
  const browser = await chromium.launch({
    executablePath: resolveChromePath(),
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  })
  return browser
}

export async function openGoldenPage(browser, origin, allowedOrigins = []) {
  const context = await browser.newContext()
  const page = await context.newPage()
  const errors = []
  const externalRequests = []
  const allowed = new Set([origin, ...allowedOrigins])
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => {
    if (message.type() === 'error') {
      console.error(`[browser] ${message.text()}`)
    }
  })
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url())
    if (!allowed.has(url.origin)) {
      externalRequests.push(route.request().url())
      route.abort()
      return
    }
    route.continue()
  })
  await page.goto(`${origin}/golden/page.html`, { waitUntil: 'load' })
  return { context, page, errors, externalRequests }
}

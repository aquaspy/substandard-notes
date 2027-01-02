#!/usr/bin/env node
/**
 * Installs an Android APK, launches the app, waits for the login screen and
 * fails if the process dies or logcat shows a crash.
 *
 * Targets the Kotlin + WebView shell (android/): activity
 * com.substandardnotes/.MainActivity, WebView served from
 * https://appassets.androidplatform.net via WebViewAssetLoader, and the
 * WebView CDP socket (webview_devtools_remote_<pid>) for debug builds.
 *
 * Usage:
 *   node scripts/e2e/android-launch.mjs [--apk <path>] [--variant debug|release] [--screenshot <path>]
 *
 * Without --apk, defaults to
 *   android/app/build/outputs/apk/prod/<variant>/app-prod-<variant>.apk
 *
 * Environment:
 *   ADB_PATH      default "adb"
 *   ADB_SERIAL    optional device serial
 *   E2E_LOG       default /tmp/opencode/android-launch.log
 */
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import puppeteer from 'puppeteer-core'

const APP_ID = 'com.substandardnotes'
const ACTIVITY = `${APP_ID}/.MainActivity`
const LOG = process.env.E2E_LOG || '/tmp/opencode/android-launch.log'
const ADB = process.env.ADB_PATH || 'adb'
const CDP_PORT = 9223
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')

fs.mkdirSync(path.dirname(LOG), { recursive: true })
fs.writeFileSync(LOG, '')

function log(...parts) {
  const line = `[${new Date().toISOString()}] ${parts.join(' ')}`
  fs.appendFileSync(LOG, `${line}\n`)
  console.log(line)
}

function parseArgs(argv) {
  const args = {}
  for (let index = 0; index < argv.length; index += 1) {
    const key = argv[index]
    if (key.startsWith('--')) {
      args[key.slice(2)] = argv[index + 1]
      index += 1
    }
  }
  return args
}

const args = parseArgs(process.argv.slice(2))
const variant = args.variant || process.env.APK_VARIANT || 'debug'
const defaultApkPath = path.join(
  REPO_ROOT,
  'android',
  'app',
  'build',
  'outputs',
  'apk',
  'prod',
  variant,
  `app-prod-${variant}.apk`,
)
const apkPath = args.apk || process.env.APK_PATH || defaultApkPath
const screenshotPath =
  args.screenshot ||
  process.env.ANDROID_LAUNCH_SCREENSHOT ||
  path.join(process.env.SHOTS_DIR || '/tmp/opencode', `android-launch-${variant}.png`)

if (!apkPath || !fs.existsSync(apkPath)) {
  console.error(`Missing APK: ${apkPath || '(none)'}`)
  process.exit(1)
}

const serial = process.env.ADB_SERIAL || (args.serial ?? undefined)
const adbPrefix = serial ? ['-s', serial] : []

function adb(argv, options = {}) {
  return execFileSync(ADB, [...adbPrefix, ...argv], {
    encoding: 'utf8',
    timeout: options.timeout || 60_000,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
}

function tryAdb(argv) {
  try {
    return adb(argv)
  } catch {
    return undefined
  }
}

function httpJson(url) {
  return new Promise((resolve, reject) => {
    const request = http.get(url, { timeout: 2_000 }, (response) => {
      let body = ''
      response.on('data', (chunk) => (body += chunk.toString()))
      response.on('end', () => {
        try {
          resolve(JSON.parse(body))
        } catch (error) {
          reject(error)
        }
      })
    })
    request.on('error', reject)
    request.on('timeout', () => {
      request.destroy(new Error('timeout'))
    })
  })
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function processAlive() {
  return Boolean(tryAdb(['shell', 'pidof', APP_ID])?.trim())
}

function crashLines() {
  const logcat = tryAdb(['logcat', '-d']) || ''
  return logcat
    .split('\n')
    .filter((line) => /TypeError|ReactSharedInternals|FATAL EXCEPTION|Unhandled JS Exception|ANR in /i.test(line))
}

let browser
let forwarded = false
try {
  log(`variant=${variant} apk=${apkPath}`)
  adb(['wait-for-device'], { timeout: 120_000 })

  const install = adb(['install', '-r', '-d', apkPath], { timeout: 180_000 })
  log('install', install.trim().split('\n').slice(-1)[0] || 'ok')
  if (!/Success/i.test(install)) {
    throw new Error(`adb install did not report success:\n${install}`)
  }

  tryAdb(['logcat', '-c'])
  tryAdb(['shell', 'am', 'force-stop', APP_ID])
  adb(['shell', 'am', 'start', '-W', '-n', ACTIVITY], { timeout: 60_000 })
  log('launched', ACTIVITY)

  let pid = ''
  const startedAt = Date.now()
  const deadline = startedAt + 60_000
  const cdpDeadline = variant === 'release' ? startedAt + 8_000 : deadline
  let loginDetected = false
  let lastText = ''
  let cdpAvailable = false

  while (Date.now() < deadline) {
    if (!cdpAvailable && Date.now() > cdpDeadline && variant === 'release') {
      break
    }
    pid = tryAdb(['shell', 'pidof', APP_ID])?.trim() || ''
    if (!pid) {
      throw new Error('app process died during startup')
    }

    if (!forwarded) {
      tryAdb(['forward', `tcp:${CDP_PORT}`, `localabstract:webview_devtools_remote_${pid}`])
      forwarded = true
    }

    if (!browser) {
      try {
        const targets = await httpJson(`http://127.0.0.1:${CDP_PORT}/json`)
        if (Array.isArray(targets) && targets.length > 0) {
          cdpAvailable = true
          browser = await puppeteer.connect({ browserURL: `http://127.0.0.1:${CDP_PORT}`, defaultViewport: null })
        }
      } catch {
        // WebView debugging may still be starting or disabled in release builds.
      }
    }

    if (browser) {
      const pages = await browser.pages()
      const page =
        pages.find((candidate) => /appassets\.androidplatform\.net|index\.html|Web\.bundle/i.test(candidate.url())) ||
        pages[0]
      if (page) {
        lastText = await page.evaluate(() => document.body?.innerText || '').catch(() => '')
        if (/Sign in|Create free account|Sign in or register|Open account menu/i.test(lastText)) {
          loginDetected = true
          break
        }
      }
    }

    const crashes = crashLines()
    if (crashes.length > 0) {
      throw new Error(`crash detected in logcat:\n${crashes.join('\n')}`)
    }
    await sleep(500)
  }

  if (!loginDetected && cdpAvailable) {
    throw new Error(`login screen not reached within 60s; last page text: ${lastText.slice(0, 400)}`)
  }

  if (!loginDetected && !cdpAvailable) {
    // Release builds can have WebView debugging disabled. Give the WebView time
    // to render, then require the process and activity to stay healthy.
    log('WebView DevTools unavailable; falling back to process/activity/logcat checks')
    await sleep(10_000)
  } else {
    await sleep(2_000)
  }

  pid = tryAdb(['shell', 'pidof', APP_ID])?.trim() || ''
  if (!pid) {
    throw new Error('app process is not running after launch')
  }

  const focus = tryAdb(['shell', 'dumpsys', 'activity', 'activities']) || ''
  if (!focus.includes(APP_ID) || !/topResumedActivity=.*com\.substandardnotes/.test(focus)) {
    throw new Error('app activity is not the top resumed activity')
  }

  const crashes = crashLines()
  if (crashes.length > 0) {
    throw new Error(`crash detected in logcat after launch:\n${crashes.join('\n')}`)
  }

  fs.mkdirSync(path.dirname(screenshotPath), { recursive: true })
  const screenshot = execFileSync(ADB, [...adbPrefix, 'exec-out', 'screencap', '-p'], {
    timeout: 60_000,
    maxBuffer: 32 * 1024 * 1024,
  })
  fs.writeFileSync(screenshotPath, screenshot)
  const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  if (screenshot.length < 1000 || !screenshot.subarray(0, 8).equals(PNG_MAGIC)) {
    throw new Error('screenshot is empty or not a valid PNG')
  }

  log(`loginDetected=${loginDetected} cdp=${cdpAvailable} pid=${pid} screenshot=${screenshotPath}`)
  log(`ANDROID LAUNCH OK (${variant})`)
  if (browser) await browser.disconnect()
  browser = undefined
} catch (error) {
  log(`ANDROID LAUNCH FAIL (${variant})`, error?.stack || String(error))
  process.exitCode = 1
} finally {
  if (browser) await browser.disconnect().catch(() => {})
  if (forwarded) tryAdb(['forward', '--remove', `tcp:${CDP_PORT}`])
}

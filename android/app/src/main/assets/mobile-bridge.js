/*
 * Substandard Notes — native Android bridge (Kotlin + WebView).
 *
 * Installs window.reactNativeDevice (the MobileDeviceInterface contract the web app
 * expects, same shape the React Native shell injected) and window.ReactNativeWebView.
 * Loaded from mobile-index.html BEFORE app.js.
 *
 * Transport:
 *   JS -> Kotlin : window.MobileBridge.invoke(functionName, argsJson, messageId)
 *                  (@JavascriptInterface, origin-validated on the Kotlin side)
 *   Kotlin -> JS : window.__snMobileReply(messageId, resultJson, errorMessage)
 *                  (resultJson === null means "undefined"; otherwise it is JSON text
 *                  that is parsed exactly once here)
 *   Kotlin -> JS : window.__snMobileEvent(reactNativeEvent, messageDataJson)
 *                  dispatches the MessageEvent MobileWebReceiver listens for
 *                  (event.origin === '' satisfies its null-origin check).
 *
 * Pending calls live in a Map keyed by an integer counter: O(1) lookup, no
 * Math.random(), no array scans, and no console.log forwarding in this file.
 */
(function () {
  'use strict'

  // Signals boot failures to the native shell. Registered here (loaded before
  // app.js) instead of an inline <script> in mobile-index.html so the shell
  // can enforce a strict CSP without 'unsafe-inline' in script-src.
  window.onerror = function (message, source, lineno, colno, error) {
    if (document.readyState === 'complete') {
      return
    }
    if (window.ReactNativeWebView) {
      window.ReactNativeWebView.postMessage('appLoadError')
    }
  }

  var nextMessageId = 1
  var pendingCalls = new Map()

  function nativeBridgeAvailable() {
    return typeof window.MobileBridge !== 'undefined' && window.MobileBridge !== null
  }

  function callNative(functionName, args) {
    return new Promise(function (resolve, reject) {
      if (!nativeBridgeAvailable()) {
        reject(new Error('Native bridge unavailable: ' + functionName))
        return
      }
      var messageId = nextMessageId++
      pendingCalls.set(messageId, { resolve: resolve, reject: reject })
      try {
        window.MobileBridge.invoke(functionName, JSON.stringify(args), messageId)
      } catch (error) {
        pendingCalls.delete(messageId)
        reject(error)
      }
    })
  }

  window.__snMobileReply = function (messageId, resultJson, errorMessage) {
    var pending = pendingCalls.get(messageId)
    if (!pending) {
      return
    }
    pendingCalls.delete(messageId)
    if (errorMessage !== null && errorMessage !== undefined) {
      pending.reject(new Error(String(errorMessage)))
      return
    }
    if (resultJson === null || resultJson === undefined) {
      pending.resolve(undefined)
      return
    }
    try {
      pending.resolve(JSON.parse(resultJson))
    } catch (error) {
      pending.reject(error)
    }
  }

  window.__snMobileEvent = function (reactNativeEvent, messageDataJson) {
    var payload = { reactNativeEvent: reactNativeEvent, messageType: 'event' }
    if (messageDataJson !== null && messageDataJson !== undefined) {
      try {
        payload.messageData = JSON.parse(messageDataJson)
      } catch (error) {
        payload.messageData = undefined
      }
    }
    document.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(payload) }))
  }

  function bridgeMethod(functionName) {
    return function () {
      var args = Array.prototype.slice.call(arguments)
      return callNative(functionName, args)
    }
  }

  var appVersion = ''
  try {
    if (nativeBridgeAvailable()) {
      appVersion = String(window.MobileBridge.getAppVersion())
    }
  } catch (error) {
    appVersion = ''
  }

  var device = {
    appVersion: appVersion,
    environment: 3, // Environment.Mobile (@standardnotes/models)
    platform: 2, // Platform.Android (@standardnotes/models)
    databases: [],

    isDeviceDestroyed: function () {
      return false
    },

    deinit: function () {},

    addMobileDeviceEventReceiver: function () {
      return function () {}
    },

    addApplicationEventReceiver: function () {
      return function () {}
    },

    getJsonParsedRawStorageValue: function (key) {
      return callNative('getRawStorageValue', [key]).then(function (value) {
        if (value === undefined || value === null) {
          return undefined
        }
        try {
          return JSON.parse(value)
        } catch (error) {
          return value
        }
      })
    },
  }

  var bridgedMethods = [
    'syncMobileLocalization',
    'removeRawStorageValuesForIdentifier',
    'authenticateWithU2F',
    'purchaseSubscriptionIAP',
    'canDisplayNotifications',
    'displayNotification',
    'cancelNotification',
    'consoleLog',
    'getRawStorageValue',
    'setRawStorageValue',
    'removeRawStorageValue',
    'removeAllRawStorageValues',
    'openDatabase',
    'getDatabaseLoadChunks',
    'getAllDatabaseEntries',
    'getDatabaseEntries',
    'saveDatabaseEntry',
    'saveDatabaseEntries',
    'removeDatabaseEntry',
    'removeAllDatabaseEntries',
    'getDeviceBiometricsAvailability',
    'authenticateWithBiometrics',
    'getNamespacedKeychainValue',
    'setNamespacedKeychainValue',
    'clearNamespacedKeychainValue',
    'getRawKeychainValue',
    'clearRawKeychainValue',
    'setAndroidScreenshotPrivacy',
    'openUrl',
    'clearAllDataFromDevice',
    'performSoftReset',
    'performHardReset',
    'deleteFileAtPathIfExists',
    'shareBase64AsFile',
    'getFileDestinationPath',
    'downloadBase64AsFile',
    'getNativeThemeCSS',
    'previewFile',
    'exitApp',
    'registerComponentUrl',
    'deregisterComponentUrl',
    'isUrlRegisteredComponentUrl',
    'getAppState',
    'getColorScheme',
    'hideMobileInterfaceFromScreenshots',
    'stopHidingMobileInterfaceFromScreenshots',
    'handleThemeSchemeChange',
    'reloadStatusBarStyle',
    'notifyApplicationEvent',
  ]

  for (var i = 0; i < bridgedMethods.length; i++) {
    device[bridgedMethods[i]] = bridgeMethod(bridgedMethods[i])
  }

  window.reactNativeDevice = device

  // App.tsx signals 'appLoaded' (and the HTML shell signals 'appLoadError') through
  // this object, exactly like the React Native shell provided.
  window.ReactNativeWebView = {
    postMessage: function (message) {
      if (!nativeBridgeAvailable()) {
        return
      }
      try {
        window.MobileBridge.postMessage(String(message))
      } catch (error) {
        // Never let a bridge failure break the web app.
      }
    },
  }
})()

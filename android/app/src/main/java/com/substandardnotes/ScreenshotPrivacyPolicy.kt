package com.substandardnotes

/**
 * Policy for which bridge calls may toggle FLAG_SECURE.
 *
 * FLAG_SECURE is controlled exclusively by `setAndroidScreenshotPrivacy` (the
 * user-facing screenshot-privacy preference, applied at startup and whenever
 * the user toggles it). The focus-driven `hideMobileInterfaceFromScreenshots`
 * / `stopHidingMobileInterfaceFromScreenshots` calls fire from `onPause` —
 * exactly when Android captures the Recents thumbnail and when the
 * notification shade is pulled down — so they must never add or clear
 * FLAG_SECURE. Letting them clear it disarms screenshot privacy at the worst
 * possible moment, and when the app pauses without a matching
 * onStop/onStart (notification shade, system dialog, split-screen) it stays
 * disarmed for the rest of the session.
 */
object ScreenshotPrivacyPolicy {

    const val SET_SCREENSHOT_PRIVACY_CALL = "setAndroidScreenshotPrivacy"
    const val HIDE_CALL = "hideMobileInterfaceFromScreenshots"
    const val STOP_HIDING_CALL = "stopHidingMobileInterfaceFromScreenshots"

    /**
     * Returns the FLAG_SECURE state this bridge call may apply, or null when
     * the call must not touch FLAG_SECURE at all.
     */
    fun flagSecureChange(call: String, requestedEnable: Boolean): Boolean? =
        if (call == SET_SCREENSHOT_PRIVACY_CALL) requestedEnable else null
}

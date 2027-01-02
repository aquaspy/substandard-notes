package com.substandardnotes

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * Regression guard for the FLAG_SECURE disarm-on-pause bug: focus-driven
 * hide/stopHiding calls used to clear FLAG_SECURE from onPause, exactly when
 * Android captures the Recents thumbnail.
 */
class ScreenshotPrivacyPolicyTest {

    @Test
    fun `setAndroidScreenshotPrivacy is the only call that may toggle FLAG_SECURE`() {
        assertEquals(
            true,
            ScreenshotPrivacyPolicy.flagSecureChange(ScreenshotPrivacyPolicy.SET_SCREENSHOT_PRIVACY_CALL, true),
        )
        assertEquals(
            false,
            ScreenshotPrivacyPolicy.flagSecureChange(ScreenshotPrivacyPolicy.SET_SCREENSHOT_PRIVACY_CALL, false),
        )
    }

    @Test
    fun `focus-driven hide and stopHiding calls never touch FLAG_SECURE`() {
        // onPause fires stopHiding (via the web app's LosingFocus handler) and
        // onStart/onResume fire hide (via ResumingFromBackground): none of
        // these may add or clear FLAG_SECURE, in either argument state.
        assertNull(ScreenshotPrivacyPolicy.flagSecureChange(ScreenshotPrivacyPolicy.HIDE_CALL, true))
        assertNull(ScreenshotPrivacyPolicy.flagSecureChange(ScreenshotPrivacyPolicy.HIDE_CALL, false))
        assertNull(ScreenshotPrivacyPolicy.flagSecureChange(ScreenshotPrivacyPolicy.STOP_HIDING_CALL, true))
        assertNull(ScreenshotPrivacyPolicy.flagSecureChange(ScreenshotPrivacyPolicy.STOP_HIDING_CALL, false))
    }

    @Test
    fun `unknown calls never touch FLAG_SECURE`() {
        assertNull(ScreenshotPrivacyPolicy.flagSecureChange("performSoftReset", true))
        assertNull(ScreenshotPrivacyPolicy.flagSecureChange("", false))
    }
}

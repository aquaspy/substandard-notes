package com.substandardnotes

import android.os.Build
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricPrompt
import androidx.core.content.ContextCompat
import androidx.fragment.app.FragmentActivity
import java.util.concurrent.Executor

/**
 * Biometric authentication via androidx.biometric.BiometricPrompt.
 *
 * Uses BIOMETRIC_STRONG or DEVICE_CREDENTIAL on API 30+ (the combination is not
 * supported on API 28-29, where only BIOMETRIC_STRONG is requested). The caller
 * (MainActivity) pauses lifecycle events while the prompt is showing so the
 * app-lock logic does not fight the system prompt.
 */
class BiometricsHelper(private val activity: FragmentActivity) {

    fun interface ResultCallback {
        /**
         * @param success true when authentication succeeded.
         * @param errorCode the BiometricPrompt error code when it failed, null on success.
         */
        fun onResult(success: Boolean, errorCode: Int?)
    }

    companion object {
        fun allowedAuthenticators(): Int {
            return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                BiometricManager.Authenticators.BIOMETRIC_STRONG or
                    BiometricManager.Authenticators.DEVICE_CREDENTIAL
            } else {
                BiometricManager.Authenticators.BIOMETRIC_STRONG
            }
        }
    }

    fun isAvailable(): Boolean {
        return try {
            BiometricManager.from(activity).canAuthenticate(allowedAuthenticators()) ==
                BiometricManager.BIOMETRIC_SUCCESS
        } catch (e: Exception) {
            false
        }
    }

    /** Must be called on the main thread. The callback fires on the main thread. */
    fun authenticate(callback: ResultCallback) {
        val executor: Executor = ContextCompat.getMainExecutor(activity)
        val prompt = BiometricPrompt(
            activity,
            executor,
            object : BiometricPrompt.AuthenticationCallback() {
                override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
                    callback.onResult(true, null)
                }

                override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
                    callback.onResult(false, errorCode)
                }

                override fun onAuthenticationFailed() {
                    // Not terminal: the user can retry until the prompt errors out.
                }
            },
        )

        val promptInfoBuilder = BiometricPrompt.PromptInfo.Builder()
            .setTitle(activity.getString(R.string.biometric_prompt_title))
            .setAllowedAuthenticators(allowedAuthenticators())
            .setConfirmationRequired(false)

        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) {
            // Without DEVICE_CREDENTIAL a negative button is required.
            promptInfoBuilder.setNegativeButtonText(activity.getString(R.string.cancel))
        }

        try {
            prompt.authenticate(promptInfoBuilder.build())
        } catch (e: Exception) {
            callback.onResult(false, null)
        }
    }
}

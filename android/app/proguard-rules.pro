# Keep @JavascriptInterface methods: they are invoked from JavaScript by name through
# the WebView bridge, so R8 must not rename or remove them.
-keepattributes *Annotation*
-keepclassmembers class com.substandardnotes.** {
    @android.webkit.JavascriptInterface <methods>;
}

# The bridge object is passed to addJavascriptInterface by instance; keep the class
# itself so its methods stay reachable.
-keep class com.substandardnotes.MobileBridge { *; }

# WebViewAssetLoader path handlers are invoked by the androidx.webkit framework.
-keep class * implements androidx.webkit.WebViewAssetLoader.PathHandler { *; }

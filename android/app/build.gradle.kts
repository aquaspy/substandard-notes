import org.jetbrains.kotlin.gradle.dsl.JvmTarget
import java.util.Collections
import java.util.Locale
import java.util.zip.ZipFile

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// Version is passed by CI as -PversionName=... -PversionCode=... (same contract as the
// previous React Native shell). Local builds fall back to the current release train.
val appVersionName = (project.findProperty("versionName") as String?) ?: "0.8.0"
val appVersionCode = (project.findProperty("versionCode") as String?)?.toIntOrNull() ?: 1

// Release signing: CI decodes ANDROID_KEYSTORE_BASE64 into app/keystore.keystore and
// provides the credentials via environment. Without them, release falls back to the
// public debug key so the build never breaks (same behavior as the previous shell).
val releaseKeystoreFile = file("keystore.keystore")
val hasReleaseSigning = releaseKeystoreFile.exists() &&
    !System.getenv("ANDROID_KEYSTORE_PASSWORD").isNullOrEmpty() &&
    !System.getenv("ANDROID_KEYSTORE_ALIAS").isNullOrEmpty() &&
    !System.getenv("ANDROID_KEYSTORE_PRIVATE_KEY_PASSWORD").isNullOrEmpty()

// Web assets are built by the Yarn monorepo (cd app && yarn build:web) and copied into
// the APK assets by the syncWebAssets task below. Source maps are always excluded.
val webDistDir = rootDir.parentFile.resolve("app/packages/web/dist")
val generatedWebAssetsDir = File(layout.buildDirectory.get().asFile, "generated/webAssets")

val syncWebAssets = tasks.register<Sync>("syncWebAssets") {
    group = "build"
    description = "Copies app/packages/web/dist into APK assets under web/, excluding **/*.map."
    from(webDistDir) {
        exclude("**/*.map")
        // The dist index.html is replaced by assets/mobile-index.html, which the
        // WebViewAssetLoader path handler serves at / and /index.html.
        exclude("index.html")
    }
    into(File(generatedWebAssetsDir, "web"))
    doFirst {
        if (!webDistDir.isDirectory) {
            throw GradleException(
                "Web assets not found at ${webDistDir.absolutePath}. " +
                    "Build them first: cd app && node .yarn/releases/yarn-4.19.0.cjs build:web",
            )
        }
    }
}

android {
    namespace = "com.substandardnotes"
    compileSdk = 37
    buildToolsVersion = "37.0.0"

    defaultConfig {
        applicationId = "com.substandardnotes"
        minSdk = 28
        targetSdk = 37
        versionCode = appVersionCode
        versionName = appVersionName
    }

    sourceSets.getByName("main").assets.srcDir(generatedWebAssetsDir)

    signingConfigs {
        named("debug") {
            storeFile = file("debug.keystore")
            storePassword = "android"
            keyAlias = "androiddebugkey"
            keyPassword = "android"
        }
        if (hasReleaseSigning) {
            create("release") {
                storeFile = releaseKeystoreFile
                storePassword = System.getenv("ANDROID_KEYSTORE_PASSWORD")
                keyAlias = System.getenv("ANDROID_KEYSTORE_ALIAS")
                keyPassword = System.getenv("ANDROID_KEYSTORE_PRIVATE_KEY_PASSWORD")
            }
        }
    }

    flavorDimensions += "default"
    productFlavors {
        create("prod") {
            dimension = "default"
        }
    }

    buildTypes {
        debug {
            signingConfig = signingConfigs.getByName("debug")
        }
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro",
            )
            signingConfig = if (hasReleaseSigning) {
                signingConfigs.getByName("release")
            } else {
                signingConfigs.getByName("debug")
            }
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    buildFeatures {
        buildConfig = true
    }

    testOptions {
        unitTests.isIncludeAndroidResources = true
    }
}

kotlin {
    compilerOptions {
        jvmTarget.set(JvmTarget.JVM_17)
    }
}

tasks.named("preBuild") {
    dependsOn(syncWebAssets)
}

dependencies {
    implementation("androidx.appcompat:appcompat:1.8.0")
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.activity:activity-ktx:1.10.1")
    implementation("androidx.webkit:webkit:1.14.0")
    implementation("androidx.biometric:biometric:1.1.0")

    testImplementation("junit:junit:4.13.2")
    testImplementation("org.robolectric:robolectric:4.19")
}

// Phase 4 regression gate: the release APK must stay a pure Kotlin + WebView
// shell — zero source maps, zero native libraries and small enough to stay
// under 10 MiB (the React Native shell it replaces was 68.24 MiB).
tasks.register("verifyProdReleaseApk") {
    group = "verification"
    description = "Fails if app-prod-release.apk contains .map/.so entries or is >= 10 MiB."
    dependsOn("assembleProdRelease")
    doLast {
        val apkFile = layout.buildDirectory.file("outputs/apk/prod/release/app-prod-release.apk").get().asFile
        if (!apkFile.isFile) {
            throw GradleException("Release APK not found at ${apkFile.absolutePath}")
        }
        val maxBytes = 10L * 1024 * 1024
        val sizeBytes = apkFile.length()
        ZipFile(apkFile).use { zip ->
            val names = Collections.list(zip.entries()).map { it.name }
            val maps = names.filter { it.endsWith(".map", ignoreCase = true) }
            val nativeLibs = names.filter { it.startsWith("lib/") || it.endsWith(".so", ignoreCase = true) }
            if (maps.isNotEmpty()) {
                throw GradleException("Release APK must contain zero .map files, found: ${maps.take(5)}")
            }
            if (nativeLibs.isNotEmpty()) {
                throw GradleException("Release APK must contain zero native libraries, found: ${nativeLibs.take(5)}")
            }
        }
        if (sizeBytes >= maxBytes) {
            throw GradleException(
                "Release APK is %.2f MiB; must stay under 10 MiB".format(Locale.US, sizeBytes / 1048576.0),
            )
        }
        logger.lifecycle(
            "verifyProdReleaseApk OK: ${apkFile.name} is %.2f MiB, 0 .map entries, 0 .so entries".format(Locale.US, sizeBytes / 1048576.0),
        )
    }
}

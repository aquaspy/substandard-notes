import org.jetbrains.kotlin.gradle.dsl.JvmTarget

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
}

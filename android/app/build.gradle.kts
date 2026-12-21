plugins {
    id("com.android.application")
}

android {
    namespace = "com.sanyuan388800.qiangzhong"
    compileSdk = 34

    defaultConfig {
        applicationId = "com.sanyuan388800.qiangzhong"
        minSdk = 26
        targetSdk = 34
        versionCode = 1
        versionName = "0.1.0"
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    buildTypes {
        release {
            isMinifyEnabled = false
        }
    }
}

const image = (name) => `./assets/${name}.png`;

// TestFlight builds set these (see .github/workflows/appletv.yml)
const bundleIdentifier = process.env.APPLETV_BUNDLE_ID || 'com.tvwebplayer.appletv';
const buildNumber = process.env.APPLETV_BUILD_NUMBER || '1';
// And Android TV's releases these (see .github/workflows/androidtv.yml)
const androidPackage = process.env.ANDROIDTV_PACKAGE || 'com.tvwebplayer.androidtv';
const versionCode = Number(process.env.ANDROIDTV_VERSION_CODE) || 1;

module.exports = {
    // Names the Xcode project, which the build scripts expect. People see CFBundleDisplayName below
    name: 'Plexify',
    slug: 'plexify-appletv',
    version: require('./package.json').version,
    platforms: ['ios', 'android', 'web'],
    userInterfaceStyle: 'dark',
    ios: {
        bundleIdentifier,
        buildNumber,
        infoPlist: {
            CFBundleDisplayName: 'TVWebplayer',
            CFBundleName: 'TVWebplayer',
            ITSAppUsesNonExemptEncryption: false,
            // Many providers only have http:// addresses. On its own: with NSAllowsLocalNetworking beside it, this is ignored
            NSAppTransportSecurity: { NSAllowsArbitraryLoads: true },
            NSLocalNetworkUsageDescription: 'Lets you sign in from your phone, and play from media servers at home.',
            UIBackgroundModes: ['audio'],
            UIUserInterfaceStyle: 'Dark',
        },
        privacyManifests: {
            NSPrivacyTracking: false,
            NSPrivacyAccessedAPITypes: [
                { NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategoryUserDefaults', NSPrivacyAccessedAPITypeReasons: ['CA92.1'] },
                { NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategoryFileTimestamp', NSPrivacyAccessedAPITypeReasons: ['C617.1'] },
            ],
        },
    },
    android: {
        package: androidPackage,
        versionCode,
        allowBackup: false, // logins are encrypted with a key that stays on the TV
        icon: image('android/icon'),
        adaptiveIcon: { foregroundImage: image('android/icon-front'), backgroundColor: '#0d0e13' },
        // Expo's template asks for these; the app has no use for them
        blockedPermissions: ['SYSTEM_ALERT_WINDOW', 'VIBRATE', 'READ_EXTERNAL_STORAGE', 'WRITE_EXTERNAL_STORAGE'].map((p) => `android.permission.${p}`),
    },
    plugins: [
        './plugins/aether-engine',
        './plugins/android-tv',
        ['@react-native-tvos/config-tv', {
            isTV: true,
            androidTVRequired: true,
            androidTVBanner: image('android/banner'),
            tvosDeploymentTarget: '17.4',
            appleTVImages: {
                iconLayers: { front: image('front-1280x768'), back: image('back-1280x768') },
                iconSmallLayers: { front: image('front-400x240'), back: image('back-400x240') },
                iconSmall2xLayers: { front: image('front-800x480'), back: image('back-800x480') },
                topShelf: image('shelf-1920x720'),
                topShelf2x: image('shelf-3840x1440'),
                topShelfWide: image('shelf-2320x720'),
                topShelfWide2x: image('shelf-4640x1440'),
            },
        }],
        // Built with Xcode 27, the app quits at launch without scene support
        ['expo-build-properties', {
            ios: { deploymentTarget: '17.4', enableSceneSupport: true },
            // Many providers only have http:// addresses. Plenty of TVs with 64-bit processors run 32-bit Android
            android: { usesCleartextTraffic: true, buildArchs: ['armeabi-v7a', 'arm64-v8a'] },
        }],
    ],
};

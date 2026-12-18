/**
 * What the Android TV app needs beyond Expo's own settings:
 *  - the Apple TV layout, 1920 points wide, on every TV (TvScale in modules/plexify-tv/android)
 *  - a black window, so nothing white shows as it opens
 *  - room for big guides (largeHeap), and providers' http:// addresses
 *  - release signing from a keystore given by the build (see .github/workflows/androidtv.yml)
 *  - the name under its icon: Expo's own is the Xcode project's, which the Apple TV build expects (see app.config.js)
 */
const { withAndroidManifest, withAndroidStyles, withAppBuildGradle, withMainActivity, withMainApplication, withStringsXml, AndroidConfig } = require('expo/config-plugins');

const NAME = 'TVWebplayer';

const IMPORT = 'import com.tvwebplayer.plexifytv.TvScale';

const addImport = (source) => (source.includes(IMPORT) ? source : source.replace(/^(package .+\n)/, `$1\n${IMPORT}\n`));

const withScaledActivity = (config) => withMainActivity(config, (c) => {
    let source = addImport(c.modResults.contents);
    if (!source.includes('TvScale.apply(this)')) {
        source = source.replace('super.onCreate(null)', 'super.onCreate(null)\n    TvScale.apply(this)');
        source = source.replace(/(class MainActivity : ReactActivity\(\) \{\n)/, `$1  override fun attachBaseContext(base: android.content.Context) {
    super.attachBaseContext(TvScale.wrap(base))
  }

  override fun onConfigurationChanged(newConfig: android.content.res.Configuration) {
    super.onConfigurationChanged(newConfig)
    TvScale.apply(this)
  }

  override fun onWindowFocusChanged(hasFocus: Boolean) {
    super.onWindowFocusChanged(hasFocus)
    if (hasFocus) TvScale.apply(this)
  }

`);
    }
    c.modResults.contents = source;
    return c;
});

const withScaledApplication = (config) => withMainApplication(config, (c) => {
    let source = addImport(c.modResults.contents);
    if (!source.includes('TvScale.apply(this)')) {
        source = source.replace('super.onCreate()\n', 'super.onCreate()\n    TvScale.apply(this)\n');
        source = source.replace('ApplicationLifecycleDispatcher.onConfigurationChanged(this, newConfig)', 'ApplicationLifecycleDispatcher.onConfigurationChanged(this, newConfig)\n    TvScale.apply(this)');
    }
    c.modResults.contents = source;
    return c;
});

const withManifest = (config) => withAndroidManifest(config, (c) => {
    const app = AndroidConfig.Manifest.getMainApplicationOrThrow(c.modResults);
    app.$['android:largeHeap'] = 'true';
    // Many providers only have http:// addresses
    app.$['android:usesCleartextTraffic'] = 'true';
    app.$['android:allowBackup'] = 'false';
    const activity = AndroidConfig.Manifest.getMainActivityOrThrow(c.modResults);
    activity.$['android:screenOrientation'] = 'landscape';
    activity.$['android:windowSoftInputMode'] = 'adjustPan';
    // Nothing in the app vibrates
    c.modResults.manifest['uses-permission'] = (c.modResults.manifest['uses-permission'] || []).filter((p) => p.$['android:name'] !== 'android.permission.VIBRATE');
    return c;
});

const withDarkTheme = (config) => withAndroidStyles(config, (c) => {
    const styles = c.modResults.resources.style || [];
    const set = (style, name, value) => {
        style.item = (style.item || []).filter((i) => i.$.name !== name);
        style.item.push({ $: { name }, _: value });
    };
    for (const style of styles) {
        if (style.$.name === 'AppTheme') {
            style.$.parent = 'Theme.AppCompat.NoActionBar';
            set(style, 'android:windowBackground', '@android:color/black');
            set(style, 'android:colorBackground', '@android:color/black');
            set(style, 'android:forceDarkAllowed', 'false');
        }
    }
    return c;
});

const SIGNING = `
    // Release builds are signed with the keystore the build gives (see .github/workflows/androidtv.yml).
    // Without one they're signed with the debug key, which only suits trying the app out.
    def releaseKeystore = System.getenv('ANDROIDTV_KEYSTORE')
    if (releaseKeystore) {
        signingConfigs {
            release {
                storeFile file(releaseKeystore)
                storePassword System.getenv('ANDROIDTV_KEYSTORE_PASSWORD')
                keyAlias System.getenv('ANDROIDTV_KEY_ALIAS') ?: 'tvwebplayer'
                keyPassword System.getenv('ANDROIDTV_KEY_PASSWORD') ?: System.getenv('ANDROIDTV_KEYSTORE_PASSWORD')
            }
        }
        buildTypes.release.signingConfig signingConfigs.release
    }

    // One APK for every TV, as well as one each for 32 and 64-bit TVs. Releases leave out x86_64, which only the
    // emulator needs: -PreactNativeArchitectures=armeabi-v7a,arm64-v8a
    def tvArchs = (findProperty('reactNativeArchitectures') ?: 'armeabi-v7a,arm64-v8a,x86_64').split(',').collect { it.trim() }
    defaultConfig { ndk { abiFilters(*tvArchs) } }
    splits {
        abi {
            enable true
            reset()
            include(*tvArchs)
            universalApk true
        }
    }
`;

const withSigning = (config) => withAppBuildGradle(config, (c) => {
    if (!c.modResults.contents.includes('ANDROIDTV_KEYSTORE')) {
        c.modResults.contents = c.modResults.contents.replace(/(\n    androidResources \{)/, `${SIGNING}$1`);
        if (!c.modResults.contents.includes('ANDROIDTV_KEYSTORE')) throw new Error('android-tv: the place for release signing was not found in app/build.gradle');
    }
    return c;
});

const withName = (config) => withStringsXml(config, (c) => {
    c.modResults = AndroidConfig.Strings.setStringItem([{ $: { name: 'app_name', translatable: 'false' }, _: NAME }], c.modResults);
    return c;
});

module.exports = (config) => withName(withSigning(withDarkTheme(withManifest(withScaledApplication(withScaledActivity(config))))));

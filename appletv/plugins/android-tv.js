/**
 * What the generated Android project needs that Expo has no setting for: pages 1920 points wide (see TvScreen.kt), a dark
 * theme from the first moment, the app's name, and the key that release builds are signed with.
 */
const { AndroidConfig, withAndroidColors, withAndroidManifest, withAndroidStyles, withAppBuildGradle, withGradleProperties, withMainActivity, withMainApplication, withStringsXml } = require('expo/config-plugins');

const NAME = 'TVWebplayer';
const BACKGROUND = '#111111';

const put = (text, after, added) => {
    if (text.includes(added.trim())) return text;
    if (!text.includes(after)) throw new Error(`plugins/android-tv.js: "${after.trim()}" isn't in the Android project any more`);
    return text.replace(after, () => `${after}${added}`);
};

const withScreen = (config) => {
    const WRAP = '\n  override fun attachBaseContext(base: android.content.Context) = super.attachBaseContext(com.plexify.tv.TvScreen.wrap(base))\n';
    config = withMainActivity(config, (c) => {
        c.modResults.contents = put(c.modResults.contents, 'class MainActivity : ReactActivity() {', WRAP);
        return c;
    });
    return withMainApplication(config, (c) => {
        let text = put(c.modResults.contents, 'class MainApplication : Application(), ReactApplication {',
            `${WRAP}\n  override fun getSystemService(name: String): Any? = com.plexify.tv.TvScreen.service(name, super.getSystemService(name))\n`);
        text = put(text, 'loadReactNative(this)', '\n    com.plexify.tv.TvScreen.setUpRemote()');
        c.modResults.contents = text;
        return c;
    });
};

const withLook = (config) => {
    config = withStringsXml(config, (c) => {
        c.modResults = AndroidConfig.Strings.setStringItem([{ $: { name: 'app_name', translatable: 'false' }, _: NAME }], c.modResults);
        return c;
    });
    config = withAndroidColors(config, (c) => {
        c.modResults = AndroidConfig.Colors.assignColorValue(c.modResults, { name: 'splashscreen_background', value: BACKGROUND });
        return c;
    });
    config = withAndroidManifest(config, (c) => {
        const app = AndroidConfig.Manifest.getMainApplicationOrThrow(c.modResults);
        app.$['android:largeHeap'] = 'true'; // guides and libraries can be big
        // A remote connecting, or another screen mode, doesn't start the app again
        const activity = AndroidConfig.Manifest.getMainActivityOrThrow(c.modResults);
        const changes = activity.$['android:configChanges'].split('|');
        activity.$['android:configChanges'] = [...new Set([...changes, 'navigation', 'density', 'fontScale', 'touchscreen'])].join('|');
        return c;
    });
    return withAndroidStyles(config, (c) => {
        const styles = c.modResults.resources.style;
        const item = (style, name, value) => {
            style.item = [...(style.item || []).filter((i) => i.$.name !== name), { $: { name }, _: value }];
        };
        const theme = styles.find((s) => s.$.name === 'AppTheme');
        theme.$.parent = 'Theme.AppCompat.NoActionBar'; // dark, whatever the TV's own setting
        item(theme, 'android:windowBackground', '@color/splashscreen_background');
        item(styles.find((s) => s.$.name === 'Theme.App.SplashScreen'), 'android:windowBackground', '@color/splashscreen_background');
        return c;
    });
};

/**
 * Release builds are signed with the key these name, in the environment or in ~/.gradle/gradle.properties. Without them it's
 * Android's shared test key: fine to try, but the Play Store refuses it, and an app signed with another can't update over it.
 */
const withSigning = (config) => withAppBuildGradle(config, (c) => {
    let text = put(c.modResults.contents, "def jscFlavor = 'io.github.react-native-community:jsc-android:2026004.+'",
        "\n\ndef signing = { name -> System.getenv(name) ?: findProperty(name) }\ndef releaseKey = signing('ANDROIDTV_KEYSTORE')");
    text = put(text, `            keyPassword 'android'
        }`, `
        if (releaseKey) {
            release {
                storeFile file(releaseKey)
                storePassword signing('ANDROIDTV_KEYSTORE_PASSWORD')
                keyAlias signing('ANDROIDTV_KEY_ALIAS') ?: 'tvwebplayer'
                keyPassword signing('ANDROIDTV_KEY_PASSWORD') ?: signing('ANDROIDTV_KEYSTORE_PASSWORD')
            }
        }`);
    const debugKey = /(release \{\s*\/\/ Caution![^\n]*\n[^\n]*\n\s*)signingConfig signingConfigs\.debug/;
    if (debugKey.test(text)) text = text.replace(debugKey, '$1signingConfig releaseKey ? signingConfigs.release : signingConfigs.debug');
    if (!text.includes('releaseKey ? signingConfigs.release')) throw new Error("plugins/android-tv.js: couldn't set the release key");
    c.modResults.contents = text;
    return c;
});

const withMemory = (config) => withGradleProperties(config, (c) => {
    c.modResults = [...c.modResults.filter((p) => p.key !== 'org.gradle.jvmargs'), { type: 'property', key: 'org.gradle.jvmargs', value: '-Xmx4096m -XX:MaxMetaspaceSize=1024m' }];
    return c;
});

module.exports = (config) => withMemory(withSigning(withLook(withScreen(config))));

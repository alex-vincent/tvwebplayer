// The app shares the website's code in ../src (provider logins, the movie library, catch-up…).
// Modules there that only work in a browser are swapped for Apple TV versions in app/shims.
const path = require('path');
const { getDefaultConfig } = require('expo/metro-config');

const shared = path.resolve(__dirname, '../src');
const shims = path.join(__dirname, 'app/shims');
const config = getDefaultConfig(__dirname);

const SWAPPED = new Set(['idbStorage', 'urlPolicy', 'vodRelay', 'xmltvParser', 'mkvMsePlayer', 'playability', 'siloPlayback', 'providerRelay', 'pageVisibility']);

config.watchFolders = [shared];
config.resolver.resolveRequest = (context, name, platform) => {
    const fromShared = context.originModulePath.startsWith(shared + path.sep);
    const target = name.startsWith('.') ? path.resolve(path.dirname(context.originModulePath), name) : null;
    if (target && target.startsWith(shared + path.sep)) {
        const file = path.basename(target).replace(/\.js$/, '');
        if (path.dirname(target) === path.join(shared, 'utils') && SWAPPED.has(file)) {
            const forSports = file === 'pageVisibility' && context.originModulePath === path.join(shared, 'utils/sports.js');
            return { type: 'sourceFile', filePath: path.join(shims, forSports ? 'sportsPace.js' : `${file}.js`) };
        }
        if (target.endsWith('.svg')) return { type: 'sourceFile', filePath: path.join(shims, 'noImage.js') };
    }
    // Shared code uses this app's libraries, not the website's (another React)
    if (fromShared && !target) {
        return context.resolveRequest({ ...context, originModulePath: path.join(__dirname, 'index.js') }, name, platform);
    }
    return context.resolveRequest(context, name, platform);
};

module.exports = config;

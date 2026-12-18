// Runs the app's bundle (Apple TV's, or with "android" after it, Android TV's) in Node with stand-ins for everything native, to find mistakes at startup.
const fs = require('fs');
const vm = require('vm');
const any = (name) => new Proxy(function () {}, {
    get: (t, k) => (k === Symbol.toPrimitive ? () => name : k === 'getConstants' ? () => any('constants') : k === 'then' ? undefined : any(`${name}.${String(k)}`)),
    apply: () => undefined, construct: () => ({}),
});
const version = { isTesting: false, reactNativeVersion: { major: 0, minor: 86, patch: 3 }, isDisableAnimations: false };
const constants = process.argv[3] === 'android'
    ? { ...version, Version: 34, Release: '14', uiMode: 'tv', Model: 'TV', Brand: 'x', Manufacturer: 'x', Fingerprint: '', Serial: '' }
    : { ...version, osVersion: '18', systemName: 'tvOS', interfaceIdiom: 'tv', forceTouchAvailable: false };
const g = {
    console, setTimeout, clearTimeout, setInterval: () => 0, clearInterval, setImmediate, queueMicrotask, performance, TextDecoder, TextEncoder,
    __turboModuleProxy: (name) => (/^Expo/.test(name) ? null : name === 'PlatformConstants' ? { getConstants: () => constants } : any(name)),
    nativeModuleProxy: new Proxy({}, { get: (t, k) => (/^NativeUnimoduleProxy$|^EX|^Expo/.test(String(k)) ? undefined : any(String(k))) }), nativeFabricUIManager: any('fabric'), RN$Bridgeless: true,
    RN$registerCallableModule: (name, get) => { g.callable[name] = get; }, callable: {},
    expo: { modules: new Proxy({}, { get: (_, name) => (name === 'ExpoObserve' || name === 'NativeModulesProxy' ? undefined : new Proxy({ addListener: () => ({ remove() {} }), localGet: () => null, secretGet: () => null, locale: 'en-US' }, { get: (t, k) => t[k] ?? function () {} })) }), EventEmitter: class {}, NativeModule: class {}, SharedObject: class {}, SharedRef: class {} },
};
g.global = g; g.window = g; g.globalThis = g;
vm.createContext(g);

const code = fs.readFileSync(process.argv[2], 'utf8');
const copies = code.split('has not been registered. This can happen if').length - 1;
let registered = false;
const problems = [];
// React Native reports a module's mistake rather than throwing it
g.console = { ...console, error: (...args) => problems.push(args.map((a) => a?.stack || String(a)).join(' ')), warn() {}, log() {}, info() {} };
try {
    vm.runInContext(code, g, { filename: 'bundle.js' });
    const registry = g.callable.AppRegistry?.();
    registered = !!registry?.getAppKeys?.().includes('main');
} catch (err) { problems.push(err.stack); }
if (copies > 2) problems.push(`React Native is in the bundle more than once (${copies / 2} copies)`);
if (!registered) problems.push('The app was never registered');
if (problems.length) { console.error(problems.join('\n\n').slice(0, 4000)); process.exit(1); }
console.log(`The app starts (${(code.length / 1e6).toFixed(1)} MB of JavaScript)`);
process.exit(0);

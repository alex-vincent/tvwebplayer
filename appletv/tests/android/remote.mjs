/**
 * Goes through the Android TV app with the remote, in an emulator or on a TV with debugging on, as tests/remote does for
 * the Apple TV's. Needs the app installed, and tests/mock-server.mjs running with the test videos.
 *   node tests/android/remote.mjs [--serial emulator-5554] [--provider http://10.0.2.2:5299] [--only "part of a name"]
 * It signs the app out first: everything in it is removed. Screenshots go to build/shots-android.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const option = (name, or) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : or; };
const serial = option('serial', 'emulator-5554');
const provider = option('provider', 'http://10.0.2.2:5299'); // the computer, from inside an emulator
const only = option('only', '');
const APP = option('app', 'com.tvwebplayer.androidtv');
const PORT = 5591;
const shots = path.resolve('build/shots-android');
fs.mkdirSync(shots, { recursive: true });

const adb = (...args) => execFileSync('adb', ['-s', serial, ...args], { encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'ignore'] });
const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const KEYS = { up: 19, down: 20, left: 21, right: 22, ok: 23, back: 4, playPause: 85, rewind: 89, forward: 90, channelUp: 166, channelDown: 167, captions: 175, home: 3 };
const press = async (...names) => { for (const name of names) { adb('shell', 'input', 'keyevent', String(KEYS[name])); await sleep(420); } };
/** A button held down, with the repeats a remote sends. adb has no way to of its own; the monkey tool does. */
const hold = async (name, ms = 900) => {
    const key = (action, repeat) => `DispatchKey(-1,-1,${action},${KEYS[name]},${repeat},0,0,0)`;
    const repeats = Array.from({ length: Math.floor((ms - 400) / 50) }, (_, i) => `UserWait(50)\n${key(0, i + 1)}`);
    const file = path.join(os.tmpdir(), 'hold.txt');
    fs.writeFileSync(file, ['type= raw events', 'count= 1', 'speed= 1.0', 'start data >>', key(0, 0), 'UserWait(400)', ...repeats, key(1, 0), ''].join('\n'));
    adb('push', file, '/data/local/tmp/hold.txt');
    adb('shell', 'monkey', '-f', '/data/local/tmp/hold.txt', '1');
    await sleep(600);
};
const shot = (name) => fs.writeFileSync(path.join(shots, `${name}.png`), execFileSync('adb', ['-s', serial, 'exec-out', 'screencap', '-p'], { maxBuffer: 1 << 28 }));

const unescape = (text) => text.replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(n)).replace(/&quot;/g, '"').replace(/&apos;/g, '\'').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
/** What's on the screen: { texts, focused }, as accessibility tells it. */
const look = () => {
    for (let tries = 0; tries < 4; tries++) {
        try {
            adb('shell', 'uiautomator', 'dump', '/sdcard/window.xml');
            const xml = adb('shell', 'cat', '/sdcard/window.xml');
            const nodes = [...xml.matchAll(/<node ([^>]*)>/g)].map(([, a]) => Object.fromEntries([...a.matchAll(/([\w-]+)="([^"]*)"/g)].map(([, k, v]) => [k, unescape(v)])));
            const focused = nodes.find((n) => n.focused === 'true');
            return { texts: nodes.flatMap((n) => [n.text, n['content-desc']]).filter(Boolean), focused: focused ? focused['content-desc'] || focused.text || focused.hint || '(no name)' : null };
        } catch { /* it gives up while something is moving */ }
    }
    return { texts: [], focused: null };
};
const matches = (text, wanted) => (wanted instanceof RegExp ? wanted.test(text || '') : text === wanted);
const until = async (what, ready, ms = 12000) => {
    const end = Date.now() + ms;
    let seen;
    do {
        seen = look();
        if (ready(seen)) return seen;
        await sleep(300);
    } while (Date.now() < end);
    throw new Error(`${what}. The focus: ${seen.focused}. On the screen: ${seen.texts.slice(0, 40).join(' | ')}`);
};
const focusOn = (wanted, ms) => until(`The focus isn't on ${wanted}`, (s) => matches(s.focused, wanted), ms);
const see = (wanted, ms) => until(`${wanted} isn't on the screen`, (s) => s.texts.some((t) => matches(t, wanted)), ms);
const gone = (wanted, ms) => until(`${wanted} is still on the screen`, (s) => !s.texts.some((t) => matches(t, wanted)), ms);
const start = async () => {
    adb('shell', 'am', 'force-stop', APP);
    adb('shell', 'am', 'start', '-a', 'android.intent.action.MAIN', '-c', 'android.intent.category.LEANBACK_LAUNCHER', '-n', `${APP}/.MainActivity`);
};
const home = async () => { await start(); await focusOn('Live TV', 40000); await sleep(800); };
/** Counts the colors that change between two pictures of the screen: none, when the video stands still. */
const moving = async () => {
    const grab = () => execFileSync('adb', ['-s', serial, 'exec-out', 'screencap'], { maxBuffer: 1 << 28 });
    const a = grab();
    await sleep(700);
    const b = grab();
    let changed = 0;
    for (let i = 16; i < Math.min(a.length, b.length); i += 404) if (a[i] !== b[i]) changed += 1;
    return changed;
};
const playing = async () => {
    for (let i = 0; i < 12; i++) { if (await moving() > 20) return; await sleep(500); }
    throw new Error('The picture stands still');
};

/** Pauses it, which keeps the controls up for as long as it takes to look. */
const pausedOn = async (wanted) => { await press('playPause'); await focusOn(wanted); await see(/^\d+:\d\d$/); };

/** Goes along the tabs to one of them. */
const tab = async (name) => {
    await home();
    for (let i = 0; i < 7 && look().focused !== name; i++) await press('right');
    await focusOn(name);
    await sleep(600); // its page opens as the focus settles
};

const steps = [];
const step = (name, run) => steps.push({ name, run });

step('Signs in from a phone', async () => {
    adb('shell', 'pm', 'clear', APP);
    await start();
    await focusOn('Set up from your phone', 40000);
    await press('ok');
    const { texts } = await see(/^\d{6}$/);
    const code = texts.find((t) => /^\d{6}$/.test(t));
    const [, port] = texts.find((t) => /^[\d.]+:\d+$/.test(t)).split(':');
    adb('forward', `tcp:${PORT}`, `tcp:${port}`);
    const send = async (withCode, pass) => (await fetch(`http://localhost:${PORT}/setup`, { method: 'POST', headers: { 'X-Setup-Code': withCode }, body: JSON.stringify({ kind: 'xtream', values: { url: provider, user: 'test', pass } }) })).json();
    const wrong = await send(code === '000000' ? '000001' : '000000', 'test');
    if (!wrong.error) throw new Error('A wrong code was let in');
    const refused = await send(code, 'wrong');
    if (!refused.error) throw new Error('A wrong password was let in');
    const added = await send(code, 'test');
    if (!added.ok) throw new Error(`Not added: ${added.error}`);
    await focusOn('Done');
    await press('ok');
    await see('Live TV', 20000);
    await see(/^World News$/);
});

step('Starts on the tabs', async () => { await home(); shot('01-live-tv'); });

step('Goes through the guide', async () => {
    await home();
    await press('down');
    await focusOn('World News');
    await press('right');
    await focusOn(/^World News: /);
    await press('down', 'down');
    await focusOn(/^Business Today: /);
    await press('left');
    await focusOn('Business Today');
    await press('up', 'up');
    await focusOn('World News');
    await press('up');
    await focusOn('Rows in the guide');
    await press('up');
    await focusOn('Live TV');
});

step('Looks ahead in the guide, and comes back', async () => {
    await home();
    await press('down', 'right');
    const times = ({ texts }) => texts.filter((t) => /^(\w+day, )?\d+:\d\d\s[AP]M$/.test(t)).slice(-5);
    const before = times(await focusOn(/^World News: /))[0];
    for (let i = 0; i < 8; i++) await press('right');
    const ahead = await focusOn(/^World News: /);
    if (times(ahead)[0] === before) throw new Error('It stayed where it was');
    shot('02-guide-ahead');
    for (let i = 0; i < 14 && look().focused !== 'World News'; i++) await press('left');
    await focusOn('World News');
});

step('Goes far down the guide', async () => {
    await home();
    await press('down');
    for (let i = 0; i < 14; i++) await press('down');
    await focusOn(/^(Racing Live|Business Today \\d)$/); // the third of the second category
    shot('03-guide-down');
    await press('back');
    await focusOn('Live TV');
});

step('Picks a category', async () => {
    await home();
    await press('down');
    await focusOn('World News');
    await press('left');
    await focusOn('All');
    shot('04-categories');
    await press('down', 'down', 'down');
    await focusOn('Sports');
    await press('ok');
    await focusOn('Sports Central');
    await press('left');
    await focusOn('Sports');
    await press('up', 'up', 'up');
    await focusOn('All');
    await press('ok');
    await focusOn('World News');
});

step('Adds a favorite from a channel\'s menu', async () => {
    await home();
    await press('down');
    await focusOn('World News');
    await hold('ok');
    await focusOn('Watch live');
    shot('05-channel-menu');
    await see('Add to favorites');
    for (let i = 0; i < 6 && look().focused !== 'Add to favorites'; i++) await press('down');
    await press('ok');
    await focusOn('World News');
    await hold('ok');
    await see('Remove from favorites');
    await press('back');
    await focusOn('World News');
});

step('Chooses how many rows the guide shows', async () => {
    await home();
    await press('down');
    await focusOn('World News');
    await press('up');
    await focusOn('Rows in the guide');
    await press('ok');
    await focusOn('6 rows');
    await press('down', 'down', 'ok');
    await focusOn('Rows in the guide');
    shot('05-eight-rows');
    await press('ok');
    await focusOn('8 rows');
    await press('up', 'up', 'ok');
});

step('Plays a channel, and changes it', async () => {
    await home();
    await press('down', 'ok');
    await focusOn('Pause');
    await see('LIVE');
    await playing();
    shot('06-channel');
    await gone('LIVE', 12000);
    await press('down');
    await see('City Report');
    await focusOn('Pause');
    await playing();
    await gone('LIVE', 12000);
    await press('channelUp');
    await see('World News');
    await press('playPause');
    await focusOn('Play');
    await press('playPause');
    await focusOn('Pause');
    await press('back', 'back');
    await focusOn('World News');
    await see('Watching');
    await playing();
    shot('07-in-the-guide');
});

step('Says when a channel is off the air', async () => {
    await home();
    await press('down', 'down', 'down', 'down', 'ok'); // the fourth answers 404
    await focusOn('Try again', 60000);
    shot('08-off-the-air');
    await press('right', 'ok');
    await focusOn('World News 2');
});

step('Watches an earlier programme', async () => {
    await home();
    await press('down');
    await hold('ok');
    await focusOn('Watch live');
    await press('down');
    await focusOn(/^Start over: /);
    await press('ok');
    await focusOn('Progress');
    await playing();
    await see(/^0:\d\d$/);
    await press('right');
    await sleep(1500);
    shot('09-replay');
    await see(/^0:(1[5-9]|[2-9]\d)$/);
    await press('back', 'back');
    await see('Replay');
});

step('Plays a movie', async () => {
    await tab('Movies');
    await see('Trending this week', 30000);
    await sleep(1500);
    shot('10-movies');
    await press('down');
    const { focused: title } = await until('No title has the focus', (s) => s.focused && s.focused !== 'Movies');
    await press('ok');
    await focusOn(/^(Play|Resume.*)$/);
    await sleep(1500);
    shot('11-title');
    await press('ok');
    await playing();
    await press('forward', 'forward', 'forward', 'forward', 'forward');
    await sleep(1500);
    await playing();
    shot('12-movie');
    await pausedOn('Progress');
    await press('down', 'right', 'right');
    await focusOn('Subtitles');
    await press('ok');
    await focusOn('Off');
    await press('down');
    await focusOn('English');
    await press('ok');
    await focusOn('Subtitles');
    await sleep(6000);
    shot('13-subtitles');
    await press('back');
    await focusOn(/^Resume/);
    await press('back');
    await focusOn(title);
});

step('Plays an episode, then the next', async () => {
    await tab('Series');
    await see('Trending this week', 30000);
    await sleep(1500);
    await press('down', 'ok');
    await focusOn(/^(Play|Resume|Watch).*/);
    await sleep(2000);
    shot('14-series');
    await press('ok');
    await playing();
    await pausedOn('Progress');
    await see(/S1:E1/);
    await press('down', 'right', 'right', 'right', 'right');
    await focusOn('Next episode');
    await press('ok');
    await sleep(1500);
    await playing();
    await pausedOn('Progress');
    await see(/S1:E2/);
});

step('Plays the radio', async () => {
    await tab('Radio'); // there with MOCK_RADIO=1
    await press('down', 'down');
    const { focused: station } = await focusOn(/Pulse|Jazz|Talk/);
    await press('ok');
    await sleep(6000);
    shot('18-radio');
    if (!/started|state:active/i.test(adb('shell', 'dumpsys', 'audio').split('\n').filter((l) => l.includes('AudioPlaybackConfiguration')).join('\n'))) throw new Error('No sound is playing');
    await press('ok');
    await sleep(1500);
    shot('19-station');
    await press('back');
    await focusOn(station);
});

step('Searches', async () => {
    await tab('Search');
    await press('down', 'ok');
    adb('shell', 'input', 'text', 'jazz');
    await see('Jazz Lounge 2');
    await press('back');
    await press('down');
    await focusOn('Jazz Lounge');
    shot('15-search');
    await press('ok');
    await focusOn('Pause');
    await playing();
    await press('back', 'back');
    await focusOn('Jazz Lounge');
});

step('Changes settings', async () => {
    await tab('Settings');
    await press('down');
    await focusOn(/5299|test/i);
    shot('16-settings');
    await press('down', 'down', 'down', 'down');
    await focusOn('Categories');
    await press('ok');
    await focusOn('News');
    await press('ok');
    await see('Hidden');
    await press('ok', 'back');
    await focusOn('Categories');
    await press('down');
    await focusOn('Sports');
    await press('ok');
    await see('Off');
    await press('ok');
    await press('back');
    await focusOn('Settings');
});

step('Types a sign-in', async () => {
    await tab('Settings');
    await press('down', 'down', 'ok');
    await focusOn('Set up from your phone');
    await press('down', 'ok');
    await focusOn('Server address');
    await press('ok');
    adb('shell', 'input', 'text', 'http://10.0.2.2:1');
    await sleep(500);
    await press('back', 'down', 'ok');
    adb('shell', 'input', 'text', 'someone');
    await sleep(500);
    shot('17-form');
    await press('back', 'down', 'down');
    await focusOn('Add');
    await press('ok');
    await see(/reach|connect|failed|couldn't|network/i, 30000);
    await focusOn('Add');
});

step('Comes back from the TV\'s home screen', async () => {
    await home();
    await press('down', 'ok');
    await focusOn('Pause');
    await playing();
    await press('home');
    await sleep(2500);
    adb('shell', 'am', 'start', '-a', 'android.intent.action.MAIN', '-c', 'android.intent.category.LEANBACK_LAUNCHER', '-n', `${APP}/.MainActivity`);
    await sleep(1500);
    await playing();
});

step('Leaves from the tabs', async () => {
    await home();
    await press('down', 'back');
    await focusOn('Live TV');
    await press('back');
    await sleep(1200);
    if (adb('shell', 'dumpsys', 'activity', 'activities').match(/topResumedActivity=.*/)?.[0].includes(APP)) throw new Error('It\'s still open');
});

adb('logcat', '-c');
let failed = 0;
for (const { name, run } of steps.filter((s) => s.name.toLowerCase().includes(only.toLowerCase()))) {
    const began = Date.now();
    try {
        await run();
        console.log(`passed  ${name} (${Math.round((Date.now() - began) / 1000)} s)`);
    } catch (err) {
        failed += 1;
        shot(`failed-${name.replace(/\W+/g, '-')}`);
        console.log(`FAILED  ${name}: ${err.message}`);
    }
}
// A wrong password was tried on purpose
const trouble = adb('logcat', '-d', '-v', 'brief').split('\n').filter((l) => /FATAL EXCEPTION|ANR in com\.tvweb|E\/ReactNativeJS/.test(l) && !/Xtream (Login|credentials)/.test(l));
if (trouble.length) { failed += 1; console.log(`The log has trouble:\n${trouble.slice(0, 12).join('\n')}`); }
process.exit(failed ? 1 : 0);

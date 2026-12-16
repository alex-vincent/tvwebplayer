/** Adding playlists and media servers, from the forms on the TV and from the phone's page. */
import { addPlaylist } from '../../../src/store/playlists';
import { useVodStore } from '../../../src/store/useVodStore';
import { useStore } from '../../../src/store/useStore';
import { signIn as signInSilo } from '../../../src/utils/siloClient';
import { signIn as signInJellyfin } from '../../../src/utils/jellyfinClient';

export const KINDS = {
    xtream: {
        title: 'Xtream Codes', detail: 'An IPTV login: server address, username and password', icon: 'tv',
        fields: [['url', 'Server address', { placeholder: 'http://provider.com:8080', keyboardType: 'url' }], ['user', 'Username'], ['pass', 'Password', { secure: true }]],
    },
    m3u: {
        title: 'M3U playlist', detail: 'A link to a playlist file', icon: 'tv',
        fields: [['url', 'Playlist address', { placeholder: 'https://…/playlist.m3u', keyboardType: 'url' }], ['guide', 'TV guide address (optional)', { placeholder: 'https://…/guide.xml', keyboardType: 'url', optional: true }]],
    },
    silo: {
        title: 'Silo', detail: 'Movies and series from your Silo server', icon: 'server',
        fields: [['url', 'Server address', { placeholder: 'https://silo.example.com', keyboardType: 'url' }], ['user', 'Username', { placeholder: 'name, or name#Profile' }], ['pass', 'Password', { secure: true }], ['pin', 'Profile PIN (if it has one)', { secure: true, keyboardType: 'number-pad', optional: true }]],
    },
    jellyfin: {
        title: 'Jellyfin', detail: 'Movies and series from a Jellyfin server', icon: 'server',
        fields: [['url', 'Server address', { placeholder: 'https://media.example.com:8096', keyboardType: 'url' }], ['user', 'Username'], ['pass', 'Password', { secure: true }]],
    },
    stalker: {
        title: 'Stalker portal', detail: 'A portal address and the MAC address it knows', icon: 'tv',
        fields: [['url', 'Portal address', { placeholder: 'http://portal.com/c', keyboardType: 'url' }], ['mac', 'MAC address', { placeholder: '00:1A:79:…' }]],
    },
};
const PLAYLISTS = new Set(['xtream', 'm3u', 'stalker']);

/** Signs in and saves it. Rejects with a sentence to show. */
export const connect = async (kind, values) => {
    const form = Object.fromEntries(Object.entries(values || {}).map(([k, v]) => [k, String(v ?? '').trim()]));
    const spec = KINDS[kind];
    if (!spec) throw new Error('That isn\'t something this app can add.');
    const missing = spec.fields.find(([name, , options]) => !options?.optional && !form[name] && name !== 'pass');
    if (missing) throw new Error(`${missing[1]} is empty.`);
    if (PLAYLISTS.has(kind)) {
        await addPlaylist({ kind, url: form.url, user: form.user, pass: form.pass, mac: form.mac, name: form.name || '' });
        if (kind === 'm3u' && form.guide) useStore.getState().setCustomEpgUrl(form.guide);
        return spec.title;
    }
    const result = kind === 'silo'
        ? await signInSilo(form.url, form.user, form.pass, form.pin || undefined)
        : await signInJellyfin(form.url, form.user, form.pass);
    useVodStore.getState().addMediaServer({ id: crypto.randomUUID(), kind, ...result });
    return result.name || spec.title;
};

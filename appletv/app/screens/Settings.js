import React, { useMemo, useState } from 'react';
import { FlatList, ScrollView, View } from 'react-native';
import { useStore } from '../../../src/store/useStore';
import { useVodStore } from '../../../src/store/useVodStore';
import { KIND_LABELS, playlistDetail, playlistName, reloadPlaylist, removePlaylist, switchPlaylist } from '../../../src/store/playlists';
import { forgetSavedCatalogs, SERVER_KINDS } from '../../../src/utils/vodSources';
import { signOut as signOutSilo } from '../../../src/utils/siloClient';
import { signOut as signOutJellyfin } from '../../../src/utils/jellyfinClient';
import { appVersion } from '../native';
import { Button, Field, ListRow, Txt, useNow } from '../ui/kit';
import { color } from '../ui/theme';
import { guideUrl, refreshGuide, useGuideStatus } from '../data/guide';
import { nav } from '../nav';

const Section = ({ title, children }) => (
    <View style={{ marginBottom: 34 }}>
        <Txt s="small" bold c={color.subtle} style={{ marginLeft: 28, marginBottom: 10 }}>{title}</Txt>
        {children}
    </View>
);

const confirm = (title, action, text, run) => nav.menu(title, [{ title: 'Cancel' }, { title: action, danger: true, icon: 'trash', onPress: run }], text);

const ago = (ms, now) => {
    const minutes = Math.round((now - ms) / 60000);
    if (minutes < 2) return 'just now';
    if (minutes < 90) return `${minutes} minutes ago`;
    const hours = Math.round(minutes / 60);
    return hours < 36 ? `${hours} hours ago` : `${Math.round(hours / 24)} days ago`;
};

export const Settings = () => {
    const now = useNow();
    const playlists = useStore((s) => s.playlists);
    const active = useStore((s) => s.activePlaylistId);
    const hidden = useStore((s) => s.hiddenGroups);
    const refreshed = useStore((s) => s.xmltvLastRefresh);
    const hasGuide = useStore((s) => !!guideUrl(s));
    const servers = useVodStore((s) => s.mediaServers);
    const tabs = useVodStore();
    const guide = useGuideStatus();
    const [busy, setBusy] = useState({}); // id -> what's happening, or what went wrong

    const run = async (id, doing, work) => {
        setBusy((b) => ({ ...b, [id]: doing }));
        try {
            await work();
            setBusy((b) => ({ ...b, [id]: undefined }));
        } catch (err) {
            setBusy((b) => ({ ...b, [id]: err.message || 'That didn\'t work.' }));
        }
    };
    const playlistMenu = (p) => nav.menu(playlistName(p), [
        p.id !== active && { title: 'Use this playlist', icon: 'play', onPress: () => run(p.id, 'Switching…', () => switchPlaylist(p.id)) },
        { title: 'Reload its channels', icon: 'back', onPress: () => run(p.id, 'Loading channels…', () => reloadPlaylist(p.id)) },
        {
            title: 'Remove', icon: 'trash', danger: true,
            onPress: () => confirm(`Remove ${playlistName(p)}?`, 'Remove', 'Its channels and favorites go from this Apple TV.', () => run(p.id, 'Removing…', () => removePlaylist(p.id))),
        },
    ].filter(Boolean));
    const serverMenu = (s) => {
        const { setMediaServerOn, removeMediaServer } = useVodStore.getState();
        nav.menu(s.name || SERVER_KINDS[s.kind], [
            { title: s.off ? 'Turn on' : 'Turn off', detail: s.off ? '' : 'Keeps its sign-in, hides its titles', onPress: () => setMediaServerOn(s.id, !!s.off) },
            {
                title: 'Remove', icon: 'trash', danger: true,
                onPress: () => confirm(`Remove ${s.name || SERVER_KINDS[s.kind]}?`, 'Remove', 'This Apple TV signs out of it.', () => {
                    (s.kind === 'silo' ? signOutSilo : signOutJellyfin)(s);
                    forgetSavedCatalogs(s);
                    removeMediaServer(s.id);
                }),
            },
        ]);
    };

    return (
        <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ width: 1200, alignSelf: 'center', paddingTop: 20, paddingBottom: 80 }}>
            <Section title="Playlists">
                {playlists.map((p) => (
                    <ListRow
                        key={p.id} icon="tv" title={playlistName(p)} selected={p.id === active} onPress={() => playlistMenu(p)}
                        detail={busy[p.id] || [p.kind === 'xtream' || p.name ? playlistDetail(p) : KIND_LABELS[p.kind], p.channelCount && `${p.channelCount.toLocaleString()} channels`].filter(Boolean).join(' · ')}
                    />
                ))}
                <ListRow icon="plus" title="Add a playlist or media server" onPress={() => nav.open('add')} />
            </Section>
            {servers.length > 0 && (
                <Section title="Media servers">
                    {servers.map((s) => (
                        <ListRow key={s.id} icon="server" title={s.name || SERVER_KINDS[s.kind]} value={s.off ? 'Off' : ''} onPress={() => serverMenu(s)} detail={[SERVER_KINDS[s.kind], s.userName, s.profileName].filter(Boolean).join(' · ')} />
                    ))}
                </Section>
            )}
            <Section title="TV guide">
                {hasGuide && (
                    <ListRow
                        icon="back" title="Reload the guide" onPress={() => refreshGuide(true)}
                        detail={guide.loading ? `Loading${guide.percent ? ` ${guide.percent}%` : '…'}` : guide.error || (refreshed ? `Updated ${ago(refreshed, now)}` : 'Not loaded yet')}
                    />
                )}
                <ListRow icon="clock" title="Guide address" detail={useStore.getState().customEpgUrl || (hasGuide ? 'From your provider' : 'None: M3U playlists need one')} onPress={() => nav.open('guideUrl')} />
                <ListRow icon="layers" title="Categories" value={hidden.length ? `${hidden.length} hidden` : 'All shown'} onPress={() => nav.open('categories')} />
            </Section>
            <Section title="Tabs">
                {[
                    ['sportsEnabled', 'setSportsEnabled', 'trophy', 'Sports', 'Games on your channels, from ESPN'],
                    ['radioEnabled', 'setRadioEnabled', 'radio', 'Radio', 'Your playlist\'s stations, when it has any'],
                    ['vodEnabled', 'setVodEnabled', 'film', 'Movies and series', ''],
                ].map(([key, setter, icon, title, detail]) => (
                    <ListRow key={key} icon={icon} title={title} detail={detail} value={tabs[key] ? 'On' : 'Off'} onPress={() => tabs[setter](!tabs[key])} />
                ))}
            </Section>
            <Section title="Movies and series">
                <ListRow
                    icon="trash" title="Clear watch history"
                    onPress={() => confirm('Clear watch history?', 'Clear', 'Continue watching and watched marks go from this Apple TV.', () => useVodStore.getState().clearProgress())}
                />
            </Section>
            <Txt s="tiny" c={color.subtle} style={{ marginLeft: 28 }}>Plexify for Apple TV {appVersion}. Movie lists and artwork from TMDB, which doesn&apos;t endorse this app. Scores from ESPN, songs from xmplaylist, lyrics from LRCLIB. Plays video with AetherEngine (LGPL 3.0) and FFmpeg (LGPL 2.1).</Txt>
        </ScrollView>
    );
};

export const Categories = () => {
    const providerGroups = useStore((s) => s.groups);
    const hidden = useStore((s) => s.hiddenGroups);
    const setGroupsHidden = useStore((s) => s.setGroupsHidden);
    const groups = useMemo(() => providerGroups.filter((g) => g !== 'All'), [providerGroups]);
    const off = useMemo(() => new Set(hidden), [hidden]);
    return (
        <View style={{ flex: 1, backgroundColor: color.bg, paddingTop: 70, width: 1100, alignSelf: 'center' }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 20, marginBottom: 24 }}>
                <Txt s="heading" bold style={{ flex: 1 }}>Categories</Txt>
                <Button title="Show all" onPress={() => setGroupsHidden(groups, false)} />
                <Button title="Hide all" onPress={() => setGroupsHidden(groups, true)} />
            </View>
            <FlatList
                data={groups}
                extraData={off}
                keyExtractor={(g) => g}
                renderItem={({ item: g, index }) => <ListRow first={index === 0} title={g} selected={!off.has(g)} value={off.has(g) ? 'Hidden' : ''} onPress={() => setGroupsHidden([g], !off.has(g))} />}
                contentContainerStyle={{ paddingBottom: 60 }}
                showsVerticalScrollIndicator={false}
                removeClippedSubviews={false}
            />
        </View>
    );
};

export const GuideUrl = () => {
    const [url, setUrl] = useState(useStore.getState().customEpgUrl);
    return (
        <View style={{ flex: 1, backgroundColor: color.bg }}>
            <View style={{ width: 1000, alignSelf: 'center', paddingTop: 120 }}>
                <Txt s="heading" bold>Guide address</Txt>
                <Txt s="small" c={color.subtle} style={{ marginBottom: 30 }}>An XMLTV file. Leave it empty to use your provider&apos;s own guide.</Txt>
                <Field title="Address" first value={url} onChangeText={setUrl} placeholder="https://…/guide.xml" keyboardType="url" />
                <Button title="Save" icon="check" onPress={() => { useStore.getState().setCustomEpgUrl(url.trim()); nav.close(); }} />
            </View>
        </View>
    );
};

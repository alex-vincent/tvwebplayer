import React, { Component, useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import FocusGuide from './ui/FocusGuide';
import { useStore, selectRadioStations } from '../../src/store/useStore';
import { useVodStore } from '../../src/store/useVodStore';
import { boot } from './data/boot';
import { nav, useNav } from './nav';
import { Button, Focusable, ListRow, Message, Spinner, Txt } from './ui/kit';
import { Layer, focusNode, useBack, useBackButton } from './ui/layers';
import { color, SAFE_X, SAFE_Y } from './ui/theme';
import { Live, Replays } from './screens/Live';
import { Grid, Library } from './screens/Library';
import { Title } from './screens/Title';
import { Search } from './screens/Search';
import { Categories, GuideUrl, Settings } from './screens/Settings';
import { AddForm, AddMenu, PhoneSetup } from './screens/Add';
import { ChannelPlayer } from './screens/ChannelPlayer';
import { MoviePlayer } from './screens/MoviePlayer';
import { Sports } from './screens/Sports';
import { Radio, RadioChip, RadioPage } from './screens/Radio';
import { RadioPlayer } from './screens/RadioPlayer';

const TABS = [
    { id: 'live', title: 'Live TV', page: Live },
    { id: 'sports', title: 'Sports', page: Sports },
    { id: 'radio', title: 'Radio', page: Radio },
    { id: 'movie', title: 'Movies', page: () => <Library type="movie" /> },
    { id: 'series', title: 'Series', page: () => <Library type="series" /> },
    { id: 'search', title: 'Search', page: Search },
    { id: 'settings', title: 'Settings', page: Settings },
];

/** The tabs there's something to show for, less those turned off in Settings. */
const useTabs = () => {
    const channels = useStore((s) => s.channels.length > 0);
    const stations = useStore((s) => selectRadioStations(s).length > 0);
    const { sportsEnabled: sports, radioEnabled: radio, vodEnabled: vod } = useVodStore();
    return useMemo(() => {
        const on = { sports: channels && sports, radio: stations && radio, movie: vod, series: vod };
        return TABS.filter((t) => on[t.id] !== false);
    }, [channels, stations, sports, radio, vod]);
};

/** A list of choices, over whatever opened it. */
const Menu = ({ title, options, text }) => {
    const selected = Math.max(0, options.findIndex((o) => o.selected));
    return (
        <View style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(0,0,0,0.7)', alignItems: 'center', justifyContent: 'center' }]}>
            <View style={{ width: 900, maxHeight: 900, backgroundColor: '#202020', borderRadius: 30, padding: 34 }}>
                <Txt s="heading" bold numberOfLines={2} style={{ marginHorizontal: 28, marginBottom: 14 }}>{title}</Txt>
                {text ? <Txt s="small" c={color.muted} numberOfLines={9} style={{ marginHorizontal: 28, marginBottom: 22, lineHeight: 36 }}>{text}</Txt> : null}
                <ScrollView showsVerticalScrollIndicator={false} style={{ flexGrow: 0 }}>
                    {options.map((o, i) => (
                        <ListRow
                            key={`${i}${o.title}`} first={i === selected} title={o.title} detail={o.detail} icon={o.icon} selected={o.selected} danger={o.danger}
                            onPress={() => { nav.close(); o.onPress?.(); }}
                        />
                    ))}
                </ScrollView>
            </View>
        </View>
    );
};

const PAGES = {
    menu: Menu, movie: MoviePlayer, radio: RadioPage, title: Title, grid: Grid, replays: Replays,
    add: AddMenu, form: AddForm, phone: PhoneSetup, categories: Categories, guideUrl: GuideUrl, playlists: () => <View style={{ flex: 1, backgroundColor: color.bg, paddingTop: 70 }}><Settings /></View>,
};
// The page under these still shows
const OVER = new Set(['menu']);

const Page = ({ page }) => {
    const Screen = PAGES[page.name];
    useBack(nav.close, true, 0);
    return <Screen {...page.props} />;
};

const Tabs = () => {
    const tabs = useTabs();
    const picked = useNav((s) => s.tab);
    const tab = tabs.some((t) => t.id === picked) ? picked : 'live';
    const [onBar, setOnBar] = useState(true);
    const buttons = useRef({});
    const timer = useRef(null);
    const seen = useRef(new Set([tab]));
    seen.current.add(tab);
    useEffect(() => () => clearTimeout(timer.current), []);
    // Back goes up to the tabs, and from there out of the app
    useBack(() => focusNode(buttons.current[tab]), !onBar, 0);
    const pick = (id) => { clearTimeout(timer.current); useNav.getState().setTab(id); };
    return (
        <View style={{ flex: 1, backgroundColor: color.bg }}>
            <FocusGuide
                autoFocus
                onFocusEnter={() => setOnBar(true)}
                onFocusLeave={() => setOnBar(false)}
                style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: SAFE_X, paddingTop: SAFE_Y - 10, paddingBottom: 18 }}
            >
                {tabs.map((t) => (
                    <Focusable
                        key={t.id}
                        ref={(node) => { buttons.current[t.id] = node; }}
                        first={t.id === tab}
                        label={t.title}
                        // The page changes as the focus settles on its tab
                        onFocus={() => { clearTimeout(timer.current); if (t.id !== tab) timer.current = setTimeout(() => pick(t.id), 250); }}
                        onBlur={() => clearTimeout(timer.current)}
                        onPress={() => pick(t.id)}
                        style={(f) => ({ paddingHorizontal: 30, paddingVertical: 14, borderRadius: 40, backgroundColor: f ? color.focus : t.id === tab ? 'rgba(255,255,255,0.14)' : 'transparent' })}
                    >
                        {(f) => <Txt bold c={f ? color.onFocus : t.id === tab ? color.text : color.subtle}>{t.title}</Txt>}
                    </Focusable>
                ))}
                <View style={{ flex: 1 }} />
                <RadioChip />
            </FocusGuide>
            <View style={{ flex: 1 }}>
                {tabs.filter((t) => t.id === tab).map(({ id, page: Screen }) => (
                    <FocusGuide key={id} autoFocus style={{ flex: 1 }}><Screen /></FocusGuide>
                ))}
            </View>
        </View>
    );
};

const Root = () => {
    const pages = useNav((s) => s.pages);
    const started = useStore((s) => s.playlists.length > 0);
    const servers = useVodStore((s) => s.mediaServers.length > 0);
    useBackButton();
    const empty = !started && !servers;
    // What's hidden behind a full page isn't drawn
    let covered = pages.length - 1;
    while (covered > 0 && OVER.has(pages[covered].name)) covered -= 1;
    const coversTabs = pages.some((p) => !OVER.has(p.name));
    const top = pages[pages.length - 1]?.name;
    const channelOpen = pages.some((p) => p.name === 'channel');
    return (
        <View style={{ flex: 1, backgroundColor: color.bg }}>
            <Layer active={!pages.length} hidden={coversTabs}>{empty ? <AddMenu welcome /> : <Tabs />}</Layer>
            {/* Not a page like the others: it stays when its page closes, playing in the guide */}
            <ChannelPlayer full={channelOpen} active={channelOpen ? top === 'channel' : !top} />
            <RadioPlayer />
            {pages.map((page, i) => page.name !== 'channel' && (
                <Layer key={page.key} active={i === pages.length - 1} hidden={i < covered}><Page page={page} /></Layer>
            ))}
        </View>
    );
};

/** A mistake in one page shows a way out rather than a black screen. */
class Safety extends Component {
    state = { error: null };

    static getDerivedStateFromError(error) { return { error }; }

    componentDidCatch(error, info) { console.error('Page failed:', error, info?.componentStack); }

    render() {
        if (!this.state.error) return this.props.children;
        return (
            <View style={{ flex: 1, backgroundColor: color.bg }}>
                <Message title="Something went wrong" text={String(this.state.error?.message || this.state.error)}>
                    <Button first title="Start again" onPress={() => { nav.closeAll(); this.setState({ error: null }); }} />
                </Message>
            </View>
        );
    }
}

export default function App() {
    const [ready, setReady] = useState(false);
    useEffect(() => {
        boot().catch((err) => console.error('Starting up:', err)).finally(() => setReady(true));
    }, []);
    return (
        <View style={{ flex: 1, backgroundColor: color.bg }}>
            <Safety>{ready ? <Root /> : <Spinner style={{ flex: 1 }} />}</Safety>
        </View>
    );
}

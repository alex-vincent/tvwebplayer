import React, { Component, useEffect, useRef, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import FocusGuide from './ui/FocusGuide';
import { useStore } from '../../src/store/useStore';
import { useVodStore } from '../../src/store/useVodStore';
import { boot } from './data/boot';
import { nav, useNav } from './nav';
import { Button, Focusable, ListRow, Message, Spinner, Txt } from './ui/kit';
import { Layer, focusNode, useBack, useBackButton } from './ui/layers';
import { color, SAFE_Y } from './ui/theme';
import { Live, Replays } from './screens/Live';
import { Grid, Library } from './screens/Library';
import { Title } from './screens/Title';
import { Search } from './screens/Search';
import { Categories, GuideUrl, Settings } from './screens/Settings';
import { AddForm, AddMenu, PhoneSetup } from './screens/Add';
import { ChannelPlayer } from './screens/ChannelPlayer';
import { MoviePlayer } from './screens/MoviePlayer';

const TABS = [
    { id: 'live', title: 'Live TV', page: Live },
    { id: 'movie', title: 'Movies', page: () => <Library type="movie" /> },
    { id: 'series', title: 'Series', page: () => <Library type="series" /> },
    { id: 'search', title: 'Search', page: Search },
    { id: 'settings', title: 'Settings', page: Settings },
];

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
    menu: Menu, channel: ChannelPlayer, movie: MoviePlayer, title: Title, grid: Grid, replays: Replays,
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
    const tab = useNav((s) => s.tab);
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
                style={{ flexDirection: 'row', justifyContent: 'center', gap: 10, paddingTop: SAFE_Y - 10, paddingBottom: 18 }}
            >
                {TABS.map((t) => (
                    <Focusable
                        key={t.id}
                        ref={(node) => { buttons.current[t.id] = node; }}
                        first={t.id === tab}
                        label={t.title}
                        // The page changes as the focus settles on its tab
                        onFocus={() => { clearTimeout(timer.current); if (t.id !== tab) timer.current = setTimeout(() => pick(t.id), 250); }}
                        onBlur={() => clearTimeout(timer.current)}
                        onPress={() => pick(t.id)}
                        style={(f) => ({ paddingHorizontal: 34, paddingVertical: 14, borderRadius: 40, backgroundColor: f ? color.focus : t.id === tab ? 'rgba(255,255,255,0.14)' : 'transparent' })}
                    >
                        {(f) => <Txt bold c={f ? color.onFocus : t.id === tab ? color.text : color.subtle}>{t.title}</Txt>}
                    </Focusable>
                ))}
            </FocusGuide>
            <View style={{ flex: 1 }}>
                {TABS.filter((t) => t.id === tab).map(({ id, page: Screen }) => (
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
    return (
        <View style={{ flex: 1, backgroundColor: color.bg }}>
            <Layer active={!pages.length} hidden={coversTabs}>{empty ? <AddMenu welcome /> : <Tabs />}</Layer>
            {pages.map((page, i) => (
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

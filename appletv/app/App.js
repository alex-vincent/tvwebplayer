import React, { Component, useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Easing, ScrollView, StyleSheet, View } from 'react-native';
import FocusGuide from './ui/FocusGuide';
import { useStore, selectRadioStations } from '../../src/store/useStore';
import { useVodStore } from '../../src/store/useVodStore';
import { boot } from './data/boot';
import { nav, useNav } from './nav';
import { Button, Focusable, Icon, ListRow, Message, outlined, Spinner, Txt } from './ui/kit';
import { Layer, focusNode, useBack, useBackButton, useLayer } from './ui/layers';
import { color, SAFE_X, SAFE_Y, TABS_H } from './ui/theme';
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
    { id: 'search', title: 'Search', icon: 'search', page: Search },
    { id: 'settings', title: 'Settings', icon: 'settings', page: Settings },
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
                            key={`${i}${o.title}`} first={i === selected} title={o.title} detail={o.detail} value={o.value} icon={o.icon} selected={o.selected} danger={o.danger}
                            onPress={() => { nav.close(); o.onPress?.(); }}
                        />
                    ))}
                </ScrollView>
            </View>
        </View>
    );
};

const Dropdown = ({ at, options }) => {
    const selected = Math.max(0, options.findIndex((o) => o.selected));
    return (
        <View style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(0,0,0,0.35)' }]}>
            <View style={{ position: 'absolute', ...at, backgroundColor: '#262626', borderRadius: 20, borderWidth: 1, borderColor: 'rgba(255,255,255,0.16)', padding: 8 }}>
                {options.map((o, i) => (
                    <Focusable
                        key={o.title} first={i === selected} label={o.title} onPress={() => { nav.close(); o.onPress(); }}
                        style={(f) => ({ height: 54, borderRadius: 13, paddingHorizontal: 18, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', ...outlined(f) })}
                    >
                        <Txt s={24} bold={o.selected}>{o.title}</Txt>
                        {o.selected && <Icon name="check" s={22} />}
                    </Focusable>
                ))}
            </View>
        </View>
    );
};

const PAGES = {
    menu: Menu, dropdown: Dropdown, movie: MoviePlayer, radio: RadioPage, title: Title, grid: Grid, replays: Replays,
    add: AddMenu, form: AddForm, phone: PhoneSetup, categories: Categories, guideUrl: GuideUrl, playlists: () => <View style={{ flex: 1, backgroundColor: color.bg, paddingTop: 70 }}><Settings /></View>,
};
// The page under these still shows
const OVER = new Set(['menu', 'dropdown']);

/** The tab that's open, of those there are. */
const useTab = (tabs) => {
    const picked = useNav((s) => s.tab);
    return tabs.some((t) => t.id === picked) ? picked : 'live';
};

/**
 * The bar of tabs, which the focus comes up to at the one that's open, whichever it was last on: as a menu closes,
 * the TV can pass over another. `onPick`: a press on one. `onLand`: the focus has reached one. `nodes`: their views,
 * by id. `inPage`: on a page over the tabs, which it doesn't start on.
 */
const TabBar = ({ tabs, tab, onPick, onLand, onBlur, nodes, inPage = false, ...props }) => {
    const [current, setCurrent] = useState(null);
    return (
        <FocusGuide
            autoFocus
            destinations={current ? [current] : undefined}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 8, height: TABS_H, paddingHorizontal: SAFE_X, paddingTop: SAFE_Y - 10, paddingBottom: 18, zIndex: 1 }} // over a page's artwork, which reaches up behind it
            {...props}
        >
            {tabs.map((t) => (
                <Focusable
                    key={t.id}
                    ref={(node) => { if (nodes) nodes.current[t.id] = node; if (node && t.id === tab) setCurrent(node); }}
                    first={!inPage && t.id === tab}
                    label={t.title}
                    onFocus={() => onLand?.(t.id)}
                    onBlur={onBlur}
                    onPress={() => onPick(t.id)}
                    style={(f) => ({ height: 63, justifyContent: 'center', paddingHorizontal: t.icon ? 15 : 30, borderRadius: 40, backgroundColor: f ? color.focus : t.id === tab ? 'rgba(255,255,255,0.14)' : 'transparent' })}
                >
                    {(f) => {
                        const c = f ? color.onFocus : t.id === tab ? color.text : color.subtle;
                        return t.icon ? <Icon name={t.icon} s={33} c={c} /> : <Txt bold c={c}>{t.title}</Txt>;
                    }}
                </Focusable>
            ))}
            <View style={{ flex: 1 }} />
            <RadioChip />
        </FocusGuide>
    );
};

// Pages that leave room for the tabs at the top
const WITH_TABS = new Set(['title']);

/** The tabs on such a page. A press leaves it; passing over them doesn't, as it does on the tabs' own pages. */
const PageTabs = () => {
    const tabs = useTabs();
    const tab = useTab(tabs);
    return (
        <View style={{ position: 'absolute', top: 0, left: 0, right: 0 }}>
            <TabBar inPage tabs={tabs} tab={tab} onPick={(id) => { useNav.getState().setTab(id); nav.closeAll(); }} />
        </View>
    );
};

const Page = ({ page }) => {
    const Screen = PAGES[page.name];
    useBack(nav.close, true, 0);
    if (!WITH_TABS.has(page.name)) return <Screen {...page.props} />;
    return <View style={{ flex: 1 }}><Screen {...page.props} /><PageTabs /></View>;
};

const Tabs = () => {
    const tabs = useTabs();
    const tab = useTab(tabs);
    const [onBar, setOnBar] = useState(true);
    const buttons = useRef({});
    const timer = useRef(null);
    useEffect(() => () => clearTimeout(timer.current), []);
    // Back goes up to the tabs, and from there out of the app
    useBack(() => focusNode(buttons.current[tab]), !onBar, 0);
    const pick = (id) => { clearTimeout(timer.current); useNav.getState().setTab(id); };
    // Another tab was chosen on a page over this: the focus goes to it. The TV first puts it on one of its own
    // choosing, which isn't to open that
    const { active } = useLayer();
    const left = useRef(tab);
    const holdUntil = useRef(0);
    useEffect(() => {
        if (!active) { left.current = tab; return undefined; }
        if (left.current === tab) return undefined;
        left.current = tab;
        holdUntil.current = Date.now() + 600;
        const t = setTimeout(() => focusNode(buttons.current[tab]), 120);
        return () => clearTimeout(t);
    }, [active]); // eslint-disable-line react-hooks/exhaustive-deps
    const land = (id) => {
        clearTimeout(timer.current);
        if (id !== tab && Date.now() > holdUntil.current) timer.current = setTimeout(() => pick(id), 250);
    };
    return (
        <View style={{ flex: 1, backgroundColor: color.bg }}>
            <TabBar
                tabs={tabs} tab={tab} nodes={buttons} onPick={pick}
                // The page changes as the focus settles on its tab
                onLand={land}
                onBlur={() => clearTimeout(timer.current)}
                onFocusEnter={() => setOnBar(true)}
                onFocusLeave={() => setOnBar(false)}
            />
            <View style={{ flex: 1 }}>
                {tabs.filter((t) => t.id === tab).map(({ id, page: Screen }) => (
                    <FocusGuide key={id} autoFocus style={{ flex: 1 }}><Screen /></FocusGuide>
                ))}
            </View>
        </View>
    );
};

/* ---------- Pages that fade ---------- */

// Their artwork and name are where they were on the page under them: fading from one to the other leaves those still
const FADES = new Set(['title']);
const FADE_IN = 380;
const FADE_OUT = 260;

const Fade = ({ leaving, children }) => {
    const shown = useRef(new Animated.Value(0.05)).current; // the focus can't go to what isn't there at all
    useEffect(() => {
        Animated.timing(shown, { toValue: leaving ? 0 : 1, duration: leaving ? FADE_OUT : FADE_IN, easing: Easing.inOut(Easing.quad), useNativeDriver: true }).start();
    }, [leaving, shown]);
    return <Animated.View style={{ flex: 1, opacity: shown }}>{children}</Animated.View>;
};

/** { leaving: the page just closed, while it fades; arriving: the key of one still fading in }. */
const useFades = (pages) => {
    const [before, setBefore] = useState(pages);
    const [leaving, setLeaving] = useState(null);
    const [arriving, setArriving] = useState(null);
    if (before !== pages) {
        // As it's drawn, so there's no moment without it
        const last = before[before.length - 1];
        const top = pages[pages.length - 1];
        setBefore(pages);
        setLeaving(pages.length < before.length && last && FADES.has(last.name) ? last : null);
        setArriving(pages.length > before.length && FADES.has(top.name) ? top.key : null);
    }
    useEffect(() => {
        if (!leaving && arriving == null) return undefined;
        const t = setTimeout(() => { setLeaving(null); setArriving(null); }, (leaving ? FADE_OUT : FADE_IN) + 40);
        return () => clearTimeout(t);
    }, [leaving, arriving]);
    return { leaving, arriving };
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
    const { leaving, arriving } = useFades(pages);
    // What's under a page still fading in shows through it
    if (covered >= 0 && pages[covered].key === arriving) covered -= 1;
    const coversTabs = pages.some((p) => !OVER.has(p.name) && p.key !== arriving);
    const top = pages[pages.length - 1]?.name;
    const channelOpen = pages.some((p) => p.name === 'channel');
    return (
        <View style={{ flex: 1, backgroundColor: color.bg }}>
            <Layer active={!pages.length} hidden={coversTabs}>{empty ? <AddMenu welcome /> : <Tabs />}</Layer>
            {/* Not a page like the others: it stays when its page closes, playing in the guide */}
            <ChannelPlayer full={channelOpen} active={channelOpen ? top === 'channel' : !top} />
            <RadioPlayer />
            {(leaving ? [...pages, leaving] : pages).map((page, i) => page.name !== 'channel' && (
                <Layer key={page.key} active={i === pages.length - 1} hidden={i < covered}>
                    {FADES.has(page.name) ? <Fade leaving={page === leaving}><Page page={page} /></Fade> : <Page page={page} />}
                </Layer>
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

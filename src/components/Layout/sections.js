import { useStore, selectRadioStations } from '../../store/useStore';
import { useVodStore, useVodAvailable } from '../../store/useVodStore';
import { Tv, Film, Clapperboard, Trophy, Radio } from 'lucide-react';

const SECTIONS = [
    { id: 'live', label: 'Live TV', icon: Tv, needs: 'channels' },
    { id: 'sports', label: 'Sports', icon: Trophy, needs: 'channels' },
    { id: 'radio', label: 'Radio', icon: Radio, needs: 'radio' },
    { id: 'movie', label: 'Movies', icon: Film, needs: 'vod' },
    { id: 'series', label: 'Series', icon: Clapperboard, needs: 'vod' },
];

export const sectionLabel = (id) => SECTIONS.find((s) => s.id === id)?.label;

/** The sections there's something to show for, and the one on screen (null in Settings). */
export const useSections = () => {
    const section = useVodStore((s) => s.section);
    const sportsEnabled = useVodStore((s) => s.sportsEnabled);
    const radioEnabled = useVodStore((s) => s.radioEnabled);
    const vodAvailable = useVodAvailable();
    const hasChannels = useStore((s) => s.channels.length > 0);
    const hasRadio = useStore((s) => selectRadioStations(s).length > 0) && radioEnabled;
    const inSettings = useStore((s) => s.forceShowPlaylistManager);
    const sections = SECTIONS.filter((s) => (s.needs === 'vod' ? vodAvailable
        : s.needs === 'radio' ? hasRadio
            : hasChannels && (s.id !== 'sports' || sportsEnabled)));
    return { sections, active: inSettings ? null : section };
};

/** Opens a section. Picking the one that's already showing its first page goes to the top of it. */
export const goToSection = (id) => {
    const v = useVodStore.getState();
    const there = !useStore.getState().forceShowPlaylistManager && v.section === id;
    if (there && !v.detail && !v.search && (!v.playing || v.vodMinimized)) {
        const page = document.querySelector('main [data-page-scroll]');
        if (page?.scrollTop > 0) { page.scrollTo({ top: 0, behavior: 'smooth' }); return; }
    }
    v.setSection(id);
};

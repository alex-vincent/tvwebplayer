import React from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useVodStore } from '../../store/useVodStore';
import { VideoSlot } from '../Player/videoHost';
import VodBrowser from './VodBrowser';
import VodDetail from './VodDetail';

/**
 * Movies or Series: the player, a title's page, or browsing. The player is rendered once for the
 * whole app (PlaybackHost) and shown here, or in the bar at the bottom while you browse.
 */
const VodView = ({ type }) => {
    const { playing, detail } = useVodStore(useShallow((s) => ({ playing: !!s.playing && !s.vodMinimized, detail: s.detail })));
    if (playing) return <VideoSlot />;
    if (detail) return <VodDetail detail={detail} />;
    return <VodBrowser type={type} />;
};

export default VodView;

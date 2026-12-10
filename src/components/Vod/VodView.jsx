import React from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useVodStore } from '../../store/useVodStore';
import VodBrowser from './VodBrowser';
import VodDetail from './VodDetail';
import VodPlayer from './VodPlayer';

/** Movies or Series: the player, a title's page, or browsing. */
const VodView = ({ type }) => {
    const { playing, detail } = useVodStore(useShallow((s) => ({ playing: s.playing, detail: s.detail })));
    if (playing) return <VodPlayer key={playing.key} item={playing} />;
    if (detail) return <VodDetail detail={detail} />;
    return <VodBrowser type={type} />;
};

export default VodView;

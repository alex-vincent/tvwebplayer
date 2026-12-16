import React, { memo, useState } from 'react';
import { FlatList, View } from 'react-native';
import { Image } from 'expo-image';
import { Bar, Focusable, Icon, Txt } from './kit';
import { color, POSTER_H, POSTER_W, SAFE_X } from './theme';
import { cleanTitle, qualityTags } from '../../../src/utils/vodTitles';
import { progressFraction } from '../../../src/store/useVodStore';
import { vodKey } from '../../../src/utils/xtreamVod';

export const thumb = (url, size = 'w342') => (typeof url === 'string' ? url.replace(/(image\.tmdb\.org\/t\/p\/)[^/]+\//, `$1${size}/`) : '');

/** A picture, or an icon when there's none or it doesn't load. */
export const Picture = ({ src, icon = 'film', fit = 'cover', style, iconSize = 60 }) => {
    const [failed, setFailed] = useState(null);
    const ok = !!src && failed !== src;
    return (
        <View style={[{ backgroundColor: color.field, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }, style]}>
            {ok
                ? <Image source={src} contentFit={fit} transition={150} recyclingKey={src} onError={() => setFailed(src)} style={{ width: '100%', height: '100%' }} />
                : <Icon name={icon} s={iconSize} c="#555" />}
        </View>
    );
};

export const titleProgress = (item, progress) => {
    if (item.type !== 'movie') return 0;
    const ids = item.versions ? item.versions.map((v) => v.id) : [item.id];
    return Math.max(0, ...ids.map((id) => progressFraction(progress[vodKey('movie', id)])));
};

export const itemKey = (item) => `${item.source || 'xtream'}|${item.type}|${item.id}`;

export const PosterCard = memo(({ item, onPress, onLongPress, progress = 0, first }) => {
    const { title, year } = cleanTitle(item.name);
    const badge = qualityTags(item.name)[0];
    return (
        <Focusable first={first} grow={1.1} label={title} onPress={() => onPress(item)} onLongPress={onLongPress && (() => onLongPress(item))} outerStyle={{ width: POSTER_W }}>
            {(f) => (
                <>
                    <View style={{ borderRadius: 14, overflow: 'hidden', borderWidth: 4, borderColor: f ? color.focus : 'transparent' }}>
                        <Picture src={thumb(item.poster)} style={{ width: POSTER_W - 8, height: POSTER_H - 8 }} />
                        {badge && badge !== 'HD' && (
                            <View style={{ position: 'absolute', top: 8, left: 8, backgroundColor: 'rgba(0,0,0,0.72)', borderRadius: 6, paddingHorizontal: 8, paddingVertical: 2 }}>
                                <Txt s={18} bold>{badge}</Txt>
                            </View>
                        )}
                        {progress > 0 && <Bar value={progress} style={{ position: 'absolute', left: 0, right: 0, bottom: 0, borderRadius: 0 }} />}
                    </View>
                    <Txt s="tiny" c={f ? color.text : color.muted} bold={f} numberOfLines={1} style={{ marginTop: 10, textAlign: 'center' }}>{title}</Txt>
                    <Txt s={19} c={color.subtle} numberOfLines={1} style={{ textAlign: 'center' }}>
                        {[item.year || year, item.rating && `★ ${item.rating}`].filter(Boolean).join('   ') || ' '}
                    </Txt>
                </>
            )}
        </Focusable>
    );
});
PosterCard.displayName = 'PosterCard';

const GAP = 34;
/** A titled row of cards that scrolls sideways. */
export const CardRow = memo(({ title, data, keyOf, renderCard, cardWidth = POSTER_W, height }) => (
    <View style={{ marginBottom: 14 }}>
        <Txt s="heading" bold style={{ marginLeft: SAFE_X, fontSize: 32 }}>{title}</Txt>
        <FlatList
            horizontal
            data={data}
            keyExtractor={keyOf}
            renderItem={({ item, index }) => renderCard(item, index)}
            ItemSeparatorComponent={() => <View style={{ width: GAP }} />}
            getItemLayout={(_, index) => ({ length: cardWidth, offset: SAFE_X + index * (cardWidth + GAP), index })}
            contentContainerStyle={{ paddingHorizontal: SAFE_X, paddingVertical: 24 }}
            style={{ height, flexGrow: 0 }}
            showsHorizontalScrollIndicator={false}
            initialNumToRender={8}
            windowSize={5}
            removeClippedSubviews={false}
        />
    </View>
));
CardRow.displayName = 'CardRow';
export const POSTER_ROW_H = POSTER_H + 120;

import React, { memo, useState } from 'react';
import { FlatList, View } from 'react-native';
import { Image } from 'expo-image';
import FocusGuide from './FocusGuide';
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

/** Artwork with rounded corners, and the outline around it when it has the focus (or a fainter one: `mark`). */
export const Frame = ({ focused, mark, width, height, children }) => (
    <View style={{ width, height }}>
        <View style={{ width, height, borderRadius: 14, overflow: 'hidden' }}>{children}</View>
        {(focused || mark) && (
            <View pointerEvents="none" style={{ position: 'absolute', top: -7, left: -7, right: -7, bottom: -7, borderRadius: 20, borderWidth: 4, borderColor: focused ? color.focus : 'rgba(255,255,255,0.35)' }} />
        )}
    </View>
);

export const titleProgress = (item, progress) => {
    if (item.type !== 'movie') return 0;
    const ids = item.versions ? item.versions.map((v) => v.id) : [item.id];
    return Math.max(0, ...ids.map((id) => progressFraction(progress[vodKey('movie', id)])));
};

export const itemKey = (item) => `${item.source || 'xtream'}|${item.type}|${item.id}`;

export const PosterCard = memo(({ item, onFocus, onPress, onLongPress, progress = 0, first }) => {
    const { title, year } = cleanTitle(item.name);
    const badge = qualityTags(item.name)[0];
    return (
        <Focusable first={first} grow={1.07} label={title} onFocus={onFocus && (() => onFocus(item))} onPress={() => onPress(item)} onLongPress={onLongPress && (() => onLongPress(item))} outerStyle={{ width: POSTER_W }}>
            {(f) => (
                <>
                    <Frame focused={f} width={POSTER_W} height={POSTER_H}>
                        <Picture src={thumb(item.poster)} style={{ width: POSTER_W, height: POSTER_H }} />
                        {badge && badge !== 'HD' && (
                            <View style={{ position: 'absolute', top: 8, left: 8, backgroundColor: 'rgba(0,0,0,0.72)', borderRadius: 6, paddingHorizontal: 8, paddingVertical: 2 }}>
                                <Txt s={18} bold>{badge}</Txt>
                            </View>
                        )}
                        {progress > 0 && <Bar value={progress} style={{ position: 'absolute', left: 0, right: 0, bottom: 0, borderRadius: 0 }} />}
                    </Frame>
                    <Txt s="tiny" c={f ? color.text : color.muted} bold={f} numberOfLines={1} style={{ marginTop: 14 }}>{title}</Txt>
                    <Txt s={19} c={color.subtle} numberOfLines={1}>
                        {[item.year || year, item.rating && `★ ${item.rating}`].filter(Boolean).join('   ') || ' '}
                    </Txt>
                </>
            )}
        </Focusable>
    );
});
PosterCard.displayName = 'PosterCard';

const GAP = 34;
/**
 * A titled row of cards that scrolls sideways. The TV only looks straight up and down for where to go next, so a row
 * that ends before the screen does takes the focus across its whole width, or it couldn't be reached from beside it.
 */
export const CardRow = memo(({ title, data, keyOf, renderCard, cardWidth = POSTER_W, height }) => (
    <FocusGuide autoFocus={SAFE_X + data.length * (cardWidth + GAP) < 1920 - SAFE_X} style={{ marginBottom: 6 }}>
        <Txt s="heading" bold style={{ marginLeft: SAFE_X, fontSize: 32 }}>{title}</Txt>
        <FlatList
            horizontal
            data={data}
            keyExtractor={keyOf}
            renderItem={({ item, index }) => renderCard(item, index)}
            ItemSeparatorComponent={() => <View style={{ width: GAP }} />}
            getItemLayout={(_, index) => ({ length: cardWidth, offset: SAFE_X + index * (cardWidth + GAP), index })}
            contentContainerStyle={{ paddingHorizontal: SAFE_X, paddingVertical: 28 }}
            style={{ height, flexGrow: 0 }}
            showsHorizontalScrollIndicator={false}
            initialNumToRender={8}
            windowSize={5}
            removeClippedSubviews={false}
        />
    </FocusGuide>
));
CardRow.displayName = 'CardRow';
export const POSTER_ROW_H = POSTER_H + 116;

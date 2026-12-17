import { registerRootComponent } from 'expo';
import React from 'react';
import { Text, View } from 'react-native';

// Loaded inside a try, so a mistake while starting says what it was rather than closing the app
const load = () => {
    try {
        require('./app/globals');
        require('./app/dev');
        return require('./app/App').default;
    } catch (err) {
        console.error('Could not start:', err?.message, err?.stack);
        return () => (
            <View style={{ flex: 1, backgroundColor: '#111', padding: 120, justifyContent: 'center' }}>
                <Text style={{ color: '#fff', fontSize: 44, fontWeight: '600' }}>TVWebplayer couldn&apos;t start</Text>
                <Text style={{ color: '#bbb', fontSize: 26, marginTop: 24 }}>{String(err?.message || err)}</Text>
            </View>
        );
    }
};

registerRootComponent(load());

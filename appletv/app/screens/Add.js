/** Adding a playlist or media server: from a phone, or typed on the TV. */
import React, { useEffect, useMemo, useState } from 'react';
import { ScrollView, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import QRCode from 'qrcode/lib/core/qrcode';
import { phoneSetup } from '../native';
import { Button, Field, Icon, ListRow, Message, Spinner, Txt } from '../ui/kit';
import { color, SAFE_X } from '../ui/theme';
import { connect, KINDS } from '../data/connect';
import { phonePage } from '../data/phonePage';
import { THIS_TV } from '../device';
import { nav } from '../nav';

const Qr = ({ text, size = 380 }) => {
    const { path, count } = useMemo(() => {
        const { modules } = QRCode.create(text, { errorCorrectionLevel: 'M' });
        let d = '';
        for (let y = 0; y < modules.size; y++) for (let x = 0; x < modules.size; x++) if (modules.get(y, x)) d += `M${x} ${y}h1v1h-1z`;
        return { path: d, count: modules.size };
    }, [text]);
    return (
        <View style={{ backgroundColor: '#fff', padding: 24, borderRadius: 24 }}>
            <Svg width={size} height={size} viewBox={`0 0 ${count} ${count}`}><Path d={path} fill="#000" /></Svg>
        </View>
    );
};

export const AddMenu = ({ welcome = false }) => (
    <View style={{ flex: 1, backgroundColor: color.bg, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 160, gap: 120 }}>
        <View style={{ flex: 1 }}>
            <Icon name="tv" s={90} />
            <Txt s="title" bold style={{ marginTop: 20 }}>{welcome ? 'Welcome to TVWebplayer' : 'Add a source'}</Txt>
            <Txt c={color.subtle} style={{ marginTop: 12, lineHeight: 42 }}>
                {welcome ? 'Add your own playlist or media server to start watching. TVWebplayer doesn\'t come with any channels.' : 'Playlists bring channels. Media servers bring movies and series.'}
            </Txt>
        </View>
        <View style={{ width: 800 }}>
            <ListRow first icon="phone" title="Set up from your phone" detail="Scan a code and type there. The easiest way." onPress={() => nav.open('phone')} />
            {Object.entries(KINDS).map(([kind, k]) => <ListRow key={kind} icon={k.icon} title={k.title} detail={k.detail} onPress={() => nav.open('form', { kind })} />)}
        </View>
    </View>
);

export const AddForm = ({ kind }) => {
    const { title, detail, fields } = KINDS[kind];
    const [values, setValues] = useState({});
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState(null);
    const submit = async () => {
        if (busy) return;
        setBusy(true);
        setError(null);
        try {
            await connect(kind, values);
            nav.closeAll();
        } catch (err) {
            setError(err.message || 'That didn\'t work.');
            setBusy(false);
        }
    };
    return (
        <ScrollView style={{ flex: 1, backgroundColor: color.bg }} contentContainerStyle={{ width: 900, alignSelf: 'center', paddingTop: 90, paddingBottom: 60 }}>
            <Txt s="heading" bold>{title}</Txt>
            <Txt s="small" c={color.subtle} style={{ marginBottom: 30 }}>{detail}</Txt>
            {fields.map(([name, label, options], i) => (
                <Field
                    key={name} title={label} first={i === 0} value={values[name] || ''} secure={options?.secure} placeholder={options?.placeholder} keyboardType={options?.keyboardType}
                    onChangeText={(text) => setValues((v) => ({ ...v, [name]: text }))}
                />
            ))}
            {error && <Txt s="small" c={color.danger} style={{ marginBottom: 20 }}>{error}</Txt>}
            <Button title={busy ? 'Signing in…' : 'Add'} icon="plus" busy={busy} onPress={submit} />
        </ScrollView>
    );
};

export const PhoneSetup = () => {
    const [server, setServer] = useState(null);
    const [error, setError] = useState(null);
    const [status, setStatus] = useState(null);
    const [added, setAdded] = useState(0);
    useEffect(() => {
        let cancelled = false;
        let running = null;
        phoneSetup.start(phonePage(), async (id, { kind, values }) => {
            setStatus(`Signing in to ${KINDS[kind]?.title || 'your source'}…`);
            try {
                const name = await connect(kind, values);
                setStatus(`${name} added.`);
                setAdded((n) => n + 1);
                phoneSetup.answer(id, { ok: true, name });
            } catch (err) {
                setStatus(null);
                phoneSetup.answer(id, { error: err.message });
            }
        }).then((s) => { running = s; if (cancelled) s.stop(); else setServer(s); }, (err) => !cancelled && setError(err.message));
        return () => { cancelled = true; running?.stop(); };
    }, []);
    if (error) {
        return (
            <View style={{ flex: 1, backgroundColor: color.bg }}>
                <Message icon="phone" title="Couldn't start phone setup" text={error}><Button first title="Type it on the TV instead" onPress={nav.close} /></Message>
            </View>
        );
    }
    if (!server) return <Spinner style={{ flex: 1, backgroundColor: color.bg }} />;
    return (
        <View style={{ flex: 1, backgroundColor: color.bg, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 110, paddingHorizontal: SAFE_X }}>
            <Qr text={`${server.url}#code=${server.code}`} />
            <View style={{ width: 800 }}>
                <Txt s="title" bold>Set up from your phone</Txt>
                <Txt c={color.muted} style={{ marginTop: 18, lineHeight: 44 }}>Scan this with your phone&apos;s camera. Your phone needs to be on the same Wi-Fi as this {THIS_TV}.</Txt>
                <Txt c={color.subtle} style={{ marginTop: 28 }}>Or open this address, and type the code:</Txt>
                <Txt s="heading" bold style={{ marginTop: 8 }}>{server.url.replace(/^http:\/\/|\/$/g, '')}</Txt>
                <Txt s="title" bold style={{ marginTop: 8, letterSpacing: 12 }}>{server.code}</Txt>
                <Txt c={status ? color.text : color.bg} style={{ marginTop: 24, marginBottom: 24 }}>{status || ' '}</Txt>
                <View style={{ flexDirection: 'row' }}>
                    <Button first title={added ? 'Done' : 'Cancel'} icon={added ? 'check' : undefined} onPress={added ? nav.closeAll : nav.close} />
                </View>
            </View>
        </View>
    );
};

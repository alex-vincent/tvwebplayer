// Writes what the website's Shazam signature (src/utils/shazam.js) makes of some made-up sound, for the Android
// app's SongSignatureTest to check its Kotlin version against. The sound is made with whole numbers only, so the
// Kotlin test can make exactly the same.
//   node tests/android/signature-fixture.mjs
import { writeFileSync } from 'node:fs';
import { signatureFromPcm } from '../../../src/utils/shazam.js';

export const sound = (rate, seconds) => {
    const pcm = new Float32Array(rate * seconds);
    let seed = 12345;
    const periods = [rate / 220 | 0, rate / 440 | 0, rate / 1250 | 0, rate / 2600 | 0, rate / 4100 | 0];
    for (let i = 0; i < pcm.length; i++) {
        seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
        const noise = ((seed >>> 16) & 0x7fff) - 16384; // -16384..16383
        // Notes come and go every quarter second, so there are peaks to find
        const beat = (i / (rate >> 2)) | 0;
        let tone = 0;
        periods.forEach((p, k) => { if ((beat + k) % 3 !== 0) tone += ((i % p) * 8192 / p | 0) - 4096; });
        pcm[i] = Math.fround((tone + (noise >> 3)) / 32768);
    }
    return pcm;
};

const cases = [[44100, 15], [48000, 10], [22050, 14]].map(([rate, seconds]) => {
    const s = signatureFromPcm(sound(rate, seconds), rate);
    return { rate, seconds, uri: s.uri, samplems: s.samplems, start: s.segmentStartSeconds };
});
const out = new URL('../../modules/plexify-tv/android/src/test/resources/signatures.json', import.meta.url);
writeFileSync(out, JSON.stringify(cases, null, 1) + '\n');
console.log(cases.map((c) => `${c.rate} Hz: ${c.uri.length} characters, ${c.samplems} ms from ${c.start} s`).join('\n'));

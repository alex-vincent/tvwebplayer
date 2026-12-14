/**
 * HDR movies on a screen that isn't HDR: the browser converts the picture for the screen itself,
 * and Chrome's conversion is dark. It keeps room for highlights up to the film's peak, so a
 * 100-nit face, which an SDR screen should show near white, comes out at about half brightness.
 * Silo's own web player converts the picture itself instead (its WebGPU renderer: PQ or HLG to
 * light, BT.2390 roll-off from a 1000-nit source peak, 100 nits as SDR white), so the same
 * file looks much brighter there.
 *
 * Here the browser keeps converting, and a curve takes its result to what Silo's conversion gives.
 * The curve is measured in this browser, at the start: grey levels as an HDR frame are drawn to a
 * canvas, which converts them as the browser does for video, and set against Silo's mapping of
 * the same levels.
 *
 * Silo maps each pixel's brightness (its brightest channel) and scales all three channels by the
 * same amount, so colours keep their saturation. The curve is used the same way here, in WebGL on
 * a canvas over the video (drawLifted). Measured against Silo's player on the same frame (a blue
 * sky, an orange sign), that matches it within a few levels; the curve put on each channel apart
 * matched greys but turned the sky nearly white. A picture the page can't read (a file from
 * another site without CORS) can't be drawn, so it gets the curve on each channel, as an SVG
 * filter on the <video>.
 *
 * Chromium browsers only (Chrome, Edge, the desktop app): that's where the canvas and the video
 * were checked to convert alike. HDR screens show HDR as it is, with nothing changed.
 */
import { useEffect, useState } from 'react';

/* ---------- Silo's conversion (its renderer's shader, for neutral greys) ---------- */

const SOURCE_PEAK = 1000; // nits
const SDR_WHITE = 100; // nits
const PQ_M1 = 0.1593017578125;
const PQ_M2 = 78.84375;
const PQ_C1 = 0.8359375;
const PQ_C2 = 18.8515625;
const PQ_C3 = 18.6875;
const HLG_A = 0.17883277;
const HLG_B = 0.28466892;
const HLG_C = 0.55991073;

const pqToNits = (signal) => {
    const e = Math.max(signal, 0) ** (1 / PQ_M2);
    return 10000 * (Math.max(e - PQ_C1, 0) / (PQ_C2 - PQ_C3 * e)) ** (1 / PQ_M1);
};

const nitsToPq = (nits) => {
    const y = (Math.max(nits, 0) / 10000) ** PQ_M1;
    return ((PQ_C1 + PQ_C2 * y) / (1 + PQ_C3 * y)) ** PQ_M2;
};

// HLG signal to light for a 1000-nit display (scene light, then the system gamma of 1.2)
const hlgToNits = (signal) => {
    const e = Math.max(signal, 0);
    const scene = e <= 0.5 ? (e * e) / 3 : (Math.exp((e - HLG_C) / HLG_A) + HLG_B) / 12;
    return scene * 1000 * Math.max(scene, 1e-6) ** 0.2;
};

/** BT.2390 roll-off: light up to the knee is kept, brighter light eases into the target peak. */
const bt2390 = (nits, sourcePeak, targetPeak) => {
    if (sourcePeak <= targetPeak) return Math.min(nits, targetPeak);
    const sourcePq = nitsToPq(sourcePeak);
    const e1 = nitsToPq(nits) / sourcePq;
    const maxLum = nitsToPq(targetPeak) / sourcePq;
    const knee = 1.5 * maxLum - 0.5;
    let e2 = e1;
    if (e1 >= knee) {
        const t = (e1 - knee) / (1 - knee);
        const t2 = t * t;
        const t3 = t2 * t;
        e2 = (2 * t3 - 3 * t2 + 1) * knee + (t3 - 2 * t2 + t) * (1 - knee) + (-2 * t3 + 3 * t2) * maxLum;
    }
    return pqToNits(Math.min(e2, 1) * sourcePq);
};

const toSrgb = (linear) => {
    const v = Math.min(Math.max(linear, 0), 1);
    return v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055;
};

/** What Silo's player shows (0..1) for a grey of this signal level (0..1). */
const siloGrey = (transfer, signal) => {
    const nits = transfer === 'hlg' ? hlgToNits(signal) : pqToNits(signal);
    return toSrgb(bt2390(nits, SOURCE_PEAK, SDR_WHITE) / SDR_WHITE);
};

/* ---------- This browser's conversion ---------- */

const SIZE = 16;

/**
 * Draws grey frames tagged as HDR to a canvas: a function from a limited-range 10-bit luma
 * code to the browser's result (0..1), or null when frames can't be made or drawn here.
 */
const browserGrey = (transfer) => {
    if (typeof VideoFrame === 'undefined') return null;
    const canvas = document.createElement('canvas');
    canvas.width = SIZE;
    canvas.height = SIZE;
    const context = canvas.getContext('2d', { alpha: false, willReadFrequently: true });
    if (!context) return null;
    const colorSpace = { primaries: 'bt2020', transfer, matrix: 'bt2020-ncl', fullRange: false };
    const pixels = SIZE * SIZE;
    const draw = (frame) => {
        try {
            context.drawImage(frame, 0, 0);
            return context.getImageData(SIZE / 2, SIZE / 2, 1, 1).data[1] / 255;
        } finally {
            frame.close();
        }
    };
    const tenBit = (code) => {
        const planes = new Uint16Array(pixels * 1.5);
        planes.fill(code, 0, pixels);
        planes.fill(512, pixels);
        return draw(new VideoFrame(planes, { format: 'I420P10', codedWidth: SIZE, codedHeight: SIZE, timestamp: 0, colorSpace }));
    };
    const eightBit = (code) => {
        const planes = new Uint8Array(pixels * 1.5);
        planes.fill(Math.round(code / 4), 0, pixels);
        planes.fill(128, pixels);
        return draw(new VideoFrame(planes, { format: 'I420', codedWidth: SIZE, codedHeight: SIZE, timestamp: 0, colorSpace }));
    };
    try {
        tenBit(512);
        return tenBit;
    } catch {
        try {
            eightBit(512);
            return eightBit;
        } catch {
            return null;
        }
    }
};

const STEPS = 64;

/**
 * The curve (STEPS + 1 values, for 0..1 of the browser's result) that takes this browser's
 * conversion of `transfer` ('pq' | 'hlg') to Silo's, or null when there's nothing to correct
 * or it can't be measured here.
 */
const measureCurve = (transfer) => {
    const grey = browserGrey(transfer);
    if (!grey) return null;
    const points = [];
    try {
        // Video levels 64..940 (10-bit, limited range): black to the brightest the signal holds
        for (let code = 64; code <= 940; code += 4) {
            const signal = (code / 4 - 16) / 219;
            points.push([grey(code), siloGrey(transfer, signal)]);
        }
    } catch {
        return null;
    }
    // It has to be a conversion that rises with the signal and comes out darker than Silo's
    // (a browser that draws HDR frames as they are, or not at all, gets nothing)
    const mid = points[Math.floor(points.length / 2)];
    const first = points[0][0];
    const last = points[points.length - 1][0];
    if (!(last - first > 0.5) || !(mid[1] - mid[0] > 0.04)) return null;

    // By the browser's result: for each output level, Silo's level, rising throughout
    points.sort((a, b) => a[0] - b[0]);
    let top = 0;
    const known = [[0, 0]];
    for (const [x, y] of points) {
        top = Math.max(top, y);
        if (x > known[known.length - 1][0]) known.push([x, top]);
    }
    if (known[known.length - 1][0] < 1) known.push([1, 1]);
    const curve = [];
    let j = 0;
    for (let i = 0; i <= STEPS; i++) {
        const x = i / STEPS;
        while (j < known.length - 2 && known[j + 1][0] < x) j++;
        const [x0, y0] = known[j];
        const [x1, y1] = known[j + 1];
        const y = x1 > x0 ? y0 + ((y1 - y0) * (x - x0)) / (x1 - x0) : y1;
        curve.push(Math.round(Math.min(Math.max(y, 0), 1) * 10000) / 10000);
    }
    return curve;
};

const curves = {};
const chromium = () => {
    const brands = navigator.userAgentData?.brands;
    if (brands?.length) return brands.some((b) => /Chromium/i.test(b.brand));
    const ua = navigator.userAgent || '';
    return /(Chrome|Chromium|Edg)\//.test(ua) && !/(Firefox|FxiOS)\//.test(ua);
};

/** The curve for `transfer` in this browser (measured once), or null. */
export const hdrLiftCurve = (transfer) => {
    if (transfer !== 'pq' && transfer !== 'hlg') return null;
    if (!(transfer in curves)) curves[transfer] = chromium() ? measureCurve(transfer) : null;
    return curves[transfer];
};

/* ---------- Drawing the picture with the curve ---------- */

const VERTEX = `#version 300 es
in vec2 corner;
out vec2 at;
void main() {
    at = vec2(corner.x + 1.0, 1.0 - corner.y) * 0.5;
    gl_Position = vec4(corner, 0.0, 1.0);
}`;

// The curve on the brightest channel; the other two scaled by the same amount, in linear light
const FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D picture;
uniform float curve[${STEPS + 1}];
in vec2 at;
out vec4 color;
vec3 toLinear(vec3 c) { return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), c)); }
vec3 toSrgb(vec3 c) {
    c = clamp(c, 0.0, 1.0);
    return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c));
}
float lift(float x) {
    float p = clamp(x, 0.0, 1.0) * ${STEPS}.0;
    int i = min(int(p), ${STEPS - 1});
    return mix(curve[i], curve[i + 1], p - float(i));
}
void main() {
    vec3 c = texture(picture, at).rgb;
    vec3 light = toLinear(c);
    float peak = max(max(light.r, light.g), light.b);
    float target = toLinear(vec3(lift(max(max(c.r, c.g), c.b)))).r;
    color = vec4(toSrgb(peak > 1e-6 ? light * (target / peak) : vec3(target)), 1.0);
}`;

/**
 * Draws each frame of `video` to `canvas` (WebGL 2), lifted by `curve`. Returns { stop }, or
 * null when WebGL isn't available; `onFail` is called if frames can't be drawn after all (a
 * picture the page may not read, or the GPU context lost).
 *
 * Each frame goes through a 2D canvas first: that's the conversion the curve was measured on.
 * WebGL's own upload of an HDR <video> is a different one (Chrome hands over the PQ signal as it
 * is, and frames made in code come out a third way), so it isn't relied on.
 */
export const drawLifted = (video, canvas, curve, onFail) => {
    const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'high-performance' });
    const staging = document.createElement('canvas');
    const flat = staging.getContext('2d', { alpha: false });
    if (!gl || !flat || typeof video.requestVideoFrameCallback !== 'function') return null;
    const shader = (type, source) => {
        const s = gl.createShader(type);
        gl.shaderSource(s, source);
        gl.compileShader(s);
        return s;
    };
    const program = gl.createProgram();
    gl.attachShader(program, shader(gl.VERTEX_SHADER, VERTEX));
    gl.attachShader(program, shader(gl.FRAGMENT_SHADER, FRAGMENT));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
    gl.useProgram(program);

    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const corner = gl.getAttribLocation(program, 'corner');
    gl.enableVertexAttribArray(corner);
    gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0);
    gl.uniform1fv(gl.getUniformLocation(program, 'curve'), new Float32Array(curve));
    gl.uniform1i(gl.getUniformLocation(program, 'picture'), 0);

    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    let stopped = false;
    let pending = null;
    const fail = () => {
        if (stopped) return;
        stop();
        onFail?.();
    };
    const draw = () => {
        if (!video.videoWidth || !video.videoHeight || video.readyState < 2) return;
        // At the size it's shown (in device pixels), not larger: a 4K film in a 1080p window
        // is drawn at 1080p
        const scale = Math.min(1,
            ((canvas.clientWidth || video.videoWidth) * devicePixelRatio) / video.videoWidth,
            ((canvas.clientHeight || video.videoHeight) * devicePixelRatio) / video.videoHeight);
        const width = Math.max(1, Math.round(video.videoWidth * scale));
        const height = Math.max(1, Math.round(video.videoHeight * scale));
        if (canvas.width !== width || canvas.height !== height) {
            canvas.width = width;
            canvas.height = height;
            staging.width = width;
            staging.height = height;
            flat.imageSmoothingQuality = 'high'; // (resizing resets it)
        }
        try {
            flat.drawImage(video, 0, 0, width, height);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, staging);
        } catch {
            fail(); // SecurityError: a picture from another site
            return;
        }
        gl.viewport(0, 0, width, height);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    };
    const frame = () => {
        if (stopped) return;
        draw();
        if (!stopped) pending = video.requestVideoFrameCallback(frame);
    };
    const lost = (event) => { event.preventDefault(); fail(); };
    canvas.addEventListener('webglcontextlost', lost);
    // Paused and made bigger (full screen, out of the mini player): drawn again at the new size
    const resized = typeof ResizeObserver === 'function' ? new ResizeObserver(() => { if (!stopped) draw(); }) : null;
    resized?.observe(canvas);
    function stop() {
        stopped = true;
        if (pending !== null) video.cancelVideoFrameCallback?.(pending);
        canvas.removeEventListener('webglcontextlost', lost);
        resized?.disconnect();
    }
    frame(); // the frame showing now (paused, or between frames), then each one presented
    return { stop };
};

/* ---------- What's playing ---------- */

/** 'pq' | 'hlg' from a file's HDR label ("HDR10", "HDR10+", "Dolby Vision", "HLG"), else null. */
export const transferOfLabel = (label) => {
    if (!label) return null;
    if (/hlg/i.test(label)) return 'hlg';
    return /hdr|dolby|pq/i.test(label) ? 'pq' : null;
};

/** 'pq' | 'hlg' from a Matroska TransferCharacteristics code (16, 18), else null. */
export const transferOfCode = (code) => (code === 16 ? 'pq' : code === 18 ? 'hlg' : null);

/**
 * How the picture on screen is encoded: 'pq', 'hlg' or 'sdr', from a decoded frame; null when
 * the browser won't hand one over (a file from another site without CORS, which taints it).
 */
const frameTransfer = (video) => {
    if (typeof VideoFrame === 'undefined' || !video || video.readyState < 2) return null;
    let frame;
    try {
        frame = new VideoFrame(video, { timestamp: 0 });
        const transfer = frame.colorSpace?.transfer;
        if (!transfer) return null;
        return transfer === 'pq' || transfer === 'hlg' ? transfer : 'sdr';
    } catch {
        return null;
    } finally {
        frame?.close();
    }
};

const hdrScreen = () => {
    try {
        return matchMedia('(dynamic-range: high)').matches;
    } catch {
        return false;
    }
};

/**
 * The curve to put on the video element, or null. `hint`: what the file says it is ('pq' |
 * 'hlg' | null), used when the picture itself can't be read; `ready`: a frame is showing.
 */
export const useHdrLift = (videoRef, hint, ready) => {
    const [sdrScreen, setSdrScreen] = useState(() => !hdrScreen());
    const [transfer, setTransfer] = useState(null);

    // A window dragged to another screen, or HDR turned on or off in the system
    useEffect(() => {
        let query;
        try {
            query = matchMedia('(dynamic-range: high)');
        } catch {
            return undefined;
        }
        const update = () => setSdrScreen(!query.matches);
        query.addEventListener?.('change', update);
        return () => query.removeEventListener?.('change', update);
    }, []);

    useEffect(() => {
        if (!ready) { setTransfer(null); return; }
        const seen = frameTransfer(videoRef.current);
        setTransfer(seen === null ? hint : seen === 'sdr' ? null : seen);
    }, [videoRef, hint, ready]);

    return sdrScreen && transfer ? hdrLiftCurve(transfer) : null;
};

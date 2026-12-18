#!/bin/sh
# Makes the small test videos mock-server.mjs plays: a live channel's segments, an MP4, and an MKV with
# Dolby audio in two languages and subtitles, which Apple's player can't open. Needs ffmpeg.
set -e
out=${1:?Give a folder outside the project: Expo takes .ts video segments for TypeScript}
mkdir -p "$out/hls"
pattern="testsrc2=size=1280x720:rate=30"
ffmpeg -y -v error -f lavfi -i "$pattern" -f lavfi -i "sine=frequency=440:sample_rate=48000" -t 40 -c:v libx264 -preset veryfast -pix_fmt yuv420p -g 120 -keyint_min 120 -sc_threshold 0 -c:a aac -ac 2 \
    -f hls -hls_time 4 -hls_list_size 0 -hls_segment_filename "$out/hls/seg%03d.ts" "$out/hls/all.m3u8"
ffmpeg -y -v error -f lavfi -i "$pattern" -f lavfi -i "sine=frequency=330:sample_rate=48000" -t 120 -c:v libx264 -preset veryfast -pix_fmt yuv420p -g 60 -c:a aac -ac 2 -movflags +faststart "$out/movie.mp4"
i=0
: > "$out/subs.srt"
while [ $i -lt 60 ]; do
    a=$((i * 2)); b=$((a + 2))
    printf '%d\n00:%02d:%02d,000 --> 00:%02d:%02d,900\nSubtitle at %d seconds\n\n' $((i + 1)) $((a / 60)) $((a % 60)) $(((b - 1) / 60)) $(((b - 1) % 60)) "$a" >> "$out/subs.srt"
    i=$((i + 1))
done
ffmpeg -y -v error -f lavfi -i "$pattern" -f lavfi -i "sine=frequency=220:sample_rate=48000" -f lavfi -i "sine=frequency=550:sample_rate=48000" -i "$out/subs.srt" -t 120 \
    -map 0:v -map 1:a -map 2:a -map 3:s -c:v libx264 -preset veryfast -pix_fmt yuv420p -g 60 -c:a ac3 -ac 2 -c:s srt \
    -metadata:s:a:0 language=eng -metadata:s:a:1 language=fre -metadata:s:s:0 language=eng "$out/movie.mkv"
# A radio station's sound: AAC in MPEG-TS, as stations send it
mkdir -p "$out/radio"
ffmpeg -y -v error -f lavfi -i "sine=frequency=262:sample_rate=44100:beep_factor=4" -f lavfi -i "sine=frequency=392:sample_rate=44100" -filter_complex amix=inputs=2 -t 40 -c:a aac -b:a 128k \
    -f hls -hls_time 4 -hls_list_size 0 -hls_segment_filename "$out/radio/seg%03d.ts" "$out/radio/all.m3u8"
ls -la "$out"

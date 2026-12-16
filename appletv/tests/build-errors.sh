#!/bin/sh
# What went wrong in an xcodebuild log, without the rest of it.
grep -vE "warning:" "$1" | grep -nE "error:|ld: |Undefined symbols|undefined symbol|duplicate symbol|referenced from|^  \"|fatal|BUILD FAILED|ARCHIVE FAILED" | cut -c1-500 | awk '!seen[$0]++' | head -80

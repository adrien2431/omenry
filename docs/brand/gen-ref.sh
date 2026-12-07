#!/bin/bash
# usage: gen-ref.sh <letter> <reference.png> — two images from <letter>.txt, using the reference image for structure
x=$1; ref=$2; D="$(cd "$(dirname "$0")/explore" && pwd)"; cd "$D"
P=$(cat $x.txt)
codex exec --skip-git-repo-check --dangerously-bypass-approvals-and-sandbox -C "$D" -i "$D/$ref" -- "The attached image ($ref) is the structural reference: keep its exact silhouette (a tall rounded O whose only counter is one tall upward wedge) and add no other shape, but ignore its flat colours and flat style. Call your built-in image_gen tool twice with that image as the reference, nothing else. Do not read any skill file, do not use the CLI fallback.
Image 1 prompt, verbatim:
$P

Image 2 prompt: the same text, followed by: A different, bolder interpretation of the same idea.

After both are generated, copy them into $D as $x-1.png and $x-2.png with one shell command, then reply with the two paths." < /dev/null > $x.log 2>&1
ls $x-*.png 2>&1; grep -vE '^hook' $x.log | tail -3

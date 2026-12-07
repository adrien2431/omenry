#!/bin/bash
# usage: gen.sh <letter>  — generates <letter>-1.png and <letter>-2.png from <letter>.txt via Codex built-in image_gen
x=$1; D="$(cd "$(dirname "$0")/explore" && pwd)"; cd "$D"
P=$(cat $x.txt)
codex exec --skip-git-repo-check --dangerously-bypass-approvals-and-sandbox -C "$D" "Call your built-in image_gen tool twice, nothing else. Do not read any skill file, do not use the CLI fallback.
Image 1 prompt, verbatim:
$P

Image 2 prompt: the same text, followed by: A different, bolder interpretation of the same idea.

After both are generated, copy them into $D as $x-1.png and $x-2.png with one shell command, then reply with the two paths." < /dev/null > $x.log 2>&1
ls $x-*.png 2>&1; grep -vE '^hook' $x.log | tail -3

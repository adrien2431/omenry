"""Render poe2db list dumps (Stackable_Currency.txt, Omen.txt) into markdown tables.
Usage: python -I gen_tables.py <poe2db_dir> <out_dir>
Writes currency.md, essences.md, catalysts.md, omens.md fragments."""
import re, sys, os

src, out = sys.argv[1], sys.argv[2]
SRC = "https://poe2db.tw/us/"
PATCH = "0.5.5 data"
NAME = re.compile(r"^(?P<name>.+?)Stack Size: \d+ / \d+\s*$")
LIMITS = ("Minimum Modifier Level", "Maximum Item Level")


def blocks(lines):
    cur = None
    for ln in lines:
        ln = ln.rstrip()
        m = NAME.match(ln)
        if m:
            if cur:
                yield cur
            cur = [m.group("name").strip(), []]
        elif cur is not None and ln.strip():
            cur[1].append(ln.strip())
    if cur:
        yield cur


def esc(s):
    return s.replace("|", "\\|")


def section(lines, start_pat, end_pat):
    s = e = None
    for i, ln in enumerate(lines):
        if s is None and re.search(start_pat, ln):
            s = i + 1
        elif s is not None and re.search(end_pat, ln):
            e = i
            break
    return lines[s:e]


def write(name, header, rows):
    cols = header.strip("|").count("|") + 1
    with open(os.path.join(out, name), "w", encoding="utf-8") as f:
        f.write(header + "\n|" + "---|" * cols + "\n" + "\n".join(rows) + "\n")


sc = open(os.path.join(src, "Stackable_Currency.txt"), encoding="utf-8").read().splitlines()

rows = []
for name, body in blocks(section(sc, r"^ Stackable Currency Item /\d+", r"^ Essence /\d+")):
    lim = [b for b in body if b.startswith(LIMITS)]
    txt = [b for b in body if b not in lim]
    rows.append(f"| {esc(name)} | {esc(' / '.join(txt)) or '(no effect text: material)'} | {esc('; '.join(lim)) or '-'} | {PATCH} | {SRC}Stackable_Currency |")
write("currency.md", "| Name | Exact text | Min modifier level / max ilvl | Patch | Source |", rows)

rows = []
for name, body in blocks(section(sc, r"^ Essence /\d+", r"^ Splinter Item /\d+")):
    text, rest = (body[0] if body else ""), body[1:]
    rows.append(f"| {esc(name)} | {esc(text)} | {esc('<br>'.join(rest))} | {PATCH} | {SRC}Essence |")
write("essences.md", "| Essence / Alloy | Exact effect text | Guaranteed modifier per item class (exact; the class list is the item restriction) | Patch | Source |", rows)

rows = []
for name, body in blocks(section(sc, r"^ Catalyst Item /\d+", r"^ Edit\s*$|^ Wikis Content")):
    rows.append(f"| {esc(name)} | {esc(' / '.join(body))} | {PATCH} | {SRC}Catalysts |")
write("catalysts.md", "| Catalyst | Exact text | Patch | Source |", rows)

om = open(os.path.join(src, "Omen.txt"), encoding="utf-8").read().splitlines()
rows = []
for name, body in blocks(section(om, r"^ Omen Item /\d+", r"^ Omen Ref /\d+")):
    rows.append(f"| {esc(name)} | {esc(' '.join(body))} | {PATCH} | {SRC}Omen |")
write("omens.md", "| Omen | Exact text | Patch | Source |", rows)
print("ok")

aug = open(os.path.join(src, "Augment.txt"), encoding="utf-8").read().splitlines()
rows = []
for name, body in blocks(section(aug, r"^ Augment Item /\d+", r"^ Augment Ref /\d+")):
    lim = "; ".join(dict.fromkeys(b for b in body if b.startswith(("Limited to", "Requires"))))
    sb = "yes" if "Socket-bound" in body else "-"
    eff = [b for b in body if not b.startswith(("Limited to", "Requires")) and b != "Socket-bound"]
    rows.append(f"| {esc(name)} | {esc(lim) or '-'} | {sb} | {esc('<br>'.join(eff))} | {PATCH} | {SRC}Augment |")
write("augments.md", "| Augment | Limit / level req | Socket-bound | Effect per slot (exact; 'Bonded:' lines apply when bonded) | Patch | Source |", rows)
print("augments", len(rows))

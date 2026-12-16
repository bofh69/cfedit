#!/usr/bin/env python3
"""Builds the editor's object type schema from a crossfire-server checkout.

Usage: scripts/gen-type-schema.py [CROSSFIRE_SERVER_DIR] > web/src/lib/typeschema.json

It reads:
- doc/Developers/types/type_*.dox: one page per object type (generated from
  Gridarta's types.xml), with the type's attributes, labels and descriptions;
- common/loader.l: which map-file key sets which field or flag, and how its
  value is read (integer, number, text, flag or movement types);
- include/attack.h, include/spells.h, include/material.h and
  include/object.h: the bits of attacktype, the spell paths, material and
  will_apply;
- include/object.h and include/living.h: the C types of the fields that
  whole-number keys are stored in, for their ranges.

The output is JSON:
  fields: key -> {kind, bits?, parts?, range?, about?}   kind is int,
          float, string, bool, move or bits; parts name the values of an
          int's bit ranges; range is [min, max] for an int whose field
          holds less than the number the server reads (a value outside it
          wraps round); about describes the key (from the server headers)
  types:  [{page, name, type, when?, desc, attrs: [[key, label, text]]}]
  texts:  descriptions, referred to by index so repeated ones are stored once
"""

import html
import json
import os
import re
import subprocess
import sys

root = sys.argv[1] if len(sys.argv) > 1 else os.path.join(
    os.path.dirname(__file__), "..", "..", "crossfire-server")


def read(rel):
    with open(os.path.join(root, rel), encoding="utf-8", errors="replace") as f:
        return f.read()


def clean(text):
    # CDATA wrappers, including one the docs open and never close.
    text = re.sub(r"<!\[CDATA\[|\]\]>", " ", text)
    text = re.sub(r"@ref\s+\S+\s+\"([^\"]*)\"", r"\1", text)
    text = re.sub(r"@ref\s+(?:object|living)::(\w+)", r"\1", text)
    text = re.sub(r"@ref\s+(\S+)", r"\1", text)
    text = re.sub(r"<[^>]+>", " ", text)
    return re.sub(r"\s+", " ", html.unescape(text)).strip()


# ── loader.l: keys, their fields and value kinds ──────────────────────
loader = read("common/loader.l")
fields = {}
flag_keys = {}
targets = {}
# Whole-number keys stored straight into a field: key -> (struct, field,
# how the value is read).
stored = {}
lines = loader.splitlines()
for i, line in enumerate(lines):
    m = re.match(r"^\^(\w+)\{S\}\s*(.*)$", line)
    if not m:
        continue
    key, rest = m.groups()
    body = rest
    if rest.strip().startswith("{"):
        # A block: read on to its end.
        depth = 0
        for l in lines[i:]:
            body += "\n" + l
            depth += l.count("{") - l.count("}")
            if depth <= 0 and l is not line:
                break
    flag = re.search(r"SET_OR_CLEAR_FLAG\(op,\s*(FLAG_\w+)", body)
    if flag:
        flag_keys.setdefault(flag.group(1), key)
        kind = "bool"
    elif "set_move(" in body:
        kind = "move"
    elif "FVAL" in body or "atof" in body:
        kind = "float"
    elif "IVAL" in body or "atol" in body:
        kind = "int"
    else:
        kind = "string"
    fields[key] = {"kind": kind}
    # What the key sets, to describe keys the type pages leave out.
    if flag:
        targets[key] = ("flag", flag.group(1))
    elif t := re.search(r"op->stats\.(\w+)", body):
        targets[key] = ("living", t.group(1))
    elif t := re.search(r"op->(\w+)", body):
        targets[key] = ("object", t.group(1))
    if kind == "int":
        if t := re.search(
                r"op->(stats\.)?(\w+)\s*=\s*(IVAL|atoi\(yval\(\)\)|"
                r"atoll?\(yval\(\)\))\s*;", body):
            stored[key] = ("living" if t.group(1) else "object", t.group(2),
                           "int" if t.group(3) in ("IVAL", "atoi(yval())")
                           else "long")
        elif re.search(r"SET_RESIST\(op,\s*\w+,\s*IVAL\)", body):
            stored[key] = ("object", "resist", "int")

# Field names in the type pages that differ from their keys.
FIELD_KEYS = {"Str": "str", "Dex": "dex", "Con": "con", "Wis": "wis",
              "Cha": "cha", "Int": "int", "Pow": "pow"}


def bits(header, prefix, skip=()):
    out = []
    for m in re.finditer(rf"#define\s+{prefix}(\w+)\s+(0x[0-9A-Fa-f]+|\d+)",
                         read(header)):
        name, value = m.groups()
        if name in skip:
            continue
        out.append([int(value, 0), name.lower().replace("_", " ")])
    if not out:
        sys.exit(f"no {prefix}* bits found in {header}")
    return out


ATTACK_BITS = bits("include/attack.h", "AT_", skip=("INTERNAL",))
PATH_BITS = bits("include/spells.h", "PATH_")
for key in ("attacktype",):
    fields[key] = {"kind": "bits", "bits": ATTACK_BITS}
for key in ("path_attuned", "path_repelled", "path_denied"):
    fields[key] = {"kind": "bits", "bits": PATH_BITS}


def commented(header, prefix):
    """[value, its comment] for each `#define PREFIXname value /**< … */`,
    the comment lower-cased at the start and without its full stop."""
    out = []
    for m in re.finditer(
            rf"#define\s+{prefix}\w+\s+(0x[0-9A-Fa-f]+|\d+)\s*/\*\*<\s*(.*?)\s*\*/",
            read(header), re.S):
        value = int(m.group(1), 0)
        text = clean(m.group(2)).rstrip(".")
        out.append([value, text[:1].lower() + text[1:]])
    if not out:
        sys.exit(f"no {prefix}* values found in {header}")
    return out


fields["material"] = {"kind": "bits", "bits": bits("include/material.h", "M_")}
fields["will_apply"] = {"kind": "bits",
                        "bits": commented("include/object.h", "WILL_APPLY_")}
# What monsters pick up: monster_can_pick() in server/monster.cpp reads
# these bits (players' pick_up modes, PU_* in define.h, are another thing).
fields["pick_up"] = {"kind": "bits", "bits": [
    [1, "nothing"], [2, "money and gems"], [4, "food"], [8, "weapons"],
    [16, "armour and shields"], [32, "all but these"], [64, "everything"]]}

# attack_movement: how a monster fights in its low four bits, and how it
# moves until it sees an enemy in the high four (DISTATT … PACEV2 in
# include/define.h; monster_move_no_enemy() in server/monster.cpp).
fields["attack_movement"] = {"kind": "int", "parts": [
    {"mask": 15, "name": "fights", "values": [
        [0, "walks at the enemy and hits it"],
        [1, "keeps its distance and attacks from afar"],
        [2, "runs, attacks if caught"],
        [3, "hits and runs"],
        [4, "waits until the enemy comes, moves if hit"],
        [5, "rushes at the enemy"],
        [6, "always runs, never attacks"],
        [7, "attacks from afar if hit"],
        [8, "does not come close, keeps its distance"]]},
    {"mask": 240, "name": "until it sees an enemy", "values": [
        [0, "stands still or wanders"],
        [16, "follows its owner (pet)"],
        [32, "walks in a small circle"],
        [48, "walks in a big circle"],
        [64, "paces east and west"],
        [80, "paces further east and west, stopping at the ends"],
        [96, "walks one way until blocked"],
        [112, "walks a new random way each step"],
        [128, "paces north and south"],
        [144, "paces further north and south, stopping at the ends"]]},
]}

resist_keys = [k for k in fields if k.startswith("resist_")]


def resist_key(label):
    word = re.sub(r"[^a-z]", "", label.lower().replace("resist", "", 1)
                  .split("%")[0])
    for k in resist_keys:
        s = k[len("resist_"):].replace("_", "")
        if word.startswith(s) or s.startswith(word):
            return k
    return None


# ── The type pages ─────────────────────────────────────────────────────
texts = []
text_index = {}


def text_id(t):
    if t not in text_index:
        text_index[t] = len(texts)
        texts.append(t)
    return text_index[t]


types = []
tdir = os.path.join(root, "doc/Developers/types")
for name in sorted(os.listdir(tdir)):
    if not name.startswith("type_"):
        continue
    page = read(os.path.join("doc/Developers/types", name))
    head = re.search(r"@page page_type_(\d+) (.*)", page)
    if not head:
        continue
    number, title = int(head.group(1)), clean(head.group(2))
    intro = page[head.end():page.find("Type defined by:")]
    defined = page[page.find("Type defined by:"):page.find("# Attributes")]
    t = re.search(r"object::type = (\d+)", defined)
    when = []
    for m in re.finditer(r"@ref (FLAG_\w+) (set|unset)", defined):
        key = flag_keys.get(m.group(1))
        if key:
            when.append([key, m.group(2) == "set"])
    attrs = []
    for row in re.finditer(
            r"<tr>\s*<td>(.*?)</td>\s*<td>(.*?)</td>\s*<td>(.*?)</td>\s*</tr>",
            page, re.S):
        label, field, desc = row.groups()
        label = clean(label)
        key = None
        if m := re.search(r"(?:object|living)::(\w+)", field):
            key = FIELD_KEYS.get(m.group(1), m.group(1))
            if key == "resist":
                key = resist_key(label)
            elif key == "msg":
                continue  # The message is edited on its own.
        elif m := re.search(r"(FLAG_\w+)", field):
            key = flag_keys.get(m.group(1))
        elif m := re.search(r"page_custom_attribute_\w+ \"(\w+)\"", field):
            key = m.group(1)
            fields.setdefault(key, {"kind": "string"})
        elif "page_connected" in field:
            key = "connected"
        if not key:
            continue
        attrs.append([key, label, text_id(clean(desc))])
    entry = {"page": number, "name": title,
             "type": int(t.group(1)) if t else 0,
             "desc": clean(intro), "attrs": attrs}
    if when:
        entry["when"] = when
    types.append(entry)

# ── Descriptions for every key, from the server's own comments ───────
# The type pages leave out some keys on purpose (Gridarta edits them
# elsewhere, or they define the type, like `alive`), yet arch files set
# them. Their doc comments describe them well enough for a tooltip.


def member_comments(header, struct):
    """Field name -> its `/**< … */` comment, in one struct."""
    text = read(header)
    start = text.find(f"struct {struct}")
    if start < 0:
        start = text.find(f"typedef struct {struct}")
    body = text[start:text.find("\n}", start)]
    out = {}
    for line in body.splitlines():
        m = re.search(r"\b(\w+)\s*(?:\[[^]]*\])?;\s*/\*\*<\s*(.*?)\s*\*/", line)
        if m:
            out[m.group(1)] = clean(m.group(2))
    return out


# ── object.h and living.h: the C types of the fields, for ranges ──────
C_RANGES = {
    "int8_t": (-2**7, 2**7 - 1), "uint8_t": (0, 2**8 - 1),
    "int16_t": (-2**15, 2**15 - 1), "uint16_t": (0, 2**16 - 1),
    "int32_t": (-2**31, 2**31 - 1), "uint32_t": (0, 2**32 - 1),
    "tag_t": (0, 2**32 - 1),
    "int64_t": (-2**63, 2**63 - 1), "uint64_t": (0, 2**64 - 1),
}
# What atoi and atol (64 bits on the server's platforms) can give.
READS = {"int": C_RANGES["int32_t"], "long": C_RANGES["int64_t"]}


def member_types(header, struct):
    """Field name -> its C type, for the whole-number fields of a struct."""
    text = read(header)
    start = text.find(f"struct {struct}")
    if start < 0:
        start = text.find(f"typedef struct {struct}")
    body = text[start:text.find("\n}", start)]
    body = re.sub(r"/\*.*?\*/", "", body, flags=re.S)
    out = {}
    for m in re.finditer(r"^\s*(\w+)\s+([\w\s,\[\]]+?)\s*;", body, re.M):
        ctype, names = m.groups()
        if ctype not in C_RANGES:
            continue
        for n in names.split(","):
            out[re.sub(r"\[.*", "", n).strip()] = ctype
    return out


c_types = {"object": member_types("include/object.h", "obj"),
           "living": member_types("include/living.h", "liv")}
if not c_types["object"] or not c_types["living"]:
    sys.exit("no field types found in include/object.h or include/living.h")
for key, (struct, name, reads) in stored.items():
    ctype = c_types[struct].get(name)
    if not ctype or key not in fields:
        continue
    lo, hi = C_RANGES[ctype]
    rlo, rhi = READS[reads]
    rng = [max(lo, rlo), min(hi, rhi)]
    if rng != [rlo, rhi]:
        fields[key]["range"] = rng

object_docs = member_comments("include/object.h", "obj")
living_docs = member_comments("include/living.h", "liv")
# The seven stats share one line in living.h, without a comment.
living_docs.update({"Str": "Strength.", "Dex": "Dexterity.",
                    "Con": "Constitution.", "Wis": "Wisdom.",
                    "Cha": "Charisma.", "Int": "Intelligence.",
                    "Pow": "Power."})
flag_docs = {
    m.group(1): clean(m.group(2))
    for m in re.finditer(r"#define\s+(FLAG_\w+)\s+\d+\s*/\*\*<\s*(.*?)\s*\*/",
                         read("include/define.h"))
}
for key, (kind, name) in targets.items():
    doc = {"flag": flag_docs, "living": living_docs,
           "object": object_docs}[kind].get(name)
    if doc and key in fields:
        fields[key]["about"] = text_id(doc)

# The body slots: `body_arm 2` on a creature, `body_arm -1` on an item.
for m in re.finditer(r'\{\s*"(body_\w+)",\s*"([^"]*)"',
                     read("common/item.cpp")):
    key, where = m.groups()
    fields[key] = {"kind": "int", "about": text_id(
        f"Slots {where.replace('your', 'its')}: on a creature, how many it "
        f"has; on an item, a negative number is how many it takes up.")}

# A wrong checkout path would otherwise write an empty schema.
if not types or not fields:
    sys.exit(f"no type pages or loader keys found under {root}")

used = {a[0] for t in types for a in t["attrs"]}
try:
    commit = subprocess.run(["git", "-C", root, "rev-parse", "--short", "HEAD"],
                            capture_output=True, text=True).stdout.strip()
except OSError:
    commit = ""
json.dump({
    "source": f"crossfire-server {commit}".strip(),
    "fields": {k: v for k, v in sorted(fields.items())
               if k in used or "about" in v},
    "types": types,
    "texts": texts,
}, sys.stdout, ensure_ascii=False, separators=(",", ":"))
sys.stdout.write("\n")

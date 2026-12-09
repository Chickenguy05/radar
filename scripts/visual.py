"""Compare browser geometry and produce amplified RGB difference images."""
import argparse
import json
import pathlib
import struct
import zlib


def read_png(file):
    data = file.read_bytes()
    width, height, bits, kind = struct.unpack_from(">IIBB", data, 16)
    assert bits == 8 and kind in (2, 6) and data[28] == 0, file
    bpp = 3 if kind == 2 else 4
    stride = width * bpp
    pos, payload = 8, bytearray()
    while pos < len(data):
        size, tag = struct.unpack_from(">I4s", data, pos)
        if tag == b"IDAT":
            payload += data[pos + 8:pos + 8 + size]
        pos += size + 12
    raw = zlib.decompress(payload)
    lines = []
    last = bytearray(stride)
    for y in range(height):
        start = y * (stride + 1)
        mode = raw[start]
        line = bytearray(raw[start + 1:start + 1 + stride])
        for i in range(stride) if mode else ():
            a = line[i - bpp] if i >= bpp else 0
            b = last[i]
            c = last[i - bpp] if i >= bpp else 0
            if mode == 1:
                predictor = a
            elif mode == 2:
                predictor = b
            elif mode == 3:
                predictor = (a + b) // 2
            else:
                pa, pb, pc = abs(b - c), abs(a - c), abs(a + b - 2 * c)
                predictor = a if pa <= pb and pa <= pc else b if pb <= pc else c
            line[i] = (line[i] + predictor) & 255
        last = line
        lines.append(line if bpp == 3 else bytes(v for i, v in enumerate(line) if i % 4 != 3))
    return width, height, lines


def png(file, width, height, rows):
    def chunk(tag, payload):
        return struct.pack(">I", len(payload)) + tag + payload + struct.pack(">I", zlib.crc32(tag + payload))
    file.write_bytes(b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0))
                     + chunk(b"IDAT", zlib.compress(b"".join(b"\0" + row for row in rows), 6)) + chunk(b"IEND", b""))


def diff(before, after, output):
    width, height, left = read_png(before)
    w, h, right = read_png(after)
    assert (width, height) == (w, h)
    rows = []
    changed = 0
    for a, b in zip(left, right):
        row = bytearray()
        for i in range(0, len(a), 3):
            old, new = a[i:i + 3], b[i:i + 3]
            magnitude = max(abs(c - d) for c, d in zip(old, new))
            changed += magnitude > 8
            row.extend((min(255, magnitude * 3), 0, min(255, magnitude * 2)) if magnitude > 8 else
                       tuple(int(v * .30) for v in new))
        rows.append(row)
    png(output, width, height, rows)
    return changed / (width * height)


def geometry(a, b, width, height):
    if a is None or b is None:
        return {"pass": a == b, "maxShift": None}
    x, y, aw, ah = a["rect"]
    u, v, bw, bh = b["rect"]
    displacement = max(abs(x - u) / width, abs(y - v) / height,
                       abs(x + aw - u - bw) / width, abs(y + ah - v - bh) / height)
    return {"pass": displacement <= .05 and a["color"] == b["color"] and a["font"] == b["font"],
            "maxShift": displacement, "textStartMatches": a["text"] == b["text"]}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("reference", type=pathlib.Path)
    parser.add_argument("rebuild", type=pathlib.Path)
    parser.add_argument("output", type=pathlib.Path)
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    original = json.loads((args.reference / "geometry.json").read_text())
    rebuilt = json.loads((args.rebuild / "geometry.json").read_text())
    results = []
    for view, a in original.items():
        b = rebuilt[view]
        w, h = a["viewport"]
        boxes = {selector: geometry(x, b["regions"].get(selector), w, h) for selector, x in a["regions"].items()}
        changed = diff(args.reference / (view + ".png"), args.rebuild / (view + ".png"), args.output / (view + ".png"))
        result = {"view": view, "pass": a["pageTitle"] == b["pageTitle"] and b["scrollWidth"] <= w
                  and all(box["pass"] for box in boxes.values()), "changedPixelFraction": changed, "regions": boxes}
        results.append(result)
        print(view, round(changed * 100, 2), result["pass"])
    (args.output / "visual.json").write_text(json.dumps({"views": results}, indent=2) + "\n")


if __name__ == "__main__":
    main()
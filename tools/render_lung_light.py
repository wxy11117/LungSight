"""Render the website's interactive lighting atlas, still and silent loop from its HRA meshes.

Requires NumPy, Pillow and FFmpeg (on PATH or supplied by imageio-ffmpeg).
"""
import argparse
import json
import math
import shutil
import struct
import subprocess
import tempfile
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter


ROOT = Path(__file__).resolve().parents[1] / "docs" / "public" / "anatomy"
W, H = 840, 490
FPS, SECONDS = 24, 8
ANGLES = np.arange(-20, 21, 4)
Y, X = np.mgrid[0:H, 0:W].astype("float32")
X /= W
Y /= H


def triangles(file):
    data = file.read_bytes()
    length = struct.unpack_from("<I", data, 12)[0]
    document = json.loads(data[20:20 + length])

    def values(index, dtype, size):
        accessor = document["accessors"][index]
        view = document["bufferViews"][accessor["bufferView"]]
        offset = 28 + length + view.get("byteOffset", 0) + accessor.get("byteOffset", 0)
        return np.frombuffer(data, dtype, accessor["count"] * size, offset).reshape(-1, size)

    vertices, normals = [], []
    for mesh in document["meshes"]:
        part = mesh["primitives"][0]
        idx = values(part["indices"], "<u2", 1).reshape(-1, 3)
        vertices.append(values(part["attributes"]["POSITION"], "<f4", 3)[idx])
        normals.append(values(part["attributes"]["NORMAL"], "<f4", 3)[idx].mean(axis=1))
    return np.concatenate(vertices), np.concatenate(normals)


def surface(mesh, degrees):
    vertices, normals = mesh
    c, s = math.cos(math.radians(degrees)), math.sin(math.radians(degrees))
    x = c * vertices[:, :, 0] + s * vertices[:, :, 2]
    z = c * vertices[:, :, 2] - s * vertices[:, :, 0]
    fit = (H * 3.32) / (1 - z * .87)
    pixels = np.stack((W * .507 + x * fit, H * .498 - (vertices[:, :, 1] - .02271) * fit), axis=-1)
    nx = normals[:, 0] * c + normals[:, 2] * s
    nz = normals[:, 2] * c - normals[:, 0] * s
    diffuse = np.maximum(0, -.43 * nx + .65 * normals[:, 1] + .61 * nz)
    rim = (1 - np.minimum(1, np.abs(nz))) ** 2
    colors = np.clip(43 + 137 * diffuse + 70 * rim, 9, 252).astype("uint8")
    image = Image.new("L", (W, H))
    pen = ImageDraw.Draw(image)
    points = np.rint(pixels).astype(int).reshape(-1, 6).tolist()
    for i in np.argsort(z.mean(axis=1)):
        pen.polygon(points[i], fill=int(colors[i]))
    return image


def blurred(image, radius):
    return np.asarray(image.filter(ImageFilter.GaussianBlur(radius)), dtype="float32") / 255


def density(shell, airway, angle):
    lung = surface(shell, angle)
    branch = surface(airway, angle)
    mask = lung.point(lambda v: 255 if v else 0)
    outline = np.maximum(0, blurred(mask, 3) - blurred(mask, 9))
    return np.stack((blurred(mask, 3.3), blurred(lung, 3.6), blurred(branch, 1.7), outline))


# Each glyph occupies a fixed cell. Its light comes from the shape passing behind it.
BITMAPS = ("000000010", "000010000", "000111000", "010111010", "101010101",
           "111000111", "011010010", "111001111100111", "111101101101111",
           "101101111001001", "111100111001111", "001010100", "010000010")
CELL_W, CELL_H = 7, 8
GLYPHS = np.zeros((len(BITMAPS), CELL_H, CELL_W), dtype="float32")
for index, bits in enumerate(BITMAPS):
    glyph = np.array([int(bit) for bit in bits]).reshape(-1, 3)
    top = (CELL_H - glyph.shape[0]) // 2
    GLYPHS[index, top:top + len(glyph), 2:5] = glyph
yy, xx = np.mgrid[0:H, 0:W]
cell_y, cell_x = yy // CELL_H, xx // CELL_W
local_y, local_x = yy % CELL_H, xx % CELL_W
rng = np.random.default_rng(1924)
cell_shape = (int(cell_y.max()) + 1, int(cell_x.max()) + 1)
seeds = rng.random(cell_shape, dtype="float32")
grain = rng.normal(0, .72, (H, W)).astype("float32")


def light(x, y, width, height, slope=0):
    return np.exp(-((X - x) / width) ** 2 - ((Y - y - slope * (X - x)) / height) ** 2)


def render(fields, t):
    phase = t * math.tau
    angle = 18.5 * math.sin(phase - .63)
    index = (angle - ANGLES[0]) / (ANGLES[1] - ANGLES[0])
    lo = int(index)
    mask, shell, airway, rim = fields[lo] * (1 - index + lo) + fields[lo + 1] * (index - lo)
    hot_x = .51 + .114 * math.sin(phase + .65)
    hot_y = .42 + .095 * math.cos(phase - .22)
    warm = light(hot_x, hot_y, .137, .153, -.36)
    streak = light(hot_x - .065, hot_y, .250, .084, -.24)
    cool = light(.38 + .064 * math.cos(phase), .72 + .07 * math.sin(phase), .158, .245, -.60)
    haze = light(.48 + .055 * math.sin(phase), .44, .45, .63)
    indigo = light(.74, .32 + .07 * math.cos(phase), .33, .64)
    image = np.empty((H, W, 3), dtype="float32")
    image[:] = [10, 25, 30]

    def add(field, color):
        for channel, weight in enumerate(color):
            image[:, :, channel] += field * weight

    add(haze, (7, 17, 23))
    add(indigo, (6, 5, 27))
    add(mask, (-4, -10, -11))
    add(shell, (24, 61, 70))
    add(rim, (27, 90, 99))
    add(airway, (29, 69, 63))
    add(streak, (44, 16, 3))
    add(warm * (.14 + .39 * mask + .56 * shell + .50 * airway), (165, 95, 24))
    add(cool * (.12 + .25 * mask + .65 * shell + .62 * airway), (43, 109, 112))

    intensity = np.clip((warm * .97 + cool * .85) * (mask * .48 + shell * .8 + airway * .8)
                        + rim * .7 + airway * .19, 0, 1.35)
    cy = np.minimum(np.arange(cell_shape[0]) * CELL_H + CELL_H // 2, H - 1)
    cx = np.minimum(np.arange(cell_shape[1]) * CELL_W + CELL_W // 2, W - 1)
    sampled = intensity[np.ix_(cy, cx)]
    flicker = .5 + .5 * np.sin(phase + seeds * math.tau)
    symbol = ((seeds * 9 + sampled * 5 + flicker * .78).astype(int)) % len(BITMAPS)
    glyph = GLYPHS[symbol[cell_y, cell_x], local_y, local_x]
    opacity = np.clip((sampled - .14) * 1.25, 0, .94) * (.6 + .4 * seeds)
    add(glyph * opacity[cell_y, cell_x], (125, 164, 145))
    add(grain, (1, 1, 1))
    return Image.fromarray(np.uint8(np.clip(image, 0, 255)))


def save_lighting_atlas(fields, destination):
    # The live shader interpolates adjacent poses. RGB store coverage, surface relief
    # and airways. The spare twelfth tile holds the same 7 × 8 glyphs as the movie.
    tile_w, tile_h = 400, 368
    sheet = Image.new("RGB", (4 * tile_w, 3 * tile_h))
    for i, (mask, shell, airway, rim) in enumerate(fields):
        rgb = np.stack((mask, np.minimum(1, shell + .5 * rim), airway), axis=-1)
        view = Image.fromarray(np.uint8(np.clip(rgb, 0, 1) * 255))
        view = view.crop((154, 0, 686, H)).resize((tile_w, tile_h), Image.Resampling.LANCZOS)
        sheet.paste(view, (i % 4 * tile_w, i // 4 * tile_h))
    glyphs = Image.fromarray(np.uint8(np.concatenate(GLYPHS, axis=1) * 255))
    sheet.paste(glyphs.convert("RGB"), (3 * tile_w, 2 * tile_h))
    sheet.save(destination, lossless=True, method=6)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--preview", type=Path, help="write four frames for visual review")
    args = parser.parse_args()
    shell = triangles(ROOT / "hra-lung-lobes.glb")
    airway = triangles(ROOT / "hra-airways.glb")
    fields = [density(shell, airway, a) for a in ANGLES]
    if args.preview:
        sheet = Image.new("RGB", (W * 2, H * 2))
        for i in range(4):
            sheet.paste(render(fields, i / 4), (W * (i % 2), H * (i // 2)))
        sheet.save(args.preview)
        return
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        import imageio_ffmpeg
        ffmpeg = imageio_ffmpeg.get_ffmpeg_exe()
    with tempfile.TemporaryDirectory(dir=ROOT) as folder:
        out = Path(folder) / "lung-light.mp4"
        poster = Path(folder) / "lung-light-poster.webp"
        atlas = Path(folder) / "lung-light-poses.webp"
        save_lighting_atlas(fields, atlas)
        command = [ffmpeg, "-hide_banner", "-loglevel", "error", "-y", "-f", "rawvideo",
                   "-pix_fmt", "rgb24", "-s", f"{W}x{H}", "-r", str(FPS), "-i", "-", "-an",
                   "-c:v", "libx264", "-preset", "slow", "-crf", "21", "-pix_fmt", "yuv420p",
                   "-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709",
                   "-vf", "scale=out_color_matrix=bt709", "-movflags", "+faststart", str(out)]
        render(fields, 0).save(poster, quality=90, method=6)
        with subprocess.Popen(command, stdin=subprocess.PIPE) as process:
            for i in range(FPS * SECONDS):
                process.stdin.write(render(fields, i / (FPS * SECONDS)).tobytes())
            process.stdin.close()
            if process.wait():
                raise RuntimeError("FFmpeg could not finish the lung-light loop")
        out.replace(ROOT / out.name)
        poster.replace(ROOT / poster.name)
        atlas.replace(ROOT / atlas.name)


if __name__ == "__main__":
    main()

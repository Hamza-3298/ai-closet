"""
AI Closet Studio Backend
Zero-dependency (beyond Pillow + numpy, optional rembg) local image refinement server.
Refines clothing photos: EXIF fix, background removal, auto-straighten, studio lighting,
pure #FFFFFF white background compositing, and dominant color extraction.
"""

from __future__ import annotations

import base64
import io
import json
import math
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any

import numpy as np
from PIL import Image, ImageEnhance, ImageFilter, ImageOps

try:
    from rembg import remove as rembg_remove  # type: ignore

    HAS_REMBG = True
except Exception:
    rembg_remove = None
    HAS_REMBG = False


PALETTE_RGB: dict[str, tuple[int, int, int]] = {
    "Black": (22, 22, 25),
    "White": (245, 245, 245),
    "Gray": (135, 138, 142),
    "Blue": (45, 95, 175),
    "Pink": (232, 135, 165),
    "Beige": (218, 198, 165),
    "Brown": (120, 78, 48),
    "Orange": (232, 118, 42),
    "Red": (195, 42, 48),
    "Yellow": (235, 198, 58),
    "Purple": (128, 72, 165),
    "Green": (52, 132, 78),
}


def _strip_data_uri(b64_str: str) -> str:
    if "," in b64_str and b64_str.strip().startswith("data:"):
        return b64_str.split(",", 1)[1]
    return b64_str


def _remove_bg_numpy(img: Image.Image) -> Image.Image:
    """
    Fast, dependency-free foreground segmentation for clothing photos.
    Samples border pixels to estimate background color, computes color distance
    + saturation/luminance separation, cleans mask with Pillow filters, and
    returns an RGBA image.
    """
    rgb = img.convert("RGB")
    arr = np.asarray(rgb, dtype=np.float32)
    h, w, _ = arr.shape

    border_thickness = max(4, min(h, w) // 20)
    top = arr[:border_thickness, :, :].reshape(-1, 3)
    bottom = arr[h - border_thickness :, :, :].reshape(-1, 3)
    left = arr[:, :border_thickness, :].reshape(-1, 3)
    right = arr[:, w - border_thickness :, :].reshape(-1, 3)
    border_pixels = np.concatenate([top, bottom, left, right], axis=0)

    bg_median = np.median(border_pixels, axis=0)
    bg_std = np.std(border_pixels, axis=0)
    adaptive_thresh = float(np.clip(np.mean(bg_std) * 2.2 + 26.0, 26.0, 68.0))

    dist = np.linalg.norm(arr - bg_median, axis=2)

    # Center bias: pixels near the center are slightly more likely to be foreground
    yy, xx = np.mgrid[0:h, 0:w]
    cy, cx = h / 2.0, w / 2.0
    norm_r = np.sqrt(((yy - cy) / (h * 0.5)) ** 2 + ((xx - cx) / (w * 0.5)) ** 2)
    center_boost = np.clip(1.0 - norm_r, 0.0, 1.0) * 8.0

    fg_score = dist + center_boost
    mask_bin = (fg_score > adaptive_thresh).astype(np.uint8) * 255

    # If segmentation captured almost nothing (<2%) or almost everything (>97%), keep safe center crop
    fg_ratio = float(np.mean(mask_bin > 0))
    if fg_ratio < 0.02 or fg_ratio > 0.97:
        mask_img = Image.new("L", (w, h), 255)
    else:
        mask_img = Image.fromarray(mask_bin, mode="L")
        # Morphological close-open via MinFilter / MaxFilter to remove speckles & fill small holes
        mask_img = mask_img.filter(ImageFilter.MaxFilter(5))
        mask_img = mask_img.filter(ImageFilter.MinFilter(5))
        mask_img = mask_img.filter(ImageFilter.GaussianBlur(radius=1.5))

    rgba = rgb.copy()
    rgba.putalpha(mask_img)
    return rgba


def remove_background_pil(img: Image.Image) -> Image.Image:
    if HAS_REMBG and rembg_remove is not None:
        buf = io.BytesIO()
        img.convert("RGBA").save(buf, format="PNG")
        out_bytes = rembg_remove(buf.getvalue())
        return Image.open(io.BytesIO(out_bytes)).convert("RGBA")
    return _remove_bg_numpy(img)


def estimate_straighten_angle(rgba: Image.Image) -> float:
    """
    Estimates tilt angle (in degrees) of the foreground garment using PCA on
    alpha-masked pixel coordinates. Returns an angle in [-25, 25] to rotate
    the garment upright, or 0.0 if already straight (< 1.5 deg) or ambiguous.
    """
    alpha = np.asarray(rgba.split()[-1], dtype=np.uint8)
    ys, xs = np.where(alpha > 128)
    if len(xs) < 100:
        return 0.0

    # Subsample for speed
    step = max(1, len(xs) // 4000)
    xs_s = xs[::step].astype(np.float64)
    ys_s = ys[::step].astype(np.float64)

    xs_c = xs_s - np.mean(xs_s)
    ys_c = ys_s - np.mean(ys_s)
    cov = np.cov(xs_c, ys_c)
    eigvals, eigvecs = np.linalg.eigh(cov)
    principal = eigvecs[:, np.argmax(eigvals)]

    # Major axis angle relative to vertical (0, 1)
    vx, vy = float(principal[0]), float(principal[1])
    if vy < 0:
        vx, vy = -vx, -vy
    angle_from_vertical_deg = math.degrees(math.atan2(vx, vy))

    # Only correct moderate tilts (avoid flipping wide/horizontal garments 90 degrees)
    if abs(angle_from_vertical_deg) < 1.5 or abs(angle_from_vertical_deg) > 25.0:
        return 0.0

    return round(-angle_from_vertical_deg, 2)


def extract_dominant_colors(rgba: Image.Image, max_colors: int = 3) -> list[str]:
    arr = np.asarray(rgba, dtype=np.uint8)
    alpha = arr[:, :, 3]
    fg_pixels = arr[alpha > 128][:, :3]
    if len(fg_pixels) == 0:
        return ["Black"]

    step = max(1, len(fg_pixels) // 1500)
    sample = fg_pixels[::step].astype(np.float32)

    palette_names = list(PALETTE_RGB.keys())
    palette_arr = np.asarray([PALETTE_RGB[name] for name in palette_names], dtype=np.float32)

    # Nearest palette color per pixel
    dists = np.linalg.norm(sample[:, None, :] - palette_arr[None, :, :], axis=2)
    nearest = np.argmin(dists, axis=1)
    counts = np.bincount(nearest, minlength=len(palette_names))
    ranked_indices = np.argsort(-counts)

    result: list[str] = []
    total = float(len(sample))
    for idx in ranked_indices:
        if counts[idx] / total >= 0.12 or not result:
            result.append(palette_names[int(idx)])
        if len(result) >= max_colors:
            break
    return result


def refine_clothing_image(
    image_bytes: bytes,
    auto_straighten: bool = True,
    white_bg: bool = True,
    output_size: int = 1024,
) -> dict[str, Any]:
    img = Image.open(io.BytesIO(image_bytes))
    img = ImageOps.exif_transpose(img)

    # Resize huge phone photos down before processing for speed
    max_dim = 1280
    if max(img.size) > max_dim:
        img.thumbnail((max_dim, max_dim), Image.Resampling.LANCZOS)

    # Subtle studio lighting & contrast polish
    has_existing_alpha = False
    existing_alpha: Image.Image | None = None
    if img.mode in ("RGBA", "LA") or (img.mode == "P" and "transparency" in img.info):
        rgba_src = img.convert("RGBA")
        alpha_arr = np.asarray(rgba_src.split()[-1], dtype=np.uint8)
        fg_ratio = float(np.mean(alpha_arr > 128))
        if np.min(alpha_arr) < 250 and 0.01 < fg_ratio < 0.98:
            has_existing_alpha = True
            existing_alpha = rgba_src.split()[-1]

    rgb = img.convert("RGB")
    rgb = ImageEnhance.Contrast(rgb).enhance(1.06)
    rgb = ImageEnhance.Color(rgb).enhance(1.05)

    if has_existing_alpha and existing_alpha is not None:
        rgba = rgb.copy()
        rgba.putalpha(existing_alpha)
    else:
        rgba = remove_background_pil(rgb)

    straighten_angle = 0.0
    if auto_straighten:
        straighten_angle = estimate_straighten_angle(rgba)
        if straighten_angle != 0.0:
            rgba = rgba.rotate(straighten_angle, resample=Image.Resampling.BICUBIC, expand=True)

    # Tight crop to non-transparent foreground
    bbox = rgba.getbbox()
    if bbox:
        rgba = rgba.crop(bbox)

    # Fit inside studio square with 10% margin
    margin = int(output_size * 0.10)
    target_box = output_size - 2 * margin
    fg_w, fg_h = rgba.size
    if fg_w > 0 and fg_h > 0:
        scale = min(target_box / fg_w, target_box / fg_h)
        new_w = max(1, int(round(fg_w * scale)))
        new_h = max(1, int(round(fg_h * scale)))
        rgba = rgba.resize((new_w, new_h), Image.Resampling.LANCZOS)

    detected_colors = extract_dominant_colors(rgba)

    if white_bg:
        canvas = Image.new("RGBA", (output_size, output_size), (255, 255, 255, 255))
        paste_x = (output_size - rgba.width) // 2
        paste_y = (output_size - rgba.height) // 2
        canvas.paste(rgba, (paste_x, paste_y), rgba)
        out_img = canvas.convert("RGB")
        out_format = "JPEG"
    else:
        canvas = Image.new("RGBA", (output_size, output_size), (0, 0, 0, 0))
        paste_x = (output_size - rgba.width) // 2
        paste_y = (output_size - rgba.height) // 2
        canvas.paste(rgba, (paste_x, paste_y), rgba)
        out_img = canvas
        out_format = "PNG"

    out_buf = io.BytesIO()
    if out_format == "JPEG":
        out_img.save(out_buf, format="JPEG", quality=92, optimize=True)
    else:
        out_img.save(out_buf, format="PNG", optimize=True)

    encoded = base64.b64encode(out_buf.getvalue()).decode("ascii")
    mime = "image/jpeg" if out_format == "JPEG" else "image/png"

    return {
        "image_base64": f"data:{mime};base64,{encoded}",
        "detected_colors": detected_colors,
        "straighten_angle_deg": straighten_angle,
        "bg_removed": True,
        "used_rembg": HAS_REMBG,
    }


class StudioHandler(BaseHTTPRequestHandler):
    def _send_json(self, status: int, payload: dict[str, Any]) -> None:
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self) -> None:
        self._send_json(204, {})

    def do_GET(self) -> None:
        if self.path == "/health":
            self._send_json(200, {"status": "ok", "rembg": HAS_REMBG})
            return
        self._send_json(404, {"error": "Not found"})

    def do_POST(self) -> None:
        if self.path != "/refine":
            self._send_json(404, {"error": "Not found"})
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            raw = self.rfile.read(length)
            data = json.loads(raw.decode("utf-8"))
            b64 = _strip_data_uri(data["image_base64"])
            image_bytes = base64.b64decode(b64)
            result = refine_clothing_image(
                image_bytes=image_bytes,
                auto_straighten=bool(data.get("auto_straighten", True)),
                white_bg=bool(data.get("white_bg", True)),
                output_size=int(data.get("size", 1024)),
            )
            self._send_json(200, result)
        except Exception as exc:
            self._send_json(400, {"error": str(exc)})


def main() -> None:
    port = int(os.environ.get("STUDIO_PORT", "8787"))
    server = ThreadingHTTPServer(("0.0.0.0", port), StudioHandler)
    print(f"AI Closet Studio Backend listening on http://0.0.0.0:{port} (rembg={HAS_REMBG})")
    server.serve_forever()


if __name__ == "__main__":
    main()

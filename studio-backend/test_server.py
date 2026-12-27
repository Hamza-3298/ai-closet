import base64
import io
import json
import threading
import unittest
import urllib.request
from http.server import ThreadingHTTPServer

from PIL import Image, ImageDraw

from server import StudioHandler, refine_clothing_image


class TestStudioBackend(unittest.TestCase):
    def _make_tilted_shirt_png(self) -> bytes:
        img = Image.new("RGB", (400, 400), (210, 215, 220))
        shirt = Image.new("RGBA", (220, 280), (0, 0, 0, 0))
        draw = ImageDraw.Draw(shirt)
        draw.rectangle([40, 20, 180, 260], fill=(30, 75, 160, 255))
        tilted = shirt.rotate(12, expand=True)
        img.paste(tilted, (70, 40), tilted)
        buf = io.BytesIO()
        img.save(buf, format="PNG")
        return buf.getvalue()

    def test_refine_produces_white_background_and_straightens(self) -> None:
        raw = self._make_tilted_shirt_png()
        result = refine_clothing_image(raw, auto_straighten=True, white_bg=True, output_size=512)

        self.assertTrue(result["bg_removed"])
        self.assertIn("Blue", result["detected_colors"])
        self.assertNotEqual(result["straighten_angle_deg"], 0.0)

        b64 = result["image_base64"].split(",", 1)[1]
        out_img = Image.open(io.BytesIO(base64.b64decode(b64)))
        self.assertEqual(out_img.size, (512, 512))
        corner_pixel = out_img.getpixel((5, 5))
        self.assertGreaterEqual(corner_pixel[0], 250)
        self.assertGreaterEqual(corner_pixel[1], 250)
        self.assertGreaterEqual(corner_pixel[2], 250)

    def test_preserves_existing_rgba_transparency_onto_white_bg(self) -> None:
        img = Image.new("RGBA", (300, 300), (0, 0, 0, 0))
        draw = ImageDraw.Draw(img)
        draw.rectangle([90, 40, 210, 260], fill=(200, 40, 45, 255))
        buf = io.BytesIO()
        img.save(buf, format="PNG")

        result = refine_clothing_image(buf.getvalue(), auto_straighten=True, white_bg=True, output_size=256)
        self.assertIn("Red", result["detected_colors"])
        b64 = result["image_base64"].split(",", 1)[1]
        out_img = Image.open(io.BytesIO(base64.b64decode(b64)))
        corner_pixel = out_img.getpixel((5, 5))
        self.assertGreaterEqual(corner_pixel[0], 250)
        self.assertGreaterEqual(corner_pixel[1], 250)
        self.assertGreaterEqual(corner_pixel[2], 250)

    def test_wide_garment_not_flipped_90_degrees(self) -> None:
        img = Image.new("RGB", (400, 400), (235, 235, 235))
        draw = ImageDraw.Draw(img)
        draw.rectangle([40, 140, 360, 260], fill=(25, 25, 28))
        buf = io.BytesIO()
        img.save(buf, format="PNG")

        result = refine_clothing_image(buf.getvalue(), auto_straighten=True, white_bg=True, output_size=256)
        self.assertEqual(result["straighten_angle_deg"], 0.0)

    def test_http_health_and_refine_endpoints(self) -> None:
        server = ThreadingHTTPServer(("127.0.0.1", 0), StudioHandler)
        port = server.server_address[1]
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            with urllib.request.urlopen(f"http://127.0.0.1:{port}/health", timeout=5) as res:
                health = json.loads(res.read().decode("utf-8"))
                self.assertEqual(health["status"], "ok")

            raw_b64 = base64.b64encode(self._make_tilted_shirt_png()).decode("ascii")
            req = urllib.request.Request(
                f"http://127.0.0.1:{port}/refine",
                data=json.dumps({"image_base64": raw_b64, "size": 256}).encode("utf-8"),
                headers={"Content-Type": "application/json"},
                method="POST",
            )
            with urllib.request.urlopen(req, timeout=10) as res:
                body = json.loads(res.read().decode("utf-8"))
                self.assertTrue(body["bg_removed"])
                self.assertTrue(body["image_base64"].startswith("data:image/jpeg;base64,"))
        finally:
            server.shutdown()
            server.server_close()


if __name__ == "__main__":
    unittest.main()

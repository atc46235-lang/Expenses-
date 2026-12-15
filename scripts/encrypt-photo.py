#!/usr/bin/env python3
"""Compress, strip EXIF/GPS, and encrypt a grocery/item photo using AES-256-GCM
(PBKDF2-HMAC-SHA256, 200,000 iterations) into photos/<receiptId>_<n>.enc.json.

NEVER encrypt or publish credit card receipt slips — ONLY product/grocery photos!

Usage:
  LEDGER_PASSPHRASE=... python3 scripts/encrypt-photo.py R004 /path/to/photo.jpg
"""
import base64
import hashlib
import io
import json
import os
import re
import sys
from pathlib import Path
from PIL import Image, ImageOps
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

REPO_ROOT = Path(__file__).resolve().parent.parent
PHOTOS_DIR = REPO_ROOT / "photos"
ITERATIONS = 200_000
MAX_SIDE = 1080
JPEG_QUALITY = 80


def compress_strip_exif(img_path: Path) -> bytes:
    with Image.open(img_path) as im:
        im = ImageOps.exif_transpose(im)
        if im.mode != "RGB":
            im = im.convert("RGB")
        im.thumbnail((MAX_SIDE, MAX_SIDE), Image.Resampling.LANCZOS)
        # Create fresh image without any EXIF / ICC / GPS metadata
        clean = Image.new("RGB", im.size)
        clean.putdata(list(im.getdata()))
        buf = io.BytesIO()
        clean.save(buf, format="JPEG", quality=JPEG_QUALITY, optimize=True)
        return buf.getvalue()


def encrypt_bytes(raw: bytes, passphrase: str) -> dict:
    salt = os.urandom(16)
    iv = os.urandom(12)
    key = hashlib.pbkdf2_hmac("sha256", passphrase.encode("utf-8"), salt, ITERATIONS, dklen=32)
    ct = AESGCM(key).encrypt(iv, raw, None)
    return {
        "v": 1,
        "alg": "AES-256-GCM",
        "kdf": "PBKDF2-SHA256",
        "iterations": ITERATIONS,
        "mime": "image/jpeg",
        "salt": base64.b64encode(salt).decode("ascii"),
        "iv": base64.b64encode(iv).decode("ascii"),
        "ct": base64.b64encode(ct).decode("ascii"),
    }


def next_photo_path(receipt_id: str) -> Path:
    PHOTOS_DIR.mkdir(parents=True, exist_ok=True)
    idx = 1
    while (PHOTOS_DIR / f"{receipt_id}_{idx}.enc.json").exists():
        idx += 1
    return PHOTOS_DIR / f"{receipt_id}_{idx}.enc.json"


def main():
    if len(sys.argv) < 3:
        print("Usage: LEDGER_PASSPHRASE=... python3 scripts/encrypt-photo.py <RECEIPT_ID> <IMAGE_PATH>", file=sys.stderr)
        sys.exit(1)

    receipt_id = sys.argv[1].strip().upper()
    if not re.fullmatch(r"R\d+", receipt_id):
        print(f"Invalid receipt ID: {receipt_id}", file=sys.stderr)
        sys.exit(1)

    img_path = Path(sys.argv[2])
    if not img_path.is_file():
        print(f"File not found: {img_path}", file=sys.stderr)
        sys.exit(1)

    passphrase = (os.environ.get("LEDGER_PASSPHRASE") or "").strip()
    if not passphrase:
        print("Missing LEDGER_PASSPHRASE env var", file=sys.stderr)
        sys.exit(1)

    jpeg_bytes = compress_strip_exif(img_path)
    envelope = encrypt_bytes(jpeg_bytes, passphrase)
    out_path = next_photo_path(receipt_id)
    out_path.write_text(json.dumps(envelope, separators=(",", ":")) + "\n", encoding="utf-8")
    print(f"Encrypted {img_path.name} ({len(jpeg_bytes)//1024} KB JPEG, EXIF stripped) -> {out_path.relative_to(REPO_ROOT)}")


if __name__ == "__main__":
    main()

"""Build a one-script Tampermonkey import from the wrapper served by this release."""

from io import BytesIO
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo


public = Path(__file__).resolve().parents[1] / "public"
wrapper = public / "note-insight-notification-v3.user.js"
archive = BytesIO()
with ZipFile(archive, "w") as package:
    # A fixed entry timestamp keeps identical releases byte-for-byte reproducible.
    package.writestr(ZipInfo(wrapper.name), wrapper.read_bytes(), compress_type=ZIP_DEFLATED)
(public / "insight-notification-update.zip").write_bytes(archive.getvalue())

"""Reproducible input fingerprint and 64-byte board record before web assets."""
import gzip
import hashlib
import re
import sys
from pathlib import Path


def fingerprint(options):
    digest = hashlib.sha256()
    web_types = {".js", ".html", ".svg", ".ico", ".css", ".txt"}
    files = {p for pat in ("*.c", "*.h", "*.asm", "Makefile", "config.txt",
                           "httpd/*.[ch]", "uip/*.[ch]", "html/**/*",
                           "tools/*.c", "tools/*.py", "tools/Makefile")
             for p in Path(".").glob(pat) if p.is_file()
             and (p.parts[0] != "html" or p.suffix in web_types)}
    for p in sorted(files - set(map(Path, ("html_data.h", "html_data.c", "version.h")))):
        data = p.read_bytes()
        digest.update(f"{p}:{len(data)}:".encode())
        digest.update(data)
    digest.update(options.encode())
    return digest.hexdigest()[:12]


def stamp(image, machine, build, size):
    offset, layout, limit = {1048576: (0xb0000, "F", 0xfe000),
                             524288: (0x40000, "B", 0x6f000)}[size]
    if not re.fullmatch(r"[A-Za-z0-9_]{1,43}", machine) or not re.fullmatch("[0-9a-f]{12}", build):
        raise ValueError("Invalid firmware identity")
    # Check all offsets, including the gap to the default configuration.
    header = Path("html_data.h").read_text()
    starts = dict(re.findall(r"#define FDATA_START_(\w+) (0x\w+)", header))
    lengths = dict(re.findall(r"#define FDATA_SIZE_(\w+) (\d+)", header))
    packed = image.read_bytes()
    assets = {p.name.replace(".", "_"): p for p in Path("output/html_min").iterdir()}
    if set(starts) != set(assets):
        raise ValueError("Incomplete asset index")
    end = offset + 64
    for key in sorted(starts, key=lambda k: int(starts[k], 16)):
        if int(starts[key], 16) != end:
            raise ValueError("Unexpected resource offset")
        start = end
        end += int(lengths[key])
        if gzip.decompress(packed[start:end]).rstrip(b"\0") != assets[key].read_bytes().rstrip(b"\0"):
            raise ValueError(f"Incorrect packed content for {key}")
    if not starts or end > limit or image.stat().st_size != size:
        raise ValueError("Web assets overlap configuration or invalid image size")
    with image.open("r+b") as out:
        out.seek(offset)
        out.write(f"RTLP1{layout}:{machine}".encode().ljust(52, b"\0") + build.encode())
    print(f"Target {machine} {layout} {build}, web space left {limit-end} bytes")


if __name__ == "__main__":
    if len(sys.argv) == 2:
        print(fingerprint(sys.argv[1]))
    else:
        stamp(Path(sys.argv[1]), sys.argv[2], sys.argv[3], int(sys.argv[4]))

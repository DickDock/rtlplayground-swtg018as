# Compressing the Web UI Assets

简体中文 | [English](webui-compression.md)

The Web UI (all files under `html/`) is embedded into the flash image and
served over HTTP.  Two build-time steps keep it small: a safe minifier and
gzip compression of the embedded files.

## How it works

```
html/index.html html/login.html html/favicon.ico --\
                                                    +--(minify.py)-->  output/html_min/  --(fileadder -z)-->  flash image
html/app/*.js --(concatenate in filename order)----/
```

- `tools/minify.py` removes comments (`<!-- -->`, `//`, `/* */`) and
  line-leading whitespace without touching string or regex literals, so
  the output is functionally identical to the input.  Binary files
  (`.ico`) are copied through unchanged.  The raw sources in `html/` stay
  untouched for development; the minified copy in `output/` is a pure
  build artifact.
- The build combines `html/app/14*.js` and `15*.js` into `advanced.js` and the other modules into `app.js`, in filename order within each bundle. Links and traffic controls load the shared script through the request queue on first use. A failed fetch can be retried.
- The single-page UI uses hash navigation. Login is self-contained. The offline OUI database is a separate resource.
- A section starts its pollers when it is shown and stops them when it is
  left; re-entering a section refetches the data.
- `fileadder -z` gzip-compresses every file (zlib, gzip format,
  `Z_BEST_COMPRESSION`) when it generates the file table
  (`html_data.c`/`html_data.h`) and when it embeds the files into the
  final image.  Both invocations run on `output/html_min/`, so the table
  and the image always agree.
- The httpd serves each file with `Content-Encoding: gzip` according to
  the `gzip` flag in its `f_data` entry.  The 8051 only copies compressed
  bytes from flash to the socket; decompression happens in the browser.
- Only the static files are compressed.  The JSON API responses
  (`/information.json`, `/vlanlist`, ...) are generated on the fly and
  stay uncompressed.

## Resource budget

Each gzip file is limited to 65535 bytes. Assets occupy the space from
0xB0040 to the default config at 0xFE000 (bridge 0x40040 to 0x6F000,
end exclusive). `tools/firmware_id.py` checks index offsets and unpacks
each resource to compare it with the minified input before stamping.
Read `FDATA_SIZE_*` in `html_data.h` for actual sizes.

## Notes

- `fileadder` terminates the embedded files with a NUL directly after the
  content (previously at `data_read + 1`), so the `strlen()`-based size
  computation no longer depends on uninitialised buffer content.
- `version.h` is now written by a single atomic `printf` (change from
  upstream) instead of five separate `echo`s, so a parallel build
  (`make -j`) can no longer read a half-written copy.  It stays in
  `.PHONY` so it is regenerated on every build.

## Verification

Decompress what the firmware embeds and compare it with the minified
sources:

```python
import gzip, re
h = open('html_data.h').read(); c = open('html_data.c').read()
starts = dict((k, int(v, 16)) for k, v in
              re.findall(r'#define FDATA_START_(\w+) 0x([0-9a-f]+)', h))
sizes = dict((k, int(v)) for k, v in
             re.findall(r'#define FDATA_SIZE_(\w+) (\d+)', h))
entries = [(p, sizes[z], starts[s]) for p, s, z in
           re.findall(r'\{"/([^"]+)", FDATA_START_(\w+), '
                      r'FDATA_SIZE_(\w+), \w+, 1\}', c)]
d = open('output/rtlplayground.bin', 'rb').read()
for name, size, start in entries:
    assert gzip.decompress(d[start:start+size]) == \
        open('output/html_min/' + name, 'rb').read()
```

`tools/httpd_sim output/html_min` serves the minified files over plain
HTTP for local UI work (it does not exercise the gzip path).  Query
strings in the request path (`?theme=light` and friends) are stripped,
matching the firmware httpd; pass `--no-auth` to skip the session gate
for headless screenshot runs (the login page is always reachable).  A
browser session against a flashed switch (or `curl --compressed`) is
the final check.

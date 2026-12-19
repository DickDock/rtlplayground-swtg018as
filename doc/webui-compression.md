# 压缩 Web UI 资源

[English](webui-compression.en.md) | 简体中文

Web UI（`html/` 下的所有文件）被嵌入 flash 镜像并通过 HTTP 提供。两个构建时步骤使它保持很小：一个安全的压缩器（minifier）以及对嵌入文件的 gzip 压缩。

## 工作原理

```
html/index.html html/login.html html/favicon.ico --\
                                                    +--(minify.py)-->  output/html_min/  --(fileadder -z)-->  flash image
html/app/*.js --(按文件名顺序拼接)------------------/
```

- `tools/minify.py` 移除注释（`<!-- -->`、`//`、`/* */`）和行首空白，且不会触碰字符串或正则表达式字面量，因此输出与输入在功能上完全相同。二进制文件（`.ico`）原样复制。`html/` 中的原始源码保持不变以供开发；`output/` 中的压缩副本只是纯粹的构建产物。
- 构建时按文件名排序，将 `html/app/14*.js` 和 `15*.js` 合并为 `advanced.js`，其余分片合并为 `app.js`。首次进入链路或流量控制页时，通过请求队列加载共享脚本。失败可重试。
- 管理界面按 URL 哈希切换页面，登录页独立，离线 OUI 数据库单独打包。
- 一个 section 在显示时启动它的轮询器，离开时停止；重新进入某个 section 会重新获取数据。
- `fileadder -z` 在生成文件表（`html_data.c`/`html_data.h`）以及把文件嵌入最终镜像时，会对每个文件进行 gzip 压缩（zlib，gzip 格式，`Z_BEST_COMPRESSION`）。两次调用都作用于 `output/html_min/`，因此文件表和镜像始终一致。
- httpd 依据 `f_data` 条目中的 `gzip` 标志，以 `Content-Encoding: gzip` 提供每个文件。8051 只负责把压缩后的字节从 flash 复制到 socket；解压在浏览器中完成。
- 只有静态文件被压缩。JSON API 响应（`/information.json`、`/vlanlist` 等）是即时生成的，保持不压缩。

## 空间限制

单个 gzip 文件最多 65535 字节。完整版资源区为 [0xB0040, 0xFE000)，过渡版为 [0x40040, 0x6F000)。构建时 `tools/firmware_id.py` 验证索引偏移、资源末尾和默认配置边界，解压各文件并与压缩前的输入对比。各文件实际大小见 `html_data.h` 的 `FDATA_SIZE_*`。

## 说明

- `fileadder` 会在内容之后立即用一个 NUL 终止嵌入文件（之前是 `data_read + 1`），因此基于 `strlen()` 的大小计算不再依赖未初始化的缓冲区内容。
- `version.h` 现在由一条原子的 `printf` 写入（相对上游的改动），而不是五条独立的 `echo`，因此并行构建（`make -j`）不会再读到写到一半的副本。它保持在 `.PHONY` 中，因此每次构建都会重新生成。

## 验证

解压固件嵌入的内容，并与压缩后的源码进行比较：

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

`tools/httpd_sim output/html_min` 通过纯 HTTP 提供压缩后的文件，便于本地调试 UI（它不走 gzip 路径）。请求路径里的查询串（`?theme=light` 这类）会被剥掉，行为与固件 httpd 一致；加 `--no-auth` 可关掉会话校验，方便无头浏览器批量截图（登录页本身始终可访问）。对着已刷机的交换机进行浏览器访问（或使用 `curl --compressed`）才是最终检验。

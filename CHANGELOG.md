# Change Log

## [0.x] - 2026-xx-XX

## Added

- Web UI
  - Compress the embedded assets (minify + gzip) and switch to a single-page layout. #315
  - Replace the multi-page UI with a themed single-page app: light, dark and Selenized themes following the browser by default,
    English, Japanese and Chinese, save to flash merges the command log into the startup config and verifies the write,
    firmware images are checked in the browser before upload. #429
- QoS, flow control and PFC
  - `qos` command: priority source trust, DSCP and 802.1p to priority maps, port priority,
    priority to queue map and strict or weighted queue scheduling.
  - `fc` command: forced 802.3x pause per port, pause thresholds and threshold sets, buffer page counters.
  - `pfc` command: Priority Flow Control (802.1Qbb) on the two 10G ports. See doc/qos_pfc.md.
- SNMP
  - Read-only SNMPv2c agent on UDP 161, disabled by default: `snmp on|off`, `snmp community <word>`,
    `snmp contact <text>` and `snmp location <text>`. MIB-II system group plus the full ifTable
    (counters, link state, speed) and the IF-MIB 64-bit octet counters (ifHCInOctets/ifHCOutOctets)
    with ifHighSpeed for the >1G rates. ifIndex matches the web UI port numbers. GetBulk is capped
    to the response frame; v1 requests are answered with RFC 1157 noSuchName semantics. See doc/snmp.md.
  - Chip temperature under enterprises 1.3.6.1.4.1.32473.1: `chipTemp`/`chipTempPowerOn` scalars
    in tenths of a degree, live from the sensor registers, so NMS dashboards can trend and alert
    on the same reading the `temp` command prints.
- Syslog
  - Every datagram now carries an uptime stamp, `<14>[up 0d 00:00:00] host message`; the
    counters are bumped once a second by the tick handler, so the packet builder needs no
    32-bit divide.
  - Runtime events reach the feed, not just command output: per-port link up/down (read from
    the per-port carrier bits in REG_LINKS_STS), web logins (success and failure, with the
    peer address), session expiry, configuration saves from the web UI and the command text
    of every command run over HTTP.

## Changed

- Default address
  - The compiled-in fallback address (used when no valid configuration is stored) moves
    from 192.168.2.2 to 192.168.31.3, gateway 192.168.31.1.
- Version string
  - The firmware version shortens from `v0.1.0-7aebfef-dirty` to `v0.1.0+7aebfef`
    (semver build-metadata style); a dirty tree now appends a single `~`
    instead of the `-dirty` suffix.  Image filenames follow the same scheme.
- Flash layout
  - The firmware image grows from 512 KiB to 1 MiB: code banks 1-10 (480 KiB of code capacity,
    previously 3 banks / 144 KiB), the HTML slot moves to 0xB0000 and the two configuration
    sectors to 0xFE000/0xFF000.  Web upgrading now requires a 2 MB flash part (the staging
    area is the second half); boards with smaller flashes keep working but can only be
    reflashed through the SOIC-8 fixture or the serial installer.
- Web UI
  - 界面视觉重做为 fnOS 风格设计系统（对齐飞牛万兆交换机发布页的视觉语言）：浅色优先——
    浅灰 #F3F5F8 画布、纯白大圆角卡片（16px）配柔和阴影、侧栏活动项白底浮起；蓝→紫渐变
    #4653E8→#7A3FF0 作为品牌强调（品牌块、主按钮、登录按钮），图表 RX/TX 线改靛蓝/天蓝；
    深色主题对齐预告海报：近纯黑 #0A0A0E、长春花紫 #8A93FF 强调、渐变辉光。圆角收敛为
    7/11/16 三档，全站 tabular-nums 保留；两套主题下正文三级文字、状态徽章与渐变按钮两端点
    对比度均 ≥4.5:1。JS 逻辑层、HTTP 端点与数据流零变化——仅重构视觉层与 DOM/render 输出，
    56 项宿主测试全绿。
  - 登录页：简约居中卡片，以手绘 8+2 口交换机正视图为视觉锚点（PWR/SYS 指示灯、每口链路
    灯、SFP+ 口微光），保留密码显隐切换、提交 spinner、错误 shake 与中英文案；页面不再出现
    "RTLPlayground" 品牌字样（取代本版本早先的玻璃拟态"网络地平线"设计）。
  - Dashboard: the per-port throughput bar list is removed (the traffic table already carries
    the numbers).  The live chart gains an error-rate line, Y-axis tick labels, a 2m/5m/15m
    window selector and a crosshair tooltip; the SFP DDM cards keep their own fluid grid,
    which also fixes the collapsed gap above the traffic table.
  - 状态语义修正：端口「已禁用」（admin-down，虚线幽灵徽章）与「未连接」（link-down，中性
    灰）在前面板、配置表与流量表中全面区分；错误计数为 0 时中性色、非零才标红；down 端口卡
    降透明度只压数据不压徽章；亮色主题速率徽章墨色加深至达标。
  - The nav footer shows just the firmware version in the `v<ver>+<hash>` form the images
    are named with, instead of the prefixed "RTLPlayground <version>".
  - Bridge firmware (`make BRIDGE=1`, `-bridge` images): a 512 KiB build running in the
    legacy layout that installs the 1 MB image and migrates the configuration to its new
    location.  Upgrade path for devices still on the old firmware: flash the bridge, then
    flash the 1 MB image - the configuration is preserved.

## Fixed

- Code banks
  - dhcp.c declared its string literals in a different bank than its code, so DHCP log
    messages printed garbage; code and literals now share one bank and a CI check
    (`tools/check_banking.py`) rejects cross-bank plain calls and literal mismatches.
  - Since e434169 (the 1 MB image, 2026-10) `rtl837x_stp.c` lived in BANK5 while `cmd_parser.c`
    lives in BANK3, and `stp_parse()` called three of its helpers there with plain `lcall`s.
    The 8051 does not relocate the address: every `stp ...` command - console, web and startup
    config replay alike - jumped into unrelated code in its own bank and restarted the 8051
    without a SoC reset. STP could not be enabled at all, and any `stp ...` line in a startup
    configuration boot-looped the switch. The module is in BANK3 now, next to the helpers.
- Tools and CI
  - `tools/check_banking.py` reported "clean" for every build since e434169. The pattern that
    reads a module's code area did not match the tab-indented `.area` lines of SDCC's
    assembler output, so the caller's bank was always unknown and the cross-bank check could
    never fire: it passed the 39 calls above. On an unmodified `44aff27` build it reports them
    now. A module in HOME may not plain-call into a bank either, and a module whose code area
    cannot be read fails the check instead of passing it.
  - The bridge-era config "recovery" in the update installer checked 0x170000 — an address
    inside the upload staging area — so installing any 1 MB image found image bytes there
    and copied 4 KiB of code over the active configuration sector (observed as the board
    booting with factory defaults after an upgrade).  The recovery served a migration that
    is long complete and is now removed entirely.
  - fileadder compressed the web files with gzip in place but left the raw tail past the
    compressed stream in the image, shipping ~50 KiB of plaintext residue behind the HTML
    slot; the tail is now wiped after compression.
  - CI: the bridge image size check relied on the shell glob-expanding a redirection
    target, which the container's `sh` does not do; it now iterates the matches and
    redirects a plain variable.
  - CI: building with an explicit `MACHINE=` plus `machine.h` defining the same board
    tripped `-Werror` with "macro redefined"; the active board define now carries an
    explicit value.
  - Header `inline` functions (`tcp_tick_due`, `clock_time`, `itohex`) are now
    `static inline`: without `static` a C99 inline definition provides no external
    definition, so the host unit tests only linked on compilers that happened to inline
    every call.
- Main loop
  - The event flags `link_irq`, `rx_irq`, `tick_pending` and `cmd_available` were absolute
    bits 0x00-0x03, with `evflags` as their shadow byte at 0x20. The linker does not reserve
    absolute bits, so the spilled bit locals of `cmd_parser` and `page_impl` were allocated on
    top of them: `idle()` saw a stale spill bit and never slept, and a command could clear
    `rx_irq` or `link_irq`, stopping frame receive or link change handling until reboot. The
    four flags are ordinary bits now and `idle()` tests all four, at the cost of one byte of
    stack headroom.  Port of upstream logicog/RTLPlayground#880.
- TCP
  - Three defects in the TCP input path, each reachable by one unauthenticated segment to the
    web server (upstream logicog/RTLPlayground#902). A SYN whose option list carries a
    length of 255 wrapped the 8-bit option cursor instead of ending the walk, so the walk
    never returned and neither did the main loop (ping, ARP and the console dead until a
    power cycle): the options are parsed by `process_tcp_options()`, bounded by the option
    area. A data offset larger than the segment underflowed `uip_len` to ~65500 and handed
    httpd a pointer past `uip_buf`: such a segment is dropped. A SYN advertising an MSS of
    0 left a connection that could never send and held its slot until the timeout: an MSS
    of 0 is ignored, and a passive open defaults the MSS as `uip_connect` does.
  - A segment with the URG flag set moved `uip_appdata` forward and cut `uip_len` by the
    urgent pointer with no bounds check (CVE-2020-17437). On the web server's connection,
    which needs no login, a one-byte segment with an urgent pointer past the payload
    underflowed `uip_len` and handed httpd a pointer outside `uip_buf`, and the stack
    acknowledged 65535 bytes it never received. Nothing in this build consumes urgent data
    (`UIP_URGDATA` is 0), so the urgent pointer is ignored and the segment is delivered
    inline, as RFC 6093 recommends.  Port of upstream logicog/RTLPlayground#901.
- UDP
  - A UDP datagram whose IP length ends inside its own header (any length below 28) was handed
    to the application with a data length of 65532, the subtraction having underflowed. On
    this firmware that path leads to the SNMP agent (UDP 161). The datagram is dropped before
    any application is called.  Port of upstream logicog/RTLPlayground#989.
- Commands
  - `atoi_hex()`, which converts the hex arguments of `regget`, `regset`, `sdsget`, `sdsset`,
    `phyget`, `physet` and `bw`, stored every pair of digits into a four-byte array with no
    bound. The ninth digit of an argument landed in whatever xdata follows the array: on
    SWTG018AS_A_V_2_0 that is `session_timeout`. A twelve-digit argument reproduces, in the
    emulator, the 55762 and 51200 that were read on the switch; there is no evidence that
    such a command was ever run on it. The conversion stops at eight digits and at the first
    character that is not a hex digit; `.` and `-` used to be taken for digits.  Port of
    upstream logicog/RTLPlayground#630.
- Web server
  - `session_timeout` was seen changing on its own on a live switch, on two instances: on the
    instance flashed that day 200 became 51200 a few minutes after a boot, and an instance that
    had run 34 days showed 55762; whatever writes it is not identified. A guard word travels
    with the value now and every HTTP request checks the pair. When they disagree the default
    (200 s) goes back, and `/information.json` reports how many times it happened, the value
    that was found and the uptime at that moment, as `session_timeout_corruptions`,
    `session_timeout_corrupt_value` and `session_timeout_corrupt_uptime`; the evidence lasts
    until the next reboot and is readable on a switch that has neither a serial cable nor a
    syslog server. The console line is kept.

## Breaking changes

- Config
  - A startup configuration line longer than the command buffer no longer stops the replay:
    the offending line is skipped and the following lines are still applied.
  - The web UI and the configuration upload now refuse a line the replay cannot take,
    instead of writing it to flash.

## Breaking changes

- Config
  - VLAN don't accept port `u`-suffix anymore.
    So `vlan 1 4u` is not valid anymore.
    Replace it with `vlan 1 4`.
- Commands
  - port zero/`0` is treated as the `CPU_PORT`. #326
  - Many commands don't accept the CPU_PORT anymore. See #334.
    When the CPU_PORT is needed, the command/service will add the CPU_PORT automaticly.
    Only `isolate` accept the CPU_PORT as destination port.

## [v0.1_aplha] - 2025-11-03

First release.
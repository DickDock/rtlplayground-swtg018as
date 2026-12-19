# Flash 分区与内存映射

[English](flash-layout.en.md) | 简体中文

本文描述 1MB 镜像架构(2026-10 起)的 flash 分区、bank 映射机制与升级流程。布局常量的权威来源:根 `Makefile`(构建侧)与 `rtl837x_common.h`(固件侧),本文与两者保持同步。

## 总览

SWTG018AS-A V2.0 板载 2 MB SPI NOR flash(容量由固件启动时读 JEDEC ID 自动识别)。前 1 MB 是运行镜像,后 1 MB 是 Web 升级的上传暂存区:

```
0x00000 ┌────────────────────────────┐
        │ HOME(公共区,16KB 上限)      │  上电预取进代码 RAM,常驻可执行
0x04000 ├────────────────────────────┤
        │ bank 1(48KB 窗口)           │  网络栈:uip 全家 + httpd
0x10000 ├────────────────────────────┤ ← ihx 链接基址 0x14000
        │ bank 2                      │  页面生成:page_impl
0x1C000 ├────────────────────────────┤ ← 0x24000
        │ bank 3                      │  命令解析:cmd_parser/cmd_editor/stp
0x28000 ├────────────────────────────┤ ← 0x44000
        │ bank 4                      │  芯片驱动 A:port/init/phy/pins
0x34000 ├────────────────────────────┤ ← 0x54000
        │ bank 5                      │  芯片功能 B:leds/bandwidth/qos/storm/igmp/lacp
0x40000 ├────────────────────────────┤ ← 0x64000
        │ bank 6                      │  服务:boot/sfp/dhcp/syslog
0x4C000 ├────────────────────────────┤ ← 0x74000
        │ bank 7-10(哨兵预留)          │  每 bank 一条哨兵字符串,防构建静默丢 bank
0x7C000 ├────────────────────────────┤
        │ (零填充)                    │
0xB0000 ├────────────────────────────┤
        │ HTML 区(64KB 槽,gzip)       │  当前 ~42.5KB;fileadder 逐文件写入
0xC0000 ├────────────────────────────┤
        │ 预留(248KB)                 │  未来资源区
0xFE000 ├────────────────────────────┤
        │ 默认配置(4KB)               │  恢复出厂时复制到活动配置
0xFF000 ├────────────────────────────┤
        │ 活动配置(4KB)               │  Web「保存到 Flash」写入
0xFFFFE ├────────────────────────────┤
        │ CRC16(2B)                   │  全镜像 Modbus CRC 的补码
0x100000 ├───────────────────────────┤
        │ 上传暂存区(1MB)             │  Web「固件升级」先写这里
0x200000 └────────────────────────────┘
```

## Bank 映射机制

- 8051 的 16 位地址空间中,`0x4000-0xFFFF`(48KB)是代码窗口;`PSBANK` 寄存器(SFR 0x96)选择窗口映射到第几个 48KB bank,**bank 在 flash 里连续排列**(bank k 位于 `0x4000+(k-1)*0xC000`,无间隙)。
- `0x0000-0x3FFF`(HOME)上电时被预取进代码 RAM,与 PSBANK 无关、恒可执行。中断服务程序、flash 驱动与 CRC 执行体必须放这里:擦写 flash 期间控制器被切到命令模式,只有 HOME 能取指。
- 跨 bank 调用必须经过 `__sdcc_banked_call` trampoline(`crtbank.asm`,bank 号取通用指针高字节的低 5 位,即最多 32 个 bank)。函数用 `__banked` 关键字标注,模块用 `#pragma codeseg/constseg` 分配 bank。
- **`__code` 指针只在 PSBANK 指向其所在 bank 时有效**(MOVC 不做 bank 修正)。跨模块共享的 `__code` 对象必须放 HOME;`tools/check_banking.py`(CI)会拦截跨 bank 平调、codeseg/constseg 错配与字面量落点错误。
- `flash_read_bulk/flash_write_bytes`(rtl837x_flash.c)走 SPI 控制器命令 + 24 位地址,**不经 PSBANK**,可读写任意地址(HTML 区、暂存区由此访问)。

## 构建常量对照

| 位置 | Makefile(十进制,fileadder 用 atoi) | rtl837x_common.h | 值 |
|---|---|---|---|
| 镜像总大小 | `IMAGESIZE` | `FIRMWARE_IMAGE_SIZE`(= UPLOAD_START) | 0x100000 |
| HTML 区 | `HTML_LOCATION` | —(FDATA_START_* 自动生成) | 0xB0000 |
| 默认配置 | `DEFAULT_CONFIG_LOCATION` | `DEFAULT_CONFIG_START` | 0xFE000 |
| 活动配置 | `CONFIG_LOCATION` | `CONFIG_START` | 0xFF000 |
| 暂存区起点 | — | `FIRMWARE_UPLOAD_START` | 0x100000 |
| bank 链接基址 | `LDFLAGS_BANKS`(`-Wl-bBANKn`) | — | n*0x10000+0x4000 |

## 升级流程

1. 设备按布局限制上传长度：普通版只接受 1 MiB，桥接版另接受 512 KiB。上传端检查三字节头和整镜像 CRC16-Modbus（余数 0xB001），逐页写入并回读。暂存镜像的首字节先保持擦除态；收齐结束分隔符、全部校验通过后才将其写为提交标记（完整镜像 0xA5，旧布局 0x5A）。这是暂存协议，不改变发布的 .bin 格式。
2. 重启后仅处理相应布局已提交的暂存区。还原逻辑首字节 0 后，在擦除运行区之前复核整个对应长度的 CRC；原地拷贝时逐块回读，完成后才清除暂存区。普通升级保留活动配置。设备端校验不能代替发布者签名或板型核对；初次切至此版本仍由旧版升级程序执行。
3. **升级过程中(LED 快闪)请勿断电**:原地搬运中途断电会导致半新半旧镜像,只能通过 SOIC-8 夹具(flashrom)或串口安装器恢复。
4. Web 升级要求至少 2 MiB 且容量码受支持；工厂 MAC 位于暂存区的板型也会拒绝 Web 升级。写入中断或校验失败后，不得假定旧版固件也有这些保护。

### 桥接固件(旧版 → 1MB 布局的一次性跳板)

旧版固件（512 KiB 布局）的暂存区只有 512 KiB，不能直接接收 1 MiB 镜像。桥接版（`make BRIDGE=1`）接收 1 MiB 时，先在 XDATA 暂存旧活动配置，在目标新位置写入它（原配置已擦空则沿用镜像模板），不改动已验证的暂存镜像。桥接版接收 512 KiB 旧镜像时只按已提交的旧布局长度校验并保留原活动配置；不再靠暂存区上半区是否全擦除猜测镜像大小。

## 守护机制

- `make`:imagebuilder 输出必须恰为 `(bank 数+1)×64 KB`(当前 0xB0000),bank 数漂移会在构建期报错;最终 `.bin` 大小断言为 `IMAGESIZE`。
- `tools/check_banking.py`(CI):跨 bank 平调、codeseg/constseg 错配、`__code` 字面量落点、ISR 位置、HOME 16 KB 预算。
- CI `firmware.yml`:对每个机型报告十个 bank 的余量与栈余量(最低 150 字节)。

## Flash 故障处理

标准镜像的活动配置扇区为终止符保留 1 字节，为 CRC 保留 2 字节，因此打包时配置正文最多 4093 字节。旧 OEM 工具拒绝打包 1 MiB 镜像。

写使能锁存失败时驱动恢复 MMIO 并拒绝操作。如果控制器持续忙，或替换活动程序后发生写入故障，CPU 会留在 HOME 并输出串口诊断，以免重启后运行不完整的程序。这项保护无法自动恢复中途断电的原地升级。

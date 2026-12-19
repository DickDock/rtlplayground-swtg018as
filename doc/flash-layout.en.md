# Flash Partitioning and Memory Map

简体中文 | [English](flash-layout.en.md)

This document describes the flash partitioning of the 1MB image layout
(since 2026-10), the bank mapping mechanism and the upgrade flow.  The
authoritative source for the layout constants is the root `Makefile`
(build side) and `rtl837x_common.h` (firmware side); this document stays
in sync with both.

## Overview

The SWTG018AS-A V2.0 board carries 2 MB of SPI NOR flash (the capacity is
detected at boot from the JEDEC ID).  The first 1 MB is the running
image, the second 1 MB is the upload staging area for Web upgrades:

```
0x00000 ┌────────────────────────────┐
        │ HOME (common, 16KB max)     │  prefetched into code RAM, resident
0x04000 ├────────────────────────────┤
        │ bank 1 (48KB window)        │  network stack: uip family + httpd
0x10000 ├────────────────────────────┤ ← ihx link base 0x14000
        │ bank 2                      │  page generation: page_impl
0x1C000 ├────────────────────────────┤ ← 0x24000
        │ bank 3                      │  command parser: cmd_parser/cmd_editor/stp
0x28000 ├────────────────────────────┤ ← 0x44000
        │ bank 4                      │  switch drivers A: port/init/phy/pins
0x34000 ├────────────────────────────┤ ← 0x54000
        │ bank 5                      │  switch features: leds/bandwidth/qos/storm/igmp/lacp
0x40000 ├────────────────────────────┤ ← 0x64000
        │ bank 6                      │  services: boot/sfp/dhcp/syslog
0x4C000 ├────────────────────────────┤ ← 0x74000
        │ banks 7-10 (sentinels)      │  one marker string each, guards the build
0x7C000 ├────────────────────────────┤
        │ (zero padding)              │
0xB0000 ├────────────────────────────┤
        │ Firmware identity (64 B)   │
0xB0040 ├────────────────────────────┤
        │ Web assets and free space  │
0xFE000 ├────────────────────────────┤
        │ default config (4KB)        │  copied to the active slot on factory reset
0xFF000 ├────────────────────────────┤
        │ active config (4KB)         │  written by Web "Save to flash"
0xFFFFE ├────────────────────────────┤
        │ CRC16 (2B)                  │  complement of the whole-image Modbus CRC
0x100000 ├───────────────────────────┤
        │ upload staging (1MB)        │  Web "Firmware update" writes here first
0x200000 └────────────────────────────┘
```

## Bank mapping

- Within the 8051's 16-bit address space, `0x4000-0xFFFF` (48KB) is the
  code window; the `PSBANK` register (SFR 0x96) selects which 48KB bank
  the window maps to.  Banks are packed contiguously in flash: bank k
  lives at `0x4000+(k-1)*0xC000` with no gaps.
- `0x0000-0x3FFF` (HOME) is prefetched into code RAM at power-on and is
  executable regardless of PSBANK.  Interrupt service routines, the
  flash driver and the CRC execution body must live here: during flash
  erase/write the controller is switched to command mode and only HOME
  can fetch instructions.
- Cross-bank calls must go through the `__sdcc_banked_call` trampoline
  (`crtbank.asm`; the bank number is the low 5 bits of the generic
  pointer's high byte, i.e. up to 32 banks).  Functions are annotated
  `__banked`, modules are assigned with `#pragma codeseg/constseg`.
- **`__code` pointers are only valid while PSBANK points at the bank
  holding the target** (MOVC does no bank correction).  `__code` objects
  shared across modules must live in HOME; `tools/check_banking.py`
  (CI) rejects cross-bank plain calls, codeseg/constseg mismatches and
  mislanded literals.
- `flash_read_bulk/flash_write_bytes` (rtl837x_flash.c) use the SPI
  controller's command interface with a 24-bit address and bypass
  PSBANK entirely - this is how the HTML slot and the staging area are
  accessed.

## Build constants

| What | Makefile (decimal, fileadder uses atoi) | rtl837x_common.h | Value |
|---|---|---|---|
| Image size | `IMAGESIZE` | `FIRMWARE_IMAGE_SIZE`(= UPLOAD_START) | 0x100000 |
| HTML slot | `HTML_LOCATION` | — (FDATA_START_* generated) | 0xB0040 |
| Default config | `DEFAULT_CONFIG_LOCATION` | `DEFAULT_CONFIG_START` | 0xFE000 |
| Active config | `CONFIG_LOCATION` | `CONFIG_START` | 0xFF000 |
| Staging base | — | `FIRMWARE_UPLOAD_START` | 0x100000 |
| Bank link bases | `LDFLAGS_BANKS`(`-Wl-bBANKn`) | — | n*0x10000+0x4000 |

## Upgrade flow

From v0.2.0, a 64-byte record immediately follows the packed code at
0xB0000 (full) or 0x40000 (bridge). The first 52 bytes contain the ASCII
prefix `RTLP1F:` or `RTLP1B:` followed by the exact Makefile machine name
and NUL padding. The last 12 bytes hold a hexadecimal build ID derived
from source files and build options. CRC covers this record. The browser,
upload handler and boot installer check the target against the running
firmware. Older unmarked files cannot be uploaded through this version.
The first upgrade from an older version still relies on the old updater.
The record cannot authenticate the publisher or identify the physical PCB.

1. The regular build accepts exactly 1 MiB. Bridge builds also accept
   512 KiB. Firmware verifies the three-byte header, each staged page
   by readback, and the complete CRC16-Modbus (residue 0xB001). Byte zero
   stays erased until the final boundary and checks pass; the last write
   is a commit tag (0xA5 full, 0x5A legacy).
2. At boot only committed layouts are considered. Restore logical byte zero
   to 0, verify the CRC over the tagged size before erasing active flash,
   read each block back after copying and only then erase staging. Normal
   upgrades preserve the active configuration.
3. **Do not power off during the update (LED blinks fast)**: a power
   loss during the in-place copy leaves a half-old half-new image that
   can only be recovered through the SOIC-8 fixture (flashrom) or the
   serial installer.
4. Web upgrading requires a recognized flash part of at least 2 MiB;
   boards storing the factory MAC in staging refuse Web updates as well.

### Bridge firmware (one-time hop from the legacy layout)

Old firmware (512KB layout) has only a 512KB staging area and cannot
accept the 1MB image directly.  `make BRIDGE=1` builds a bridge variant
running in the legacy layout (`*-bridge.bin`): flash the bridge first
(the old firmware accepts it), then upload the 1MB image while the
bridge is running. The bridge snapshots the active configuration into
XDATA and installs it at its new location without modifying the verified
staging data; a blank config keeps the new template. A 512 KiB rollback
uses its explicit legacy tag and preserves the existing config; the state
of the upper half of staging no longer determines image length.

## Guards

- `make`: the imagebuilder output must be exactly `(banks+1)*64KB`
  (currently 0xB0000); a bank-count drift fails the build, as does a
  final `.bin` size different from `IMAGESIZE`.
- `tools/check_banking.py` (CI): cross-bank plain calls,
  codeseg/constseg mismatches, `__code` literal landing spots, ISR
  placement and the 16KB HOME budget.
- CI `firmware.yml`: reports the free bytes of all ten banks and the
  stack headroom (minimum 150 bytes) per machine.

## Flash failure handling

A full image reserves one byte for the configuration terminator and two for CRC. The build accepts at most 4093 bytes of configuration text. The legacy OEM packer rejects full images.

If the write-enable latch fails to set, the driver restores MMIO and rejects the operation. A persistent BUSY signal or a failure after replacing active code requires a different response. The CPU stays in HOME and emits a serial diagnostic. Automatic restart is unsafe. This protection cannot recover an interrupted in-place installation.

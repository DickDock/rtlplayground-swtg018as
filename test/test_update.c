/* Host-only Flash model. The Makefile extracts the production update routine
 * verbatim, including its bridge-specific configuration migration. */
#include <assert.h>
#include <version.h>
#include <setjmp.h>
#include <stdio.h>
#include "rtl837x_common.h"
#include "rtl837x_regs.h"
#include "rtl837x_flash.h"

static uint8_t rom[2 * FIRMWARE_IMAGE_SIZE], flash_buf[FLASH_BUF_SIZE];
static uint16_t crc_value;
static struct flash_region_t flash_region;
static unsigned resets, erases, writes;
static bool refuse, fail_write;
static jmp_buf stopped;

void print_string(const char *p)
{
	if (strstr(p, "recovery required")) longjmp(stopped, 1);
}
void write_char(char c) {}
void set_sys_led_state(uint8_t state) {}
void delay(uint16_t t) {}
void reset_for(uint8_t reason) { assert(reason == RESET_INSTALLED); resets++; }
void flash_read_jedecid(void) {}
const char *get_flash_size_str(void) { return "2 MB"; }
bool flash_update_allowed(void) { return true; }
void flash_init(uint8_t dio) {}
void flash_read_bulk(uint8_t *p)
{
	assert(flash_region.addr + flash_region.len <= sizeof rom);
	memcpy(p, rom + flash_region.addr, flash_region.len);
	flash_region.addr += (flash_region.len + 3u) & ~3u;
	flash_region.len = (flash_region.len - 1) % 4 + 1;
}
bool flash_sector_erase(void)
{
	if (refuse) return false;
	assert(flash_region.addr % FLASH_SECTOR_SIZE == 0);
	assert(flash_region.addr < sizeof rom);
	memset(rom + flash_region.addr, 0xff, FLASH_SECTOR_SIZE);
	erases++;
	return true;
}
bool flash_write_verified(uint8_t *p)
{
	if (fail_write) return false;
	assert(flash_region.addr + flash_region.len <= FIRMWARE_IMAGE_SIZE);
	for (unsigned i=0; i<flash_region.len; i++)
		assert(rom[flash_region.addr+i] == 0xff);
	memcpy(rom + flash_region.addr, p, flash_region.len);
	writes++;
	return true;
}
static void crc16_bank1(uint8_t *v)
{
	crc_value ^= *v;
	for (unsigned i=0; i<8; i++)
		crc_value = (crc_value >> 1) ^ ((crc_value & 1) ? 0xa001 : 0);
}
#include "build/update.inc"

static void stage(unsigned len)
{
	uint8_t *p = rom + FIRMWARE_UPLOAD_START;
	memset(rom, 0x55, sizeof rom);
	memset(rom + CONFIG_START, 0x77, CONFIG_LEN);
	memset(p, 0x33, len);
	p[0] = 0; p[1] = 0x40; p[2] = 2;
	strcpy((char *)p + (len == FIRMWARE_IMAGE_SIZE ? 0xb0000 : 0x40000),
	       len == FIRMWARE_IMAGE_SIZE ? "RTLP1F:" FW_MACHINE : "RTLP1B:" FW_MACHINE);
	crc_value = 0;
	for (unsigned i=0; i<len-2; i++) crc16_bank1(p+i);
	p[len-2] = (uint8_t)~crc_value;
	p[len-1] = (uint8_t)~(crc_value >> 8);
	p[0] = len == FIRMWARE_IMAGE_SIZE ? FW_STAGE_FULL : FW_STAGE_LEGACY;
	resets = erases = writes = 0;
	refuse = fail_write = false;
}

static void verify_install(unsigned len, unsigned config)
{
	static uint8_t expected[FIRMWARE_IMAGE_SIZE];
	stage(len);
	memcpy(expected, rom + FIRMWARE_UPLOAD_START, len);
	check_and_flash_update_image();
	assert(resets == 1 && writes && rom[FIRMWARE_UPLOAD_START] == 0xff);
	assert(rom[0] == 0 && rom[1] == 0x40 && rom[2] == 2);
	assert(!memcmp(rom+3, expected+3, config-3));
	for (unsigned i=0; i<CONFIG_LEN; i++) assert(rom[config+i] == 0x77);
}

int main(void)
{
	stage(FIRMWARE_IMAGE_SIZE);
	rom[FIRMWARE_UPLOAD_START+0xb0000] = 0;
	check_and_flash_update_image();
	assert(!resets && !erases && !writes);
	stage(FIRMWARE_IMAGE_SIZE);
	rom[FIRMWARE_UPLOAD_START+0xb0005] = 'B';
	assert(!staged_target_ok(FW_STAGE_FULL));
	stage(FIRMWARE_IMAGE_SIZE);
	rom[FIRMWARE_UPLOAD_START+0xb0007] ^= 1;
	check_and_flash_update_image();
	assert(!resets && !erases && !writes);
	stage(FIRMWARE_IMAGE_SIZE);
	rom[FIRMWARE_UPLOAD_START] = 0xff;
	check_and_flash_update_image();
	assert(!resets && !erases && !writes);
	rom[FIRMWARE_UPLOAD_START] = FW_STAGE_FULL;
	rom[FIRMWARE_UPLOAD_START+500] ^= 1;
	check_and_flash_update_image();
	assert(!resets && erases == 1 && !writes && rom[0] == 0x55);
	stage(FIRMWARE_IMAGE_SIZE);
	refuse = true;
	check_and_flash_update_image();
	assert(!resets && !writes && !erases && rom[0] == 0x55);
	refuse = false;
	fail_write = true;
	if (!setjmp(stopped)) { check_and_flash_update_image(); assert(0); }
	assert(!resets && erases == 1 && rom[FIRMWARE_UPLOAD_START] == FW_STAGE_FULL);
#ifdef BRIDGE_LAYOUT
	verify_install(FIRMWARE_IMAGE_SIZE / 2, CONFIG_START);
	verify_install(FIRMWARE_IMAGE_SIZE, NEW_CONFIG_START);
#else
	stage(FIRMWARE_IMAGE_SIZE / 2);
	check_and_flash_update_image();
	assert(!erases && !writes && !resets);
	verify_install(FIRMWARE_IMAGE_SIZE, CONFIG_START);
#endif
	puts("Update and configuration preservation checks passed");
}

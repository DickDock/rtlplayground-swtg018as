/* Run the real replay loop, timing hooks and warm reset reader on a host.
 * Only the command executor and SPI source are replaced. */
#include <assert.h>
#include <stdio.h>
#include "cmd_parser.h"
#include "rtl837x_regs.h"
#include "rtl837x_flash.h"

#define FLASH_READ_BURST_SIZE 256
#define PASSWORD "test"
static struct flash_region_t flash_region;
static uint8_t flash_buf[FLASH_READ_BURST_SIZE], sector[CONFIG_LEN];
static char passwd[16], save_cmd;
static volatile uint32_t ticks;
uint16_t history_revision;
uint8_t err_status, cmd_buffer[CMD_BUF_SIZE];
#define strtox strcpy
void print_string(const char *s) {}
void cmd_tokenize(void) { err_status = cmd_buffer[0] == '!'; }
void cmd_parser(void) { err_status = cmd_buffer[0] == '?'; }
void clear_command_history(void) {}
void flash_read_bulk(uint8_t *dst)
{
	assert(flash_region.addr >= CONFIG_START && flash_region.addr + flash_region.len <= CONFIG_START + CONFIG_LEN);
	memcpy(dst, sector + (flash_region.addr - CONFIG_START), flash_region.len);
}
#include "build/health.inc"

int main(void)
{
	execute_config();
	assert(config_flags == 4 && !config_errors);
	memset(sector, 'a', 129);
	strcpy((char *)sector + 129, "\n?bad\n!bad\nok");
	execute_config();
	assert(config_flags == 2 && config_first_error == 1 && config_errors == 3);
	memset(sector, '\n', CONFIG_LEN);
	execute_config();
	assert(config_flags == 1 && !config_errors);
	strcpy((char *)sector + 255, "ok\n?bad");
	execute_config();
	assert(!config_flags && config_first_error == 257 && config_errors == 1);
	ticks = 65535;
	health_loop_start();
	ticks += 2;
	health_phase(1);
	assert(ph_max[1] == 2 && ph_slow[1] == 1);
	ph_slow[1] = 65535;
	ticks += 500;
	health_phase(1);
	assert(ph_max[1] == 255 && ph_slow[1] == 65535);
	strcpy((char *)sector, "ok");
	execute_config();
	assert(!config_errors && !config_flags && !config_first_error && !ph_slow[1] && !ph_max[1]);
	reset_note[0] = 0xa7; reset_note[1] = 0x51;
	reset_note[2] = 0x82; reset_note[3] = 0x18;
	reset_note[4] = RESET_TRIAL;
	read_reset_note();
	assert(!boot_reason);
	reset_note[0] = 0xa7;
	reset_note[5] = 255 - RESET_TRIAL;
	read_reset_note();
	assert(boot_reason == RESET_TRIAL);
	read_reset_note();
	assert(!boot_reason);
	puts("Boot diagnostics passed");
}

/*
 * This is driver implementation for the RTL837x flash controller
 * This code is in the Public Domain
 */

#include <stdint.h>
#include "rtl837x_common.h"
#include "rtl837x_sfr.h"
#include "rtl837x_flash.h"
#include "machine.h"

extern __code const struct machine machine;

__xdata uint8_t dio_enabled;
__xdata struct flash_region_t flash_region;

__xdata uint32_t flash_size;
__xdata uint8_t flash_capacity_code;

// For the flash commands, see e.g. Windbond W25Q32JV datasheet
#define CMD_WRITE_STATUS	0x01
#define CMD_PAGE_PROGRAM	0x02
// Don't use command `READ 0x03`, because on many device this command can't run at maximum SPI-clock speed.
// Use `Fast READ 0x0b` instead!
//#define CMD_READ		0x03
#define CMD_READ_STATUS		0x05
#define CMD_WRITE_ENABLE	0x06
#define CMD_FREAD			0x0b
#define CMD_SECTOR_ERASE	0x20
#define CMD_READ_SECURITY_REGS	0x48
#define CMD_READ_UNIQUE_ID	0x4b
#define CMD_READ_JEDEC_ID	0x9f
#define CMD_FREAD_DIO		0xbb

#define STATUS_REG_BUSY_MASK	0x01
#define STATUS_REG_WEL_MASK		0x02

/* Run entirely in HOME. If the controller cannot return to MMIO or
 * the chip remains busy, neither a banked return nor a reboot into a
 * possibly incomplete image is safe. Never issue another erase here. */
static void flash_stalled(void)
{
	print_string_no_syslog("Flash BUSY timeout; recovery required.\n");
	for (;;) { }
}

static void controller_ready(void)
{
	if (SFR_FLASH_EXEC_BUSY) {
		static __xdata uint16_t polls;
		polls = 65535;
		while (SFR_FLASH_EXEC_BUSY)
			if (!--polls) flash_stalled();
	}
}

/*
 * Configure Memory Managed IO
 */
static void flash_configure_mmio(void)
{
	controller_ready();

	// Set configuration for MMIO access by controller
	if (dio_enabled) {
		SFR_FLASH_MODEB = 0x18;
		SFR_FLASH_CMD_R = CMD_FREAD_DIO;	// By default we read with Dual speed
		SFR_FLASH_DUMMYCYCLES = 4;
		return;
	}

	SFR_FLASH_MODEB = 0x0;
	SFR_FLASH_CMD_R = CMD_FREAD; // Default is Single IO
	SFR_FLASH_DUMMYCYCLES = 8;
}

static void flash_configure_sio(void)
{
	controller_ready();

	// Set configuration for SIO access by controller
	SFR_FLASH_MODEB = 0x0;
	SFR_FLASH_DUMMYCYCLES = 0;
}

static uint8_t flash_read_status(void)
{
    uint8_t status;
    uint8_t old_cmd_r;
    uint8_t old_tconf;

    controller_ready();

    // SAVE SPI peripheral state at entry
    old_cmd_r = SFR_FLASH_CMD_R;
    old_tconf = SFR_FLASH_TCONF;

    SFR_FLASH_TCONF = 0x11;
    SFR_FLASH_CMD_R = CMD_READ_STATUS; 
    
    SFR_FLASH_EXEC_GO = 1;
    controller_ready();
    status = SFR_FLASH_DATA0;

    // RESTORE SPI peripheral state
    SFR_FLASH_CMD_R = old_cmd_r;
    SFR_FLASH_TCONF = old_tconf;

    return status;
}

/* Count polls rather than relying on interrupts during startup. The
 * sector erase gets a much longer budget than an individual transfer. */
static void flash_ready(void)
{
	static __xdata uint32_t polls;
	polls = 4000000UL;
	while (flash_read_status() & STATUS_REG_BUSY_MASK)
		if (!--polls) flash_stalled();
}

static bool flash_write_enable(void)
{
    flash_ready();
	controller_ready();

	SFR_FLASH_TCONF = 0x18;
	SFR_FLASH_CMD = CMD_WRITE_ENABLE;

	SFR_FLASH_EXEC_GO = 1;
	controller_ready();
	// A write-protected part can still serve reads. Restore MMIO and
	// reject the transaction before sending a program/erase command.
	static __xdata uint16_t polls;
	polls = 65535;
	while (!(flash_read_status() & STATUS_REG_WEL_MASK)) {
		if (!--polls) {
			flash_ready();
			flash_configure_mmio();
			return false;
		}
	}
	return true;
}


/*
 * Initializes the flash controller for programmed control
 * The configuration options are not really understood, the SPI speed
 * seems to be directly linked to the CPU frequency
 * This configures fast single IO at 20.8 MHz when the CPU clock is at 20.8MHz
 * and 62.5MHz when the CPU clock is configured at 125MHz
 */
void flash_init(uint8_t enable_dio)
{
	if (enable_dio) {
		SFR_FLASH_CONFIG = 9;  // There may be a chip-select in here
		SFR_FLASH_CONF_RCMD = CMD_FREAD_DIO;
		SFR_FLASH_CONF_DIV = 4;
	} else {
		// Configure fast read via divider = 8 and read-cmd being CMD_FREAD (for mmio)
		SFR_FLASH_CONFIG = 9;
		SFR_FLASH_CONF_RCMD = CMD_FREAD;
		SFR_FLASH_CONF_DIV = 8;
	}
	// Test Controller Busy
	controller_ready();

	// Write 0 to status register
	SFR_FLASH_DUMMYCYCLES = 8;
	SFR_FLASH_MODEB = 0;
	SFR_FLASH_TCONF = 0x19;
	SFR_FLASH_CMD = CMD_WRITE_STATUS;
	SFR_FLASH_DATA0 = 0;
	SFR_FLASH_EXEC_GO = 1;
	controller_ready();

	dio_enabled = enable_dio;
	flash_configure_mmio();
}

void flash_read_uid(void)
{
	flash_configure_sio();
	flash_ready();

	// Set slow read mode for UID
	SFR_FLASH_CMD_R = CMD_READ_UNIQUE_ID;
	SFR_FLASH_DUMMYCYCLES = 8;

	// Transfer 4 bytes (command + 3 dummy bytes)
	SFR_FLASH_TCONF = 4;
	SFR_FLASH_ADDR16 = 0;
	SFR_FLASH_ADDR8 = 0;
	SFR_FLASH_ADDR0 = 0;

	SFR_FLASH_EXEC_GO = 1;
	controller_ready();

	print_byte(SFR_FLASH_DATA0);
	print_byte(SFR_FLASH_DATA8);
	print_byte(SFR_FLASH_DATA16);
	print_byte(SFR_FLASH_DATA24);
	write_char(' ');

	SFR_FLASH_DUMMYCYCLES = 24;	// Doesn't seem to work; we get the same data as for the first transfer
	SFR_FLASH_EXEC_GO = 1;
	controller_ready();

	print_byte(SFR_FLASH_DATA0);
	print_byte(SFR_FLASH_DATA8);
	print_byte(SFR_FLASH_DATA16);
	print_byte(SFR_FLASH_DATA24);

	flash_configure_mmio();
}

__code const char* get_flash_size_str(void)
{
	switch (flash_capacity_code) {
		case 0x12: return "256 KB";
		case 0x13: return "512 KB";
		case 0x14: return "1 MB";
		case 0x15: return "2 MB";
		case 0x16: return "4 MB";
		case 0x17: return "8 MB";
		case 0x18: return "16 MB";
		default: return "unknown";
	}
}

void flash_read_jedecid(void)
{
	flash_configure_sio();

	flash_ready();

	// Set read mode for JEDEC ID
	SFR_FLASH_CMD_R = CMD_READ_JEDEC_ID;

	// Transfer 3 bytes back
	SFR_FLASH_TCONF = 0x13;

	SFR_FLASH_EXEC_GO = 1;
	controller_ready();

	print_string("Flash information:\n");
	print_string("  Manufacturer ID: 0x");
	print_byte(SFR_FLASH_DATA0);
	print_string("\n  Memory Type:     0x");
	print_byte(SFR_FLASH_DATA8);
	print_string("\n  Capacity:        0x");
	flash_capacity_code = SFR_FLASH_DATA16;
	// Only known JEDEC capacity encodings, within the 24-bit controller.
	flash_size = 0;
	if (flash_capacity_code >= 0x12 && flash_capacity_code <= 0x18)
		flash_size = 1UL << flash_capacity_code;
	print_byte(flash_capacity_code);
	print_string(" = "); print_string(get_flash_size_str()); write_char('\n');

	flash_configure_mmio();
}


/*
 * Reads bulk data of length len from the flash memory starging at address src
 * and writes the data into a buffer pointed to by dst in XMEM
 */
void flash_read_bulk(__xdata uint8_t *dst)
{
	if (!flash_region.len)
		return;

	flash_configure_sio();
	flash_ready();
	flash_configure_mmio();


	// Read 4 bytes
	while (1) {
		SFR_FLASH_ADDR16 = flash_region.addr >> 16;
		SFR_FLASH_ADDR8 = flash_region.addr >> 8;
		SFR_FLASH_ADDR0 = flash_region.addr;
		flash_region.addr += 4;

		SFR_FLASH_TCONF = 4;

		SFR_FLASH_EXEC_GO = 1;
		controller_ready();

		*dst++ = SFR_FLASH_DATA0;
		if (flash_region.len == 1)
			break;
		*dst++ = SFR_FLASH_DATA8;
		if (flash_region.len == 2)
			break;
		*dst++ = SFR_FLASH_DATA16;
		if (flash_region.len == 3)
			break;
		*dst++ = SFR_FLASH_DATA24;
		if (flash_region.len == 4)
			break;
		flash_region.len -= 4;
	}
}


void flash_read_security(void)
{
	if (!flash_region.len)
		return;

	flash_configure_sio();

	flash_ready();

	// Set slow read mode
	SFR_FLASH_CMD_R = CMD_READ_SECURITY_REGS;		// read security register

	// Transfer 4 bytes (command + 3byte address)
	SFR_FLASH_TCONF = 4;
	do {
		SFR_FLASH_ADDR16 = flash_region.addr >> 16;
		SFR_FLASH_ADDR8 = flash_region.addr >> 8;
		SFR_FLASH_ADDR0 = flash_region.addr;
		flash_region.addr += 4;

		SFR_FLASH_EXEC_GO = 1;
		controller_ready();

		print_byte(SFR_FLASH_DATA0);
		if (flash_region.len == 1)
			break;
		print_byte(SFR_FLASH_DATA8);
		if (flash_region.len == 2)
			break;
		print_byte(SFR_FLASH_DATA16);
		if (flash_region.len == 3)
			break;
		print_byte(SFR_FLASH_DATA24);
		write_char(' ');
		flash_region.len -= 4;
	} while(flash_region.len);

	flash_configure_mmio();
}


bool flash_sector_erase(void)
{
	if (flash_region.addr >= flash_size || flash_region.addr % FLASH_SECTOR_SIZE)
		return false;
	flash_configure_sio();
	if (!flash_write_enable()) return false;
	SFR_FLASH_TCONF = 8;
	SFR_FLASH_CMD = CMD_SECTOR_ERASE;

	SFR_FLASH_ADDR16 = flash_region.addr >> 16;
	SFR_FLASH_ADDR8 = flash_region.addr >> 8;
	SFR_FLASH_ADDR0 = flash_region.addr;

	SFR_FLASH_EXEC_GO = 1;
	flash_ready();

	flash_configure_mmio();
	return true;
}


static bool flash_write_allowed(void)
{
	return flash_region.len && flash_region.addr < flash_size &&
	       flash_region.len <= flash_size - flash_region.addr;
}

bool flash_write_bytes(__xdata uint8_t *ptr)
{
    if (!flash_write_allowed())
        return false;
    flash_configure_sio();
    
    while(1) {
        if (!flash_write_enable()) return false;
        SFR_FLASH_CMD = CMD_PAGE_PROGRAM;
        
		// Last transfer?
        if (flash_region.len < 5) {
            SFR_FLASH_TCONF = 8 | flash_region.len;
        } else {
            SFR_FLASH_TCONF = 0x40 | 8 | 4;  // Bytes written is 4, 8 enables write, 0x40 is unknown
        }

        SFR_FLASH_ADDR16 = flash_region.addr >> 16;
        SFR_FLASH_ADDR8 = flash_region.addr >> 8;
        SFR_FLASH_ADDR0 = flash_region.addr;
        
        // Safely load only the valid bytes remaining in the buffer
        SFR_FLASH_DATA0 = *ptr++;
        if (flash_region.len > 1) SFR_FLASH_DATA8 = *ptr++;
        if (flash_region.len > 2) SFR_FLASH_DATA16 = *ptr++;
        if (flash_region.len > 3) SFR_FLASH_DATA24 = *ptr++;

        // Execute transfer, wait for completion at top of loop
        SFR_FLASH_EXEC_GO = 1;

        if (flash_region.len < 5)
            break;

        flash_region.len -= 4;
        flash_region.addr += 4;
    };
    
    flash_ready();
    flash_configure_mmio();
    return true;
}

bool flash_update_allowed(void)
{
	// Some OEM boards keep their factory MAC in the staging partition.
	// Do not sacrifice that data to a Web update.
	return flash_size >= FIRMWARE_UPLOAD_START + FIRMWARE_IMAGE_SIZE &&
	       (machine.mac_flash_offset < FIRMWARE_UPLOAD_START ||
	        machine.mac_flash_offset >= FIRMWARE_UPLOAD_START + FIRMWARE_IMAGE_SIZE);
}

/* flash_read_bulk and flash_write_bytes consume flash_region. Keep the
 * original extent in XDATA, outside the 8051's scarce overlay memory. */
bool flash_write_verified(__xdata uint8_t *ptr)
{
	static __xdata uint8_t check[FLASH_PAGE_SIZE];
	static __xdata uint32_t addr;
	static __xdata uint16_t left, n;
	static __xdata uint8_t * __xdata expected;

	expected = ptr;
	if (!flash_write_allowed())
		return false;
	addr = flash_region.addr;
	left = flash_region.len;
	if (!flash_write_bytes(expected)) return false;
	while (left) {
		n = left > FLASH_PAGE_SIZE ? FLASH_PAGE_SIZE : left;
		flash_region.addr = addr;
		flash_region.len = n;
		flash_read_bulk(check);
		if (memcmp(check, expected, n))
			return false;
		expected += n;
		// All non-final chunks are whole pages; read_bulk advances addr.
		addr = flash_region.addr;
		left -= n;
	}
	return true;
}

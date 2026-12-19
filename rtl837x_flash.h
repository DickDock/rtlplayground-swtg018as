#ifndef _RTL837X_FLASH_H_
#define _RTL837X_FLASH_H_

#include <stdbool.h>
#include <stdint.h>

/* Program the tag last. Both tags are unreachable from each other by
 * clearing bits; neither the erased state nor a raw image is committed. */
#define FW_STAGE_FULL   0xa5
#define FW_STAGE_LEGACY 0x5a

bool staged_target_ok(uint8_t tag);
bool flash_update_allowed(void);
bool flash_write_verified(__xdata uint8_t *ptr);

#define FLASH_PAGE_SIZE 0x100
// SPI FLASH MEMORY SECTOR SIZE = ERASE SIZE.
#define FLASH_SECTOR_SIZE 0x1000

#if (FLASH_SECTOR_SIZE % FLASH_PAGE_SIZE) != 0
#error "FLASH_SECTOR_SIZE must be a multiple of FLASH_PAGE_SIZE"
#endif


void flash_init(uint8_t enable_dio);
void flash_read_uid(void);
void flash_dump(uint8_t len);
void flash_read_jedecid(void);
void flash_read_security(void);
bool flash_sector_erase(void);
void flash_read_bulk(__xdata uint8_t *dst);
bool flash_write_bytes(__xdata uint8_t *ptr);
__code const char* get_flash_size_str(void);

#endif


#ifndef IGMP_RECORDS_H
#define IGMP_RECORDS_H

/* Single RX buffer, consumed synchronously. Keep the frame cursor in XDATA
 * and split out leaf functions so SDCC can overlay their scratch space. */
static __xdata uint8_t * __xdata group_start;
static __xdata uint8_t * __xdata group_next;
static __xdata uint16_t group_count, group_bytes, group_remaining;

static bool group_header(__xdata uint8_t *p, __xdata uint16_t bytes)
{
	if (bytes >= 6 && p[0] == 0x81 && !p[1]) {
		p += 4;
		bytes -= 4;
	}
	if (bytes < 22 || p[0] != 8 || p[1]) return false;
	p += 2;
	uint8_t header = (p[0] & 15) * 4;
	uint16_t len = ((uint16_t)p[2] << 8) | p[3];
	if ((p[0] >> 4) != 4 || header < 20 || p[9] != 2 ||
	    (p[6] & 0x3f) || p[7] || len > bytes - 2 ||
	    len < header + 8 || p[header] != 0x22) return false;
	p += header;
	group_count = ((uint16_t)p[6] << 8) | p[7];
	group_start = p + 8;
	group_bytes = len - header - 8;
	return true;
}

static bool group_advance(void)
{
	if (group_remaining < 8) return false;
	__xdata uint8_t *p = group_next;
	uint16_t words = ((uint16_t)p[2] << 8) | p[3];
	if (words > (group_remaining - 8) / 4) return false;
	words += p[1];
	if (words > (group_remaining - 8) / 4) return false;
	group_remaining -= 8 + words * 4;
	group_next = p + 8 + words * 4;
	return true;
}

/* Validate every record before applying any. The ASM table supports
 * mode changes with empty source lists, not source-specific filters. */
static void igmp_groups(__xdata uint8_t *p, __xdata uint16_t bytes)
{
	static __xdata uint16_t left;
	static __xdata uint8_t * __xdata record;
	if (!group_header(p, bytes)) return;
	for (__xdata uint8_t pass = 0; pass < 2; pass++) {
		group_next = group_start;
		group_remaining = group_bytes;
		left = group_count;
		while (left) {
			record = group_next;
			if (!group_advance()) return;
			if (pass && !record[2] && !record[3] &&
			    (record[0] == 3 || record[0] == 4) && (record[4] & 0xf0) == 0xe0)
				update_group(record);
			left--;
		}
		if (group_remaining) return;
	}
}
#endif

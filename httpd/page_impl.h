#ifndef __PAGE_IMPL_H__
#define __PAGE_IMPL_H__

#include <stdbool.h>

extern __code const uint8_t * __code const HTTP_RESPONCE_TXT;

void itoa16_html(uint16_t v);

bool send_counters(uint8_t phys_port) __banked;
void send_neighbors(void) __banked;
void send_health(void) __banked;
void send_ops(void) __banked;
void send_monitor(void) __banked;
void send_policy(void) __banked;
void send_status(void) __banked;
void send_vlan(uint16_t vlan) __banked;
void send_basic_info(void) __banked;
void send_bandwidth(void) __banked;
void send_storm(void) __banked;
void send_eee(void) __banked;
void send_l2(uint16_t idx) __banked;
void l2_delete(uint16_t idx) __banked;
void send_mirror(void) __banked;
void send_mtu(void) __banked;
void send_config(void) __banked;
void send_cmd_log(void) __banked;
void send_lag(void) __banked;
void send_stp(void) __banked;
void send_lacp(void) __banked;
void send_vlanlist(uint16_t first_vid) __banked;

/*  Convert only the lower nibble to ascii HEX char.
    For convenience the upper nibble is masked out.
*/
static inline char itohex(uint8_t val) {
	// Ignore upper nibble for convenience.
	val &= 0x0f;
	val -= 10;

	// 10 or above
	if ((int8_t)val >= 0)
		val += ('a' - '0' - 10);

	return val + ('0' + 10);
}

#endif

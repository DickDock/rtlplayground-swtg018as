#include "rtl837x_common.h"
#include "rtl837x_regs.h"
#include "machine.h"
#include "operations.h"

#ifdef BRIDGE_LAYOUT
#pragma codeseg BANK3
#pragma constseg BANK3
#else
#pragma codeseg BANK6
#pragma constseg BANK6
#endif

extern __code const struct machine machine;
extern __xdata uint8_t sfr_data[4], linkbits_last[4], linkbits_last_p89;
extern __xdata uint32_t system_seconds;
__xdata struct ops_state ops;
static __xdata uint8_t previous[9], last_up[9], baseline;
static __xdata uint32_t last_down[9];

#ifndef BRIDGE_LAYOUT
__xdata struct lldp_peer peers[9];

/* Passive LLDP only. Inspect the already received tagged frame without
 * changing RMA actions, learning, forwarding, or the packet itself. */
void ops_lldp(uint16_t length) __banked
{
	__xdata uint16_t len = length;
	static __xdata struct lldp_peer * __xdata peer;
	static __xdata uint16_t pos, size, ttl, label, remote;
	static __xdata uint8_t port, kind, mandatory, namesz, remotesz, i;
	if (len > UIP_CONF_BUFFER_SIZE || len < 14 + RTL_TAG_SIZE + VLAN_TAG_SIZE)
		return;
	port = uip_buf[12 + RTL_TAG_SIZE - 1] & 15;
	if (port < machine.min_port || port > machine.max_port || port >= 9)
		return;
	peer = &peers[port];
	pos = 14 + RTL_TAG_SIZE + VLAN_TAG_SIZE;
	mandatory = 1;
	namesz = remotesz = 0;
	ttl = 0;
	while (pos + 2 <= len) {
		kind = uip_buf[pos] >> 1;
		size = ((uint16_t)(uip_buf[pos] & 1) << 8) | uip_buf[pos+1];
		pos += 2;
		if (size > len - pos) return;
		if (mandatory <= 3) {
			if (kind != mandatory++) return;
			if (kind == 3) {
				if (size != 2) return;
				ttl = ((uint16_t)uip_buf[pos] << 8) | uip_buf[pos+1];
			} else {
				if (size < 2 || size > 256 || !uip_buf[pos] || uip_buf[pos] > 7) return;
				if (kind == 2 && (uip_buf[pos] == 1 || uip_buf[pos] == 5 || uip_buf[pos] == 7)) {
					remote = pos + 1;
					remotesz = size > 19 ? 18 : size - 1;
				}
			}
		} else if (kind == 0) {
			if (size) return;
			/* Commit only after a complete End TLV. */
			if (!ttl) {
				for (i = 0; i < 6; i++)
					if (peer->src[i] != uip_buf[i+6]) return;
				peer->ttl = 0;
				return;
			}
			for (i = 0; i < 6; i++) peer->src[i] = uip_buf[i+6];
			for (i = 0; i < namesz; i++) peer->name[i] = uip_buf[label+i];
			peer->name[namesz] = 0;
			for (i = 0; i < remotesz; i++) peer->remote[i] = uip_buf[remote+i];
			peer->remote[remotesz] = 0;
			peer->ttl = ttl;
			return;
		} else if (kind <= 3) return;
		else if (kind == 5) {
			label = pos;
			namesz = size > 24 ? 24 : size;
		}
		pos += size;
	}
}
#endif

void ops_init(void) __banked
{
	ops.muted = 0;
	ops.count = ops.head = ops.dark = ops.locate = ops.remaining = baseline = 0;
	for (uint8_t i = 0; i < 9; i++) {
		previous[i] = last_up[i] = 0;
		last_down[i] = 0;
#ifndef BRIDGE_LAYOUT
		peers[i].ttl = 0;
#endif
	}
}

/* Called in the foreground after check_links sampled speed and carrier.
 * A returning link keeps its previous negotiated speed for downgrade alerts. */
void ops_links(uint16_t bits) __banked
{
	__xdata uint16_t carrier = bits;
	static __xdata struct port_event * __xdata event;
	for (uint8_t i = machine.min_port; i <= machine.max_port; i++) {
		uint8_t pair = i == 8 ? linkbits_last_p89 : linkbits_last[3 - (i >> 1)];
		__xdata uint8_t speed = (carrier & (1u << i)) ? ((i & 1) ? pair >> 4 : pair & 15) + 1 : 0;
		if (baseline && speed != previous[i]) {
			event = &ops.events[ops.head];
			event->at = system_seconds;
			event->port = machine.log_to_phys_port[i];
			event->before = last_up[i];
			event->after = speed;
			event->frequent = !speed && last_down[i] && system_seconds - last_down[i] <= 60;
			if (!speed) last_down[i] = system_seconds;
			if (++ops.head == EVENT_CAP) ops.head = 0;
			if (ops.count < EVENT_CAP) ops.count++;
		}
		if (speed) last_up[i] = speed;
#ifndef BRIDGE_LAYOUT
		else peers[i].ttl = 0;
#endif
		previous[i] = speed;
	}
	baseline = 1;
}

#ifdef MACHINE_SWTG018AS_A_V_2_0
/* SET3 has no triggers on this board. Only change the selector, never
 * the pad mux, SYS LED, port enable, speed, or PHY. */
static void display_leds(void)
{
	reg_read_m(RTL837X_LED_PORT_SET_SEL);
	for (uint8_t i = 0; i <= 8; i++) {
		uint8_t shift = (i & 3) << 1;
		uint8_t idx = 3 - (i >> 2);
		uint8_t dark = (ops.muted >> (machine.log_to_phys_port[i] - 1)) & 1;
		if (ops.locate == machine.log_to_phys_port[i])
			dark = ops.remaining & 1;
		sfr_data[idx] = (sfr_data[idx] & ~(3u << shift)) |
			((dark ? 3 : machine.port_led_set[i]) << shift);
	}
	reg_write_m(RTL837X_LED_PORT_SET_SEL);
}
#endif

/* One character per physical port. Validate before touching any register. */
bool ops_mask(__xdata const uint8_t *bits) __banked
{
#ifdef MACHINE_SWTG018AS_A_V_2_0
	static __xdata uint16_t mask;
	mask = 0;
	for (uint8_t i = 0; i < 9; i++) {
		if (bits[i] == '1') mask |= 1u << i;
		else if (bits[i] != '0') return false;
	}
	if (bits[9]) return false;
	ops.muted = mask;
	ops.dark = mask == 0x1ff;
	ops.locate = ops.remaining = 0;
	display_leds();
	return true;
#else
	(void)bits;
	return false;
#endif
}

/* 0 = board defaults, 1..9 = locate, 10 = dark. Volatile by design. */
bool ops_led(uint8_t mode) __banked
{
#ifdef MACHINE_SWTG018AS_A_V_2_0
	if (mode > 10) return false;
	if (mode == 0 || mode == 10) {
		ops.dark = mode == 10;
		ops.muted = ops.dark ? 0x1ff : 0;
		ops.remaining = ops.locate = 0;
	} else {
		ops.locate = mode;
		ops.remaining = 15;
	}
	display_leds();
	return true;
#else
	(void)mode;
	return false;
#endif
}

void ops_second(void) __banked
{
#ifndef BRIDGE_LAYOUT
	for (uint8_t i = 0; i < 9; i++)
		if (peers[i].ttl) peers[i].ttl--;
#endif
#ifdef MACHINE_SWTG018AS_A_V_2_0
	if (ops.remaining) {
		if (!--ops.remaining) ops.locate = 0;
		display_leds();
	}
#endif
}

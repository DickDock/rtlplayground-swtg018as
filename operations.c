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

void ops_init(void) __banked
{
	ops.count = ops.head = ops.dark = ops.locate = ops.remaining = baseline = 0;
	for (uint8_t i = 0; i < 9; i++) {
		previous[i] = last_up[i] = 0;
		last_down[i] = 0;
	}
}

/* Called in the foreground after check_links sampled speed and carrier.
 * A returning link keeps its previous negotiated speed for downgrade alerts. */
void ops_links(uint16_t carrier) __banked
{
	static __xdata struct port_event *event;
	for (uint8_t i = machine.min_port; i <= machine.max_port; i++) {
		uint8_t pair = i == 8 ? linkbits_last_p89 : linkbits_last[3 - (i >> 1)];
		uint8_t speed = (carrier & (1u << i)) ? ((i & 1) ? pair >> 4 : pair & 15) + 1 : 0;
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
		uint8_t dark = ops.dark;
		if (ops.locate == machine.log_to_phys_port[i])
			dark = ops.remaining & 1;
		sfr_data[idx] = (sfr_data[idx] & ~(3u << shift)) |
			((dark ? 3 : machine.port_led_set[i]) << shift);
	}
	reg_write_m(RTL837X_LED_PORT_SET_SEL);
}
#endif

/* 0 = board defaults, 1..9 = locate, 10 = dark. Volatile by design. */
bool ops_led(uint8_t mode) __banked
{
#ifdef MACHINE_SWTG018AS_A_V_2_0
	if (mode > 10) return false;
	if (mode == 0 || mode == 10) {
		ops.dark = mode == 10;
		ops.remaining = ops.locate = 0;
	} else {
		ops.locate = mode;
		ops.remaining = 15;
	}
	display_leds();
	return true;
#else
	return false;
#endif
}

void ops_second(void) __banked
{
#ifdef MACHINE_SWTG018AS_A_V_2_0
	if (ops.remaining) {
		if (!--ops.remaining) ops.locate = 0;
		display_leds();
	}
#endif
}

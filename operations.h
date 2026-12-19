#ifndef SWITCH_OPERATIONS_H
#define SWITCH_OPERATIONS_H
#include <stdint.h>
#include <stdbool.h>
#define EVENT_CAP 16
struct port_event {
	uint32_t at;
	uint8_t port, before, after, frequent;
};
struct ops_state {
	struct port_event events[EVENT_CAP];
	uint8_t head, count;
	uint8_t dark, locate, remaining;
};
extern __xdata struct ops_state ops;
extern __xdata uint8_t trial_seconds;
void ops_init(void) __banked;
void ops_links(uint16_t carrier) __banked;
void ops_second(void) __banked;
bool ops_led(uint8_t mode) __banked;
#endif

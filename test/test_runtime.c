/* Simulated clock, UDP socket and SPI status registers. No hardware I/O. */
#include <assert.h>
#include <setjmp.h>
#include <stdio.h>
#include "rtl837x_common.h"
#include "rtl837x_sfr.h"
#include "rtl837x_flash.h"
#include "machine.h"
#include "uip/uip.h"
#include "dhcp.h"

const struct machine machine = { .min_port = 0, .max_port = 8 };
extern struct flash_region_t flash_region;
extern uint32_t flash_size;
extern struct dhcp_state dhcp_state;
uint32_t system_seconds;
char hostname[24] = "test";
struct uip_eth_addr uip_ethaddr = { .addr = {2,1,2,3,4,5} };
uip_ipaddr_t uip_hostaddr, uip_draddr, uip_netmask;
static struct uip_udp_conn conn;
static uint32_t frame[160];
void *uip_appdata = frame;
uint16_t uip_len;
uint8_t uip_flags;
static unsigned sent, groups;
static jmp_buf stopped;

void print_string_no_syslog(const char *p) { assert(strstr(p,"timeout")); longjmp(stopped,1); }
void print_byte(uint8_t b) {}
void print_long(uint32_t n) {}
void get_random_32(void) {}
struct uip_udp_conn *uip_udp_new(uip_ipaddr_t *addr, uint16_t port)
{
	memcpy(conn.ripaddr, addr, 4);
	return &conn;
}
void uip_send(const void *p, uint16_t len) { assert(len >= 243); sent++; }

static void poll_at(uint32_t now)
{
	system_seconds = now;
	uip_flags = UIP_POLL;
	dhcp_callback(conn.lport);
}

static void reply(uint8_t type, int t1)
{
	uint8_t *p = (uint8_t *)frame;
	memset(frame, 0, sizeof frame);
	p[0] = 2;
	memcpy(p+4, &dhcp_state.transaction_id, 4);
	memcpy(p+28, uip_ethaddr.addr, 6);
	p[16] = 10; p[19] = 25;
	uint8_t opts[] = {99,130,83,99,53,1,type,54,4,10,0,0,1,51,4,0,0,0,16,
			  59,4,0,0,0,14,58,4,0,0,0,3,255};
	if (!t1) opts[25] = 255;
	memcpy(p+236, opts, sizeof opts);
	uip_len = 236 + sizeof opts;
	uip_flags = UIP_NEWDATA;
	dhcp_callback(conn.lport);
}

static void leases(void)
{
	dhcp_start();
	poll_at(UINT32_MAX-1);
	assert(dhcp_state.state == DHCP_DISCOVER_SENT && sent == 1);
	reply(2, 1); reply(5, 1);
	assert(dhcp_state.state == DHCP_LEASING && dhcp_state.dhcp_timer == 3);
	poll_at(1);
	assert(dhcp_state.state == DHCP_RENEWING && ((uint8_t *)conn.ripaddr)[0] == 10);
	assert(((uint8_t *)frame)[12] == 10);
	reply(5, 0);
	assert(dhcp_state.dhcp_timer == 8);
	poll_at(15);
	assert(dhcp_state.state == DHCP_REBINDING && conn.ripaddr[0] == 0xffff);
	poll_at(17);
	assert(dhcp_state.state == DHCP_DISCOVER_SENT && !uip_hostaddr[0]);
	reply(2, 1); reply(6, 0);
	assert(dhcp_state.state == DHCP_START);
	poll_at(18); reply(2, 1); reply(5, 1);
	poll_at(21); reply(6, 0);
	assert(dhcp_state.state == DHCP_START && !uip_hostaddr[0]);
	dhcp_start();
	assert(!dhcp_state.renewal && !dhcp_state.lease);
}

static void update_group(uint8_t *r)
{
	assert(r[0] == (groups ? 3 : 4));
	assert(r[7] == groups + 1);
	groups++;
}
#include "igmp_records.h"
static void reports(void)
{
	uint8_t pkt[50] = {8,0,0x45,0,0,48,[11]=2,[22]=0x22,[29]=2,
		[30]=4,1,0,0,239,0,0,1,0,0,0,0,3,0,0,0,239,0,0,2};
	for (unsigned i=0; i<sizeof pkt; i++) igmp_groups(pkt,i);
	assert(!groups);
	pkt[29]=3;
	igmp_groups(pkt,sizeof pkt);
	assert(!groups);
	pkt[29]=2;
	igmp_groups(pkt,sizeof pkt);
	assert(groups==2);
}

static void flash_faults(void)
{
	flash_size = 0x200000;
	flash_region.addr = CONFIG_START;
	SFR_FLASH_DATA0 = 0; /* WEL stays clear */
	assert(!flash_sector_erase());
	assert(SFR_FLASH_CMD == 6 && SFR_FLASH_DUMMYCYCLES == 8);
	uint8_t b=0;
	flash_region.len=1;
	assert(!flash_write_verified(&b));
	SFR_FLASH_EXEC_BUSY = true;
	if (!setjmp(stopped)) { flash_sector_erase(); assert(0); }
	SFR_FLASH_EXEC_BUSY = false;
	SFR_FLASH_DATA0 = 1;
	if (!setjmp(stopped)) { flash_sector_erase(); assert(0); }
	SFR_FLASH_DATA0 = 2;
	assert(flash_sector_erase() && SFR_FLASH_CMD == 0x20);
}
int main(void)
{
	leases(); reports(); flash_faults();
	puts("DHCP, IGMP and flash status checks passed");
}

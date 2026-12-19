/*
 * test_page_json.c - the JSON generators of httpd/page_impl.c, fed by the
 * table code of rtl837x_port.c over the simulated engine. Both modules are
 * compiled unmodified, so what the web page shows is checked against what
 * the CLI configured, through the same bytes the switch would hold.
 */
#include <stdint.h>
#include <stdio.h>
#include <string.h>
#include <stdlib.h>

#include "rtl837x_common.h"
#include "rtl837x_regs.h"
#include "rtl837x_port.h"
#include "machine.h"
#include "page_impl.h"
#include "operations.h"
#include "rtl837x_stp.h"
#include "snmp.h"
#include "support.h"
#include "hw_mock.h"

extern uint8_t  outbuf[TCP_OUTBUF_SIZE];
extern uint16_t slen;
extern uint8_t  vlan_names[VLAN_NAMES_SIZE];
extern uint16_t vlan_ptr;
extern uint16_t management_vlan;

/* The response body: what follows the blank line after the header. */
static const char *body(void)
{
	outbuf[slen < TCP_OUTBUF_SIZE ? slen : TCP_OUTBUF_SIZE - 1] = 0;
	const char *p = strstr((const char *)outbuf, "\r\n\r\n");
	return p ? p + 4 : (const char *)outbuf;
}

static int has(const char *needle) { return strstr(body(), needle) != 0; }

static int count(const char *needle)
{
	int n = 0;
	for (const char *p = body(); (p = strstr(p, needle)); p += strlen(needle))
		n++;
	return n;
}

/* Brackets and braces balance outside strings, quotes pair up. */
static int balanced(void)
{
	int depth = 0, instr = 0;
	for (const char *p = body(); *p; p++) {
		if (*p == '"') { instr = !instr; continue; }
		if (instr) continue;
		if (*p == '{' || *p == '[') depth++;
		if (*p == '}' || *p == ']') depth--;
		if (depth < 0) return 0;
	}
	return depth == 0 && !instr;
}

static void name_vlan(uint16_t vid, const char *name)
{
	static const char h[] = "0123456789abcdef";
	vlan_names[vlan_ptr++] = h[(vid >> 8) & 0xf];
	vlan_names[vlan_ptr++] = h[(vid >> 4) & 0xf];
	vlan_names[vlan_ptr++] = h[vid & 0xf];
	while (*name) vlan_names[vlan_ptr++] = *name++;
	vlan_names[vlan_ptr++] = ' ';
	vlan_names[vlan_ptr] = 0;
}

static void make_vlan(uint16_t vid, uint16_t members, uint16_t tagged)
{
	vlan_settings.vlan = vid;
	vlan_settings.members = members;
	vlan_settings.tagged = tagged;
	vlan_create();
}

static void t_vlan(void)
{
	printf("[test] /vlan.json shows what vlan_create and pvid wrote\n");
	hw_reset(); out_reset(); vlan_ptr = 0; vlan_names[0] = 0;
	make_vlan(10, 0x0015, 0x0004);
	name_vlan(10, "lab");
	port_pvid_set(0, 10);
	port_pvid_set(2, 10);
	port_pvid_set(4, 20);
	send_vlan(10);
	char want[32];
	snprintf(want, sizeof want, "\"members\":\"0x%x\"", hw_vlan_word(10));
	CHECK(has(want), "members is the entry word");
	CHECK(has("\"name\":\"lab\""), "name comes from the name table");
	CHECK(has("\"pvid\":\"0x0005\""), "pvid mask has ports 1 and 3, not 5");
	CHECK(balanced(), "valid JSON");
}

static void t_vlanlist(void)
{
	printf("[test] /vlanlist lists the VLANs that exist\n");
	hw_reset(); out_reset(); vlan_ptr = 0; vlan_names[0] = 0;
	make_vlan(10, 0x0015, 0x0004);
	make_vlan(20, 0x00f0, 0x0000);
	make_vlan(4094, 0x0001, 0x0000);
	name_vlan(10, "lab");
	name_vlan(4094, "top");
	management_vlan = 10;
	send_vlanlist(1);
	CHECK(has("\"mgmt\":10"), "management VLAN");
	CHECK(has("{\"id\":10,\"name\":\"lab\"}"), "VLAN 10 with its name");
	CHECK(has("{\"id\":20,\"name\":\"\"}"), "VLAN 20 without a name");
	CHECK(has("{\"id\":4094,\"name\":\"top\"}"), "VLAN 4094 is the last one listed");
	CHECK(count("\"id\":") == 3, "and nothing else");
	CHECK(balanced(), "valid JSON");
	vlan_delete(20);
	send_vlanlist(1);
	CHECK(count("\"id\":") == 2 && !has("\"id\":20"), "a deleted VLAN drops out");
	management_vlan = 1;
	hw_reset(); out_reset();
	for (int j = 1; j <= 150; j++) make_vlan(j, 1, 0);
	send_vlanlist(1);
	int shown = count("\"id\":");
	CHECK(shown > 0 && shown < 150 && balanced(), "page 1 bounded");
	char cursor[32];
	snprintf(cursor, sizeof cursor, "\"next\":%d}", shown + 1);
	CHECK(has(cursor), "cursor points at first omitted VID");
	out_reset();
	send_vlanlist(shown + 1);
	CHECK(count("\"id\":") + shown == 150 && has("\"next\":0}") && balanced(), "complete second page");
}

static const uint8_t base_mac[6] = { 0x00, 0x11, 0x22, 0x33, 0x44, 0x00 };

static void put(uint16_t idx, uint8_t last, uint16_t vid, uint8_t port, bool st)
{
	uint8_t m[6];
	memcpy(m, base_mac, 6);
	m[5] = last;
	hw_l2_put(idx, m, vid, port, st);
}

static void t_l2(void)
{
	printf("[test] /l2.json walks the table\n");
	hw_reset(); out_reset();
	put(0x010, 0x01, 1, 4, false);
	put(0x020, 0x02, 2, CPU_PORT, true);
	put(0x8f0, 0x03, 1, 7, false);
	send_l2(0);
	CHECK(count("\"mac\":") == 4, "three entries, and the first one again: that repeat is how the page sees the wrap");
	CHECK(count("\"idx\":\"0010\"") == 2 && strstr(body(), "\"idx\":\"0010\"}]"), "the repeat closes the list");
	CHECK(has("{\"vlan\":\"001\",\"mac\":\"00:11:22:33:44:01\",\"type\":\"l\",\"port\":4,\"lag\":0,\"idx\":\"0010\"}"), "learned entry, VLAN, port and index");
	CHECK(has("\"mac\":\"00:11:22:33:44:02\",\"type\":\"s\",\"port\":9"), "static entry on the CPU port");
	CHECK(has("\"idx\":\"08f0\""), "an index above 0x800 keeps its high bit");
	CHECK(balanced(), "valid JSON");

	out_reset();
	send_l2(0x100);
	const char *b = body();
	CHECK(strstr(b, "44:03") && strstr(b, "44:03") < strstr(b, "44:01"), "starting at 0x100 lists 0x8f0 first and wraps");
	CHECK(count("\"mac\":") == 4 && count("44:03") == 2, "and still finds all three before repeating 0x8f0");
}

/* Walk the table the way the page does: ask for the index after the last
 * entry of each page until an index comes back that was seen before. */
static void t_l2_page(void)
{
	printf("[test] /l2.json pages the way the web page walks it\n");
	hw_reset(); out_reset();
	for (int i = 0; i < 40; i++)
		put(0x100 + i * 3, 0x10 + i, 1, i % 8, false);
	uint8_t seen[4096 / 8] = { 0 };
	int pages = 0, unique = 0, wrapped = 0, idx = 0, biggest = 0;
	while (!wrapped && pages < 10) {
		out_reset();
		send_l2(idx);
		pages++;
		if (slen > TCP_OUTBUF_SIZE || !balanced())
			break;
		if ((int)slen > biggest)
			biggest = slen;
		int n = 0, last = -1;
		for (const char *p = body(); (p = strstr(p, "\"idx\":\"")); p += 7) {
			int v = (int)strtol(p + 7, 0, 16);
			n++;
			if (seen[v >> 3] & (1 << (v & 7))) { wrapped = 1; break; }
			seen[v >> 3] |= 1 << (v & 7);
			unique++;
			last = v;
		}
		if (!n)
			break;
		idx = last + 1;
	}
	CHECK(wrapped, "the walk ends on a repeated index");
	CHECK(unique == 40, "and has visited every entry once");
	CHECK(pages == 2, "in two pages");
	CHECK(biggest <= TCP_OUTBUF_SIZE, "no page outgrows outbuf");
	CHECK(balanced(), "every page is valid JSON");
}

static void t_status_counters(void)
{
	printf("[test] /status.json prints 64-bit packet counters in full\n");
	hw_reset(); out_reset();
	hw_counter_set(0, STAT_COUNTER_TX_PKTS, 0x100000005ULL);
	hw_counter_set(0, STAT_COUNTER_RX_PKTS, 0x00000000000000ffULL);
	hw_counter_set(1, STAT_COUNTER_TX_PKTS, 0x00000001ffffffffULL);
	send_status();
	CHECK(has("\"txG\":\"0x100000005\""), "a counter past 2^32 keeps the zeros of its low word");
	CHECK(has("\"rxG\":\"0xff\""), "a small counter stays short");
	CHECK(has("\"txG\":\"0x1ffffffff\""), "a low word of all ones");
	out_reset();
	send_counters(1);
	CHECK(has("\"0x100000005\"") && has("\"0x0\""), "/counters.json prints them the same way");
	CHECK(slen <= TCP_OUTBUF_SIZE, "fits the buffer");
	CHECK(balanced(), "valid JSON");
}

/* /information.json carries what the guard word in httpd.c found in
 * session_timeout, next to the timeout itself: a switch with neither a serial
 * cable nor a syslog server has no other way to show it. */
static void t_information_session(void)
{
	extern uint16_t session_timeout_corruptions, session_timeout_corrupt_value,
		session_timeout_corrupt_days;
	extern uint8_t session_timeout_corrupt_hours, session_timeout_corrupt_mins,
		session_timeout_corrupt_secs;

	extern uint8_t ph_max[6];
	extern uint16_t ph_slow[6];
	ph_max[5] = 255;
	ph_slow[5] = 65535;
	out_reset();
	send_health();
	CHECK(has("[255,65535]]}") && balanced() && slen < TCP_OUTBUF_SIZE, "bounded health snapshot");
	printf("[test] /information.json reports the session timeout and its guard record\n");
	hw_reset(); out_reset();
	session_timeout_corruptions = 0;
	session_timeout_corrupt_value = 0;
	session_timeout_corrupt_days = 0;
	session_timeout_corrupt_hours = session_timeout_corrupt_mins = session_timeout_corrupt_secs = 0;
	send_basic_info();
#ifdef BRIDGE_LAYOUT
	CHECK(has("\"layout\":\"bridge\",\"sw_ver\":"), "bridge image layout");
#else
	CHECK(has("\"layout\":\"full\",\"sw_ver\":"), "full image layout");
#endif
	CHECK(has("\"session_timeout\":200,\"session_timeout_corruptions\":0,"
		  "\"session_timeout_corrupt_value\":0,\"session_timeout_corrupt_uptime\":\"0d 00:00:00\","),
	      "an untouched record reads as zeros right behind the timeout");
	CHECK(balanced(), "valid JSON");

	session_timeout_corruptions = 3;
	session_timeout_corrupt_value = 51200;
	session_timeout_corrupt_days = 34;
	session_timeout_corrupt_hours = 9;
	session_timeout_corrupt_mins = 5;
	session_timeout_corrupt_secs = 19;
	out_reset();
	send_basic_info();
	CHECK(has("\"session_timeout\":200,\"session_timeout_corruptions\":3,"
		  "\"session_timeout_corrupt_value\":51200,"
		  "\"session_timeout_corrupt_uptime\":\"34d 09:05:19\",\"mac_address\":"),
	      "the record is printed in full, in the form the syslog lines stamp");
	CHECK(count("\"session_timeout") == 4 && balanced(), "the timeout and three record fields, valid JSON");
	CHECK(slen <= TCP_OUTBUF_SIZE, "fits the buffer");
}

static void t_monitor_policy(void)
{
	hw_reset(); out_reset();
	loop_ticks = 0xfffffe00;
	hw_counter_set(0,0,0x20000000000001ULL);
	hw_counter_set(0,1,0x100000005ULL);
	hw_reg_set(RTL837X_REG_SEC_COUNTER, 123);
	send_monitor();
	CHECK(has("\"rx\":\"0x20000000000001\",\"tx\":\"0x100000005\""), "independent 64-bit octets");
	CHECK(has("\"ticks\":\"0xfffffe00\"") && has("\"uptime\":\"0x7b\""), "device clock");
	CHECK(balanced() && slen < TCP_OUTBUF_SIZE, "bounded monitor");
	out_reset();
	hw_reg_set(RTL837X_PORT_PRI, 0x1234567);
	hw_reg_set(RTL837X_PORT_ISOLATION_BASE, 0x301);
	hw_reg_set(RTL837x_REG_INGRESS, 2);
	send_policy();
	CHECK(has("\"priority\":\"0x1234567\"") && has("\"ingress\":2,\"allow\":769"), "policy preserves CPU and SFP bits");
	CHECK(balanced() && slen < TCP_OUTBUF_SIZE, "bounded policy");
	out_reset();
	extern uint32_t system_seconds;
	system_seconds = 25;
	ops.count = EVENT_CAP;
	ops.head = 0;
	ops.events[EVENT_CAP-1].at = 10;
	ops.events[EVENT_CAP-1].port = 9;
	strcpy(snmp_state.community, "private-key");
	strcpy(snmp_state.contact, "Alice");
	send_ops();
	CHECK(has("\"contact\":\"Alice\"") && !has("private-key"), "SNMP secret omitted");
	CHECK(has("\"events\":[{\"age\":\"0x0000000f\",\"port\":9"), "newest first");
	CHECK(balanced() && slen < TCP_OUTBUF_SIZE, "bounded event log");
	out_reset();
	memset(peers, 'X', sizeof peers);
	peers[0].name[0] = '"';
	send_neighbors();
	CHECK(balanced() && slen < TCP_OUTBUF_SIZE && has("\"remote\":\"XXXX"), "bounded full neighbor table");
	memset(peers,0,sizeof peers);
	out_reset();
	send_neighbors();
	CHECK(!strcmp(body(),"[]"),"expired peers omitted");
	extern bool stp_enabled;
	stp_enabled = 1;
	stp_loop_held[0] = 1;
	out_reset();
	send_stp();
	CHECK(has("\"loop\":1") && balanced() && slen < TCP_OUTBUF_SIZE, "STP loop hold exposed");
	stp_enabled = 0;
	out_reset();
	send_stp();
	CHECK(!has("\"loop\":1"), "disabled STP suppresses stale holds");
}

int main(void)
{
	printf("== httpd/page_impl.c JSON tests ==\n");
	t_vlan();
	t_vlanlist();
	extern unsigned config_mock_len, flash_reads;
	const unsigned sizes[] = {0, 255, 256, 257, 2048};
	for (unsigned i = 0; i < sizeof sizes / sizeof sizes[0]; i++) {
		config_mock_len = sizes[i];
		flash_reads = 0;
		out_reset();
		send_config();
		CHECK(flash_reads == sizes[i] / 256 + 2, "one scan per page plus body read");
	}
	t_l2();
	t_l2_page();
	t_status_counters();
	t_monitor_policy();
	t_information_session();
	printf("\n%d checks, %d failed\n", tests_run, tests_failed);
	return tests_failed ? 1 : 0;
}

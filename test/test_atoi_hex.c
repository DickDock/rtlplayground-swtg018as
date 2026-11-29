/*
 * test_atoi_hex.c — host unit test for atoi_hex() in cmd_parser.c.
 *
 * The command parser as a whole does not compile on the host, so the
 * Makefile cuts this one function out of cmd_parser.c, unmodified, into
 * build/atoi_hex.inc and this file includes the cut-out. What runs here is
 * the firmware source.
 *
 * atoi_hex() stores every pair of hex digits in hexvalue[h_idx >> 1], and
 * hexvalue[] holds four bytes. Nothing bounded h_idx, so the ninth digit of a
 * hex argument (regget, regset, sdsget, sdsset, phyget, physet, bw) was
 * written into whatever xdata follows the array. On SWTG018AS_A_V_2_0 that is
 * session_timeout. One switch showed session_timeout at 51200 (on the
 * instance flashed that day, minutes after a boot) and at 55762 (on an
 * instance that had run 34 days). A twelve-digit argument reproduces those
 * two values - 01234567d2d9 gives 55762, 0123456700c8 gives 51200 - which is
 * why the over-long cases below start from the first; nothing shows that such
 * a command was ever run on the switch. Here the ASan redzone behind
 * hexvalue[] stands in for that neighbour: with the old loop the over-long
 * cases abort with a global-buffer-overflow.
 *
 * A character below '0' was taken for a digit as well ("1.2", "-1"), because
 * c - '0' is signed.
 */
#include "sdcc_shim.h"
#include <stdint.h>
#include <stdio.h>
#include <string.h>
#include "rtl837x_common.h"     /* NUL, CMD_BUF_SIZE */

static int checks, failures;

#define CHECK(cond, what) do { \
	checks++; \
	if (cond) printf("PASS  %s\n", what); \
	else { printf("FAIL  %s\n", what); failures++; } \
} while (0)

/* The two xdata objects the function works on, as cmd_parser.c defines them. */
uint8_t hexvalue[4] = { 0 };
uint8_t cmd_buffer[CMD_BUF_SIZE];

uint8_t atoi_hex(uint8_t idx);

#include "build/atoi_hex.inc"

/* Put a token in the command buffer the way cmd_tokenize() leaves it: at
 * the given word offset, ended by NUL. */
static void put(const char *word, uint8_t idx)
{
    memset(cmd_buffer, NUL, CMD_BUF_SIZE);
    memcpy(&cmd_buffer[idx], word, strlen(word));
}

/* hexvalue[] holds the value big-endian: hexvalue[0] is the most
 * significant byte. */
static int value_is(uint8_t n, unsigned v)
{
    unsigned i;

    for (i = 0; i < n; i++)
        if (hexvalue[i] != (uint8_t)(v >> (8 * (n - 1 - i))))
            return 0;
    return 1;
}

/* One conversion: returns the byte count, checks it and the bytes. */
static void converts(const char *token, uint8_t n, unsigned v, const char *what)
{
    uint8_t got;

    put(token, 0);
    memset(hexvalue, 0xA5, sizeof(hexvalue));
    got = atoi_hex(0);
    CHECK(got == n && value_is(n, v), what);
    if (got != n || !value_is(n, v))
        printf("       atoi_hex(\"%s\") returned %u, hexvalue %02x %02x %02x %02x; "
               "expected %u, value 0x%x\n", token, got,
               hexvalue[0], hexvalue[1], hexvalue[2], hexvalue[3], n, v);
}

/* A token atoi_hex() must refuse: it returns 0, and every caller treats 0 as
 * an error. Reaching the CHECK means ASan saw no write behind hexvalue[]. */
static void refuses(const char *token, const char *what)
{
    uint8_t got;

    put(token, 0);
    memset(hexvalue, 0, sizeof(hexvalue));
    got = atoi_hex(0);
    CHECK(got == 0, what);
    if (got != 0)
        printf("       atoi_hex(\"%s\") returned %u\n", token, got);
}

static void test_well_formed(void)
{
    printf("[test] well-formed values parse as before\n");
    converts("12345678", 4, 0x12345678u, "eight digits fill the four bytes");
    converts("1234567", 4, 0x01234567u, "seven digits shift right by a nibble");
    converts("ABCdef01", 4, 0xabcdef01u, "upper and lower case are both hex");
    converts("1234", 2, 0x1234, "four digits are two bytes");
    converts("abc", 2, 0x0abc, "three digits are two bytes");
    converts("c", 1, 0x0c, "one digit is one byte");
    converts("0", 1, 0x00, "a lone zero is one byte, not an error");
    converts("", 0, 0, "an empty token is an error");

    /* A word ends at the space as well as at the NUL. */
    put("1234 5678", 0);
    memset(hexvalue, 0, sizeof(hexvalue));
    CHECK(atoi_hex(0) == 2 && value_is(2, 0x1234), "a space ends the token");
    CHECK(atoi_hex(5) == 2 && value_is(2, 0x5678), "the next word converts from its own offset");

    /* The bound is on the digits of one token: a ninth digit in the next
     * word is a value of its own. */
    put("12345678 9", 0);
    memset(hexvalue, 0, sizeof(hexvalue));
    CHECK(atoi_hex(0) == 4 && value_is(4, 0x12345678), "eight digits followed by a space are a whole value");
    CHECK(atoi_hex(9) == 1 && value_is(1, 0x09), "the ninth digit, in the next word, is a value of its own");
}

static void test_bounded(void)
{
    char long_token[CMD_BUF_SIZE];
    unsigned i;

    printf("[test] a token longer than eight digits is refused and writes nothing behind hexvalue[]\n");
    refuses("123456789", "nine digits: one too many");
    refuses("01234567d2d9", "twelve digits, the value that read as 55762 on a live switch");
    refuses("01234567d2d9ffff", "sixteen digits");
    refuses("1234567890abcdef0123456789abcdef", "thirty-two digits");

    for (i = 0; i < CMD_BUF_SIZE - 1; i++)
        long_token[i] = (char)('0' + (i % 10));
    long_token[CMD_BUF_SIZE - 1] = NUL;
    refuses(long_token, "a token that fills the command buffer");
}

static void test_non_hex(void)
{
    printf("[test] characters that are not hex digits end the token with an error\n");
    refuses("1.2", "a dot is not a digit");
    refuses("-1", "a minus is not a digit");
    refuses("12g4", "'g' is not a hex digit");
    refuses("0x12", "'x' is not a hex digit");
}

int main(void)
{
    printf("== atoi_hex host tests ==\n");
    test_well_formed();
    test_bounded();
    test_non_hex();
    printf("\n%d checks, %d failed\n", checks, failures);
    return failures ? 1 : 0;
}

#include <time.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/timeb.h>
static void show(time_t t) { struct tm *g = localtime(&t); char b[100]; strftime(b, 100, "%Y-%m-%d %H:%M:%S %a %j %U %W %Z", g); printf("%ld %s dst %d\n", (long)t, b, g->tm_isdst); struct tm k = *g; printf("  back %ld", (long)mktime(&k)); k = *g; k.tm_isdst = -1; printf(" auto %ld", (long)mktime(&k)); k = *g; k.tm_isdst = !g->tm_isdst; printf(" flip %ld\n", (long)mktime(&k)); }
int main(void) { const char *z[] = {"TZ=UTC0", "TZ=EST5EDT", "TZ=PST8PDT", "TZ=CET-1", "TZ=IST-5:30", "TZ=NST3:30NDT", 0}; time_t t[] = {0, 86400 * 180, 1078056000, 1183000000, 1767225600, 1772964000, 1772971200, 1793512800, 1793520000, 1793523600, 2147483000};
  for (int i = 0; z[i]; i++) { _putenv(z[i]); _tzset(); printf("%s: %ld %d '%s' '%s'\n", z[i], _timezone, _daylight, _tzname[0], _tzname[1]); for (int k = 0; k < 11; k++) show(t[k]); struct _timeb f; _ftime(&f); printf("ftime %d\n", f.timezone); }
  struct tm m = {0}; m.tm_year = 126; m.tm_mon = 14; m.tm_mday = 40; m.tm_hour = 30; printf("%ld ", (long)mktime(&m)); printf("%d %d %d %d %d\n", m.tm_year, m.tm_mon, m.tm_mday, m.tm_wday, m.tm_yday); m.tm_year = 60; printf("%ld\n", (long)mktime(&m)); return 0; }

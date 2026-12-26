#include <stdio.h>
#include <time.h>

int main(void)
{
    const char *shade = " .:-=+*#%@";
    clock_t start = clock();
    for (int y = -12; y <= 12; y++) {
        for (int x = -49; x <= 26; x++) {
            double cr = x / 25.0, ci = y / 10.0, a = 0, b = 0;
            int n = 0;
            while (n < 100000 && a * a + b * b < 4) {
                double k = a * a - b * b + cr;
                b = 2 * a * b + ci;
                a = k;
                n++;
            }
            putchar(n >= 100000 ? '@' : shade[n % 9]);
        }
        putchar('\n');
    }
    printf("%d ms\n", (int)((clock() - start) * 1000 / CLOCKS_PER_SEC));
    return 0;
}

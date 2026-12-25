// Plays half a second of a 440 Hz tone through waveOut and reports how long it took.
#include <windows.h>
#include <mmsystem.h>
#include <stdio.h>
#include <math.h>
int main(void) { WAVEFORMATEX f = {WAVE_FORMAT_PCM, 1, 22050, 44100, 2, 16, 0}; HWAVEOUT h; static short b[11025]; for (int i = 0; i < 11025; i++) b[i] = (short)(9000 * sin(i * 440 * 6.283185307 / 22050)); printf("open %d\n", waveOutOpen(&h, WAVE_MAPPER, &f, 0, 0, 0)); WAVEHDR w = {(char *)b, sizeof b}; waveOutPrepareHeader(h, &w, sizeof w); DWORD t = GetTickCount(); waveOutWrite(h, &w, sizeof w); while (!(w.dwFlags & WHDR_DONE) && GetTickCount() - t < 5000) Sleep(5); t = GetTickCount() - t; printf("done %d %lu\n", t > 400 && t < 900, t); waveOutUnprepareHeader(h, &w, sizeof w); waveOutClose(h); return 0; }

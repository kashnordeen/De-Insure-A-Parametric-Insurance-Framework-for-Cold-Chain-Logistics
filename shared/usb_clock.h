#pragma once
#include <Arduino.h>
#include <time.h>
#include <sys/time.h>
#include <stdlib.h>
#include <string.h>

// Physical USB is an explicit trusted operator boundary. This can bootstrap an
// unset clock once after boot; it can never move an already valid clock backward.
// Signatures, identity, nonce checks and backend timestamp bounds are unchanged.
inline void serviceUsbClock() {
    static char line[40];
    static size_t used = 0;
    static bool discard = false;
    static const char prefix[] = "DEINSURE_TIME ";
    static const size_t prefix_length = sizeof(prefix) - 1;
    for (unsigned budget = 0; budget < 64 && Serial.available(); ++budget) {
        int value = Serial.read();
        if (value < 0) break;
        char ch = static_cast<char>(value);
        if (ch == '\r') continue;
        if (ch != '\n') {
            if (!discard && used < sizeof(line) - 1) line[used++] = ch;
            else discard = true;
            continue;
        }
        line[used] = '\0';
        if (!discard && time(nullptr) < 1000000000 && used == prefix_length + 10 && strncmp(line, prefix, prefix_length) == 0) {
            bool digits = true;
            for (size_t i = prefix_length; i < used; ++i) if (line[i] < '0' || line[i] > '9') digits = false;
            if (digits) {
                unsigned long long epoch = strtoull(line + prefix_length, nullptr, 10);
                if (epoch >= 1700000000ULL && epoch <= 4102444800ULL) {
                    timeval clock = {static_cast<time_t>(epoch), 0};
                    if (settimeofday(&clock, nullptr) == 0) Serial.println("USB clock synchronized");
                }
            }
        }
        used = 0;
        discard = false;
    }
}

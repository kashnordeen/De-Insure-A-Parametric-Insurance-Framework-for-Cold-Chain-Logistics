#pragma once
#include <Arduino.h>
#include <Wire.h>

static const char DEINSURE_FIRMWARE_REVISION[] = "R2.1";

inline uint8_t findOledAddress(TwoWire &bus) {
    for (uint8_t address : {uint8_t(0x3C), uint8_t(0x3D)}) {
        bus.beginTransmission(address);
        if (bus.endTransmission() == 0) return address;
    }
    return 0;
}

template <typename Display>
bool initializeOledDisplay(Display &display, TwoWire &bus, uint8_t &address) {
    address = findOledAddress(bus);
    if (!address || !display.begin(address, true)) return false;
    // Remove a retained controller frame before the current firmware redraws it.
    display.clearDisplay();
    display.display();
    Serial.printf("[OLED] Display initialized successfully: SH1106 at 0x%02X; firmware %s\n",
                  address, DEINSURE_FIRMWARE_REVISION);
    return true;
}

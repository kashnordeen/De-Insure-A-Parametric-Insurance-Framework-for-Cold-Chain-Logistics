#pragma once
#include <Arduino.h>
#include <WiFi.h>

inline void serviceWiFiConnection(const char *network_name, const char *passphrase) {
    static bool started = false;
    static unsigned long last_attempt = 0;
    static wl_status_t previous_status = WL_NO_SHIELD;
    if (!started) {
        WiFi.mode(WIFI_STA);
        WiFi.setAutoReconnect(true);
        WiFi.begin(network_name, passphrase);
        started = true;
        last_attempt = millis();
        Serial.println("[WiFi] Connecting to configured 2.4 GHz network.");
        return;
    }
    wl_status_t status = WiFi.status();
    if (status != previous_status) {
        previous_status = status;
        if (status == WL_CONNECTED) {
            Serial.printf("[WiFi] Connected; configured network matches: %s; signal %d dBm. Cloud authentication is checked separately.\n",
                          WiFi.SSID() == network_name ? "yes" : "no", static_cast<int>(WiFi.RSSI()));
        } else if (status == WL_NO_SSID_AVAIL) {
            Serial.println("[WiFi] Configured network not found; check its name and 2.4 GHz availability.");
        } else if (status == WL_CONNECT_FAILED) {
            Serial.println("[WiFi] Connection failed; check the password and access-point security settings.");
        } else {
            Serial.printf("[WiFi] Waiting for connection; status %u.\n", static_cast<unsigned>(status));
        }
    }
    // Do not overwrite configuration while begin() is still associating.
    if (status != WL_CONNECTED && status != WL_IDLE_STATUS && millis() - last_attempt >= 30000) {
        last_attempt = millis();
        WiFi.reconnect();
        Serial.println("[WiFi] Retrying the saved connection.");
    }
}

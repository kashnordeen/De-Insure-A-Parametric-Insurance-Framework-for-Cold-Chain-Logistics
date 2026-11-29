/*
 * Project: De-Insure (Autonomous Cold Chain Parametric Insurance)
 * Description: ESP32 Firmware with 1.3" I2C OLED (SH1106)
 * 3-Screen Carousel (6-Second Interval):
 *   Screen 1: Booting Animation (Cold Chain Shield + Snowflake + Progress Bar)
 *   Screen 2: Telemetry Screen (Temp, Humidity, Cloud Tick Mark, Battery Gauge with TP4056 Charging Animation)
 *   Screen 3: GPS Latitude & Longitude (Live Fix Only, Explicit Disconnected State)
 */

#include <Arduino.h>
#include <WiFi.h>
#include "secrets.h"
#include <time.h>
#include <Wire.h>
#include <Adafruit_GFX.h>
#include <Adafruit_SH110X.h>
#include <WiFiClientSecure.h>
#include <PubSubClient.h>
#include <DHT.h>
#include <TinyGPS++.h>
#include <esp_task_wdt.h>
#include "../../shared/usb_clock.h"
#include "../../shared/oled_status.h"
#include "../../shared/wifi_status.h"

#include "mbedtls/md.h"
#include "mbedtls/ecdsa.h"
#include "mbedtls/entropy.h"
#include "mbedtls/ctr_drbg.h"
#include "mbedtls/pk.h"

// --- 1.3" OLED Display Configuration (SH1106 I2C) ---
#define SCREEN_WIDTH 128
#define SCREEN_HEIGHT 64
#define OLED_RESET -1
#define OLED_SDA_PIN 21
#define OLED_SCL_PIN 22

Adafruit_SH1106G display = Adafruit_SH1106G(SCREEN_WIDTH, SCREEN_HEIGHT, &Wire, OLED_RESET, 100000, 100000);
bool oled_connected = false;
uint8_t oled_address = 0;
unsigned long last_oled_probe = 0;

// Screen rotation state (1 = Telemetry, 2 = GPS)
uint8_t current_screen = 1;
unsigned long last_screen_switch = 0;
const unsigned long SCREEN_SWITCH_INTERVAL = 6000; // 6 seconds per screen

// --- Hardware Sensor Pins ---
#define DHTPIN 4
#define DHTTYPE DHT22
DHT dht(DHTPIN, DHTTYPE);

#define BATTERY_ADC_PIN 34

// Hardware GPS on UART2 (RX2 = GPIO 16, TX2 = GPIO 17)
HardwareSerial gpsSerial(2);
TinyGPSPlus gps;
float physical_lat = 0.0f;
float physical_lng = 0.0f;
int physical_sats = 0;
bool has_gps_lock = false;
bool gps_hw_talking = false;
unsigned long last_gps_char_time = 0;

// Telemetry & Battery State
float current_temp = 25.0f;
float current_hum = 86.7f;
bool dht_sensor_ok = false;
int current_battery_pct = -1; // Negative means the ADC has no usable reading.
float current_battery_voltage = NAN;
float filtered_battery_voltage = NAN;
bool is_charging = false;
bool is_fully_charged = false;
uint32_t telemetry_seq = 0;

// Charging Animation State
uint8_t charge_anim_frame = 0;
unsigned long last_charge_anim_tick = 0;

// Timing Management
unsigned long last_display_update = 0;
unsigned long last_dht_read = 0;
unsigned long last_mqtt_publish = 0;
unsigned long last_wifi_check = 0;

// --- Network & AWS Configuration ---




const int aws_port = 8883;
const char* mqtt_topic = "deinsure/telemetry";
const char* mqtt_client_id = "ESP32_DeInsure_001";

// AWS Certificates








WiFiClientSecure secureClient;
PubSubClient mqttClient(secureClient);

mbedtls_pk_context pk_ctx;
mbedtls_entropy_context entropy;
mbedtls_ctr_drbg_context ctr_drbg;
bool crypto_ready = false;

// --- Li-ion Accurate Percentage Mapping ---
int calculateLiIonPercent(float v) {
    if (v >= 4.15f) return 100;
    if (v <= 3.30f) return 0;

    // Piecewise interpolation based on real Li-ion discharge curve
    if (v >= 4.05f) return 90 + (int)((v - 4.05f) / (4.15f - 4.05f) * 10.0f);
    if (v >= 3.92f) return 75 + (int)((v - 3.92f) / (4.05f - 3.92f) * 15.0f);
    if (v >= 3.80f) return 55 + (int)((v - 3.80f) / (3.92f - 3.80f) * 20.0f);
    if (v >= 3.70f) return 35 + (int)((v - 3.70f) / (3.80f - 3.70f) * 20.0f);
    if (v >= 3.55f) return 15 + (int)((v - 3.55f) / (3.70f - 3.55f) * 20.0f);
    return (int)((v - 3.30f) / (3.55f - 3.30f) * 15.0f);
}

// --- 16-Sample Averaged ADC with Hysteresis Charging Detection ---
int getRealBatteryPercent() {
    uint32_t adc_sum = 0;
    for (int i = 0; i < 16; i++) {
        adc_sum += analogRead(BATTERY_ADC_PIN);
        delayMicroseconds(50);
    }
    float raw_avg = adc_sum / 16.0f;
    static bool first_read = true;
    // Voltage divider 1:2 calculation; calibrate this estimate on the real board.
    float measured_v = (raw_avg / 4095.0f) * 3.3f * 2.0f;
    if (raw_avg > 300.0f && raw_avg < 4090.0f && measured_v >= 2.5f && measured_v <= 4.5f) {

        // Exponential Moving Average (EMA) filter to remove noise spikes
        if (first_read) {
            filtered_battery_voltage = measured_v;
            first_read = false;
        } else {
            filtered_battery_voltage = (filtered_battery_voltage * 0.85f) + (measured_v * 0.15f);
        }
        current_battery_voltage = filtered_battery_voltage;

        // --- Smart Charging Hysteresis Detection ---
        // Li-ion full charge voltage terminates at ~4.18V - 4.22V
        if (filtered_battery_voltage >= 4.18f) {
            is_charging = true;
            is_fully_charged = true;
            return 100;
        }
        // Charging threshold with hysteresis:
        // Enters charging at >= 4.02V, exits only below 3.96V to prevent any rapid flipping/glitches
        else if (is_charging ? (filtered_battery_voltage >= 3.96f) : (filtered_battery_voltage >= 4.02f)) {
            is_charging = true;
            is_fully_charged = false;
            return calculateLiIonPercent(filtered_battery_voltage);
        }
        // Normal discharge on battery
        else {
            is_charging = false;
            is_fully_charged = false;
            return calculateLiIonPercent(filtered_battery_voltage);
        }
    }

    is_charging = false;
    is_fully_charged = false;
    first_read = true;
    current_battery_voltage = NAN;
    filtered_battery_voltage = NAN;
    return -1;
}

// --- GPS Ingestion with Loop Guard (Prevents freeze on power surge) ---
void updatePhysicalGPS() {
    int bytes_read = 0;
    while (gpsSerial.available() > 0 && bytes_read < 64) {
        char c = gpsSerial.read();
        gps.encode(c);
        last_gps_char_time = millis();
        bytes_read++;
    }

    gps_hw_talking = (millis() - last_gps_char_time < 2500 && last_gps_char_time > 0);

    if (gps.satellites.isValid()) {
        physical_sats = gps.satellites.value();
    } else {
        physical_sats = 0;
    }

    if (gps.location.isValid() && gps.location.age() < 5000) {
        physical_lat = (float)gps.location.lat();
        physical_lng = (float)gps.location.lng();
        has_gps_lock = true;
    } else {
        physical_lat = 0.0f;
        physical_lng = 0.0f;
        has_gps_lock = false;
    }
}

// ==========================================
// --- CUSTOM PIXEL GRAPHICS & ICON SUITE ---
// ==========================================

// 1. Cold Chain Shield with Snowflake (Screen 1 Boot)
void drawShieldLogo(int cx, int topY) {
    display.drawRoundRect(cx - 12, topY, 24, 15, 3, SH110X_WHITE);
    display.drawLine(cx - 12, topY + 9, cx, topY + 21, SH110X_WHITE);
    display.drawLine(cx + 11, topY + 9, cx, topY + 21, SH110X_WHITE);

    int scx = cx;
    int scy = topY + 8;
    display.drawFastVLine(scx, scy - 5, 11, SH110X_WHITE);
    display.drawFastHLine(scx - 5, scy, 11, SH110X_WHITE);
    display.drawLine(scx - 4, scy - 4, scx + 4, scy + 4, SH110X_WHITE);
    display.drawLine(scx - 4, scy + 4, scx + 4, scy - 4, SH110X_WHITE);

    display.drawPixel(scx - 2, scy - 4, SH110X_WHITE);
    display.drawPixel(scx + 2, scy - 4, SH110X_WHITE);
    display.drawPixel(scx - 2, scy + 4, SH110X_WHITE);
    display.drawPixel(scx + 2, scy + 4, SH110X_WHITE);
}

// 2. Large Thermometer Icon (Screen 2)
void drawThermometerIcon(int x, int y) {
    display.drawRoundRect(x + 2, y, 4, 10, 2, SH110X_WHITE);
    display.fillCircle(x + 4, y + 12, 3, SH110X_WHITE);
    display.drawCircle(x + 4, y + 12, 4, SH110X_WHITE);
    display.fillRect(x + 3, y + 4, 2, 7, SH110X_WHITE);
}

// 3. Large Water Droplet Icon (Screen 2)
void drawDropletIcon(int x, int y) {
    display.drawCircle(x + 4, y + 9, 4, SH110X_WHITE);
    display.fillCircle(x + 4, y + 9, 3, SH110X_WHITE);
    display.drawLine(x, y + 8, x + 4, y, SH110X_WHITE);
    display.drawLine(x + 8, y + 8, x + 4, y, SH110X_WHITE);
    display.drawPixel(x + 4, y + 1, SH110X_WHITE);
}

// 4. Cloud Icon (Screen 2)
void drawCloudIcon(int x, int y) {
    display.drawCircle(x + 5, y + 7, 4, SH110X_WHITE);
    display.drawCircle(x + 11, y + 4, 4, SH110X_WHITE);
    display.drawCircle(x + 17, y + 7, 4, SH110X_WHITE);
    display.drawFastHLine(x + 3, y + 11, 16, SH110X_WHITE);
    display.fillRect(x + 4, y + 6, 14, 5, SH110X_BLACK);
}

// 5. Lightning Bolt Icon for Charging (5x7)
void drawLightningIcon(int x, int y) {
    display.drawLine(x + 2, y, x, y + 4, SH110X_WHITE);
    display.drawLine(x, y + 4, x + 3, y + 4, SH110X_WHITE);
    display.drawLine(x + 3, y + 4, x + 1, y + 7, SH110X_WHITE);
    display.drawLine(x + 1, y + 7, x + 4, y + 3, SH110X_WHITE);
    display.drawLine(x + 4, y + 3, x + 2, y + 3, SH110X_WHITE);
    display.drawLine(x + 2, y + 3, x + 3, y, SH110X_WHITE);
}

// 6. GPS Icons (Screen 3)
void drawPinIcon(int x, int y) {
    display.fillCircle(x + 4, y + 4, 4, SH110X_WHITE);
    display.fillCircle(x + 4, y + 4, 1, SH110X_BLACK);
    display.drawLine(x + 1, y + 5, x + 4, y + 10, SH110X_WHITE);
    display.drawLine(x + 7, y + 5, x + 4, y + 10, SH110X_WHITE);
}

void drawSatelliteIcon(int x, int y) {
    display.fillRect(x + 3, y + 3, 4, 4, SH110X_WHITE);
    display.drawRect(x, y, 3, 3, SH110X_WHITE);
    display.drawRect(x + 7, y + 7, 3, 3, SH110X_WHITE);
    display.drawLine(x + 2, y + 2, x + 4, y + 4, SH110X_WHITE);
    display.drawLine(x + 6, y + 6, x + 8, y + 8, SH110X_WHITE);
}

// 7. Large 5-Segment Battery Gauge with Live Charging Animation
void drawBatteryWidget(int x, int y, int pct, bool charging, bool fully_charged) {
    display.drawRoundRect(x, y, 54, 13, 2, SH110X_WHITE);
    display.fillRect(x + 54, y + 3, 3, 7, SH110X_WHITE);

    if (fully_charged) {
        // All 5 solid bars when fully charged
        for (int i = 0; i < 5; i++) {
            display.fillRect(x + 3 + (i * 10), y + 2, 8, 9, SH110X_WHITE);
        }
    } else if (charging) {
        // Sequential rolling animation while charging
        if (millis() - last_charge_anim_tick > 250) {
            last_charge_anim_tick = millis();
            charge_anim_frame = (charge_anim_frame + 1) % 6; // 0 to 5 bars
        }
        for (int i = 0; i < charge_anim_frame; i++) {
            display.fillRect(x + 3 + (i * 10), y + 2, 8, 9, SH110X_WHITE);
        }
    } else {
        // Static solid bars matching battery percent
        int blocks = map(constrain(pct, 0, 100), 0, 100, 0, 5);
        for (int i = 0; i < blocks; i++) {
            display.fillRect(x + 3 + (i * 10), y + 2, 8, 9, SH110X_WHITE);
        }
    }
}

// Dedicated Full-Screen Charging Monitor (Active when only charger is plugged in with switch off)
void renderChargingScreen() {
    display.clearDisplay();
    display.setTextColor(SH110X_WHITE);

    // --- Header ---
    if (is_fully_charged) {
        drawLightningIcon(18, 4);
        display.setTextSize(1);
        display.setCursor(30, 4);
        display.print("HIGH VOLTAGE");
        // Checkmark
        display.drawLine(108, 7, 111, 11, SH110X_WHITE);
        display.drawLine(111, 11, 116, 4, SH110X_WHITE);
    } else {
        drawLightningIcon(26, 4);
        display.setTextSize(1);
        display.setCursor(38, 4);
        display.print("CHARGE EST.");
    }

    display.drawFastHLine(14, 16, 100, SH110X_WHITE);

    // --- Large Center Battery Graphic (72x24 px) ---
    display.drawRoundRect(24, 21, 72, 24, 3, SH110X_WHITE);
    display.drawRoundRect(25, 22, 70, 22, 2, SH110X_WHITE);
    display.fillRect(96, 28, 4, 10, SH110X_WHITE); // Terminal

    if (is_fully_charged) {
        // All 5 large blocks solid
        for (int i = 0; i < 5; i++) {
            display.fillRect(29 + (i * 13), 25, 11, 16, SH110X_WHITE);
        }
    } else {
        // Rolling fill animation
        if (millis() - last_charge_anim_tick > 250) {
            last_charge_anim_tick = millis();
            charge_anim_frame = (charge_anim_frame + 1) % 6;
        }
        for (int i = 0; i < charge_anim_frame; i++) {
            display.fillRect(29 + (i * 13), 25, 11, 16, SH110X_WHITE);
        }
    }

    // --- Bottom Stats (Percentage & Voltage) ---
    display.setTextSize(1);
    if (is_fully_charged) {
        display.setCursor(24, 52);
        display.print("100% ESTIMATE");
    } else {
        display.setCursor(30, 52);
        display.printf("%d%%   (%.2fV)", current_battery_pct, current_battery_voltage);
    }

    display.display();
}

// ==========================================
// --- SCREEN RENDERERS ---
// ==========================================

// Screen 1: Booting Animation
void renderScreen1_Boot(int progress) {
    display.clearDisplay();
    display.setTextColor(SH110X_WHITE);

    drawShieldLogo(64, 2);

    display.setTextSize(2);
    display.setCursor(10, 26);
    display.print("DE-INSURE");

    display.drawRoundRect(16, 44, 96, 7, 2, SH110X_WHITE);
    int barWidth = map(constrain(progress, 0, 100), 0, 100, 0, 92);
    if (barWidth > 0) {
        display.fillRect(18, 46, barWidth, 3, SH110X_WHITE);
    }

    display.setTextSize(1);
    display.setCursor(34, 54);
    display.print("R2.2 / 29 NOV");

    display.display();
}

// Screen 2: Exact Layout with Charging Status & Animation
void renderScreen2_Telemetry() {
    display.clearDisplay();
    display.setTextColor(SH110X_WHITE);

    // --- Row 1: Temperature (Size 2) ---
    drawThermometerIcon(3, 2);
    display.setTextSize(1);
    display.setCursor(18, 0);
    display.print("TEMP");

    display.setTextSize(2);
    display.setCursor(18, 9);
    if (dht_sensor_ok) display.printf("%.1f", current_temp);
    else display.print("--");
    display.setTextSize(1);
    display.setCursor(68, 12);
    display.printf("%cC", (char)247);

    // --- Row 2: Humidity (Size 2) ---
    drawDropletIcon(3, 25);
    display.setTextSize(1);
    display.setCursor(18, 23);
    display.print("HUM");

    display.setTextSize(2);
    display.setCursor(18, 32);
    if (dht_sensor_ok) display.printf("%.1f", current_hum);
    else display.print("--");
    display.setTextSize(1);
    display.setCursor(68, 35);
    display.print("%");

    // --- Top Right: CLOUD with Tick Mark ---
    drawCloudIcon(94, 2);
    display.setTextSize(1);
    display.setCursor(92, 16);
    display.print(DEINSURE_FIRMWARE_REVISION);

    if (mqttClient.connected()) {
        // Crisp Bold Checkmark (✓) under CLOUD
        display.drawLine(96, 31, 100, 35, SH110X_WHITE);
        display.drawLine(96, 32, 100, 36, SH110X_WHITE);
        display.drawLine(100, 35, 108, 27, SH110X_WHITE);
        display.drawLine(100, 36, 108, 28, SH110X_WHITE);
    } else if (WiFi.status() == WL_CONNECTED) {
        display.setCursor(88, 28);
        display.print("WIFI");
    } else {
        // 'X' mark when offline
        display.drawLine(98, 28, 106, 36, SH110X_WHITE);
        display.drawLine(106, 28, 98, 36, SH110X_WHITE);
    }

    // --- Horizontal Divider ---
    display.drawFastHLine(0, 46, 128, SH110X_WHITE);

    // --- Bottom Row: Battery & Charging Status ---
    display.setTextSize(1);
    if (current_battery_pct < 0) {
        display.setCursor(2, 49);
        display.print("BATTERY");
        display.setCursor(2, 56);
        display.print("NO READING");
    } else if (is_fully_charged) {
        drawLightningIcon(2, 49);
        display.setCursor(9, 49);
        display.print("HIGH V");
        display.setCursor(9, 56);
        display.print("100% EST.");
    } else if (is_charging) {
        drawLightningIcon(2, 49);
        display.setCursor(9, 49);
        display.print("CHG EST.");
        display.setCursor(9, 56);
        display.printf("%d%%", current_battery_pct);
    } else {
        display.setCursor(2, 49);
        display.print("BATTERY");
        display.setCursor(2, 56);
        display.printf("%d%%", current_battery_pct);
    }

    // Battery Widget with Charging Animation
    drawBatteryWidget(68, 49, max(current_battery_pct, 0), is_charging, is_fully_charged);

    display.display();
}

// Screen 3: GPS Screen
void renderScreen3_GPS() {
    display.clearDisplay();
    display.setTextColor(SH110X_WHITE);

    // --- Top Header ---
    drawPinIcon(2, 1);
    display.setTextSize(1);
    display.setCursor(16, 2);

    if (has_gps_lock) {
        display.print("GPS FIX");
    } else if (gps_hw_talking) {
        display.print("GPS SEARCHING");
    } else {
        display.print("GPS OFFLINE");
    }

    drawSatelliteIcon(94, 1);
    display.setCursor(110, 2);
    display.printf("%02d", physical_sats);

    // Divider Line
    display.drawFastHLine(0, 13, 128, SH110X_WHITE);

    if (has_gps_lock) {
        // --- REAL LIVE GPS COORDINATES ---
        display.setTextSize(1);
        display.setCursor(2, 16);
        display.print("LAT");
        display.setTextSize(2);
        display.setCursor(14, 25);
        display.printf("%.3f", physical_lat);
        display.setTextSize(1);
        display.setCursor(92, 25);
        display.print((char)247);

        display.setTextSize(1);
        display.setCursor(2, 41);
        display.print("LON");
        display.setTextSize(2);
        display.setCursor(14, 49);
        display.printf("%.3f", physical_lng);
        display.setTextSize(1);
        display.setCursor(92, 49);
        display.print((char)247);
    } else if (!gps_hw_talking) {
        // --- HARDWARE NOT CONNECTED ---
        display.drawRoundRect(4, 18, 120, 42, 3, SH110X_WHITE);

        display.setTextSize(1);
        display.setCursor(10, 24);
        display.print("GPS NOT CONNECTED");

        display.setCursor(14, 37);
        display.print("Check RX2/TX2 Pins");

        display.setCursor(20, 48);
        display.print("(GPIO 16 & 17)");
    } else {
        // --- HARDWARE CONNECTED, SEARCHING FOR SATELLITE FIX ---
        display.drawRoundRect(4, 18, 120, 42, 3, SH110X_WHITE);

        display.setTextSize(1);
        display.setCursor(14, 24);
        display.print("NO SATELLITE FIX");

        display.setCursor(10, 37);
        static uint8_t search_dots = 0;
        search_dots = (search_dots + 1) % 4;
        display.print("Acquiring Signal");
        for (int d = 0; d < search_dots; d++) display.print(".");

        display.setCursor(14, 48);
        if (physical_sats > 0) {
            display.printf("Sats in View: %d", physical_sats);
        } else {
            display.print("Move Near Window");
        }
    }

    display.display();
}

// ==========================================
// --- SETUP & HARDWARE INITIALIZATION ---
// ==========================================
void setupOLED() {
    Wire.begin(OLED_SDA_PIN, OLED_SCL_PIN);
    Wire.setClock(100000);
    Wire.setTimeOut(50);
    delay(150); // Allow a separately powered display to finish its own startup.
    for (unsigned attempt = 0; attempt < 3 && !oled_connected; ++attempt) {
        oled_connected = initializeOledDisplay(display, Wire, oled_address);
        if (!oled_connected) delay(250);
    }
    last_oled_probe = millis();
    if (!oled_connected) Serial.println("[OLED] Display not detected on SDA21/SCL22 at 0x3C/0x3D; retrying every 5 seconds.");
}

void serviceOledConnection() {
    if (millis() - last_oled_probe < 5000) return;
    last_oled_probe = millis();
    if (oled_connected) {
        Wire.beginTransmission(oled_address);
        if (Wire.endTransmission() != 0) {
            oled_connected = false;
            oled_address = 0;
            Serial.println("[OLED] Connection lost; telemetry continues while display recovery retries.");
        }
    } else {
        oled_connected = initializeOledDisplay(display, Wire, oled_address);
    }
}

void setupCrypto() {
    mbedtls_pk_init(&pk_ctx);
    mbedtls_entropy_init(&entropy);
    mbedtls_ctr_drbg_init(&ctr_drbg);
    const char *pers = "deinsure_ecdsa";
    int result = mbedtls_ctr_drbg_seed(&ctr_drbg, mbedtls_entropy_func, &entropy,
                                      (const unsigned char *)pers, strlen(pers));
    if (result == 0) {
        result = mbedtls_pk_parse_key(&pk_ctx, (const unsigned char *)ecdsa_private_key,
                                     strlen(ecdsa_private_key) + 1, NULL, 0,
                                     mbedtls_ctr_drbg_random, &ctr_drbg);
    }
    crypto_ready = result == 0 && mbedtls_pk_can_do(&pk_ctx, MBEDTLS_PK_ECDSA);
    if (!crypto_ready) Serial.println("Device signing key unavailable; telemetry withheld");
}

void connectAWS() {
    if (WiFi.status() != WL_CONNECTED) {
        return;
    }
    if (!mqttClient.connected()) {
        secureClient.setCACert(aws_root_ca);
        secureClient.setCertificate(aws_client_cert);
        secureClient.setPrivateKey(aws_client_key);
        secureClient.setConnectionTimeout(3000);
        secureClient.setHandshakeTimeout(5);
        mqttClient.setSocketTimeout(2);
        mqttClient.setServer(aws_endpoint, aws_port);
        configTime(0, 0, "pool.ntp.org");
        if (time(nullptr) < 1000000000) return;
        if (!mqttClient.setBufferSize(1024)) {
            Serial.println("MQTT packet buffer unavailable");
            return;
        }
        if (!mqttClient.connect(mqtt_client_id)) {
            Serial.println("AWS MQTT connection failed; will retry");
        }
    }
}

void publishTelemetryPacket() {
    if (!crypto_ready) return;
    time_t epoch = time(nullptr);
    if (epoch < 1000000000) {
        static unsigned long last_wait_notice = 0;
        if (millis() - last_wait_notice >= 10000) {
            last_wait_notice = millis();
            Serial.println(WiFi.status() == WL_CONNECTED
                ? "Network time unavailable; telemetry waiting"
                : "Wi-Fi disconnected; telemetry waiting");
        }
        return; // Never publish unverifiable timestamps.
    }
    telemetry_seq++;
    uint32_t nonce = esp_random();

    char payload[512];
    char temp_text[24], hum_text[24], battery_text[12], gps_text[112];
    if (dht_sensor_ok) {
        snprintf(temp_text, sizeof(temp_text), "%.2f", current_temp);
        snprintf(hum_text, sizeof(hum_text), "%.2f", current_hum);
    } else {
        strcpy(temp_text, "null");
        strcpy(hum_text, "null");
    }
    if (current_battery_pct >= 0) snprintf(battery_text, sizeof(battery_text), "%d", current_battery_pct);
    else strcpy(battery_text, "null");
    if (has_gps_lock) {
        snprintf(gps_text, sizeof(gps_text), "\"lat\":%.6f,\"lng\":%.6f,\"gps_status\":\"OK\"",
                 physical_lat, physical_lng);
    } else {
        strcpy(gps_text, "\"gps_status\":\"GPS_UNAVAILABLE\"");
    }
    int payload_size = snprintf(payload, sizeof(payload),
        "{\"device_id\":\"ESP32_DeInsure_001\",\"seq\":%lu,\"ts\":%lld,\"temp\":%s,\"hum\":%s,"
        "\"temp_status\":\"%s\",\"hum_status\":\"%s\",%s,\"bat\":%s,\"battery_status\":\"%s\",\"chg\":%s,\"nonce\":%lu}",
        (unsigned long)telemetry_seq, (long long)epoch, temp_text, hum_text,
        dht_sensor_ok ? "OK" : "SENSOR_ERROR", dht_sensor_ok ? "OK" : "SENSOR_ERROR", gps_text,
        battery_text, current_battery_pct >= 0 ? "OK" : "BATTERY_UNAVAILABLE", is_charging ? "true" : "false", (unsigned long)nonce);
    if (payload_size < 0 || (size_t)payload_size >= sizeof(payload)) {
        Serial.println("Telemetry payload too large; packet withheld");
        return;
    }

    // SHA-256 over exactly the JSON bytes sent in signed_payload.
    unsigned char hash[32];
    if (mbedtls_md(mbedtls_md_info_from_type(MBEDTLS_MD_SHA256),
                   (const unsigned char *)payload, strlen(payload), hash) != 0) {
        Serial.println("Telemetry hashing failed; packet withheld");
        return;
    }

    // ECDSA Sign
    unsigned char sig[MBEDTLS_MPI_MAX_SIZE];
    size_t sig_len = 0;
    int ret = mbedtls_pk_sign(&pk_ctx, MBEDTLS_MD_SHA256, hash, sizeof(hash), sig, sizeof(sig), &sig_len, mbedtls_ctr_drbg_random, &ctr_drbg);

    char sig_hex[256] = {0};
    if (ret == 0 && sig_len > 0 && sig_len * 2 + 1 <= sizeof(sig_hex)) {
        for(size_t i = 0; i < sig_len; i++) sprintf(sig_hex + (i*2), "%02x", sig[i]);
    } else {
        Serial.println("ECDSA signing failed; telemetry withheld");
        return;
    }

    String escaped_payload(payload);
    escaped_payload.replace("\"", "\\\"");
    String final_payload = "{\"signed_payload\":\"" + escaped_payload + "\",\"sig\":\"" + String(sig_hex) + "\"}";

    Serial.println("Publishing: ");
    Serial.println(final_payload);

    if (mqttClient.connected()) {
        if (!mqttClient.publish(mqtt_topic, final_payload.c_str())) {
            Serial.println("Telemetry publish failed");
        }
    }
}

void setup() {
    Serial.begin(115200);
    Serial.printf("De-Insure firmware %s / 2026-11-29\n", DEINSURE_FIRMWARE_REVISION);

    // Configure ADC precision & attenuation
    analogSetAttenuation(ADC_11db);
    analogReadResolution(12);

    // Keep the watchdog above the bounded TCP/TLS/MQTT connection timeouts.
    esp_task_wdt_config_t wdt_config = {30000, 0, true};
    esp_err_t watchdog_result = esp_task_wdt_reconfigure(&wdt_config);
    if (watchdog_result == ESP_ERR_INVALID_STATE) watchdog_result = esp_task_wdt_init(&wdt_config);
    if (watchdog_result != ESP_OK || esp_task_wdt_add(NULL) != ESP_OK) {
        Serial.println("Task watchdog setup failed");
    }

    setupOLED();

    // Initialize DHT and take initial reading to immediately know sensor status
    dht.begin();
    float t0 = dht.readTemperature();
    float h0 = dht.readHumidity();
    if (!isnan(t0) && !isnan(h0)) {
        current_temp = t0;
        current_hum = h0;
        dht_sensor_ok = true;
    } else {
        dht_sensor_ok = false;
    }

    // Measure initial battery voltage
    current_battery_pct = getRealBatteryPercent();

    // If main switch is OFF and charging, go straight to charging display
    if (oled_connected && is_charging && !dht_sensor_ok) {
        renderChargingScreen();
    } else if (oled_connected) {
        // Normal Boot Animation when main switch is ON
        for (int p = 0; p <= 100; p += 4) {
            renderScreen1_Boot(p);
            delay(35);
        }
        delay(300);
    }

    gpsSerial.begin(9600, SERIAL_8N1, 16, 17);
    setupCrypto();
    serviceWiFiConnection(ssid, password);
    connectAWS();

    last_screen_switch = millis();
}

void loop() {
    esp_task_wdt_reset();
    serviceUsbClock();
    serviceOledConnection();
    serviceWiFiConnection(ssid, password);

    // Voltage-based charging is an estimate, not proof the main switch is off.
    // Keep sensor-failure telemetry and MQTT alive while showing the charging view.
    bool show_charging_view = is_charging && !dht_sensor_ok;

    // 3. Feed GPS Serial buffer (with bounded read loop)
    updatePhysicalGPS();

    // 4. Non-blocking MQTT service
    if (WiFi.status() == WL_CONNECTED) {
        if (!mqttClient.connected()) {
            if (millis() - last_wifi_check >= 5000) {
                last_wifi_check = millis();
                connectAWS();
            }
        } else {
            mqttClient.loop();
        }
    } else {
        if (millis() - last_wifi_check >= 10000) {
            last_wifi_check = millis();
            connectAWS();
        }
    }

    // 5. Sensor Reading (DHT) every 2 seconds
    if (millis() - last_dht_read >= 2000) {
        last_dht_read = millis();
        current_battery_pct = getRealBatteryPercent();
        float t = dht.readTemperature();
        float h = dht.readHumidity();
        if (!isnan(t) && !isnan(h)) {
            current_temp = t;
            current_hum = h;
            dht_sensor_ok = true;
        } else {
            dht_sensor_ok = false;
        }
    }

    // 6. Auto-Rotate between Screen 2 & Screen 3 every 6 seconds
    if (millis() - last_screen_switch >= SCREEN_SWITCH_INTERVAL) {
        last_screen_switch = millis();
        current_screen = (current_screen == 1) ? 2 : 1;
    }

    // 7. Render Active Screen (Smooth 200ms refresh)
    if (oled_connected && millis() - last_display_update >= 200) {
        last_display_update = millis();
        if (show_charging_view) {
            renderChargingScreen();
        } else if (current_screen == 1) {
            renderScreen2_Telemetry();
        } else {
            renderScreen3_GPS();
        }
    }

    // 8. Cryptographic Telemetry Publish every 5 seconds
    if (millis() - last_mqtt_publish >= 5000) {
        last_mqtt_publish = millis();
        publishTelemetryPacket();
    }
}

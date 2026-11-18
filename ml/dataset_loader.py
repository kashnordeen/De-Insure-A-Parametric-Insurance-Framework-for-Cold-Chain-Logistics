"""Illustrative cold-chain windows for prototype training, not real spoilage labels.

The 2–8 C target and 15 C trigger are demo configuration. Product-specific
stability evidence is required before interpreting these as cargo spoilage.
"""

import numpy as np
import pandas as pd

def calculate_mkt(temperatures, activation_energy_kj=83.144):
    """
    Calculates Mean Kinetic Temperature (MKT) in Celsius according to Haynes equation.
    dH = 83.144 kJ/mol (standard activation energy for pharmaceutical degradation)
    R = 8.314472 J/(mol*K)
    """
    if len(temperatures) == 0:
        return 5.0
    R = 8.314472
    dH = activation_energy_kj * 1000.0
    
    kelvin = [t + 273.15 for t in temperatures]
    exp_sum = np.mean([np.exp(-dH / (R * k)) for k in kelvin])
    mkt_kelvin = -dH / (R * np.log(exp_sum))
    return mkt_kelvin - 273.15

def generate_cold_chain_dataset(samples=2000, seed=42):
    """
    Generates synthetic normal and heat-excursion scenarios.
    Returns DataFrame with features and binary 'spoilage_label'.
    """
    rng = np.random.default_rng(seed)
    data = []

    for i in range(samples):
        # 50% normal shipment, 50% excursion shipment
        is_spoilage = 1 if i < (samples // 2) else 0

        if is_spoilage:
            # Excursion scenario
            mean_temp = rng.uniform(9.0, 22.0)
            temp_std = rng.uniform(1.5, 4.5)
            hum = rng.uniform(65.0, 95.0)
        else:
            # Optimal cold chain (2°C - 8°C)
            mean_temp = rng.uniform(3.0, 6.5)
            temp_std = rng.uniform(0.2, 0.9)
            hum = rng.uniform(45.0, 65.0)

        # Match the service's five-second sample cadence and 15-minute window.
        # Duration is independent of class, avoiding a synthetic label shortcut.
        temp_window = rng.normal(mean_temp, temp_std, int(rng.integers(2, 181)))
        temp_window = np.clip(temp_window, -5.0, 40.0)

        mkt = calculate_mkt(temp_window)
        excursion_ratio = np.mean([1 if t > 8.0 else 0 for t in temp_window])
        max_temp = float(np.max(temp_window))
        critical_spike = 1 if max_temp > 15.0 else 0

        data.append({
            "mean_temp": float(np.mean(temp_window)),
            "max_temp": float(max_temp),
            "min_temp": float(np.min(temp_window)),
            "temp_std": float(np.std(temp_window)),
            "mkt": float(mkt),
            "humidity": float(hum),
            "duration_minutes": float((len(temp_window) - 1) * 5.0 / 60.0),
            "excursion_ratio": float(excursion_ratio),
            "critical_spike": int(critical_spike),
            "spoilage_label": int(is_spoilage)
        })

    df = pd.DataFrame(data)
    return df

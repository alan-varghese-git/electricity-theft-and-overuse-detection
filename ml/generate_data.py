#!/usr/bin/env python3
"""
Synthetic hourly multi-utility (electricity + water) AMI data generator.

Produces labeled hourly readings for many households with three classes:
  0 = normal   (occupied baseline, vacant/away homes, legitimate high-power bursts, minor leaks)
  1 = theft    (full meter bypass, partial shunt/CT tamper, low-water theft)
  2 = overuse  (sanctioned load breaches, crypto/heavy machinery, overlapping shoulder overloads)

Design goals:
- Fixed random seed for full reproducibility.
- Realistic sensor noise, diurnal profiles, and inter-household heterogeneity.
- Deliberate overlap between classes so no single threshold cleanly separates them:
    * Vacant normal homes overlap with low-water theft (both have low power & low water).
    * Vacant homes with dripping leaks / garden irrigation overlap with bypass theft.
    * High-power legitimate normal use (EV charger, heat pump, dryer) overlaps with overuse.
    * Partial bypass theft (meter still reports 15-55% of load) overlaps with normal low-load hours.
- Leak-free consecutive_overuse_hours computed strictly from the observed noisy power stream.
"""

from __future__ import annotations

import argparse
from pathlib import Path
from typing import Dict, List

import numpy as np
import pandas as pd

DEFAULT_SEED = 42
DEFAULT_NUM_HOUSEHOLDS = 240
DEFAULT_DAYS = 7

CONSUMER_SANCTIONED_OPTIONS: Dict[str, List[float]] = {
    "residential": [3.0, 4.0, 5.0, 6.0],
    "commercial": [6.0, 8.0, 10.0, 12.0],
    "industrial": [10.0, 15.0, 20.0],
}


def diurnal_multiplier(hour: int, consumer_type: str, rng: np.random.Generator) -> float:
    """Smooth diurnal occupancy/load factor with household-hour noise."""
    if consumer_type == "commercial":
        if 8 <= hour <= 18:
            base = 0.78 + 0.14 * np.sin((hour - 8) / 10.0 * np.pi)
        elif 19 <= hour <= 21:
            base = 0.45
        else:
            base = 0.16
    elif consumer_type == "industrial":
        if 6 <= hour <= 20:
            base = 0.80 + 0.10 * np.cos((hour - 13) / 7.0 * np.pi * 0.5)
        else:
            base = 0.42
    else:
        # Residential morning & evening peaks
        if 7 <= hour <= 9:
            base = 0.76
        elif 18 <= hour <= 22:
            base = 0.86
        elif 10 <= hour <= 17:
            base = 0.44
        else:
            base = 0.22

    return float(np.clip(base + rng.normal(0.0, 0.08), 0.08, 1.15))


def assign_household_archetype(idx: int, total: int, rng: np.random.Generator) -> str:
    """Balanced mix of household regimes across the synthetic fleet."""
    frac = idx / max(total, 1)
    if frac < 0.36:
        return "normal_occupied"
    if frac < 0.52:
        return "normal_vacant"
    if frac < 0.62:
        return "normal_high_power"
    if frac < 0.72:
        return "theft_full_bypass"
    if frac < 0.78:
        return "theft_partial_bypass"
    if frac < 0.84:
        return "theft_low_water"
    if frac < 0.93:
        return "overuse_sustained"
    return "overuse_borderline"


def generate_household_series(
    household_idx: int,
    archetype: str,
    days: int,
    rng: np.random.Generator,
) -> List[Dict[str, object]]:
    household_id = f"SYN-HH-{household_idx + 1:04d}"

    # Sample consumer type (mostly residential, like distribution feeders)
    consumer_type = str(rng.choice(["residential", "commercial", "industrial"], p=[0.74, 0.18, 0.08]))
    sanctioned_kw = float(rng.choice(CONSUMER_SANCTIONED_OPTIONS[consumer_type]))

    # Household-level baselines (create genuine heterogeneity across homes)
    power_bias = float(rng.uniform(0.75, 1.25))
    water_base = float(
        rng.uniform(16.0, 38.0)
        if consumer_type == "residential"
        else rng.uniform(28.0, 62.0)
        if consumer_type == "commercial"
        else rng.uniform(42.0, 88.0)
    )
    pf_base = float(
        rng.uniform(0.92, 0.99)
        if consumer_type == "residential"
        else rng.uniform(0.84, 0.95)
        if consumer_type == "commercial"
        else rng.uniform(0.78, 0.92)
    )
    voltage_base = float(rng.normal(230.0, 2.8))

    # Optional multi-hour events
    total_hours = days * 24
    rows: List[Dict[str, object]] = []
    consecutive_overuse = 0
    burst_remaining = 0
    leak_remaining = 0
    theft_episode_remaining = 0
    overuse_episode_remaining = 0

    for step in range(total_hours):
        hour = step % 24
        d_mult = diurnal_multiplier(hour, consumer_type, rng)

        # Default normal occupied reading
        power_kw = sanctioned_kw * 0.44 * d_mult * power_bias * float(rng.lognormal(0.0, 0.18))
        water_lph = water_base * (0.45 + 0.72 * d_mult) * float(rng.lognormal(0.0, 0.25))
        voltage_v = voltage_base + float(rng.normal(0.0, 2.5))
        power_factor = pf_base + float(rng.normal(0.0, 0.02))
        label = 0
        scenario = archetype

        if archetype == "normal_occupied":
            # Occasional quiet hour with low water or brief high appliance use
            if rng.random() < 0.05:
                # Brief legitimate high-power appliance (kettle, dryer, AC peak)
                power_kw = sanctioned_kw * float(rng.uniform(0.92, 1.32))
                voltage_v -= float(rng.uniform(1.5, 6.0))
                scenario = "normal_spike"
            elif rng.random() < 0.04 and (hour <= 5 or hour >= 23):
                # Very low overnight use
                power_kw = float(rng.uniform(0.08, 0.35))
                water_lph = float(rng.uniform(0.0, 3.0))
                scenario = "normal_overnight_low"
            label = 0

        elif archetype == "normal_vacant":
            # Legitimate unoccupied / travel homes (low power AND low water)
            power_kw = float(np.clip(rng.normal(0.11, 0.07), 0.02, 0.42))
            water_lph = float(np.clip(rng.exponential(0.85), 0.0, 4.8))
            voltage_v = voltage_base + float(rng.normal(1.2, 2.0))
            power_factor = float(np.clip(rng.normal(0.93, 0.03), 0.80, 1.0))

            # Occasional garden irrigation / slow toilet leak creates real overlap with bypass theft
            if leak_remaining > 0 or rng.random() < 0.07:
                if leak_remaining <= 0:
                    leak_remaining = int(rng.integers(1, 4))
                leak_remaining -= 1
                water_lph = float(rng.uniform(4.5, 16.5))
                scenario = "normal_vacant_leak_or_irrigation"
            else:
                scenario = "normal_vacant"
            label = 0

        elif archetype == "normal_high_power":
            # Legitimate high-power households (EV charger, heat pump, pool pump)
            if burst_remaining > 0 or (hour in (18, 19, 20, 21, 22, 0, 1, 2) and rng.random() < 0.24):
                if burst_remaining <= 0:
                    burst_remaining = int(rng.integers(1, 4))
                burst_remaining -= 1
                # Overlaps with borderline overuse (0.95 - 1.38x sanctioned)
                power_kw = sanctioned_kw * float(rng.uniform(0.95, 1.38))
                water_lph = water_base * float(rng.uniform(0.20, 0.95))
                voltage_v = voltage_base - float(rng.uniform(2.0, 8.0))
                power_factor = float(np.clip(rng.normal(0.94, 0.03), 0.82, 1.0))
                scenario = "normal_legit_high_power"
            label = 0

        elif archetype == "theft_full_bypass":
            # Active theft most hours, occasionally normal during non-tampered window
            if theft_episode_remaining <= 0 and rng.random() < 0.82:
                theft_episode_remaining = int(rng.integers(6, 20))
            if theft_episode_remaining > 0:
                theft_episode_remaining -= 1
                label = 1
                scenario = "theft_full_bypass"
                power_kw = float(np.clip(rng.normal(0.08, 0.06), 0.01, 0.30))
                # Water confirms occupancy (with noise down to ~5 L/h)
                water_lph = float(np.clip(water_base * (0.45 + 0.65 * d_mult) * rng.uniform(0.5, 1.3), 5.0, 120.0))
                # Unmetered load still causes modest feeder voltage sag
                voltage_v = voltage_base - float(rng.uniform(1.0, 7.5))
                power_factor = float(np.clip(rng.normal(0.89, 0.05), 0.72, 0.99))
            else:
                label = 0
                scenario = "theft_hh_normal_hour"

        elif archetype == "theft_partial_bypass":
            # Shunt / CT tamper diverts 45-85% of electricity; meter still reads non-trivial power
            if theft_episode_remaining <= 0 and rng.random() < 0.78:
                theft_episode_remaining = int(rng.integers(6, 18))
            if theft_episode_remaining > 0:
                theft_episode_remaining -= 1
                label = 1
                scenario = "theft_partial_bypass"
                bypass_fraction_metered = float(rng.uniform(0.04, 0.28))
                true_power = sanctioned_kw * float(rng.uniform(0.55, 1.15)) * (0.55 + 0.55 * d_mult)
                power_kw = float(np.clip(true_power * bypass_fraction_metered + rng.normal(0.0, 0.05), 0.04, 1.45))
                water_lph = float(np.clip(water_base * (0.55 + 0.65 * d_mult) * rng.uniform(0.65, 1.35), 9.0, 130.0))
                voltage_v = voltage_base - float(rng.uniform(2.0, 9.0))
                power_factor = float(np.clip(rng.normal(0.86, 0.05), 0.70, 0.98))
            else:
                label = 0
                scenario = "theft_hh_normal_hour"

        elif archetype == "theft_low_water":
            # Hard case: occupied theft with low water activity (single occupant, overnight, or dry hours)
            # Directly overlaps with vacant homes to prevent single-threshold separation.
            if theft_episode_remaining <= 0 and rng.random() < 0.76:
                theft_episode_remaining = int(rng.integers(4, 14))
            if theft_episode_remaining > 0:
                theft_episode_remaining -= 1
                label = 1
                scenario = "theft_low_water"
                power_kw = float(np.clip(rng.normal(0.07, 0.05), 0.01, 0.26))
                # Deliberate overlap with vacant range (0.5 - 11.5 L/h)
                water_lph = float(np.clip(rng.uniform(0.6, 11.5) * rng.lognormal(0.0, 0.22), 0.3, 18.0))
                # Subtle electrical clues (unmetered load causes slight sag & PF shift on some hours)
                voltage_v = voltage_base - float(rng.uniform(2.5, 9.5))
                power_factor = float(np.clip(rng.normal(0.84, 0.06), 0.68, 0.97))
            else:
                label = 0
                scenario = "theft_hh_normal_hour"

        elif archetype == "overuse_sustained":
            # Sustained overload (crypto mining, illegal workshop, unapproved HVAC bank)
            if overuse_episode_remaining <= 0 and rng.random() < 0.80:
                overuse_episode_remaining = int(rng.integers(4, 16))
            if overuse_episode_remaining > 0:
                overuse_episode_remaining -= 1
                label = 2
                scenario = "overuse_sustained"
                power_kw = sanctioned_kw * float(rng.uniform(1.22, 2.45)) * float(rng.lognormal(0.0, 0.08))
                # Water can be low (crypto rig) or normal (occupied home/workshop)
                if rng.random() < 0.45:
                    water_lph = float(np.clip(rng.uniform(0.2, 8.0), 0.0, 12.0))
                else:
                    water_lph = float(np.clip(water_base * (0.4 + 0.6 * d_mult) * rng.uniform(0.6, 1.25), 4.0, 130.0))
                voltage_v = voltage_base - float(rng.uniform(5.0, 18.0))
                power_factor = float(np.clip(rng.normal(0.82, 0.06), 0.68, 0.96))
            else:
                label = 0
                scenario = "overuse_hh_normal_hour"

        elif archetype == "overuse_borderline":
            # Borderline overuse (1.08 - 1.48x sanctioned) overlapping with normal_high_power
            if overuse_episode_remaining <= 0 and rng.random() < 0.72:
                overuse_episode_remaining = int(rng.integers(3, 10))
            if overuse_episode_remaining > 0:
                overuse_episode_remaining -= 1
                label = 2
                scenario = "overuse_borderline"
                power_kw = sanctioned_kw * float(rng.uniform(1.08, 1.48))
                water_lph = float(np.clip(water_base * (0.35 + 0.65 * d_mult) * rng.uniform(0.5, 1.3), 1.0, 120.0))
                voltage_v = voltage_base - float(rng.uniform(3.5, 11.5))
                power_factor = float(np.clip(rng.normal(0.87, 0.05), 0.72, 0.98))
            else:
                label = 0
                scenario = "overuse_hh_normal_hour"

        # Add small universal measurement noise & clamp to physical bounds
        power_kw = float(np.clip(power_kw + rng.normal(0.0, 0.015), 0.0, sanctioned_kw * 3.5))
        water_lph = float(np.clip(water_lph + rng.normal(0.0, 0.35), 0.0, 200.0))
        voltage_v = float(np.clip(voltage_v, 195.0, 252.0))
        power_factor = float(np.clip(power_factor, 0.60, 1.00))

        # Leak-free consecutive overuse counter derived strictly from observed power_kw
        if power_kw > sanctioned_kw * 1.12:
            consecutive_overuse = min(consecutive_overuse + 1, 24)
            # Reported counter reflects hours already completed prior to/at reading
            reported_consecutive = consecutive_overuse - 1
        else:
            consecutive_overuse = 0
            reported_consecutive = 0

        rows.append(
            {
                "household_id": household_id,
                "consumer_type": consumer_type,
                "day": step // 24,
                "hour_of_day": hour,
                "sanctioned_load_kw": round(sanctioned_kw, 3),
                "power_kw": round(power_kw, 4),
                "water_lph": round(water_lph, 3),
                "voltage_v": round(voltage_v, 2),
                "power_factor": round(power_factor, 3),
                "consecutive_overuse_hours": int(reported_consecutive),
                "label": int(label),
                "scenario": scenario,
                "archetype": archetype,
            }
        )

    return rows


def generate_dataset(
    num_households: int = DEFAULT_NUM_HOUSEHOLDS,
    days: int = DEFAULT_DAYS,
    seed: int = DEFAULT_SEED,
) -> pd.DataFrame:
    rng = np.random.default_rng(seed)
    all_rows: List[Dict[str, object]] = []
    # Shuffle household order assignment after evenly allocating archetypes
    archetypes = [assign_household_archetype(i, num_households, rng) for i in range(num_households)]
    rng.shuffle(archetypes)

    for idx, archetype in enumerate(archetypes):
        all_rows.extend(generate_household_series(idx, archetype, days, rng))

    return pd.DataFrame(all_rows)


def main() -> None:
    parser = argparse.ArgumentParser(description="Generate synthetic hourly electricity+water AMI dataset.")
    parser.add_argument("--households", type=int, default=DEFAULT_NUM_HOUSEHOLDS, help="Number of households.")
    parser.add_argument("--days", type=int, default=DEFAULT_DAYS, help="Hours = households * days * 24.")
    parser.add_argument("--seed", type=int, default=DEFAULT_SEED, help="Fixed random seed.")
    parser.add_argument(
        "--output",
        type=Path,
        default=Path(__file__).resolve().parent / "data" / "synthetic_ami.csv",
        help="Output CSV path.",
    )
    args = parser.parse_args()

    df = generate_dataset(num_households=args.households, days=args.days, seed=args.seed)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    df.to_csv(args.output, index=False)

    counts = df["label"].value_counts().sort_index().to_dict()
    print(f"Generated {len(df):,} synthetic rows across {df['household_id'].nunique()} households -> {args.output}")
    print(f"Seed: {args.seed} | Class counts (0=normal, 1=theft, 2=overuse): {counts}")
    print("Scenario breakdown:")
    for name, count in df["scenario"].value_counts().items():
        print(f"  {name:34s} {count:6,d} ({count / len(df) * 100:5.1f}%)")


if __name__ == "__main__":
    main()

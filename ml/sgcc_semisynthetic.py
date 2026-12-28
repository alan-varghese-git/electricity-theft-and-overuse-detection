"""Semi-synthetic SGCC electricity + synthetic water theft benchmark.

DATASET LABEL (REQUIRED ON ALL OUTPUTS):
  "semi-synthetic: real SGCC electricity, synthetic water and theft"

Important methodological caveats:
  1. Only SGCC customers originally labelled normal (FLAG == 0) are used as the
     base electricity time series. Some FLAG == 0 customers in the real SGCC
     dataset may still be undetected electricity thieves; therefore labels are
     not guaranteed to be 100% pure ground truth.
  2. Daily water consumption, leaks, missing water days, cross-utility
     disagreement windows, honest low-use events (vacancy / energy saving), and
     electricity theft injections are ALL synthetic.
  3. This script is standalone and does NOT modify the app or src/model/*.
  4. Never invent or commit fabricated metrics. Run this script locally against
     your own copy of the SGCC CSV file.

Example usage:
  python3 ml/sgcc_semisynthetic.py \
    --csv /path/to/sgcc/data.csv \
    --noise-levels 0.25 0.50 0.80 1.20 \
    --out-json ml/data/sgcc_semisynthetic_results.json \
    --out-csv ml/data/sgcc_semisynthetic_summary.csv
"""

from __future__ import annotations

import argparse
import json
from dataclasses import dataclass
from pathlib import Path
from typing import Dict, List, Sequence, Tuple

import numpy as np
import pandas as pd
from sklearn.metrics import average_precision_score, f1_score, precision_score, recall_score
from sklearn.model_selection import StratifiedShuffleSplit
import xgboost as xgb

DATASET_LABEL = "semi-synthetic: real SGCC electricity, synthetic water and theft"

UNDETECTED_THIEF_CAVEAT = (
    "Only customers originally labelled normal (FLAG == 0) in the SGCC CSV are "
    "used as base series. Some FLAG == 0 customers may still be undetected "
    "electricity thieves in the real utility data."
)

ELECTRICITY_FEATURES: List[str] = [
    "e_kwh",
    "e_is_missing",
    "e_is_zero",
    "e_roll7_mean",
    "e_roll7_std",
    "e_roll30_mean",
    "e_roll30_median",
    "e_ratio_to_roll30",
    "e_z_to_roll30",
    "e_zero_streak_7d",
    "e_pct_change_1d",
    "e_dow",
    "e_month",
]

WATER_FEATURES: List[str] = [
    "w_liters",
    "w_is_missing",
    "w_roll7_mean",
    "w_roll30_mean",
    "w_ratio_to_roll30",
    "w_ew_ratio",
    "w_ew_ratio_vs_roll30",
    "w_log_divergence",
    "w_active_low_e",
]

ALL_FEATURES: List[str] = ELECTRICITY_FEATURES + WATER_FEATURES


@dataclass(frozen=True)
class AttackConfig:
    seed: int
    warmup_days: int
    theft_customer_rate: float
    honest_low_use_rate: float
    min_attack_days: int
    max_attack_days: int
    water_missing_rate: float
    water_leak_prob: float
    water_disagree_prob: float


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description=(
            "Run semi-synthetic SGCC electricity + synthetic water theft "
            "detection benchmark with XGBoost."
        )
    )
    parser.add_argument(
        "--csv",
        required=True,
        type=Path,
        help="Local path to the SGCC daily consumption CSV (with CONS_NO, FLAG, and daily date columns).",
    )
    parser.add_argument(
        "--noise-levels",
        nargs="+",
        type=float,
        default=[0.25, 0.50, 0.80, 1.20],
        help="Water noise sigma levels (log-normal/relative noise) to evaluate on the same split.",
    )
    parser.add_argument(
        "--max-customers",
        type=int,
        default=1500,
        help="Optional cap on normal customers sampled for tractable runtime (0 = use all).",
    )
    parser.add_argument(
        "--min-valid-days",
        type=int,
        default=180,
        help="Minimum number of observed non-null electricity days required per customer.",
    )
    parser.add_argument(
        "--min-mean-kwh",
        type=float,
        default=0.5,
        help="Minimum mean daily kWh required per customer to exclude permanently dead meters.",
    )
    parser.add_argument(
        "--warmup-days",
        type=int,
        default=30,
        help="Initial causal baseline days excluded from training/evaluation and injections.",
    )
    parser.add_argument(
        "--theft-customer-rate",
        type=float,
        default=0.30,
        help="Fraction of normal customers to inject with synthetic electricity-only theft windows.",
    )
    parser.add_argument(
        "--honest-low-use-rate",
        type=float,
        default=0.35,
        help="Fraction of customers to inject with honest low-use windows (vacancy / energy saving).",
    )
    parser.add_argument(
        "--seed",
        type=int,
        default=42,
        help="Fixed random seed for reproducibility.",
    )
    parser.add_argument(
        "--out-json",
        type=Path,
        default=Path("ml/data/sgcc_semisynthetic_results.json"),
        help="Path to write full JSON evaluation report.",
    )
    parser.add_argument(
        "--out-csv",
        type=Path,
        default=Path("ml/data/sgcc_semisynthetic_summary.csv"),
        help="Path to write concise CSV comparison table.",
    )
    return parser.parse_args()


def _detect_columns(columns: Sequence[str]) -> Tuple[str, str, List[str]]:
    lower_map = {c.strip().lower(): c for c in columns}
    if "cons_no" not in lower_map or "flag" not in lower_map:
        raise ValueError(
            "SGCC CSV must contain 'CONS_NO' and 'FLAG' columns (case-insensitive)."
        )
    id_col = lower_map["cons_no"]
    flag_col = lower_map["flag"]
    date_cols = [c for c in columns if c != id_col and c != flag_col]
    if not date_cols:
        raise ValueError("SGCC CSV contains no daily consumption columns.")
    return id_col, flag_col, date_cols


def _parse_dates(date_cols: Sequence[str]) -> Tuple[List[str], pd.DatetimeIndex]:
    parsed = pd.to_datetime(list(date_cols), errors="coerce")
    if parsed.isna().all():
        raise ValueError("Could not parse any daily date column headers in SGCC CSV.")
    valid_mask = ~parsed.isna()
    ordered_pairs = sorted(
        [(col, dt) for col, dt, ok in zip(date_cols, parsed, valid_mask) if ok],
        key=lambda item: item[1],
    )
    sorted_cols = [p[0] for p in ordered_pairs]
    sorted_dates = pd.DatetimeIndex([p[1] for p in ordered_pairs])
    return sorted_cols, sorted_dates


def load_normal_sgcc_customers(
    csv_path: Path,
    min_valid_days: int,
    min_mean_kwh: float,
    max_customers: int,
    seed: int,
) -> Tuple[List[str], pd.DatetimeIndex, np.ndarray, Dict[str, int]]:
    """Loads SGCC CSV and keeps ONLY customers originally labelled normal (FLAG == 0)."""
    if not csv_path.exists():
        raise FileNotFoundError(f"SGCC CSV not found: {csv_path}")

    df = pd.read_csv(csv_path, low_memory=False)
    id_col, flag_col, raw_date_cols = _detect_columns(df.columns.tolist())
    date_cols, dates = _parse_dates(raw_date_cols)

    total_rows = int(len(df))
    flags = pd.to_numeric(df[flag_col], errors="coerce")
    normal_df = df.loc[flags == 0].copy()
    normal_rows = int(len(normal_df))
    if normal_rows == 0:
        raise ValueError("No customers with FLAG == 0 found in the SGCC CSV.")

    # Coerce daily electricity readings to float; negative sensor errors become NaN.
    values_df = normal_df[date_cols].apply(pd.to_numeric, errors="coerce")
    values = values_df.to_numpy(dtype=np.float64, copy=True)
    values[values < 0] = np.nan

    # Require enough observed days and meaningful baseline consumption.
    valid_days = np.sum(~np.isnan(values), axis=1)
    with np.errstate(invalid="ignore"):
        means = np.nanmean(values, axis=1)
    keep_mask = (valid_days >= min_valid_days) & np.isfinite(means) & (means >= min_mean_kwh)

    kept_ids = normal_df.loc[keep_mask, id_col].astype(str).tolist()
    kept_values = values[keep_mask]

    if len(kept_ids) < 20:
        raise ValueError(
            f"Only {len(kept_ids)} usable FLAG == 0 customers remained after filtering "
            f"(min_valid_days={min_valid_days}, min_mean_kwh={min_mean_kwh})."
        )

    rng = np.random.default_rng(seed)
    if max_customers > 0 and len(kept_ids) > max_customers:
        idx = np.sort(rng.choice(len(kept_ids), size=max_customers, replace=False))
        kept_ids = [kept_ids[i] for i in idx]
        kept_values = kept_values[idx]

    stats = {
        "total_csv_rows": total_rows,
        "flag_0_normal_rows": normal_rows,
        "after_quality_filter_rows": int(np.sum(keep_mask)),
        "sampled_customers_used": len(kept_ids),
        "days_per_customer": len(dates),
    }
    return kept_ids, dates, kept_values, stats


def _fill_for_water_generation(e_row: np.ndarray) -> np.ndarray:
    """Fills missing days linearly/median-wise ONLY for generating latent daily water."""
    s = pd.Series(e_row, dtype=np.float64)
    med = float(np.nanmedian(e_row)) if np.isfinite(np.nanmedian(e_row)) else 5.0
    filled = s.interpolate(method="linear", limit_direction="both").fillna(med)
    return np.clip(filled.to_numpy(dtype=np.float64), 0.0, None)


def _sample_window(
    rng: np.random.Generator,
    n_days: int,
    warmup_days: int,
    min_len: int,
    max_len: int,
    occupied: np.ndarray,
) -> Tuple[int, int] | None:
    """Samples a contiguous window [start, end) not overlapping occupied days."""
    hi = min(max_len, n_days - warmup_days)
    if hi < min_len:
        return None
    for _ in range(25):
        length = int(rng.integers(min_len, hi + 1))
        start = int(rng.integers(warmup_days, n_days - length + 1))
        end = start + length
        if not np.any(occupied[start:end]):
            return start, end
    return None


def prepare_base_scenario(
    customer_ids: Sequence[str],
    original_e: np.ndarray,
    cfg: AttackConfig,
) -> Dict[str, object]:
    """Builds fixed per-customer water structural params, honest low-use windows, and theft windows.

    Water is generated from the ORIGINAL electricity series BEFORE theft is injected.
    Honest low-use events (vacancy, energy saving) modify both electricity (and for
    vacancy, water too) and keep label == 0.
    Theft events modify ONLY electricity and receive label == 1.
    """
    rng = np.random.default_rng(cfg.seed)
    n_cust, n_days = original_e.shape

    e_modified = original_e.copy()
    labels = np.zeros((n_cust, n_days), dtype=np.int8)
    event_codes = np.full((n_cust, n_days), "normal", dtype=object)

    # Structural water parameters kept fixed across noise-level sweeps
    base_e_filled = np.vstack([_fill_for_water_generation(original_e[i]) for i in range(n_cust)])
    water_ratio_l_per_kwh = rng.lognormal(mean=np.log(32.0), sigma=0.45, size=n_cust)
    water_standby_l = rng.lognormal(mean=np.log(35.0), sigma=0.40, size=n_cust)
    water_ar_rho = rng.uniform(0.25, 0.70, size=n_cust)
    unit_noise_z = rng.normal(0.0, 1.0, size=(n_cust, n_days))
    unit_additive_z = rng.normal(0.0, 1.0, size=(n_cust, n_days))

    # Fixed water anomaly / missing masks shared across all noise levels
    water_missing_mask = np.zeros((n_cust, n_days), dtype=bool)
    water_leak_mult = np.zeros((n_cust, n_days), dtype=np.float64)
    water_disagree_mult = np.ones((n_cust, n_days), dtype=np.float64)
    water_vacancy_mult = np.ones((n_cust, n_days), dtype=np.float64)
    water_saving_mult = np.ones((n_cust, n_days), dtype=np.float64)

    # Assign theft customers and honest low-use customers (allow overlap in non-overlapping windows)
    n_theft_cust = int(round(n_cust * cfg.theft_customer_rate))
    n_low_use_cust = int(round(n_cust * cfg.honest_low_use_rate))
    theft_cust_set = set(rng.choice(n_cust, size=n_theft_cust, replace=False).tolist())
    low_use_cust_set = set(rng.choice(n_cust, size=n_low_use_cust, replace=False).tolist())

    theft_types = ("partial_reduction", "zero_period", "random_scaling")
    event_counts: Dict[str, int] = {
        "normal": 0,
        "vacancy": 0,
        "energy_saving": 0,
        "theft_partial_reduction": 0,
        "theft_zero_period": 0,
        "theft_random_scaling": 0,
    }

    for i in range(n_cust):
        occupied = np.zeros(n_days, dtype=bool)

        # 1. Isolated + burst missing days in synthetic water meter
        isolated = rng.random(n_days) < (cfg.water_missing_rate * 0.65)
        water_missing_mask[i] |= isolated
        n_miss_bursts = int(rng.poisson(max(0.5, cfg.water_missing_rate * 30.0)))
        for _ in range(n_miss_bursts):
            win = _sample_window(rng, n_days, 0, 2, 10, np.zeros(n_days, dtype=bool))
            if win:
                water_missing_mask[i, win[0]:win[1]] = True

        # 2. Water leaks (sustained high water unrelated to electricity)
        if rng.random() < cfg.water_leak_prob:
            n_leaks = int(rng.integers(1, 3))
            for _ in range(n_leaks):
                win = _sample_window(rng, n_days, cfg.warmup_days, 4, 21, np.zeros(n_days, dtype=bool))
                if win:
                    s, e = win
                    leak_l = float(rng.uniform(140.0, 520.0))
                    water_leak_mult[i, s:e] += leak_l

        # 3. Periods where water and electricity legitimately disagree
        if rng.random() < cfg.water_disagree_prob:
            n_dis = int(rng.integers(1, 4))
            for _ in range(n_dis):
                win = _sample_window(rng, n_days, cfg.warmup_days, 5, 25, np.zeros(n_days, dtype=bool))
                if win:
                    s, e = win
                    if rng.random() < 0.5:
                        # Irrigation / guests / pool fill -> water spikes while electricity stays normal
                        water_disagree_mult[i, s:e] *= float(rng.uniform(1.8, 3.5))
                    else:
                        # Electric heating / EV / travel mismatch -> water drops relative to electricity
                        water_disagree_mult[i, s:e] *= float(rng.uniform(0.15, 0.45))

        # 4. Honest low-use windows (label == 0): vacancy & energy saving
        if i in low_use_cust_set:
            n_low = int(rng.integers(1, 3))
            for _ in range(n_low):
                kind = "vacancy" if rng.random() < 0.55 else "energy_saving"
                if kind == "vacancy":
                    win = _sample_window(rng, n_days, cfg.warmup_days, 7, 30, occupied)
                    if win:
                        s, e = win
                        occupied[s:e] = True
                        e_scale = float(rng.uniform(0.03, 0.18))
                        w_scale = float(rng.uniform(0.02, 0.15))
                        e_slice = e_modified[i, s:e]
                        valid = ~np.isnan(e_slice)
                        e_slice[valid] = e_slice[valid] * e_scale
                        e_modified[i, s:e] = e_slice
                        water_vacancy_mult[i, s:e] = w_scale
                        event_codes[i, s:e] = "vacancy"
                else:
                    win = _sample_window(rng, n_days, cfg.warmup_days, 14, 55, occupied)
                    if win:
                        s, e = win
                        occupied[s:e] = True
                        e_scale = float(rng.uniform(0.42, 0.72))
                        w_scale = float(rng.uniform(0.75, 1.05))
                        e_slice = e_modified[i, s:e]
                        valid = ~np.isnan(e_slice)
                        e_slice[valid] = e_slice[valid] * e_scale
                        e_modified[i, s:e] = e_slice
                        water_saving_mult[i, s:e] = w_scale
                        event_codes[i, s:e] = "energy_saving"

        # 5. Inject electricity-only theft AFTER water baseline is fixed (label == 1)
        if i in theft_cust_set:
            n_attacks = int(rng.integers(1, 3))
            for _ in range(n_attacks):
                win = _sample_window(
                    rng,
                    n_days,
                    cfg.warmup_days,
                    cfg.min_attack_days,
                    cfg.max_attack_days,
                    occupied,
                )
                if not win:
                    continue
                s, e = win
                occupied[s:e] = True
                attack = str(rng.choice(theft_types))
                e_slice = e_modified[i, s:e]
                valid = ~np.isnan(e_slice)

                if attack == "partial_reduction":
                    factor = float(rng.uniform(0.20, 0.70))
                    e_slice[valid] = e_slice[valid] * factor
                elif attack == "zero_period":
                    # Some meters read exact 0; others tiny residual standby
                    if rng.random() < 0.80:
                        e_slice[valid] = 0.0
                    else:
                        e_slice[valid] = np.clip(e_slice[valid] * rng.uniform(0.0, 0.05, size=np.sum(valid)), 0.0, None)
                else:  # random_scaling
                    factors = rng.uniform(0.10, 0.80, size=np.sum(valid))
                    e_slice[valid] = e_slice[valid] * factors

                e_modified[i, s:e] = e_slice
                labels[i, s:e] = 1
                event_codes[i, s:e] = f"theft_{attack}"

    for code in event_counts:
        event_counts[code] = int(np.sum(event_codes == code))

    customer_has_theft = np.any(labels == 1, axis=1).astype(int)
    return {
        "customer_ids": list(customer_ids),
        "base_e_filled": base_e_filled,
        "e_modified": e_modified,
        "labels": labels,
        "customer_has_theft": customer_has_theft,
        "event_codes": event_codes,
        "event_counts": event_counts,
        "water_ratio_l_per_kwh": water_ratio_l_per_kwh,
        "water_standby_l": water_standby_l,
        "water_ar_rho": water_ar_rho,
        "unit_noise_z": unit_noise_z,
        "unit_additive_z": unit_additive_z,
        "water_missing_mask": water_missing_mask,
        "water_leak_mult": water_leak_mult,
        "water_disagree_mult": water_disagree_mult,
        "water_vacancy_mult": water_vacancy_mult,
        "water_saving_mult": water_saving_mult,
    }


def synthesize_water_matrix(scenario: Dict[str, object], noise_sigma: float) -> np.ndarray:
    """Synthesizes daily water (L/day) from original electricity + household variation + noise/leaks/disagreement.

    Theft windows do NOT modify water. Vacancy and energy-saving windows reflect
    legitimate shared or conservation behavior.
    """
    base_e = scenario["base_e_filled"]  # type: ignore[assignment]
    ratio = scenario["water_ratio_l_per_kwh"][:, None]  # type: ignore[index]
    standby = scenario["water_standby_l"][:, None]  # type: ignore[index]
    rho = scenario["water_ar_rho"]  # type: ignore[assignment]
    z_mult = scenario["unit_noise_z"]  # type: ignore[assignment]
    z_add = scenario["unit_additive_z"]  # type: ignore[assignment]
    miss_mask = scenario["water_missing_mask"]  # type: ignore[assignment]
    leaks = scenario["water_leak_mult"]  # type: ignore[assignment]
    disagree = scenario["water_disagree_mult"]  # type: ignore[assignment]
    vacancy_mult = scenario["water_vacancy_mult"]  # type: ignore[assignment]
    saving_mult = scenario["water_saving_mult"]  # type: ignore[assignment]

    n_cust, n_days = base_e.shape

    # Correlated AR(1) daily variation scaled by noise_sigma
    ar_noise = np.zeros((n_cust, n_days), dtype=np.float64)
    for t in range(n_days):
        if t == 0:
            ar_noise[:, t] = z_mult[:, t]
        else:
            ar_noise[:, t] = rho * ar_noise[:, t - 1] + np.sqrt(1.0 - rho**2) * z_mult[:, t]

    # Unbiased log-normal multiplicative noise: E[exp(sigma*z - 0.5*sigma^2)] = 1
    mult_noise = np.exp(noise_sigma * ar_noise - 0.5 * (noise_sigma**2))
    # Additive sensor/activity noise proportional to household standby load
    add_noise = np.maximum(0.0, standby * (0.25 * noise_sigma * z_add))

    water = (standby + base_e * ratio) * mult_noise
    water = water * vacancy_mult * saving_mult * disagree
    water = water + leaks + add_noise
    water = np.clip(water, 0.0, None)
    water[miss_mask] = np.nan
    return water


def build_features_table(
    e_matrix: np.ndarray,
    w_matrix: np.ndarray,
    labels: np.ndarray,
    dates: pd.DatetimeIndex,
    warmup_days: int,
) -> Tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Computes strictly causal per-customer features (no future leakage)."""
    n_cust, n_days = e_matrix.shape
    keep_days = n_days - warmup_days
    total_rows = n_cust * keep_days

    x_all = np.empty((total_rows, len(ALL_FEATURES)), dtype=np.float32)
    y_all = np.empty(total_rows, dtype=np.int8)
    cust_idx = np.empty(total_rows, dtype=np.int32)

    dow = dates.dayofweek.to_numpy(dtype=np.float32)
    month = dates.month.to_numpy(dtype=np.float32)
    eps = 1e-3

    cursor = 0
    for i in range(n_cust):
        e = pd.Series(e_matrix[i], dtype=np.float64)
        w = pd.Series(w_matrix[i], dtype=np.float64)

        e_miss = e.isna().astype(np.float32)
        e_zero = (e.fillna(-1.0) == 0.0).astype(np.float32)
        w_miss = w.isna().astype(np.float32)

        # Shift by 1 so baseline rolling stats only use prior days (strictly causal)
        e_prev = e.shift(1)
        w_prev = w.shift(1)

        e_r7_mean = e_prev.rolling(7, min_periods=1).mean()
        e_r7_std = e_prev.rolling(7, min_periods=2).std().fillna(0.0)
        e_r30_mean = e_prev.rolling(30, min_periods=3).mean()
        e_r30_std = e_prev.rolling(30, min_periods=3).std()
        e_r30_med = e_prev.rolling(30, min_periods=3).median()

        e_ratio_30 = e / (e_r30_mean + eps)
        e_z_30 = (e - e_r30_mean) / (e_r30_std + eps)
        e_zero_streak_7 = e_zero.rolling(7, min_periods=1).sum()
        e_pct_1d = ((e - e_prev) / (e_prev + eps)).clip(-5.0, 10.0)

        w_r7_mean = w_prev.rolling(7, min_periods=1).mean()
        w_r30_mean = w_prev.rolling(30, min_periods=3).mean()
        w_ratio_30 = w / (w_r30_mean + eps)

        ew_ratio = e / (w + eps)
        ew_prev_ratio = e_r30_mean / (w_r30_mean + eps)
        ew_ratio_vs_30 = ew_ratio / (ew_prev_ratio + eps)

        w_log_div = np.log1p(np.clip(w_ratio_30, 0.0, 50.0)) - np.log1p(np.clip(e_ratio_30, 0.0, 50.0))
        w_active_low_e = (
            ((e_ratio_30 < 0.55) | (e_zero > 0.5)) & (w_ratio_30 > 0.65)
        ).astype(np.float32)
        w_active_low_e = w_active_low_e.where(w.notna(), np.nan)

        sl = slice(warmup_days, n_days)
        end = cursor + keep_days

        feats = [
            e.to_numpy(dtype=np.float32)[sl],
            e_miss.to_numpy(dtype=np.float32)[sl],
            e_zero.to_numpy(dtype=np.float32)[sl],
            e_r7_mean.to_numpy(dtype=np.float32)[sl],
            e_r7_std.to_numpy(dtype=np.float32)[sl],
            e_r30_mean.to_numpy(dtype=np.float32)[sl],
            e_r30_med.to_numpy(dtype=np.float32)[sl],
            e_ratio_30.to_numpy(dtype=np.float32)[sl],
            e_z_30.to_numpy(dtype=np.float32)[sl],
            e_zero_streak_7.to_numpy(dtype=np.float32)[sl],
            e_pct_1d.to_numpy(dtype=np.float32)[sl],
            dow[sl],
            month[sl],
            w.to_numpy(dtype=np.float32)[sl],
            w_miss.to_numpy(dtype=np.float32)[sl],
            w_r7_mean.to_numpy(dtype=np.float32)[sl],
            w_r30_mean.to_numpy(dtype=np.float32)[sl],
            w_ratio_30.to_numpy(dtype=np.float32)[sl],
            ew_ratio.to_numpy(dtype=np.float32)[sl],
            ew_ratio_vs_30.to_numpy(dtype=np.float32)[sl],
            w_log_div.to_numpy(dtype=np.float32)[sl],
            w_active_low_e.to_numpy(dtype=np.float32)[sl],
        ]

        for col_idx, arr in enumerate(feats):
            # Replace infinities with NaN for native XGBoost missing handling
            cleaned = np.where(np.isfinite(arr), arr, np.nan)
            x_all[cursor:end, col_idx] = cleaned

        y_all[cursor:end] = labels[i, sl]
        cust_idx[cursor:end] = i
        cursor = end

    return x_all, y_all, cust_idx


def split_customers(
    customer_has_theft: np.ndarray,
    seed: int,
) -> Tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Stratified 60/20/20 customer-level split (zero customer overlap)."""
    indices = np.arange(len(customer_has_theft))

    sss_test = StratifiedShuffleSplit(n_splits=1, test_size=0.20, random_state=seed)
    train_val_idx, test_idx = next(sss_test.split(indices, customer_has_theft))

    sss_val = StratifiedShuffleSplit(n_splits=1, test_size=0.25, random_state=seed + 1)
    tr_rel, va_rel = next(sss_val.split(train_val_idx, customer_has_theft[train_val_idx]))
    train_idx = train_val_idx[tr_rel]
    val_idx = train_val_idx[va_rel]

    # Assert strict disjointness
    assert set(train_idx).isdisjoint(val_idx)
    assert set(train_idx).isdisjoint(test_idx)
    assert set(val_idx).isdisjoint(test_idx)
    return train_idx, val_idx, test_idx


def _find_best_f1_threshold(y_true: np.ndarray, probs: np.ndarray) -> float:
    best_thr = 0.5
    best_f1 = -1.0
    for thr in np.linspace(0.10, 0.90, 81):
        score = f1_score(y_true, (probs >= thr).astype(int), zero_division=0)
        if score > best_f1:
            best_f1 = float(score)
            best_thr = float(thr)
    return round(best_thr, 4)


def train_and_evaluate(
    x_train: np.ndarray,
    y_train: np.ndarray,
    x_val: np.ndarray,
    y_val: np.ndarray,
    x_test: np.ndarray,
    y_test: np.ndarray,
    seed: int,
) -> Dict[str, object]:
    """Trains XGBoost with early stopping on validation PR-AUC and reports held-out test metrics."""
    n_pos = int(np.sum(y_train == 1))
    n_neg = int(np.sum(y_train == 0))
    scale_pos_weight = float(n_neg / max(1, n_pos))

    model = xgb.XGBClassifier(
        objective="binary:logistic",
        eval_metric="aucpr",
        n_estimators=500,
        learning_rate=0.06,
        max_depth=5,
        min_child_weight=5,
        subsample=0.80,
        colsample_bytree=0.80,
        reg_lambda=2.0,
        scale_pos_weight=scale_pos_weight,
        tree_method="hist",
        random_state=seed,
        n_jobs=-1,
        early_stopping_rounds=40,
    )
    model.fit(
        x_train,
        y_train,
        eval_set=[(x_val, y_val)],
        verbose=False,
    )

    val_probs = model.predict_proba(x_val)[:, 1]
    test_probs = model.predict_proba(x_test)[:, 1]

    # Report both default threshold 0.50 and validation-tuned F1 threshold (never tuned on test!)
    preds_05 = (test_probs >= 0.50).astype(int)
    val_thr = _find_best_f1_threshold(y_val, val_probs)
    preds_vt = (test_probs >= val_thr).astype(int)

    pr_auc = float(average_precision_score(y_test, test_probs))
    return {
        "best_iteration": int(model.best_iteration),
        "scale_pos_weight": round(scale_pos_weight, 4),
        "pr_auc": round(pr_auc, 6),
        "threshold_0_50": {
            "precision": round(float(precision_score(y_test, preds_05, zero_division=0)), 6),
            "recall": round(float(recall_score(y_test, preds_05, zero_division=0)), 6),
            "f1": round(float(f1_score(y_test, preds_05, zero_division=0)), 6),
        },
        "val_tuned_threshold": {
            "threshold": val_thr,
            "precision": round(float(precision_score(y_test, preds_vt, zero_division=0)), 6),
            "recall": round(float(recall_score(y_test, preds_vt, zero_division=0)), 6),
            "f1": round(float(f1_score(y_test, preds_vt, zero_division=0)), 6),
        },
    }


def main() -> None:
    args = parse_args()
    print("=" * 78)
    print(DATASET_LABEL)
    print(f"Caveat: {UNDETECTED_THIEF_CAVEAT}")
    print("=" * 78)

    customer_ids, dates, original_e, load_stats = load_normal_sgcc_customers(
        csv_path=args.csv,
        min_valid_days=args.min_valid_days,
        min_mean_kwh=args.min_mean_kwh,
        max_customers=args.max_customers,
        seed=args.seed,
    )
    print(
        f"Loaded {load_stats['sampled_customers_used']} FLAG==0 customers "
        f"({load_stats['days_per_customer']} days each) from {args.csv}"
    )

    cfg = AttackConfig(
        seed=args.seed,
        warmup_days=args.warmup_days,
        theft_customer_rate=args.theft_customer_rate,
        honest_low_use_rate=args.honest_low_use_rate,
        min_attack_days=14,
        max_attack_days=45,
        water_missing_rate=0.05,
        water_leak_prob=0.25,
        water_disagree_prob=0.45,
    )

    scenario = prepare_base_scenario(customer_ids, original_e, cfg)
    labels = scenario["labels"]  # type: ignore[assignment]
    e_modified = scenario["e_modified"]  # type: ignore[assignment]
    customer_has_theft = scenario["customer_has_theft"]  # type: ignore[assignment]

    train_cust, val_cust, test_cust = split_customers(customer_has_theft, args.seed)
    print(
        f"Customer split (disjoint): train={len(train_cust)}, "
        f"val={len(val_cust)}, test={len(test_cust)}"
    )
    print(f"Day-level event counts (all days incl. warmup): {scenario['event_counts']}")

    elec_col_count = len(ELECTRICITY_FEATURES)
    results_by_noise: List[Dict[str, object]] = []
    summary_rows: List[Dict[str, object]] = []

    # Cache electricity-only result since electricity and split do not depend on water noise
    elec_only_result: Dict[str, object] | None = None

    for noise_sigma in args.noise_levels:
        w_matrix = synthesize_water_matrix(scenario, float(noise_sigma))
        x_all, y_all, cust_idx = build_features_table(
            e_matrix=e_modified,
            w_matrix=w_matrix,
            labels=labels,
            dates=dates,
            warmup_days=args.warmup_days,
        )

        tr_mask = np.isin(cust_idx, train_cust)
        va_mask = np.isin(cust_idx, val_cust)
        te_mask = np.isin(cust_idx, test_cust)

        if elec_only_result is None:
            elec_only_result = train_and_evaluate(
                x_all[tr_mask, :elec_col_count],
                y_all[tr_mask],
                x_all[va_mask, :elec_col_count],
                y_all[va_mask],
                x_all[te_mask, :elec_col_count],
                y_all[te_mask],
                seed=args.seed,
            )

        elec_water_result = train_and_evaluate(
            x_all[tr_mask],
            y_all[tr_mask],
            x_all[va_mask],
            y_all[va_mask],
            x_all[te_mask],
            y_all[te_mask],
            seed=args.seed,
        )

        entry = {
            "dataset_label": DATASET_LABEL,
            "water_noise_sigma": float(noise_sigma),
            "water_missing_fraction": round(float(np.mean(np.isnan(w_matrix))), 4),
            "test_rows": int(np.sum(te_mask)),
            "test_positive_rows": int(np.sum(y_all[te_mask] == 1)),
            "electricity_only": elec_only_result,
            "electricity_plus_water": elec_water_result,
        }
        results_by_noise.append(entry)

        for model_name, res in (
            ("electricity_only", elec_only_result),
            ("electricity_plus_water", elec_water_result),
        ):
            t05 = res["threshold_0_50"]  # type: ignore[index]
            tvt = res["val_tuned_threshold"]  # type: ignore[index]
            summary_rows.append(
                {
                    "dataset_label": DATASET_LABEL,
                    "water_noise_sigma": float(noise_sigma),
                    "model": model_name,
                    "pr_auc": res["pr_auc"],
                    "precision_05": t05["precision"],
                    "recall_05": t05["recall"],
                    "f1_05": t05["f1"],
                    "val_threshold": tvt["threshold"],
                    "precision_val_thr": tvt["precision"],
                    "recall_val_thr": tvt["recall"],
                    "f1_val_thr": tvt["f1"],
                    "best_iteration": res["best_iteration"],
                }
            )

    summary_df = pd.DataFrame(summary_rows)
    print("\n" + DATASET_LABEL)
    print("Held-out test results (same customer split across every noise level):")
    print(summary_df.drop(columns=["dataset_label"]).to_string(index=False))

    payload = {
        "dataset_label": DATASET_LABEL,
        "caveat": UNDETECTED_THIEF_CAVEAT,
        "config": {
            "csv": str(args.csv),
            "seed": args.seed,
            "noise_levels": [float(n) for n in args.noise_levels],
            "warmup_days": args.warmup_days,
            "theft_customer_rate": args.theft_customer_rate,
            "honest_low_use_rate": args.honest_low_use_rate,
            "min_valid_days": args.min_valid_days,
            "min_mean_kwh": args.min_mean_kwh,
            "max_customers": args.max_customers,
        },
        "load_stats": load_stats,
        "split_counts": {
            "train_customers": len(train_cust),
            "val_customers": len(val_cust),
            "test_customers": len(test_cust),
        },
        "event_counts_all_days": scenario["event_counts"],
        "features": {
            "electricity_only": ELECTRICITY_FEATURES,
            "electricity_plus_water": ALL_FEATURES,
        },
        "results": results_by_noise,
    }

    args.out_json.parent.mkdir(parents=True, exist_ok=True)
    args.out_json.write_text(json.dumps(payload, indent=2), encoding="utf-8")
    args.out_csv.parent.mkdir(parents=True, exist_ok=True)
    summary_df.to_csv(args.out_csv, index=False)

    print(f"\nSaved JSON report: {args.out_json}")
    print(f"Saved CSV summary: {args.out_csv}")


if __name__ == "__main__":
    main()

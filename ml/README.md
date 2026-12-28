# EnerStryx XGBoost Training Pipeline (`ml/`)

Reproducible Python training pipeline for the 3-class (`0=normal`, `1=theft`, `2=overuse`) multi-utility XGBoost model used directly by `src/services/xgboostEngine.ts`.

## Dataset Note

All training, validation, and test records produced by this pipeline are **synthetic** hourly electricity + water smart-meter readings generated deterministically with a fixed random seed (`42`). No Pecan Street or SGCC training data is used.

The generator intentionally includes:
- Vacant / away homes (low power and low water)
- Vacant homes with minor leaks or garden irrigation bursts
- Full meter bypass theft (active water, near-zero electricity)
- Partial bypass / shunt / CT tamper theft (meter still reports 4–28% of real load)
- Low-water theft (occupied theft overlapping with vacant homes)
- Legitimate high-power bursts (EV charging, heat pump, dryer overlapping with overuse)
- Sustained and borderline sanctioned load overuse (with crypto/heavy-machinery signatures)
- Gaussian/log-normal measurement noise across power, water, voltage, and power factor

## Setup

```bash
python3 -m venv ml/.venv
source ml/.venv/bin/activate
pip install -r ml/requirements.txt
```

## Run Steps

1. **Generate synthetic hourly AMI data** (240 households × 7 days × 24 hours = 40,320 rows, fixed seed `42`):
   ```bash
   python3 ml/generate_data.py
   ```
   Output: `ml/data/synthetic_ami.csv` (gitignored).

2. **Train XGBoost and export app artifacts** (household-level 60/20/20 split, validation-only early stopping):
   ```bash
   python3 ml/train_xgboost.py
   ```
   Outputs:
   - `src/model/model.json` — all boosted trees up to `best_iteration`, verified per-class margin `baseScores`, and exact `featureOrder`
   - `src/model/metrics.json` — held-out test accuracy, macro/weighted F1, per-class precision/recall/F1, ROC-AUC, confusion matrix, gain feature importance, tree/sample counts, and an electricity-only baseline evaluated on the exact same household split
   - `ml/parity_fixtures.json` — 100 diverse test rows with Python XGBoost expected margins, probabilities, and classes

3. **Verify Python ↔ TypeScript prediction parity on 100 rows**:
   ```bash
   python3 ml/test_parity.py
   ```
   (Or run only the TypeScript verifier: `npx tsx ml/verify_ts_parity.ts`.)

## Feature Parity

`ml/train_xgboost.py` computes the exact same 10 features (names, order, rounding, and formulas) as `extractXGBoostFeatures` in `src/services/xgboostEngine.ts`:

`f0_power_kw`, `f1_water_lph`, `f2_sanctioned_kw`, `f3_load_ratio`, `f4_oci_index`, `f5_cross_utility_divergence`, `f6_diurnal_deviation`, `f7_consecutive_overuse_hrs`, `f8_voltage_stability_idx`, `f9_power_factor`.

TypeScript evaluates split conditions using IEEE 754 `float32` (`Math.fround`) to match XGBoost's C++ inference exactly, and computes real cover-weighted Saabas tree-path contributions whose sum plus the class base score equals the exact raw margin.

## Semi-Synthetic SGCC Benchmark (`ml/sgcc_semisynthetic.py`)

Standalone evaluation script (**does not modify `src/model/*` or the app**). All outputs are labelled:
`"semi-synthetic: real SGCC electricity, synthetic water and theft"`.

- Uses only SGCC customers originally labelled normal (`FLAG == 0`); note that some may still be undetected thieves.
- Generates daily water from each customer's original electricity consumption (household differences, strong noise, leaks, missing days, and disagreement windows).
- Injects electricity-only theft (partial reduction, zero periods, random scaling) while leaving water unchanged, alongside honest low-use windows (vacancy and energy saving).
- Splits strictly by customer and compares `electricity_only` vs. `electricity_plus_water` XGBoost across water noise levels using precision, recall, F1, and PR-AUC.

```bash
python3 ml/sgcc_semisynthetic.py \
  --csv /path/to/sgcc/data.csv \
  --noise-levels 0.25 0.50 0.80 1.20 \
  --out-json ml/data/sgcc_semisynthetic_results.json \
  --out-csv ml/data/sgcc_semisynthetic_summary.csv
```


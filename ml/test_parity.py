#!/usr/bin/env python3
"""
End-to-end parity test verifying that the TypeScript inference engine in
src/services/xgboostEngine.ts matches Python XGBoost predictions on 100 held-out rows.

Usage:
    python3 ml/test_parity.py
"""

from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

import numpy as np
import xgboost as xgb

from train_xgboost import CLASS_LABELS, FEATURE_ORDER, extract_features_row


def main() -> None:
    repo_root = Path(__file__).resolve().parent.parent
    fixtures_path = repo_root / "ml" / "parity_fixtures.json"
    model_path = repo_root / "src" / "model" / "model.json"

    if not fixtures_path.exists():
        raise FileNotFoundError(
            f"Missing {fixtures_path}. Run `python3 ml/train_xgboost.py` first."
        )
    if not model_path.exists():
        raise FileNotFoundError(
            f"Missing {model_path}. Run `python3 ml/train_xgboost.py` first."
        )

    fixtures = json.loads(fixtures_path.read_text(encoding="utf-8"))
    model_artifact = json.loads(model_path.read_text(encoding="utf-8"))
    rows = fixtures["rows"]
    assert len(rows) == 100, f"Expected 100 parity rows, got {len(rows)}"

    # Sanity-check exported Python feature extraction against stored expectedFeatures
    max_py_feat_diff = 0.0
    for row in rows:
        inp = row["input"]
        computed = extract_features_row(
            power_kw=inp["powerKw"],
            water_lph=inp["waterLph"],
            sanctioned_load_kw=inp["sanctionedLoadKw"],
            consecutive_overuse_hours=inp["consecutiveOveruseHours"],
            hour_of_day=inp["hourOfDay"],
            voltage_v=inp["voltageV"],
            power_factor=inp["powerFactor"],
        )
        for f in FEATURE_ORDER:
            diff = abs(float(np.float32(computed[f])) - float(np.float32(row["expectedFeatures"][f])))
            max_py_feat_diff = max(max_py_feat_diff, diff)

    print(
        f"Loaded {len(rows)} rows | model.json: {model_artifact['totalTrees']} trees "
        f"(xgboost {xgb.__version__}) | max Python feature check diff: {max_py_feat_diff:.2e}"
    )

    # Execute TypeScript verifier against src/services/xgboostEngine.ts
    result = subprocess.run(
        ["npx", "--no-install", "tsx", str(repo_root / "ml" / "verify_ts_parity.ts")],
        cwd=str(repo_root),
        text=True,
        capture_output=True,
        check=False,
    )
    print(result.stdout, end="")
    if result.stderr:
        print(result.stderr, file=sys.stderr, end="")
    if result.returncode != 0:
        sys.exit(result.returncode)


if __name__ == "__main__":
    main()

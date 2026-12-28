#!/usr/bin/env python3
"""
Train a real 3-class XGBoost model (multi:softprob) on synthetic hourly AMI data
and export portable JSON artifacts consumed directly by the TypeScript web app:
  - src/model/model.json   (all trees at best_iteration, per-class base scores, feature order)
  - src/model/metrics.json (held-out test metrics, confusion matrix, ROC-AUC, gain importance,
                            tree & sample counts, and an electricity-only baseline on the same split)

Key guarantees:
  * Exact feature names & formulas matching extractXGBoostFeatures in src/services/xgboostEngine.ts
  * Household-level stratified train / validation / test split (no household leakage across splits)
  * Early stopping uses ONLY the validation set; test set is strictly held out until final scoring
  * Per-class raw-margin base scores verified directly against XGBoost's output_margin predictions
  * Also writes ml/parity_fixtures.json with 100 diverse rows for Python <-> TypeScript parity verification
"""

from __future__ import annotations

import argparse
import json
import math
import time
from datetime import datetime, timezone
from decimal import Decimal, ROUND_HALF_UP
from pathlib import Path
from typing import Dict, List, Tuple

import numpy as np
import pandas as pd
import xgboost as xgb
from sklearn.metrics import (
    accuracy_score,
    confusion_matrix,
    f1_score,
    log_loss,
    precision_recall_fscore_support,
    roc_auc_score,
)
from sklearn.model_selection import train_test_split

from generate_data import DEFAULT_SEED, generate_dataset

CLASS_LABELS = ["normal", "theft", "overuse"]

# MUST match extractXGBoostFeatures key order and formulas in src/services/xgboostEngine.ts
FEATURE_ORDER = [
    "f0_power_kw",
    "f1_water_lph",
    "f2_sanctioned_kw",
    "f3_load_ratio",
    "f4_oci_index",
    "f5_cross_utility_divergence",
    "f6_diurnal_deviation",
    "f7_consecutive_overuse_hrs",
    "f8_voltage_stability_idx",
    "f9_power_factor",
]

ELECTRICITY_ONLY_FEATURES = [
    "f0_power_kw",
    "f2_sanctioned_kw",
    "f3_load_ratio",
    "f6_diurnal_deviation",
    "f7_consecutive_overuse_hrs",
    "f8_voltage_stability_idx",
    "f9_power_factor",
]

NO_VOLTAGE_PF_FEATURES = [
    f for f in FEATURE_ORDER if f not in ("f8_voltage_stability_idx", "f9_power_factor")
]


def round_js(value: float, decimals: int) -> float:
    """Match JavaScript Number(x.toFixed(decimals)) using the exact IEEE 754 binary64 float."""
    quant = Decimal("1") if decimals == 0 else Decimal("1." + "0" * decimals)
    return float(Decimal.from_float(float(value)).quantize(quant, rounding=ROUND_HALF_UP))


def extract_features_row(
    power_kw: float,
    water_lph: float,
    sanctioned_load_kw: float,
    consecutive_overuse_hours: float = 0.0,
    hour_of_day: int = 12,
    voltage_v: float = 230.0,
    power_factor: float = 0.95,
) -> Dict[str, float]:
    """Exact Python mirror of extractXGBoostFeatures in src/services/xgboostEngine.ts."""
    p = max(0.0, float(power_kw))
    w = max(0.0, float(water_lph))
    s = max(0.5, float(sanctioned_load_kw))
    consec = float(consecutive_overuse_hours)
    hour = int(hour_of_day)
    volt = float(voltage_v)
    pf = float(power_factor)

    load_ratio = round_js(p / s, 3)

    safe_p = max(p, 0.05)
    oci_index = round_js(w / safe_p, 2)

    expected_diurnal_factor = 0.85 if ((7 <= hour <= 9) or (18 <= hour <= 22)) else 0.35
    expected_power = s * 0.5 * expected_diurnal_factor
    diurnal_deviation = round_js(abs(p - expected_power), 2)

    norm_water = min(1.0, w / 45.0)
    norm_power = min(1.0, p / s)
    divergence = round_js(norm_water - norm_power, 3)

    voltage_stability_idx = round_js(abs(volt - 230.0) / 230.0, 3)

    return {
        "f0_power_kw": p,
        "f1_water_lph": w,
        "f2_sanctioned_kw": s,
        "f3_load_ratio": load_ratio,
        "f4_oci_index": oci_index,
        "f5_cross_utility_divergence": divergence,
        "f6_diurnal_deviation": diurnal_deviation,
        "f7_consecutive_overuse_hrs": consec,
        "f8_voltage_stability_idx": voltage_stability_idx,
        "f9_power_factor": pf,
    }


def extract_features_df(df: pd.DataFrame) -> pd.DataFrame:
    records = [
        extract_features_row(
            power_kw=row.power_kw,
            water_lph=row.water_lph,
            sanctioned_load_kw=row.sanctioned_load_kw,
            consecutive_overuse_hours=row.consecutive_overuse_hours,
            hour_of_day=row.hour_of_day,
            voltage_v=row.voltage_v,
            power_factor=row.power_factor,
        )
        for row in df.itertuples(index=False)
    ]
    return pd.DataFrame(records, columns=FEATURE_ORDER, dtype=np.float32)


def split_by_household(
    df: pd.DataFrame, seed: int
) -> Tuple[pd.DataFrame, pd.DataFrame, pd.DataFrame, Dict[str, int]]:
    """
    Split unique households 60% train / 20% val / 20% test, stratified by household archetype
    so every split contains all classes and household regimes with zero overlap.
    """
    hh_table = df.groupby("household_id", as_index=False)["archetype"].first()

    # Fallback gracefully if a tiny custom dataset has <2 households per archetype
    strat_col = hh_table["archetype"]
    if (strat_col.value_counts() < 3).any():
        strat_col = df.groupby("household_id")["label"].agg(lambda s: int(s.mode().iloc[0])).reindex(
            hh_table["household_id"]
        )
    if (strat_col.value_counts() < 3).any():
        strat_col = None

    hh_train, hh_temp = train_test_split(
        hh_table["household_id"].values,
        test_size=0.40,
        random_state=seed,
        stratify=strat_col.values if strat_col is not None else None,
    )

    temp_df = hh_table[hh_table["household_id"].isin(hh_temp)].copy()
    temp_strat = temp_df["archetype"]
    if (temp_strat.value_counts() < 2).any():
        temp_strat = None

    hh_val, hh_test = train_test_split(
        temp_df["household_id"].values,
        test_size=0.50,
        random_state=seed,
        stratify=temp_strat.values if temp_strat is not None else None,
    )

    train_set, val_set, test_set = set(hh_train), set(hh_val), set(hh_test)
    assert train_set.isdisjoint(val_set)
    assert train_set.isdisjoint(test_set)
    assert val_set.isdisjoint(test_set)

    df_train = df[df["household_id"].isin(train_set)].reset_index(drop=True)
    df_val = df[df["household_id"].isin(val_set)].reset_index(drop=True)
    df_test = df[df["household_id"].isin(test_set)].reset_index(drop=True)

    counts = {
        "householdsTotal": int(len(hh_table)),
        "householdsTrain": int(len(train_set)),
        "householdsVal": int(len(val_set)),
        "householdsTest": int(len(test_set)),
    }
    return df_train, df_val, df_test, counts


def evaluate_tree_compact(tree: Dict[str, object], row_f32: np.ndarray) -> float:
    """Evaluate an exported compact tree using IEEE float32 semantics."""
    left_children = tree["leftChildren"]
    right_children = tree["rightChildren"]
    split_indices = tree["splitIndices"]
    split_conditions = tree["splitConditions"]
    default_left = tree["defaultLeft"]
    base_weights = tree["baseWeights"]

    node = 0
    while True:
        left = left_children[node]
        if left == -1:
            return float(base_weights[node])
        feat_idx = split_indices[node]
        val = float(row_f32[feat_idx])
        if math.isnan(val):
            node = left if default_left[node] else right_children[node]
        elif np.float32(val) < np.float32(split_conditions[node]):
            node = left
        else:
            node = right_children[node]


def export_model_json(
    model: xgb.XGBClassifier,
    X_sample: np.ndarray,
    output_path: Path,
    hyperparams: Dict[str, object],
    seed: int,
) -> Dict[str, object]:
    """Export all trees up to best_iteration, exact margin baseScores, and feature order."""
    booster = model.get_booster()
    best_iter = getattr(model, "best_iteration", None)
    if best_iter is None:
        boosting_rounds = int(hyperparams["nEstimators"])
        best_iter = boosting_rounds - 1
    else:
        best_iter = int(best_iter)
        boosting_rounds = best_iter + 1

    output_path.parent.mkdir(parents=True, exist_ok=True)
    raw_dump_path = output_path.parent / "_tmp_xgb_raw.json"
    booster.save_model(str(raw_dump_path))
    raw_model = json.loads(raw_dump_path.read_text(encoding="utf-8"))
    raw_dump_path.unlink(missing_ok=True)

    gbtree = raw_model["learner"]["gradient_booster"]["model"]
    raw_trees = gbtree["trees"]
    tree_info = gbtree.get("tree_info", [i % 3 for i in range(len(raw_trees))])

    num_class = len(CLASS_LABELS)
    keep_count = boosting_rounds * num_class
    exported_trees: List[Dict[str, object]] = []

    for i in range(min(keep_count, len(raw_trees))):
        t = raw_trees[i]
        # Build a clean per-node value array: internal nodes keep base_weights (cover-weighted mean
        # for real Saabas path contributions); leaf nodes keep their exact leaf output stored in
        # base_weights[node] (or split_conditions[node] in older XGBoost dumps).
        left_children = [int(v) for v in t["left_children"]]
        right_children = [int(v) for v in t["right_children"]]
        split_indices = [int(v) for v in t["split_indices"]]
        split_conditions = [float(v) for v in t["split_conditions"]]
        default_left = [bool(int(v)) for v in t["default_left"]]
        raw_base_weights = [float(v) for v in t.get("base_weights", [])]

        base_weights: List[float] = []
        for node_idx, left in enumerate(left_children):
            if left == -1:
                # For leaves, XGBoost 2.x/3.x stores the leaf value in split_conditions[node_idx]
                base_weights.append(float(split_conditions[node_idx]))
            else:
                if node_idx < len(raw_base_weights):
                    base_weights.append(float(raw_base_weights[node_idx]))
                else:
                    base_weights.append(0.0)

        exported_trees.append(
            {
                "id": i,
                "round": i // num_class,
                "classIndex": int(tree_info[i]),
                "leftChildren": left_children,
                "rightChildren": right_children,
                "splitIndices": split_indices,
                "splitConditions": split_conditions,
                "defaultLeft": default_left,
                "baseWeights": base_weights,
            }
        )

    # Derive exact margin-space base score per class directly from XGBoost's output_margin
    # so there is zero version ambiguity across XGBoost 2.x / 3.x base_score serialization.
    d_sample = xgb.DMatrix(X_sample[:5], feature_names=FEATURE_ORDER)
    xgb_margins = booster.predict(
        d_sample,
        output_margin=True,
        iteration_range=(0, boosting_rounds),
    )
    tree_sums = np.zeros_like(xgb_margins, dtype=np.float64)
    for row_idx in range(len(X_sample[:5])):
        row_f32 = X_sample[row_idx].astype(np.float32)
        for tree in exported_trees:
            c = int(tree["classIndex"])
            tree_sums[row_idx, c] += evaluate_tree_compact(tree, row_f32)

    base_score_matrix = xgb_margins.astype(np.float64) - tree_sums
    base_scores = [float(v) for v in base_score_matrix.mean(axis=0)]
    max_base_spread = float(np.max(np.abs(base_score_matrix - np.array(base_scores))))
    if max_base_spread > 1e-4:
        raise RuntimeError(f"Base score verification failed (spread={max_base_spread:.6g})")

    # Verify raw root-mean consistency isn't distorting tree leaves
    # (XGBoost internal base_weights for internal nodes are already in tree delta units scaled by eta?
    # Note: in XGBoost base_weights are stored *unscaled* or *scaled* depending on version;
    # we calibrate each internal node's value bottom-up from sum_children cover weighting right here
    # so internal node values ALWAYS live in the exact same leaf-output units as leaves!)
    for i, t_exp in enumerate(exported_trees):
        raw_t = raw_trees[i]
        covers = [float(v) for v in raw_t.get("sum_hessian", [])]
        left_c = t_exp["leftChildren"]
        right_c = t_exp["rightChildren"]
        vals = list(t_exp["baseWeights"])
        if len(covers) == len(left_c):
            for node_idx in range(len(left_c) - 1, -1, -1):
                if left_c[node_idx] != -1:
                    l_idx = left_c[node_idx]
                    r_idx = right_c[node_idx]
                    l_cov = max(covers[l_idx], 0.0)
                    r_cov = max(covers[r_idx], 0.0)
                    denom = l_cov + r_cov
                    if denom > 0.0:
                        vals[node_idx] = (vals[l_idx] * l_cov + vals[r_idx] * r_cov) / denom
                    else:
                        vals[node_idx] = 0.5 * (vals[l_idx] + vals[r_idx])
            t_exp["baseWeights"] = vals

    artifact: Dict[str, object] = {
        "schemaVersion": 1,
        "modelName": "XGBoost Multi-Source GBDT",
        "modelVersion": f"xgb-{xgb.__version__}-synthetic",
        "dataset": "synthetic",
        "objective": "multi:softprob",
        "numClass": num_class,
        "classLabels": CLASS_LABELS,
        "featureOrder": FEATURE_ORDER,
        "baseScores": [round(v, 8) for v in base_scores],
        "bestIteration": best_iter,
        "boostingRounds": boosting_rounds,
        "totalTrees": len(exported_trees),
        "hyperparameters": hyperparams,
        "xgboostVersion": xgb.__version__,
        "randomSeed": seed,
        "contributionMethod": "saabas_path_cover_weighted",
        "trees": exported_trees,
    }

    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(json.dumps(artifact, separators=(",", ":")), encoding="utf-8")
    return artifact


def compute_classification_metrics(
    y_true: np.ndarray,
    probs: np.ndarray,
    vacant_mask: np.ndarray | None = None,
) -> Dict[str, object]:
    y_pred = np.argmax(probs, axis=1)
    acc = float(accuracy_score(y_true, y_pred))
    macro_f1 = float(f1_score(y_true, y_pred, average="macro", zero_division=0))
    weighted_f1 = float(f1_score(y_true, y_pred, average="weighted", zero_division=0))
    ll = float(log_loss(y_true, probs, labels=[0, 1, 2]))

    precision, recall, f1, support = precision_recall_fscore_support(
        y_true, y_pred, labels=[0, 1, 2], zero_division=0
    )
    per_class = {
        name: {
            "precision": round(float(precision[i]), 6),
            "recall": round(float(recall[i]), 6),
            "f1": round(float(f1[i]), 6),
            "support": int(support[i]),
        }
        for i, name in enumerate(CLASS_LABELS)
    }

    cm = [[int(x) for x in row] for row in confusion_matrix(y_true, y_pred, labels=[0, 1, 2])]

    y_onehot = np.eye(3)[y_true]
    roc_per_class: Dict[str, float] = {}
    for i, name in enumerate(CLASS_LABELS):
        roc_per_class[name] = round(float(roc_auc_score(y_onehot[:, i], probs[:, i])), 6)
    roc_macro = float(roc_auc_score(y_onehot, probs, multi_class="ovr", average="macro"))
    roc_weighted = float(roc_auc_score(y_onehot, probs, multi_class="ovr", average="weighted"))

    vacant_false_alarm_rate = None
    vacant_suppression_rate = None
    if vacant_mask is not None and int(vacant_mask.sum()) > 0:
        vac_preds = y_pred[vacant_mask]
        vacant_false_alarm_rate = round(float(np.mean(vac_preds != 0)), 6)
        vacant_suppression_rate = round(float(1.0 - vacant_false_alarm_rate), 6)

    return {
        "accuracy": round(acc, 6),
        "macroF1": round(macro_f1, 6),
        "weightedF1": round(weighted_f1, 6),
        "logLoss": round(ll, 6),
        "rocAuc": {
            "macroOvr": round(roc_macro, 6),
            "weightedOvr": round(roc_weighted, 6),
            "perClass": roc_per_class,
        },
        "perClass": per_class,
        "confusionMatrix": cm,
        "vacantFalseAlarmRate": vacant_false_alarm_rate,
        "vacantFalseAlarmSuppressionRate": vacant_suppression_rate,
    }


def extract_feature_importance(booster: xgb.Booster, feature_order: List[str]) -> List[Dict[str, object]]:
    gain_raw = booster.get_score(importance_type="total_gain")
    weight_raw = booster.get_score(importance_type="weight")
    cover_raw = booster.get_score(importance_type="total_cover")

    total_gain = sum(float(gain_raw.get(f, 0.0)) for f in feature_order)
    rows: List[Dict[str, object]] = []
    for f in feature_order:
        g = float(gain_raw.get(f, 0.0))
        pct = (g / total_gain * 100.0) if total_gain > 0.0 else 0.0
        rows.append(
            {
                "featureKey": f,
                "gain": round(pct, 4),
                "gainRaw": round(g, 4),
                "weight": int(round(float(weight_raw.get(f, 0.0)))),
                "cover": round(float(cover_raw.get(f, 0.0)), 2),
            }
        )
    rows.sort(key=lambda item: float(item["gain"]), reverse=True)
    return rows


def build_parity_fixtures(
    df_test: pd.DataFrame,
    X_test: pd.DataFrame,
    model: xgb.XGBClassifier,
    output_path: Path,
    count: int = 100,
    seed: int = DEFAULT_SEED,
) -> None:
    """Save 100 diverse test rows with exact Python XGBoost margins & probabilities."""
    rng = np.random.default_rng(seed + 101)
    # Sample proportionally across all scenarios present in the test split
    selected_indices: List[int] = []
    scenarios = sorted(df_test["scenario"].unique().tolist())
    per_scenario = max(1, count // max(len(scenarios), 1))
    for sc in scenarios:
        idxs = df_test.index[df_test["scenario"] == sc].to_numpy()
        take = min(len(idxs), per_scenario)
        selected_indices.extend(rng.choice(idxs, size=take, replace=False).tolist())

    remaining = [i for i in range(len(df_test)) if i not in set(selected_indices)]
    if len(selected_indices) < count and remaining:
        extra = rng.choice(remaining, size=min(count - len(selected_indices), len(remaining)), replace=False)
        selected_indices.extend(extra.tolist())
    selected_indices = selected_indices[:count]

    booster = model.get_booster()
    boosting_rounds = int(model.best_iteration) + 1 if model.best_iteration is not None else model.n_estimators
    X_sub = X_test.iloc[selected_indices].to_numpy(dtype=np.float32)
    d_sub = xgb.DMatrix(X_sub, feature_names=FEATURE_ORDER)
    margins = booster.predict(d_sub, output_margin=True, iteration_range=(0, boosting_rounds))
    probs = booster.predict(d_sub, output_margin=False, iteration_range=(0, boosting_rounds))

    rows: List[Dict[str, object]] = []
    for k, idx in enumerate(selected_indices):
        r = df_test.iloc[idx]
        pred_idx = int(np.argmax(probs[k]))
        rows.append(
            {
                "input": {
                    "powerKw": float(r["power_kw"]),
                    "waterLph": float(r["water_lph"]),
                    "sanctionedLoadKw": float(r["sanctioned_load_kw"]),
                    "consecutiveOveruseHours": int(r["consecutive_overuse_hours"]),
                    "hourOfDay": int(r["hour_of_day"]),
                    "voltageV": float(r["voltage_v"]),
                    "powerFactor": float(r["power_factor"]),
                },
                "expectedFeatures": {f: float(X_sub[k, fi]) for fi, f in enumerate(FEATURE_ORDER)},
                "expectedMargins": [float(v) for v in margins[k]],
                "expectedProbabilities": [float(v) for v in probs[k]],
                "expectedClass": CLASS_LABELS[pred_idx],
                "trueLabel": CLASS_LABELS[int(r["label"])],
                "scenario": str(r["scenario"]),
            }
        )

    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(
        json.dumps(
            {
                "xgboostVersion": xgb.__version__,
                "boostingRounds": boosting_rounds,
                "featureOrder": FEATURE_ORDER,
                "rows": rows,
            },
            indent=2,
        ),
        encoding="utf-8",
    )


def main() -> None:
    repo_root = Path(__file__).resolve().parent.parent
    parser = argparse.ArgumentParser(description="Train multi-class XGBoost model on synthetic AMI data.")
    parser.add_argument(
        "--data",
        type=Path,
        default=repo_root / "ml" / "data" / "synthetic_ami.csv",
        help="Path to synthetic CSV (generated automatically if missing).",
    )
    parser.add_argument("--households", type=int, default=240)
    parser.add_argument("--days", type=int, default=7)
    parser.add_argument("--seed", type=int, default=DEFAULT_SEED)
    parser.add_argument("--model-out", type=Path, default=repo_root / "src" / "model" / "model.json")
    parser.add_argument("--metrics-out", type=Path, default=repo_root / "src" / "model" / "metrics.json")
    parser.add_argument("--fixtures-out", type=Path, default=repo_root / "ml" / "parity_fixtures.json")
    args = parser.parse_args()

    if args.data.exists():
        df = pd.read_csv(args.data)
        print(f"Loaded {len(df):,} rows from {args.data}")
    else:
        print(f"Data file {args.data} not found; generating synthetic dataset (seed={args.seed})...")
        df = generate_dataset(num_households=args.households, days=args.days, seed=args.seed)
        args.data.parent.mkdir(parents=True, exist_ok=True)
        df.to_csv(args.data, index=False)

    df_train, df_val, df_test, hh_counts = split_by_household(df, seed=args.seed)
    print(
        f"Household split -> train: {hh_counts['householdsTrain']} hh ({len(df_train):,} rows), "
        f"val: {hh_counts['householdsVal']} hh ({len(df_val):,} rows), "
        f"test: {hh_counts['householdsTest']} hh ({len(df_test):,} rows)"
    )

    X_train = extract_features_df(df_train)
    y_train = df_train["label"].to_numpy(dtype=np.int32)
    X_val = extract_features_df(df_val)
    y_val = df_val["label"].to_numpy(dtype=np.int32)
    X_test = extract_features_df(df_test)
    y_test = df_test["label"].to_numpy(dtype=np.int32)

    hyperparams = {
        "nEstimators": 300,
        "learningRate": 0.08,
        "maxDepth": 4,
        "minChildWeight": 5.0,
        "subsample": 0.85,
        "colsampleByTree": 0.85,
        "regLambda": 2.0,
        "regAlpha": 0.1,
        "gamma": 0.1,
        "treeMethod": "hist",
        "earlyStoppingRounds": 25,
    }

    model = xgb.XGBClassifier(
        objective="multi:softprob",
        num_class=3,
        eval_metric="mlogloss",
        n_estimators=hyperparams["nEstimators"],
        learning_rate=hyperparams["learningRate"],
        max_depth=hyperparams["maxDepth"],
        min_child_weight=hyperparams["minChildWeight"],
        subsample=hyperparams["subsample"],
        colsample_bytree=hyperparams["colsampleByTree"],
        reg_lambda=hyperparams["regLambda"],
        reg_alpha=hyperparams["regAlpha"],
        gamma=hyperparams["gamma"],
        tree_method=hyperparams["treeMethod"],
        early_stopping_rounds=hyperparams["earlyStoppingRounds"],
        random_state=args.seed,
        n_jobs=1,
    )

    # Early stopping strictly on validation set
    model.fit(
        X_train,
        y_train,
        eval_set=[(X_val, y_val)],
        verbose=False,
    )

    best_iter = int(model.best_iteration)
    boosting_rounds = best_iter + 1
    best_val_loss = float(model.best_score)
    print(f"Trained multi-source XGBoost: best_iteration={best_iter} ({boosting_rounds} rounds, {boosting_rounds * 3} trees), val mlogloss={best_val_loss:.5f}")

    # Export model.json (all trees through best_iteration)
    artifact = export_model_json(
        model=model,
        X_sample=X_test.to_numpy(dtype=np.float32),
        output_path=args.model_out,
        hyperparams=hyperparams,
        seed=args.seed,
    )

    # Measure inference latency on held-out single rows (Python booster)
    booster = model.get_booster()
    d_test = xgb.DMatrix(X_test.to_numpy(dtype=np.float32), feature_names=FEATURE_ORDER)
    t0 = time.perf_counter()
    test_probs = booster.predict(d_test, iteration_range=(0, boosting_rounds))
    batch_ms = (time.perf_counter() - t0) * 1000.0
    per_row_ms = batch_ms / max(len(X_test), 1)

    vacant_mask = (df_test["archetype"] == "normal_vacant").to_numpy()
    test_metrics = compute_classification_metrics(y_test, test_probs, vacant_mask=vacant_mask)
    feature_importance = extract_feature_importance(booster, FEATURE_ORDER)

    # Real electricity-only baseline on the EXACT SAME household split for honest comparison
    baseline_model = xgb.XGBClassifier(
        objective="multi:softprob",
        num_class=3,
        eval_metric="mlogloss",
        n_estimators=hyperparams["nEstimators"],
        learning_rate=hyperparams["learningRate"],
        max_depth=hyperparams["maxDepth"],
        min_child_weight=hyperparams["minChildWeight"],
        subsample=hyperparams["subsample"],
        colsample_bytree=hyperparams["colsampleByTree"],
        reg_lambda=hyperparams["regLambda"],
        reg_alpha=hyperparams["regAlpha"],
        gamma=hyperparams["gamma"],
        tree_method=hyperparams["treeMethod"],
        early_stopping_rounds=hyperparams["earlyStoppingRounds"],
        random_state=args.seed,
        n_jobs=1,
    )
    baseline_model.fit(
        X_train[ELECTRICITY_ONLY_FEATURES],
        y_train,
        eval_set=[(X_val[ELECTRICITY_ONLY_FEATURES], y_val)],
        verbose=False,
    )
    base_rounds = int(baseline_model.best_iteration) + 1
    d_test_elec = xgb.DMatrix(
        X_test[ELECTRICITY_ONLY_FEATURES].to_numpy(dtype=np.float32),
        feature_names=ELECTRICITY_ONLY_FEATURES,
    )
    base_probs = baseline_model.get_booster().predict(d_test_elec, iteration_range=(0, base_rounds))
    baseline_metrics = compute_classification_metrics(y_test, base_probs, vacant_mask=vacant_mask)

    # Ablation model WITHOUT voltage stability index (f8) and power factor (f9)
    # on the EXACT SAME household split and validation-only early stopping
    no_vpf_model = xgb.XGBClassifier(
        objective="multi:softprob",
        num_class=3,
        eval_metric="mlogloss",
        n_estimators=hyperparams["nEstimators"],
        learning_rate=hyperparams["learningRate"],
        max_depth=hyperparams["maxDepth"],
        min_child_weight=hyperparams["minChildWeight"],
        subsample=hyperparams["subsample"],
        colsample_bytree=hyperparams["colsampleByTree"],
        reg_lambda=hyperparams["regLambda"],
        reg_alpha=hyperparams["regAlpha"],
        gamma=hyperparams["gamma"],
        tree_method=hyperparams["treeMethod"],
        early_stopping_rounds=hyperparams["earlyStoppingRounds"],
        random_state=args.seed,
        n_jobs=1,
    )
    no_vpf_model.fit(
        X_train[NO_VOLTAGE_PF_FEATURES],
        y_train,
        eval_set=[(X_val[NO_VOLTAGE_PF_FEATURES], y_val)],
        verbose=False,
    )
    no_vpf_rounds = int(no_vpf_model.best_iteration) + 1
    no_vpf_val_loss = float(no_vpf_model.best_score)
    d_test_no_vpf = xgb.DMatrix(
        X_test[NO_VOLTAGE_PF_FEATURES].to_numpy(dtype=np.float32),
        feature_names=NO_VOLTAGE_PF_FEATURES,
    )
    no_vpf_booster = no_vpf_model.get_booster()
    no_vpf_probs = no_vpf_booster.predict(d_test_no_vpf, iteration_range=(0, no_vpf_rounds))
    no_vpf_metrics = compute_classification_metrics(y_test, no_vpf_probs, vacant_mask=vacant_mask)
    no_vpf_importance = extract_feature_importance(no_vpf_booster, NO_VOLTAGE_PF_FEATURES)

    class_dist = {
        split_name: {
            CLASS_LABELS[c]: int((part["label"] == c).sum()) for c in (0, 1, 2)
        }
        for split_name, part in [("train", df_train), ("val", df_val), ("test", df_test)]
    }

    metrics_payload = {
        "schemaVersion": 1,
        "dataset": "synthetic",
        "datasetDescription": (
            f"Synthetic hourly electricity + water AMI dataset ({len(df):,} rows across "
            f"{hh_counts['householdsTotal']} households, seed={args.seed}), including vacant homes, "
            "vacant homes with leaks/irrigation, low-water theft, partial bypass theft, "
            "high-power legitimate use, sensor noise, and overlapping class boundaries. "
            "Overuse duration rule: power > 1.25 x sanctioned load (first hour = 0). "
            "Split by household (60/20/20)."
        ),
        "trainedAt": datetime.now(timezone.utc).isoformat(),
        "model": {
            "modelName": artifact["modelName"],
            "modelVersion": artifact["modelVersion"],
            "objective": "multi:softprob",
            "numClass": 3,
            "classLabels": CLASS_LABELS,
            "treeMethod": hyperparams["treeMethod"],
            "learningRate": hyperparams["learningRate"],
            "maxDepth": hyperparams["maxDepth"],
            "subsample": hyperparams["subsample"],
            "colsampleByTree": hyperparams["colsampleByTree"],
            "regLambda": hyperparams["regLambda"],
            "regAlpha": hyperparams["regAlpha"],
            "gamma": hyperparams["gamma"],
            "minChildWeight": hyperparams["minChildWeight"],
            "earlyStoppingRounds": hyperparams["earlyStoppingRounds"],
            "bestIteration": best_iter,
            "boostingRounds": boosting_rounds,
            "totalTrees": int(artifact["totalTrees"]),
            "xgboostVersion": xgb.__version__,
            "randomSeed": args.seed,
        },
        "samples": {
            "total": int(len(df)),
            "train": int(len(df_train)),
            "val": int(len(df_val)),
            "test": int(len(df_test)),
            **hh_counts,
            "classDistribution": class_dist,
        },
        "validationLogLoss": round(best_val_loss, 6),
        "pythonBatchPerRowMs": round(per_row_ms, 5),
        **test_metrics,
        "featureImportance": feature_importance,
        "withoutVoltageAndPowerFactor": {
            "featuresUsed": NO_VOLTAGE_PF_FEATURES,
            "excludedFeatures": ["f8_voltage_stability_idx", "f9_power_factor"],
            "bestIteration": int(no_vpf_model.best_iteration),
            "boostingRounds": no_vpf_rounds,
            "totalTrees": no_vpf_rounds * 3,
            "validationLogLoss": round(no_vpf_val_loss, 6),
            **no_vpf_metrics,
            "featureImportance": no_vpf_importance,
        },
        "electricityOnlyBaseline": {
            "featuresUsed": ELECTRICITY_ONLY_FEATURES,
            "boostingRounds": base_rounds,
            "totalTrees": base_rounds * 3,
            **baseline_metrics,
        },
    }

    args.metrics_out.parent.mkdir(parents=True, exist_ok=True)
    args.metrics_out.write_text(json.dumps(metrics_payload, indent=2), encoding="utf-8")

    build_parity_fixtures(
        df_test=df_test,
        X_test=X_test,
        model=model,
        output_path=args.fixtures_out,
        count=100,
        seed=args.seed,
    )

    print(f"Saved model   -> {args.model_out} ({args.model_out.stat().st_size / 1024:.1f} KB)")
    print(f"Saved metrics -> {args.metrics_out}")
    print(f"Saved parity  -> {args.fixtures_out} (100 test rows)")
    print(
        f"Test Accuracy: {test_metrics['accuracy'] * 100:.2f}% | "
        f"Theft P/R/F1: {test_metrics['perClass']['theft']['precision'] * 100:.2f}% / "
        f"{test_metrics['perClass']['theft']['recall'] * 100:.2f}% / "
        f"{test_metrics['perClass']['theft']['f1'] * 100:.2f}% | "
        f"Theft ROC-AUC: {test_metrics['rocAuc']['perClass']['theft']:.4f} | "
        f"Vacant FAR: {test_metrics['vacantFalseAlarmRate'] * 100:.2f}%"
    )
    print(
        f"No V/PF ablation Acc: {no_vpf_metrics['accuracy'] * 100:.2f}% | "
        f"Theft P/R/F1: {no_vpf_metrics['perClass']['theft']['precision'] * 100:.2f}% / "
        f"{no_vpf_metrics['perClass']['theft']['recall'] * 100:.2f}% / "
        f"{no_vpf_metrics['perClass']['theft']['f1'] * 100:.2f}% | "
        f"Theft ROC-AUC: {no_vpf_metrics['rocAuc']['perClass']['theft']:.4f} | "
        f"Vacant FAR: {no_vpf_metrics['vacantFalseAlarmRate'] * 100:.2f}%"
    )
    print(
        f"Elec-only baseline Acc: {baseline_metrics['accuracy'] * 100:.2f}% | "
        f"Theft P/R/F1: {baseline_metrics['perClass']['theft']['precision'] * 100:.2f}% / "
        f"{baseline_metrics['perClass']['theft']['recall'] * 100:.2f}% / "
        f"{baseline_metrics['perClass']['theft']['f1'] * 100:.2f}% | "
        f"Vacant FAR: {baseline_metrics['vacantFalseAlarmRate'] * 100:.2f}%"
    )


if __name__ == "__main__":
    main()

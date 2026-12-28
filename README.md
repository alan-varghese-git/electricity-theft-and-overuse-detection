# VoltWatch: Electricity Theft & Overuse Detection Using Multi-Source Data

A software-based smart grid monitoring platform designed to simultaneously detect **electricity theft (meter bypass)** and **sanctioned power overuse** in distribution networks using synchronized multi-source Advanced Metering Infrastructure (AMI) feeds and Firebase Firestore real-time synchronization.

**🌐 Live GitHub Pages Demo:** [https://alan-varghese-git.github.io/electricity-theft-and-overuse-detection/](https://alan-varghese-git.github.io/electricity-theft-and-overuse-detection/)

---

## 👥 Academic Project Attribution
- **Project Title:** Electricity Theft and Overuse Detection Using Multi-Source Data
- **Group No:** 2
- **Guide:** V Sansya Vijayan (Assistant Professor)
- **Team Members:**
  - **Devadath A S** (`VAK23CS048`) — Data Ingestion & Feature Engineering
  - **Alan Varghese** (`VAK23CS025`) — AI Multi-Source Classification & Real-Time Sync
  - **Arjun Krishna A J** (`VAK23CS036`) — Graph Construction & Topology Modeling
  - **Ardra C S** (`VAK23CS035`) — Synthetic Data Generation & Verification

---

## 💡 The Multi-Source Problem & Synthetic Data Setup

### Why Electricity-Only Signals Struggle
When metered electricity consumption drops sharply, electricity-only detectors have difficulty distinguishing between:
1. **A legitimate vacant house** (e.g., family away traveling or on vacation).
2. **A meter bypass shunt** (electricity drawn around the meter while the home is occupied).

Adding water flow telemetry provides an independent occupancy signal:
- **Low Water + Low Electricity** suggests a legitimate vacant home (reducing false alarms).
- **Active Water Flow + Suppressed Electricity** indicates possible meter bypass theft.
- **Sustained Power Above `1.25 × sanctioned load`** flags sanctioned capacity overuse (first hour exceeding `1.25 × sanctioned load` is counted as `0` consecutive prior hours, incrementing by `1` for each subsequent consecutive hour above the threshold).

### Synthetic Dataset Note
The XGBoost model bundled with this application is **trained and evaluated strictly on synthetic data** generated deterministically by `ml/generate_data.py` (fixed seed `42`, **40,320 hourly rows across 240 households**, split by household **60% train / 20% validation / 20% test**). It is **not** trained or benchmarked on real-world external utility datasets.

The synthetic generator includes sensor noise and deliberate class overlap so classes cannot be separated by a single threshold: vacant homes, vacant homes with minor leaks or irrigation bursts, full meter bypass theft, partial bypass/shunt theft, low-water theft, high-power legitimate bursts, sustained overuse, and borderline overuse.

---

## 📊 Target Classification Engine

| Class | Label | Physical Mechanism | Multi-Source Pattern |
| :--- | :--- | :--- | :--- |
| **Class 0** | **Normal** | Expected diurnal cycle or vacant home | Correlated power & water within limits, or low power + low water |
| **Class 1** | **Theft** | Meter bypass shunt / partial bypass / illegal tap | Water occupancy signal decoupled from suppressed metered power |
| **Class 2** | **Overuse** | Sustained heavy / unauthorized load | Power $> 1.25 \times$ sanctioned load (first such hour counted as `0`) |

## 🤖 XGBoost Algorithm Engine (eXtreme Gradient Boosting)

VoltWatch runs inference directly in TypeScript from a real trained **XGBoost (`xgboost 3.2.0`)** model exported to `src/model/model.json`, with all reported metrics loaded from `src/model/metrics.json`:

- **Objective Function:** `multi:softprob` (3-Class Softmax: Normal, Theft, Overuse).
- **Split Optimization & Regularization:** Histogram-based tree building (`tree_method = hist`), maximum depth `4`, learning rate `η = 0.08`, subsample `0.85`, colsample by tree `0.85`, `min_child_weight = 5.0`, `γ = 0.1`, `L1` (`α = 0.1`), `L2` (`λ = 2.0`), validation-only early stopping (`early_stopping_rounds = 25`).
- **Trained Ensemble:** **426 trees** (**142 boosting rounds × 3 classes**, `best_iteration = 141`), validation `mlogloss = 0.153375`.
- **10-Dimensional Feature Vector `x` (identical in Python `ml/train_xgboost.py` and TypeScript `src/services/xgboostEngine.ts`):**
  1. `f0_power_kw`: Active Real Power (kW)
  2. `f1_water_lph`: Water Flow Rate (L/h)
  3. `f2_sanctioned_kw`: Sanctioned Capacity Limit (kW)
  4. `f3_load_ratio`: Contracted Load Ratio (`power / sanctioned`)
  5. `f4_oci_index`: Occupancy Consistency Index (`water / max(power, 0.05)`)
  6. `f5_cross_utility_divergence`: Cross-Utility Divergence (`min(1, water / 45) - min(1, power / sanctioned)`)
  7. `f6_diurnal_deviation`: Diurnal Residual Index (`|power - expectedPower|`)
  8. `f7_consecutive_overuse_hrs`: Consecutive Overuse Hours (`power > 1.25 × sanctioned`; first hour = `0`)
  9. `f8_voltage_stability_idx`: Voltage Stability Index (`|voltage - 230| / 230`)
  10. `f9_power_factor`: Power Factor (`cos φ`)
- **Explainability:** Computes real cover-weighted **Saabas tree-path contributions** directly from the trained trees (not heuristic rules).

### Evaluation Metrics (Synthetic Data — Held-Out Test Split)

All metrics below come directly from `src/model/metrics.json` on the held-out **synthetic data** test split (**48 households, 8,064 rows**):

| Model Variant (synthetic data) | Accuracy | Macro F1 | Theft Precision | Theft Recall | Theft F1 | Theft ROC-AUC | Macro OvR ROC-AUC | Vacant False Alarm Rate | Vacant Suppression Rate | Trees |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **Multi-Source XGBoost (all 10 features)** | **89.24%** | **87.68%** | **85.90%** | **74.45%** | **79.76%** | **0.9502** | **0.9662** | **7.44%** | **92.56%** | 426 |
| **Without Voltage & Power Factor (`f8`, `f9` removed)** | 86.55% | 84.38% | 83.68% | 64.66% | 72.95% | 0.9159 | 0.9421 | 12.35% | 87.65% | 189 |
| **Electricity-Only Baseline (no water/OCI/divergence)** | 85.86% | 83.68% | 80.67% | 61.61% | 69.87% | 0.9163 | 0.9453 | 12.65% | 87.35% | 177 |

Additional test-set details from `src/model/metrics.json` (synthetic data):
- **Normal (support 5,143):** precision `89.30%`, recall `94.44%`, F1 `91.80%`, ROC-AUC `0.9509`
- **Theft (support 1,808):** precision `85.90%`, recall `74.45%`, F1 `79.76%`, ROC-AUC `0.9502`
- **Overuse (support 1,113):** precision `93.86%`, recall `89.22%`, F1 `91.48%`, ROC-AUC `0.9975`
- **Test Log-Loss:** `0.29624`

### Reproducing Training & Parity Verification

```bash
python3 -m venv ml/.venv
source ml/.venv/bin/activate
pip install -r ml/requirements.txt

python3 ml/generate_data.py
python3 ml/train_xgboost.py
python3 ml/test_parity.py
```

`ml/test_parity.py` confirms TypeScript (`src/services/xgboostEngine.ts`) and Python XGBoost predictions match on 100 held-out test rows (`ml/parity_fixtures.json`).

---

## ⚙️ Key Technical Features

1. **Dual-Axis Synchronized Diurnal Load Visualizer**:
   - 24-hour diurnal load profile tracking morning (06:00–09:00) and evening (18:00–22:00) peaks.
   - Synchronized overlay of active power (kW) and water flow (L/h) with sanctioned capacity thresholds.

2. **Occupancy Consistency Index (OCI)**:
   $$\text{OCI} = \frac{\text{Water Flow (L/h)}}{\max(\text{Active Power (kW)}, 0.05)}$$
   - Quantifies water-to-power ratio as one input feature to the XGBoost classifier.

3. **Distribution Grid Topology & Adjacency Graph**:
   - Maps substation distribution transformers to downstream consumer meters.
   - Computes technical vs. non-technical losses (NTL) and feeder discrepancy ($P_{\text{transformer}} - \sum P_{\text{meters}}$).

4. **Real-Time Firebase Firestore Integration**:
   - Live synchronization across all clients via Firestore `onSnapshot`.
   - Attribute-Based Access Control (ABAC) with hardened `firestore.rules`.
   - Comprehensive error handling matching `FirestoreErrorInfo` standards.

5. **Operational Incident Desk & Field Work Orders**:
   - Live tracking of anomalous incidents (`Investigating` $\rightarrow$ `Confirmed` $\rightarrow$ `Resolved`).
   - Field inspection work order generation and inspector dispatch slips.
   - One-click grid audit log export to CSV.

---

## 🚀 Getting Started

### Prerequisites
- Node.js 18+ or 20+
- npm or bun

### Installation
```bash
# Clone the repository
git clone https://github.com/alan-varghese-git/electricity-theft-and-overuse-detection.git
cd electricity-theft-and-overuse-detection

# Install dependencies
npm install

# Start local development server
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) in your browser.

### Build for Production
```bash
npm run build
npm run preview
```

---

## 🔒 Security & Firestore Rules
This repository contains production-ready security rules (`firestore.rules`) enforcing strict schema invariants:
- Numerical range validation on power kW, water L/h, and voltage.
- Rigid string length constraints on identifiers and addresses.
- Multi-class enum bounds (`['normal', 'theft', 'overuse']`).

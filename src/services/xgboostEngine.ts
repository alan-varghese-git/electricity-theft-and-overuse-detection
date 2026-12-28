import {
  ClassificationType,
  XGBoostPredictionDetails,
  XGBoostShapAttribution,
} from '../types';
import { getGoogleNow } from './googleTimeService';
import modelArtifact from '../model/model.json';
import metricsArtifact from '../model/metrics.json';

/**
 * XGBoost (eXtreme Gradient Boosting) Multi-Source Inference Engine
 * Loads real trained trees, per-class margin base scores, and feature ordering
 * exported from ml/train_xgboost.py (src/model/model.json) and reads all
 * evaluation metrics and feature importances from src/model/metrics.json.
 *
 * All training, validation, and test data are synthetic (seed-fixed).
 */

export interface RawFeatureInputs {
  powerKw: number;
  waterLph: number;
  sanctionedLoadKw: number;
  consecutiveOveruseHours?: number;
  hourOfDay?: number;
  voltageV?: number;
  powerFactor?: number;
}

export interface ExtractedFeatures {
  f0_power_kw: number;
  f1_water_lph: number;
  f2_sanctioned_kw: number;
  f3_load_ratio: number;
  f4_oci_index: number;
  f5_cross_utility_divergence: number;
  f6_diurnal_deviation: number;
  f7_consecutive_overuse_hrs: number;
  f8_voltage_stability_idx: number;
  f9_power_factor: number;
}

type FeatureKey = keyof ExtractedFeatures;

interface CompactTree {
  id: number;
  round: number;
  classIndex: number;
  leftChildren: number[];
  rightChildren: number[];
  splitIndices: number[];
  splitConditions: number[];
  defaultLeft: boolean[];
  baseWeights: number[];
}

interface ExportedModelArtifact {
  schemaVersion: number;
  modelName: string;
  modelVersion: string;
  dataset: string;
  objective: string;
  numClass: number;
  classLabels: ClassificationType[];
  featureOrder: FeatureKey[];
  baseScores: [number, number, number];
  bestIteration: number;
  boostingRounds: number;
  totalTrees: number;
  hyperparameters: {
    nEstimators: number;
    learningRate: number;
    maxDepth: number;
    minChildWeight: number;
    subsample: number;
    colsampleByTree: number;
    regLambda: number;
    regAlpha: number;
    gamma: number;
    treeMethod: string;
    earlyStoppingRounds: number;
  };
  xgboostVersion: string;
  randomSeed: number;
  contributionMethod: string;
  trees: CompactTree[];
}

const MODEL = modelArtifact as unknown as ExportedModelArtifact;
const METRICS = metricsArtifact;

export const XGBOOST_FEATURE_ORDER: FeatureKey[] = MODEL.featureOrder;
export const XGBOOST_MODEL_BASE_SCORES: [number, number, number] = MODEL.baseScores;

const FEATURE_DESCRIPTIONS: Record<
  FeatureKey,
  { name: string; unit: string; description: string }
> = {
  f0_power_kw: {
    name: 'Active Real Power',
    unit: 'kW',
    description: 'Instantaneous active power draw from the electric meter.',
  },
  f1_water_lph: {
    name: 'Water Flow Rate',
    unit: 'L/h',
    description: 'Water meter flow used as a secondary occupancy signal.',
  },
  f2_sanctioned_kw: {
    name: 'Sanctioned Capacity Limit',
    unit: 'kW',
    description: 'Contracted maximum electrical load limit for the account.',
  },
  f3_load_ratio: {
    name: 'Contract Sanctioned Load Ratio',
    unit: 'x',
    description: 'Ratio of active power draw to sanctioned load limit (power / sanctioned).',
  },
  f4_oci_index: {
    name: 'Occupancy Consistency Index (OCI)',
    unit: 'ratio',
    description: 'Water flow divided by max(power, 0.05 kW); rises when water is active with low metered power.',
  },
  f5_cross_utility_divergence: {
    name: 'Cross-Utility Divergence',
    unit: 'score',
    description: 'Difference between normalized water flow (water / 45) and normalized power (power / sanctioned).',
  },
  f6_diurnal_deviation: {
    name: 'Diurnal Residual Index',
    unit: 'ΔkW',
    description: 'Absolute deviation from the expected diurnal residential load baseline for the hour.',
  },
  f7_consecutive_overuse_hrs: {
    name: 'Consecutive Overuse Hours',
    unit: 'hrs',
    description: 'Consecutive hours with observed draw above the overload threshold.',
  },
  f8_voltage_stability_idx: {
    name: 'Voltage Stability Index',
    unit: 'ΔV/V',
    description: 'Relative deviation from nominal 230 V terminal voltage.',
  },
  f9_power_factor: {
    name: 'Power Factor (cos φ)',
    unit: 'cos φ',
    description: 'Ratio of real to apparent power; inductive/heavy loads often reduce power factor.',
  },
};

const importanceByKey = new Map(
  METRICS.featureImportance.map((item) => [item.featureKey, item])
);

export const XGBOOST_FEATURE_METADATA: Record<
  FeatureKey,
  {
    featureKey: FeatureKey;
    name: string;
    unit: string;
    description: string;
    globalGain: number;
    gainRaw: number;
    globalWeight: number;
    globalCover: number;
  }
> = (Object.keys(FEATURE_DESCRIPTIONS) as FeatureKey[]).reduce(
  (acc, key) => {
    const imp = importanceByKey.get(key);
    acc[key] = {
      featureKey: key,
      ...FEATURE_DESCRIPTIONS[key],
      globalGain: imp ? imp.gain : 0,
      gainRaw: imp ? imp.gainRaw : 0,
      globalWeight: imp ? imp.weight : 0,
      globalCover: imp ? imp.cover : 0,
    };
    return acc;
  },
  {} as Record<
    FeatureKey,
    {
      featureKey: FeatureKey;
      name: string;
      unit: string;
      description: string;
      globalGain: number;
      gainRaw: number;
      globalWeight: number;
      globalCover: number;
    }
  >
);

/**
 * Feature Engineering Pipeline
 * Formulas and rounding MUST remain identical to extract_features_row in ml/train_xgboost.py.
 */
export function extractXGBoostFeatures(inputs: RawFeatureInputs): ExtractedFeatures {
  const powerKw = Math.max(0, inputs.powerKw);
  const waterLph = Math.max(0, inputs.waterLph);
  const sanctionedKw = Math.max(0.5, inputs.sanctionedLoadKw);
  const consecutiveHours = inputs.consecutiveOveruseHours ?? 0;
  const hour = inputs.hourOfDay ?? getGoogleNow().getHours();
  const voltage = inputs.voltageV ?? 230;
  const pf = inputs.powerFactor ?? 0.95;

  // 1. Load Ratio
  const loadRatio = Number((powerKw / sanctionedKw).toFixed(3));

  // 2. Occupancy Consistency Index (OCI): Water / max(Power, 0.05)
  const safeP = Math.max(powerKw, 0.05);
  const ociIndex = Number((waterLph / safeP).toFixed(2));

  // 3. Expected Diurnal Power baseline for hour of day
  let expectedDiurnalFactor = 0.35;
  if ((hour >= 7 && hour <= 9) || (hour >= 18 && hour <= 22)) {
    expectedDiurnalFactor = 0.85;
  }
  const expectedPower = sanctionedKw * 0.5 * expectedDiurnalFactor;
  const diurnalDeviation = Number(Math.abs(powerKw - expectedPower).toFixed(2));

  // 4. Cross-Utility Divergence Score: normalized water vs normalized power
  const normWater = Math.min(1.0, waterLph / 45.0);
  const normPower = Math.min(1.0, powerKw / sanctionedKw);
  const divergence = Number((normWater - normPower).toFixed(3));

  // 5. Voltage stability index
  const voltageStabilityIdx = Number((Math.abs(voltage - 230) / 230).toFixed(3));

  return {
    f0_power_kw: powerKw,
    f1_water_lph: waterLph,
    f2_sanctioned_kw: sanctionedKw,
    f3_load_ratio: loadRatio,
    f4_oci_index: ociIndex,
    f5_cross_utility_divergence: divergence,
    f6_diurnal_deviation: diurnalDeviation,
    f7_consecutive_overuse_hrs: consecutiveHours,
    f8_voltage_stability_idx: voltageStabilityIdx,
    f9_power_factor: pf,
  };
}

/**
 * Traverse a single exported XGBoost tree using IEEE 754 float32 comparisons
 * to match XGBoost's C++ inference exactly, while accumulating real
 * cover-weighted Saabas path-based feature contributions.
 *
 * Notice:
 *   rootValue + sum(contribs) === leafValue
 * Summing across all trees of class c plus baseScores[c] reconstructs the raw margin
 * (offset only by any difference between baseScores[c] and sum(rootValue)).
 */
function evaluateTreeWithContributions(
  tree: CompactTree,
  featureVector: Float32Array,
  contribsOut: Float64Array
): { leaf: number; rootValue: number } {
  const {
    leftChildren,
    rightChildren,
    splitIndices,
    splitConditions,
    defaultLeft,
    baseWeights,
  } = tree;

  let node = 0;
  const rootValue = baseWeights[0] ?? 0;

  while (true) {
    const left = leftChildren[node];
    if (left === -1) {
      return { leaf: baseWeights[node], rootValue };
    }
    const featIdx = splitIndices[node];
    const xVal = featureVector[featIdx];
    const nextNode = Number.isNaN(xVal)
      ? defaultLeft[node]
        ? left
        : rightChildren[node]
      : xVal < Math.fround(splitConditions[node])
      ? left
      : rightChildren[node];

    contribsOut[featIdx] += baseWeights[nextNode] - baseWeights[node];
    node = nextNode;
  }
}

/**
 * Softmax function across raw margin scores
 */
function softmax(margins: [number, number, number]): [number, number, number] {
  const maxM = Math.max(margins[0], margins[1], margins[2]);
  const exp0 = Math.exp(margins[0] - maxM);
  const exp1 = Math.exp(margins[1] - maxM);
  const exp2 = Math.exp(margins[2] - maxM);
  const sum = exp0 + exp1 + exp2;
  return [exp0 / sum, exp1 / sum, exp2 / sum];
}

function buildFeatureInterpretation(
  key: FeatureKey,
  value: number,
  contribution: number,
  predictedClass: ClassificationType
): string {
  const direction = contribution >= 0 ? 'pushes toward' : 'pushes away from';
  const clsLabel =
    predictedClass === 'theft'
      ? 'theft'
      : predictedClass === 'overuse'
      ? 'overuse'
      : 'normal';
  const meta = FEATURE_DESCRIPTIONS[key];
  const formattedVal = Number.isInteger(value) ? String(value) : value.toFixed(3);
  return `${meta.name} (${formattedVal} ${meta.unit}) ${direction} ${clsLabel} by ${
    contribution >= 0 ? '+' : ''
  }${contribution.toFixed(4)} log-odds across the trained trees.`;
}

/**
 * Main XGBoost Predictor using trained trees from src/model/model.json
 */
export function runXGBoostInference(inputs: RawFeatureInputs): XGBoostPredictionDetails {
  const features = extractXGBoostFeatures(inputs);
  const featureCount = MODEL.featureOrder.length;
  const featureVector = new Float32Array(featureCount);

  for (let i = 0; i < featureCount; i++) {
    featureVector[i] = Math.fround(features[MODEL.featureOrder[i]]);
  }

  const margins: [number, number, number] = [
    MODEL.baseScores[0],
    MODEL.baseScores[1],
    MODEL.baseScores[2],
  ];

  // Track real per-class Saabas path contributions and tree root expectations
  const classContribs: [Float64Array, Float64Array, Float64Array] = [
    new Float64Array(featureCount),
    new Float64Array(featureCount),
    new Float64Array(featureCount),
  ];
  const classRootBias: [number, number, number] = [0, 0, 0];

  for (let i = 0; i < MODEL.trees.length; i++) {
    const tree = MODEL.trees[i];
    const c = tree.classIndex;
    const { leaf, rootValue } = evaluateTreeWithContributions(
      tree,
      featureVector,
      classContribs[c]
    );
    margins[c] += leaf;
    classRootBias[c] += rootValue;
  }

  const [probNormal, probTheft, probOveruse] = softmax(margins);

  let predictedClassIdx = 0;
  if (probTheft > probNormal && probTheft > probOveruse) {
    predictedClassIdx = 1;
  } else if (probOveruse > probNormal && probOveruse > probTheft) {
    predictedClassIdx = 2;
  }
  const predictedClass = MODEL.classLabels[predictedClassIdx];
  const maxProb = Math.max(probNormal, probTheft, probOveruse);

  // Build real tree-path contribution attributions for the predicted class.
  // Because baseScores[c] + sum(rootValue) + sum(pathDeltas) === margins[c],
  // distribute any residual root expectation delta? No — keep exact per-feature path deltas
  // untouched, matching true Saabas feature attribution where sum(contribs) = margin - expectedValue.
  const activeContribs = classContribs[predictedClassIdx];
  const shapAttributions: XGBoostShapAttribution[] = MODEL.featureOrder
    .map((key, idx) => {
      const val = features[key];
      const contrib = activeContribs[idx];
      return {
        featureKey: key,
        featureName: FEATURE_DESCRIPTIONS[key].name,
        featureValue: val,
        unit: FEATURE_DESCRIPTIONS[key].unit,
        shapValue: Number(contrib.toFixed(4)),
        interpretation: buildFeatureInterpretation(key, val, contrib, predictedClass),
      };
    })
    .sort((a, b) => Math.abs(b.shapValue) - Math.abs(a.shapValue));

  const topDrivers = shapAttributions
    .filter((s) => s.shapValue > 0.05)
    .slice(0, 3)
    .map((s) => `${s.featureName} (+${s.shapValue.toFixed(2)})`);

  return {
    modelName: MODEL.modelName,
    modelVersion: MODEL.modelVersion,
    predictedClass,
    classProbabilities: {
      normal: Number(probNormal.toFixed(6)),
      theft: Number(probTheft.toFixed(6)),
      overuse: Number(probOveruse.toFixed(6)),
    },
    rawMargins: {
      normal: Number(margins[0].toFixed(6)),
      theft: Number(margins[1].toFixed(6)),
      overuse: Number(margins[2].toFixed(6)),
    },
    confidence: Number(maxProb.toFixed(4)),
    shapAttributions,
    topDrivers,
  };
}

/**
 * Expected margin baseline per class for exact additivity checking:
 * expectedMargins[c] = baseScores[c] + sum_{tree in class c}(tree.baseWeights[0])
 */
export function getXGBoostExpectedMargins(): [number, number, number] {
  const expected: [number, number, number] = [
    MODEL.baseScores[0],
    MODEL.baseScores[1],
    MODEL.baseScores[2],
  ];
  for (const tree of MODEL.trees) {
    expected[tree.classIndex] += tree.baseWeights[0] ?? 0;
  }
  return expected;
}

const pct = (v: number) => Number((v * 100).toFixed(2));
const signedPctDiff = (multi: number, base: number) => {
  const diff = (multi - base) * 100;
  return `${diff >= 0 ? '+' : ''}${diff.toFixed(1)} pp`;
};

const base = METRICS.electricityOnlyBaseline;

/**
 * Model Card Metrics — read directly from src/model/metrics.json (trained on synthetic data).
 */
export const XGBOOST_BENCHMARK_METRICS = {
  modelName: METRICS.model.modelName,
  modelVersion: METRICS.model.modelVersion,
  datasetLabel: METRICS.dataset,
  datasetDescription: METRICS.datasetDescription,
  objective: `${METRICS.model.objective} (${METRICS.model.numClass}-Class Softmax)`,
  treeMethod: METRICS.model.treeMethod,
  learningRate: METRICS.model.learningRate,
  maxDepth: METRICS.model.maxDepth,
  nEstimators: METRICS.model.totalTrees,
  boostingRounds: METRICS.model.boostingRounds,
  bestIteration: METRICS.model.bestIteration,
  subsample: METRICS.model.subsample,
  colsampleByTree: METRICS.model.colsampleByTree,
  regLambda: METRICS.model.regLambda,
  regAlpha: METRICS.model.regAlpha,
  xgboostVersion: METRICS.model.xgboostVersion,
  randomSeed: METRICS.model.randomSeed,
  trainedAt: METRICS.trainedAt,
  evalMetric: `mlogloss (val: ${METRICS.validationLogLoss.toFixed(4)}, test: ${METRICS.logLoss.toFixed(4)})`,
  trainingDataset: `Synthetic AMI (${METRICS.samples.total.toLocaleString()} rows, ${METRICS.samples.householdsTotal} households, seed ${METRICS.model.randomSeed})`,
  samples: METRICS.samples,
  testAccuracy: pct(METRICS.accuracy),
  macroF1: pct(METRICS.macroF1),
  weightedF1: pct(METRICS.weightedF1),
  logLoss: METRICS.logLoss,
  validationLogLoss: METRICS.validationLogLoss,
  rocAuc: METRICS.rocAuc,
  theftRocAuc: Number(METRICS.rocAuc.perClass.theft.toFixed(4)),
  theftPrecision: pct(METRICS.perClass.theft.precision),
  theftRecall: pct(METRICS.perClass.theft.recall),
  theftF1: pct(METRICS.perClass.theft.f1),
  perClass: METRICS.perClass,
  confusionMatrix: METRICS.confusionMatrix,
  vacantFalseAlarmRate: pct(METRICS.vacantFalseAlarmRate),
  falseAlarmSuppressionRate: pct(METRICS.vacantFalseAlarmSuppressionRate),
  baselineVacantFalseAlarmRate: pct(base.vacantFalseAlarmRate),
  baselineVacantSuppressionRate: pct(base.vacantFalseAlarmSuppressionRate),
  pythonBatchPerRowMs: METRICS.pythonBatchPerRowMs,
  comparisonVsBaselines: [
    {
      metric: 'Overall Test Accuracy',
      singleUtilityBaseline: `${pct(base.accuracy).toFixed(2)}% (elec-only, synthetic)`,
      xgboostMultiSource: `${pct(METRICS.accuracy).toFixed(2)}% (${signedPctDiff(METRICS.accuracy, base.accuracy)})`,
    },
    {
      metric: 'Theft Precision',
      singleUtilityBaseline: `${pct(base.perClass.theft.precision).toFixed(2)}% (elec-only, synthetic)`,
      xgboostMultiSource: `${pct(METRICS.perClass.theft.precision).toFixed(2)}% (${signedPctDiff(METRICS.perClass.theft.precision, base.perClass.theft.precision)})`,
    },
    {
      metric: 'Theft Recall',
      singleUtilityBaseline: `${pct(base.perClass.theft.recall).toFixed(2)}% (elec-only, synthetic)`,
      xgboostMultiSource: `${pct(METRICS.perClass.theft.recall).toFixed(2)}% (${signedPctDiff(METRICS.perClass.theft.recall, base.perClass.theft.recall)})`,
    },
    {
      metric: 'Theft F1',
      singleUtilityBaseline: `${pct(base.perClass.theft.f1).toFixed(2)}% (elec-only, synthetic)`,
      xgboostMultiSource: `${pct(METRICS.perClass.theft.f1).toFixed(2)}% (${signedPctDiff(METRICS.perClass.theft.f1, base.perClass.theft.f1)})`,
    },
    {
      metric: 'Vacant False Alarm Rate',
      singleUtilityBaseline: `${pct(base.vacantFalseAlarmRate).toFixed(2)}% (elec-only, synthetic)`,
      xgboostMultiSource: `${pct(METRICS.vacantFalseAlarmRate).toFixed(2)}% (${signedPctDiff(METRICS.vacantFalseAlarmRate, base.vacantFalseAlarmRate)})`,
    },
    {
      metric: 'Overuse Classification F1',
      singleUtilityBaseline: `${pct(base.perClass.overuse.f1).toFixed(2)}% (elec-only, synthetic)`,
      xgboostMultiSource: `${pct(METRICS.perClass.overuse.f1).toFixed(2)}% (${signedPctDiff(METRICS.perClass.overuse.f1, base.perClass.overuse.f1)})`,
    },
  ],
  globalFeatureImportances: METRICS.featureImportance.map((imp) => {
    const key = imp.featureKey as FeatureKey;
    return {
      featureKey: key,
      name: FEATURE_DESCRIPTIONS[key]?.name ?? key,
      unit: FEATURE_DESCRIPTIONS[key]?.unit ?? '',
      description: FEATURE_DESCRIPTIONS[key]?.description ?? '',
      globalGain: imp.gain,
      gainRaw: imp.gainRaw,
      globalWeight: imp.weight,
      globalCover: imp.cover,
    };
  }),
};

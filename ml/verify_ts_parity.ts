import fs from 'node:fs';
import path from 'node:path';
import {
  extractXGBoostFeatures,
  getXGBoostExpectedMargins,
  runXGBoostInference,
  XGBOOST_FEATURE_ORDER,
} from '../src/services/xgboostEngine';

interface ParityRow {
  input: {
    powerKw: number;
    waterLph: number;
    sanctionedLoadKw: number;
    consecutiveOveruseHours: number;
    hourOfDay: number;
    voltageV: number;
    powerFactor: number;
  };
  expectedFeatures: Record<string, number>;
  expectedMargins: [number, number, number];
  expectedProbabilities: [number, number, number];
  expectedClass: 'normal' | 'theft' | 'overuse';
  trueLabel: 'normal' | 'theft' | 'overuse';
  scenario: string;
}

interface ParityFixtures {
  xgboostVersion: string;
  boostingRounds: number;
  featureOrder: string[];
  rows: ParityRow[];
}

const fixturesPath = path.resolve(process.cwd(), 'ml/parity_fixtures.json');
const fixtures: ParityFixtures = JSON.parse(fs.readFileSync(fixturesPath, 'utf-8'));

const FEAT_TOL = 1e-4;
const MARGIN_TOL = 1e-3;
const PROB_TOL = 1e-3;
const ADDITIVITY_TOL = 1e-3;

if (
  JSON.stringify(XGBOOST_FEATURE_ORDER) !== JSON.stringify(fixtures.featureOrder)
) {
  throw new Error(
    `Feature order mismatch: TS=${JSON.stringify(XGBOOST_FEATURE_ORDER)} vs PY=${JSON.stringify(fixtures.featureOrder)}`
  );
}

let maxFeatDiff = 0;
let maxMarginDiff = 0;
let maxProbDiff = 0;
let maxAdditivityDiff = 0;
let classMatches = 0;
const failures: string[] = [];

fixtures.rows.forEach((row, idx) => {
  const feats = extractXGBoostFeatures(row.input);
  for (const key of fixtures.featureOrder) {
    const tsVal = Math.fround(feats[key as keyof typeof feats]);
    const pyVal = Math.fround(row.expectedFeatures[key]);
    const diff = Math.abs(tsVal - pyVal);
    if (diff > maxFeatDiff) maxFeatDiff = diff;
    if (diff > FEAT_TOL) {
      failures.push(`Row ${idx} feature ${key}: TS=${tsVal} vs PY=${pyVal} (diff=${diff})`);
    }
  }

  const pred = runXGBoostInference(row.input);
  const tsMargins = [pred.rawMargins.normal, pred.rawMargins.theft, pred.rawMargins.overuse];
  const tsProbs = [
    pred.classProbabilities.normal,
    pred.classProbabilities.theft,
    pred.classProbabilities.overuse,
  ];

  for (let c = 0; c < 3; c++) {
    const mDiff = Math.abs(tsMargins[c] - row.expectedMargins[c]);
    const pDiff = Math.abs(tsProbs[c] - row.expectedProbabilities[c]);
    if (mDiff > maxMarginDiff) maxMarginDiff = mDiff;
    if (pDiff > maxProbDiff) maxProbDiff = pDiff;
    if (mDiff > MARGIN_TOL) {
      failures.push(`Row ${idx} margin[${c}]: TS=${tsMargins[c]} vs PY=${row.expectedMargins[c]} (diff=${mDiff})`);
    }
    if (pDiff > PROB_TOL) {
      failures.push(`Row ${idx} prob[${c}]: TS=${tsProbs[c]} vs PY=${row.expectedProbabilities[c]} (diff=${pDiff})`);
    }
  }

  // Verify real cover-weighted Saabas tree-path contributions satisfy exact additivity:
  // expectedMargin[c] + sum(contrib[f]) === rawMargin[c]
  const expectedMargins = getXGBoostExpectedMargins();
  const predClassIdx =
    pred.predictedClass === 'normal' ? 0 : pred.predictedClass === 'theft' ? 1 : 2;
  const sumContribs = pred.shapAttributions.reduce((acc, a) => acc + a.shapValue, 0);
  const reconstructedMargin = expectedMargins[predClassIdx] + sumContribs;
  const addDiff = Math.abs(reconstructedMargin - tsMargins[predClassIdx]);
  if (addDiff > maxAdditivityDiff) maxAdditivityDiff = addDiff;
  if (addDiff > ADDITIVITY_TOL) {
    failures.push(
      `Row ${idx} contribution additivity: expected+sum=${reconstructedMargin} vs margin=${tsMargins[predClassIdx]} (diff=${addDiff})`
    );
  }

  if (pred.predictedClass === row.expectedClass) {
    classMatches++;
  } else {
    failures.push(`Row ${idx} class mismatch: TS=${pred.predictedClass} vs PY=${row.expectedClass}`);
  }
});

console.log(`Parity test checked ${fixtures.rows.length} rows against XGBoost ${fixtures.xgboostVersion} (${fixtures.boostingRounds} rounds):`);
console.log(`  Class matches:         ${classMatches} / ${fixtures.rows.length}`);
console.log(`  Max feature diff:      ${maxFeatDiff.toExponential(3)}`);
console.log(`  Max margin diff:       ${maxMarginDiff.toExponential(3)}`);
console.log(`  Max probability diff:  ${maxProbDiff.toExponential(3)}`);
console.log(`  Max contrib add diff:  ${maxAdditivityDiff.toExponential(3)}`);

if (failures.length > 0) {
  console.error(`\nFAILED (${failures.length} mismatches):`);
  for (const f of failures.slice(0, 15)) {
    console.error(`  - ${f}`);
  }
  process.exit(1);
}

console.log('PASS: TypeScript and Python XGBoost predictions match on all 100 rows.');

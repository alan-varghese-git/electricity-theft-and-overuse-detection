import { Meter, Transformer, HourlyReadingPoint, Incident, TamperState } from '../types';
import { classifyMultiSourceReading } from './aiClassifier';
import { getGoogleNow } from './googleTimeService';

// Deterministic pseudo-random helper based on string seed
function seededNoise(seedStr: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < seedStr.length; i++) {
    h ^= seedStr.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 1000) / 1000;
}

// Pre-seeded transformers (Synthetic Baseline Grid)
export const INITIAL_TRANSFORMERS: Transformer[] = [
  {
    id: 'TX-104',
    name: 'Greenwood Substation Feeder A',
    capacityKva: 100,
    currentLoadKw: 34.6,
    aggregateMeterLoadKw: 31.8,
    lossDiscrepancyKw: 2.8,
    lossPercentage: 8.1,
    meterCount: 6,
    status: 'normal',
    location: 'Sector 4, Greenwood Ave & 12th St',
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'TX-105',
    name: 'Oakridge Substation Feeder B',
    capacityKva: 120,
    currentLoadKw: 92.4,
    aggregateMeterLoadKw: 88.5,
    lossDiscrepancyKw: 3.9,
    lossPercentage: 4.2,
    meterCount: 6,
    status: 'warning',
    location: 'Sector 7, Oakridge Industrial Junction',
    updatedAt: new Date().toISOString(),
  },
];

// US Cities Multi-Utility Smart Grid Substations (Pecan Street & DOE Smart Grid Pilots)
export const US_CITIES_TRANSFORMERS: Transformer[] = [
  {
    id: 'TX-ATX-01',
    name: 'Austin Mueller Feeder A (Austin Energy)',
    capacityKva: 150,
    currentLoadKw: 68.4,
    aggregateMeterLoadKw: 63.1,
    lossDiscrepancyKw: 5.3,
    lossPercentage: 7.7,
    meterCount: 6,
    status: 'normal',
    location: 'Mueller Smart Grid District, Austin, TX',
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'TX-ATX-02',
    name: 'Austin East Travis Substation (Austin Energy)',
    capacityKva: 200,
    currentLoadKw: 128.5,
    aggregateMeterLoadKw: 122.0,
    lossDiscrepancyKw: 6.5,
    lossPercentage: 5.1,
    meterCount: 5,
    status: 'warning',
    location: 'East Cesar Chavez & 4th St, Austin, TX',
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'TX-SAN-01',
    name: 'San Diego Kearny Mesa Feeder (SDG&E)',
    capacityKva: 180,
    currentLoadKw: 94.2,
    aggregateMeterLoadKw: 89.4,
    lossDiscrepancyKw: 4.8,
    lossPercentage: 5.1,
    meterCount: 5,
    status: 'normal',
    location: 'Kearny Villa Rd, San Diego, CA',
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'TX-BLD-01',
    name: 'Boulder Pearl Microgrid Feeder (Xcel)',
    capacityKva: 140,
    currentLoadKw: 62.8,
    aggregateMeterLoadKw: 58.9,
    lossDiscrepancyKw: 3.9,
    lossPercentage: 6.2,
    meterCount: 5,
    status: 'normal',
    location: 'Pearl St & Canyon Blvd, Boulder, CO',
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'TX-CHI-01',
    name: 'Chicago Bronzeville Feeder C (ComEd)',
    capacityKva: 220,
    currentLoadKw: 142.0,
    aggregateMeterLoadKw: 134.8,
    lossDiscrepancyKw: 7.2,
    lossPercentage: 5.1,
    meterCount: 5,
    status: 'warning',
    location: 'South State St, Bronzeville, Chicago, IL',
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'TX-ITH-01',
    name: 'Ithaca Cayuga Heights Feeder (NYSEG)',
    capacityKva: 125,
    currentLoadKw: 49.6,
    aggregateMeterLoadKw: 47.2,
    lossDiscrepancyKw: 2.4,
    lossPercentage: 4.8,
    meterCount: 4,
    status: 'normal',
    location: 'Hanshaw Rd, Cayuga Heights, Ithaca, NY',
    updatedAt: new Date().toISOString(),
  },
];

// Helper to compute smooth diurnal demand multiplier by consumer type and fractional hour
export function getDiurnalFactors(
  fractionalHour: number,
  consumerType: Meter['consumerType'] = 'residential'
): { powerFactor: number; waterFactor: number } {
  const h = ((fractionalHour % 24) + 24) % 24;

  if (consumerType === 'commercial') {
    // Commercial: low overnight baseload, strong 08:00–19:00 business plateau
    const businessBell = Math.exp(-Math.pow((h - 13.5) / 4.2, 2));
    const powerFactor = 0.28 + 0.88 * businessBell;
    const waterFactor = 0.12 + 0.78 * businessBell;
    return { powerFactor, waterFactor };
  }

  if (consumerType === 'industrial') {
    // Industrial: sustained high shift load with modest midday peak
    const dayShift = Math.exp(-Math.pow((h - 12.5) / 5.8, 2));
    const powerFactor = 0.62 + 0.45 * dayShift;
    const waterFactor = 0.35 + 0.50 * dayShift;
    return { powerFactor, waterFactor };
  }

  // Residential: twin morning (07:30) and evening (19:30) peaks
  const morningPeak = Math.exp(-Math.pow((h - 7.5) / 2.1, 2));
  const eveningPeak = Math.exp(-Math.pow((h - 19.5) / 2.6, 2));
  const middayBase = Math.exp(-Math.pow((h - 13.5) / 3.5, 2));

  const powerFactor = 0.26 + 0.62 * morningPeak + 0.26 * middayBase + 0.92 * eveningPeak;
  const waterFactor = 0.08 + 0.82 * morningPeak + 0.22 * middayBase + 0.78 * eveningPeak;
  return { powerFactor, waterFactor };
}

// Compute a realistic next telemetry reading for Auto Stream based on time-of-day physics
export function computeRealisticMeterTick(
  meter: Meter,
  hour: number,
  minute: number
): { powerKw: number; waterLph: number; voltageV: number; powerFactor: number } {
  const fracHour = hour + minute / 60;
  const { powerFactor: dPower, waterFactor: dWater } = getDiurnalFactors(fracHour, meter.consumerType);

  const nominalVoltage = meter.voltageV >= 180 ? 230 : 120;
  const sanctioned = Math.max(1, meter.sanctionedLoadKw);

  let targetPower: number;
  let targetWater: number;

  if (meter.tamperState === 'meter_bypass') {
    // Suspected bypass: electric reading remains suspiciously suppressed while water tracks occupancy
    targetPower = 0.03 + Math.random() * 0.04;
    targetWater = Math.max(24, 34 * Math.max(0.75, dWater) + (Math.random() * 10 - 4));
  } else if (meter.tamperState === 'crypto_mining') {
    // Continuous high overload with cooling/load ripple
    targetPower = sanctioned * (2.05 + 0.28 * Math.sin(fracHour * 0.65)) + (Math.random() * 0.9 - 0.45);
    targetWater = Math.max(8, 22 * Math.max(0.45, dWater) + (Math.random() * 6 - 3));
  } else if (meter.tamperState === 'vacation') {
    // Standby appliances only, negligible water
    targetPower = 0.09 + Math.random() * 0.06;
    targetWater = Math.random() < 0.75 ? 0 : Number((Math.random() * 0.2).toFixed(1));
  } else {
    // Normal consumer: smooth diurnal curve + realistic appliance switching jitter
    const applianceCycle = Math.random() < 0.18 ? (Math.random() * 0.22 - 0.06) * sanctioned : 0;
    const baseNoise = (Math.random() * 0.16 - 0.08) * sanctioned;
    targetPower = Math.max(0.18, sanctioned * 0.56 * dPower + baseNoise + applianceCycle);
    // Keep normal meters below sustained overload threshold so normal nodes stay realistic
    targetPower = Math.min(targetPower, sanctioned * 1.12);

    const waterNoise = Math.random() * 7.5 - 3.5;
    targetWater = Math.max(1.2, 34 * dWater + waterNoise);
  }

  // Smooth mean-reverting blend from current value toward realistic diurnal target
  const blend = meter.tamperState === 'none' ? 0.42 : 0.35;
  const nextPower = Number(
    Math.max(0.02, meter.currentPowerKw * (1 - blend) + targetPower * blend).toFixed(2)
  );
  const nextWater = Number(
    Math.max(0, meter.currentWaterLph * (1 - blend) + targetWater * blend).toFixed(1)
  );

  // Realistic load-dependent voltage sag + grid ripple
  const loadRatio = nextPower / sanctioned;
  const sag = loadRatio > 0.85 ? (loadRatio - 0.85) * (nominalVoltage >= 180 ? 3.8 : 2.1) : 0;
  const ripple = (Math.random() - 0.5) * (nominalVoltage >= 180 ? 2.6 : 1.4);
  const nextVoltage = Math.round(
    Math.max(nominalVoltage * 0.92, Math.min(nominalVoltage * 1.04, nominalVoltage - sag + ripple))
  );

  // Realistic power factor drift (drops slightly under heavy inductive/overuse loads)
  const targetPf = loadRatio > 1.25 ? 0.87 : meter.consumerType === 'industrial' ? 0.91 : 0.96;
  const nextPf = Number(
    Math.max(
      0.82,
      Math.min(0.99, (meter.powerFactor || 0.95) * 0.65 + (targetPf + (Math.random() - 0.5) * 0.03) * 0.35)
    ).toFixed(2)
  );

  return {
    powerKw: nextPower,
    waterLph: nextWater,
    voltageV: nextVoltage,
    powerFactor: nextPf,
  };
}

// Helper to generate 24-hour diurnal profile deterministically, anchored at activeHour
export function generate24HourProfile(
  meterId: string,
  sanctionedKw: number,
  tamperState: TamperState,
  currentPowerKw?: number,
  currentWaterLph?: number,
  activeHour: number = getGoogleNow().getHours(),
  consumerType: Meter['consumerType'] = 'residential'
): HourlyReadingPoint[] {
  const points: HourlyReadingPoint[] = [];
  const normalizedActiveHour = ((Math.floor(activeHour) % 24) + 24) % 24;

  for (let h = 0; h < 24; h++) {
    const n1 = seededNoise(`${meterId}-p-${h}`);
    const n2 = seededNoise(`${meterId}-w-${h}`);

    const { powerFactor: diurnalPowerFactor, waterFactor: diurnalWaterFactor } = getDiurnalFactors(
      h,
      consumerType
    );

    let power = Number((sanctionedKw * 0.56 * diurnalPowerFactor + (n1 * 0.28 - 0.14)).toFixed(2));
    let water = Number((34 * diurnalWaterFactor + (n2 * 4.2 - 2.1)).toFixed(1));

    if (power < 0.15) power = 0.2;
    if (water < 0) water = 0;

    // Apply scenario tamper adjustments
    if (tamperState === 'meter_bypass') {
      const bypassStart = Math.max(0, normalizedActiveHour - 6);
      if (h >= bypassStart && h <= Math.min(23, normalizedActiveHour + 3)) {
        power = Number((0.03 + n1 * 0.03).toFixed(2));
        water = Math.max(water, Number((28.0 + n2 * 12.0).toFixed(1)));
      }
    } else if (tamperState === 'crypto_mining') {
      const overloadStart = Math.max(0, normalizedActiveHour - 8);
      if (h >= overloadStart) {
        power = Number((sanctionedKw * 2.2 + n1 * 0.45).toFixed(2));
      }
    } else if (tamperState === 'vacation') {
      power = Number((0.1 + n1 * 0.04).toFixed(2));
      water = Number((n2 * 0.2).toFixed(1));
    }

    // Anchor live current reading at the active hour and softly transition adjacent hour
    if (currentPowerKw !== undefined && currentWaterLph !== undefined) {
      if (h === normalizedActiveHour) {
        power = currentPowerKw;
        water = currentWaterLph;
      } else if (h === (normalizedActiveHour + 23) % 24) {
        power = Number((power * 0.65 + currentPowerKw * 0.35).toFixed(2));
        water = Number((water * 0.65 + currentWaterLph * 0.35).toFixed(1));
      }
    }

    const classificationResult = classifyMultiSourceReading({
      powerKw: power,
      waterLph: water,
      sanctionedLoadKw: sanctionedKw,
      consecutiveOveruseHours: tamperState === 'crypto_mining' ? 4 : 0,
      hourOfDay: h,
      consumerType,
    });

    points.push({
      hour: h,
      timeLabel: `${h.toString().padStart(2, '0')}:00`,
      powerKw: power,
      waterLph: water,
      occupancyScore: classificationResult.occupancyConsistencyIndex,
      classification: classificationResult.classification,
    });
  }

  return points;
}

// Initial pre-seeded meter data (Synthetic Baseline Grid - 12 nodes)
export const INITIAL_METERS: Meter[] = [
  {
    id: 'MTR-101',
    consumerName: 'Arun Kumar (Villa 4A)',
    consumerAddress: '4A Greenwood Boulevard, Sector 4',
    consumerType: 'residential',
    transformerId: 'TX-104',
    sanctionedLoadKw: 4.0,
    currentPowerKw: 2.15,
    currentWaterLph: 22.4,
    voltageV: 232,
    powerFactor: 0.96,
    classification: 'normal',
    theftProbability: 0.02,
    overuseProbability: 0.03,
    occupancyStatus: 'occupied',
    anomalyReason: 'Normal diurnal usage. Electricity and water consumption exhibit standard correlation within sanctioned limit.',
    consecutiveOveruseHours: 0,
    tamperState: 'none',
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'MTR-102',
    consumerName: 'Meera Nambiar (Apt 12B)',
    consumerAddress: '12B Greenwood Heights, Sector 4',
    consumerType: 'residential',
    transformerId: 'TX-104',
    sanctionedLoadKw: 3.5,
    currentPowerKw: 1.80,
    currentWaterLph: 18.0,
    voltageV: 230,
    powerFactor: 0.95,
    classification: 'normal',
    theftProbability: 0.01,
    overuseProbability: 0.02,
    occupancyStatus: 'occupied',
    anomalyReason: 'Normal residential load. Expected baseline correlation.',
    consecutiveOveruseHours: 0,
    tamperState: 'none',
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'MTR-103',
    consumerName: 'Rajesh Varma (Villa 7C)',
    consumerAddress: '7C Greenwood Boulevard, Sector 4',
    consumerType: 'residential',
    transformerId: 'TX-104',
    sanctionedLoadKw: 5.0,
    currentPowerKw: 0.04,
    currentWaterLph: 36.2,
    voltageV: 229,
    powerFactor: 0.88,
    classification: 'theft',
    theftProbability: 0.98,
    overuseProbability: 0.01,
    occupancyStatus: 'occupied',
    anomalyReason: 'METER BYPASS DETECTED: Active water flow (36.2 L/h) confirms occupancy while electric meter reads 0.04 kW.',
    consecutiveOveruseHours: 0,
    tamperState: 'meter_bypass',
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'MTR-104',
    consumerName: 'Kavita Menon (Residence 21)',
    consumerAddress: '21 Greenwood Crescent, Sector 4',
    consumerType: 'residential',
    transformerId: 'TX-104',
    sanctionedLoadKw: 4.0,
    currentPowerKw: 0.12,
    currentWaterLph: 0.2,
    voltageV: 231,
    powerFactor: 0.94,
    classification: 'normal',
    theftProbability: 0.02,
    overuseProbability: 0.01,
    occupancyStatus: 'vacant',
    anomalyReason: 'FALSE ALARM SUPPRESSED: Zero water flow matches standby power (0.12 kW). Confirmed vacant.',
    consecutiveOveruseHours: 0,
    tamperState: 'vacation',
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'MTR-105',
    consumerName: 'Suresh Pillai (Home 15)',
    consumerAddress: '15 Greenwood Avenue, Sector 4',
    consumerType: 'residential',
    transformerId: 'TX-104',
    sanctionedLoadKw: 4.5,
    currentPowerKw: 2.85,
    currentWaterLph: 26.5,
    voltageV: 230,
    powerFactor: 0.97,
    classification: 'normal',
    theftProbability: 0.02,
    overuseProbability: 0.04,
    occupancyStatus: 'occupied',
    anomalyReason: 'Normal evening cycle within sanctioned capacity.',
    consecutiveOveruseHours: 0,
    tamperState: 'none',
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'MTR-106',
    consumerName: 'Anita Roy (Cottage 8)',
    consumerAddress: '8 Greenwood Way, Sector 4',
    consumerType: 'residential',
    transformerId: 'TX-104',
    sanctionedLoadKw: 3.0,
    currentPowerKw: 1.45,
    currentWaterLph: 15.0,
    voltageV: 233,
    powerFactor: 0.95,
    classification: 'normal',
    theftProbability: 0.02,
    overuseProbability: 0.01,
    occupancyStatus: 'occupied',
    anomalyReason: 'Standard residential load profile.',
    consecutiveOveruseHours: 0,
    tamperState: 'none',
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'MTR-201',
    consumerName: 'Vikram Joshi (Residency 101)',
    consumerAddress: '101 Oakridge Park, Sector 7',
    consumerType: 'residential',
    transformerId: 'TX-105',
    sanctionedLoadKw: 4.0,
    currentPowerKw: 9.85,
    currentWaterLph: 24.0,
    voltageV: 226,
    powerFactor: 0.92,
    classification: 'overuse',
    theftProbability: 0.01,
    overuseProbability: 0.97,
    occupancyStatus: 'occupied',
    anomalyReason: 'SANCTIONED LOAD BREACH: Power draw 9.85 kW exceeds 4.0 kW limit by 146% for 5 continuous hours.',
    consecutiveOveruseHours: 5,
    tamperState: 'crypto_mining',
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'MTR-202',
    consumerName: 'Oakridge Bakehouse & Cafe',
    consumerAddress: '14 Oakridge Commercial Complex, Sector 7',
    consumerType: 'commercial',
    transformerId: 'TX-105',
    sanctionedLoadKw: 15.0,
    currentPowerKw: 11.20,
    currentWaterLph: 68.0,
    voltageV: 228,
    powerFactor: 0.94,
    classification: 'normal',
    theftProbability: 0.01,
    overuseProbability: 0.04,
    occupancyStatus: 'occupied',
    anomalyReason: 'Commercial food service operation within approved 15 kW contract.',
    consecutiveOveruseHours: 0,
    tamperState: 'none',
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'MTR-203',
    consumerName: 'Deepak Jacob (Duplex 45)',
    consumerAddress: '45 Oakridge Road, Sector 7',
    consumerType: 'residential',
    transformerId: 'TX-105',
    sanctionedLoadKw: 5.0,
    currentPowerKw: 2.70,
    currentWaterLph: 29.5,
    voltageV: 231,
    powerFactor: 0.96,
    classification: 'normal',
    theftProbability: 0.02,
    overuseProbability: 0.04,
    occupancyStatus: 'occupied',
    anomalyReason: 'Balanced consumption within approved limits.',
    consecutiveOveruseHours: 0,
    tamperState: 'none',
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'MTR-204',
    consumerName: 'Sneha Patel (Studio 12)',
    consumerAddress: '12 Oakridge Plaza, Sector 7',
    consumerType: 'residential',
    transformerId: 'TX-105',
    sanctionedLoadKw: 3.0,
    currentPowerKw: 1.10,
    currentWaterLph: 12.0,
    voltageV: 232,
    powerFactor: 0.95,
    classification: 'normal',
    theftProbability: 0.01,
    overuseProbability: 0.01,
    occupancyStatus: 'occupied',
    anomalyReason: 'Standard residential single occupant profile.',
    consecutiveOveruseHours: 0,
    tamperState: 'none',
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'MTR-205',
    consumerName: 'Manoj Abraham (Estate 9)',
    consumerAddress: '9 Oakridge Hills, Sector 7',
    consumerType: 'residential',
    transformerId: 'TX-105',
    sanctionedLoadKw: 6.0,
    currentPowerKw: 3.40,
    currentWaterLph: 31.0,
    voltageV: 230,
    powerFactor: 0.95,
    classification: 'normal',
    theftProbability: 0.02,
    overuseProbability: 0.06,
    occupancyStatus: 'occupied',
    anomalyReason: 'Residential estate consumption within bounds.',
    consecutiveOveruseHours: 0,
    tamperState: 'none',
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'MTR-206',
    consumerName: 'Precision Tech Workshop',
    consumerAddress: '28 Oakridge Industrial Lane, Sector 7',
    consumerType: 'industrial',
    transformerId: 'TX-105',
    sanctionedLoadKw: 25.0,
    currentPowerKw: 18.50,
    currentWaterLph: 45.0,
    voltageV: 227,
    powerFactor: 0.91,
    classification: 'normal',
    theftProbability: 0.01,
    overuseProbability: 0.05,
    occupancyStatus: 'occupied',
    anomalyReason: 'Light industrial machinery load within sanctioned 25 kVA boundary.',
    consecutiveOveruseHours: 0,
    tamperState: 'none',
    updatedAt: new Date().toISOString(),
  },
];

// US CITIES DATASET (30 Multi-Source Smart Meter Nodes across 6 US Pilot Cities)
export const US_CITIES_METERS: Meter[] = [
  // --- AUSTIN, TX (TX-ATX-01: Mueller Smart Grid District) ---
  {
    id: 'US-ATX-101',
    consumerName: 'David & Sarah Miller',
    consumerAddress: '4201 Berkman Dr, Austin, TX 78723',
    consumerType: 'residential',
    transformerId: 'TX-ATX-01',
    sanctionedLoadKw: 6.0,
    currentPowerKw: 3.10,
    currentWaterLph: 28.5,
    voltageV: 240,
    powerFactor: 0.96,
    classification: 'normal',
    theftProbability: 0.02,
    overuseProbability: 0.03,
    occupancyStatus: 'occupied',
    anomalyReason: 'Correlated evening HVAC, lighting, and domestic water flow within 6.0 kW contract.',
    consecutiveOveruseHours: 0,
    tamperState: 'none',
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'US-ATX-102',
    consumerName: 'Harrison Residence',
    consumerAddress: '1905 Aldrich St, Austin, TX 78723',
    consumerType: 'residential',
    transformerId: 'TX-ATX-01',
    sanctionedLoadKw: 5.5,
    currentPowerKw: 0.12,
    currentWaterLph: 0.1,
    voltageV: 242,
    powerFactor: 0.94,
    classification: 'normal',
    theftProbability: 0.02,
    overuseProbability: 0.01,
    occupancyStatus: 'vacant',
    anomalyReason: 'FALSE ALARM SUPPRESSED: Household away on travel. Zero water flow verifies unoccupied home.',
    consecutiveOveruseHours: 0,
    tamperState: 'vacation',
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'US-ATX-103',
    consumerName: 'Robert C. Vance',
    consumerAddress: '2100 Simond Ave, Austin, TX 78723',
    consumerType: 'residential',
    transformerId: 'TX-ATX-01',
    sanctionedLoadKw: 6.5,
    currentPowerKw: 0.05,
    currentWaterLph: 44.0,
    voltageV: 239,
    powerFactor: 0.86,
    classification: 'theft',
    theftProbability: 0.99,
    overuseProbability: 0.01,
    occupancyStatus: 'occupied',
    anomalyReason: 'METER BYPASS DETECTED: Smart water AMI registers 44.0 L/h while electric AMI reads 0.05 kW.',
    consecutiveOveruseHours: 0,
    tamperState: 'meter_bypass',
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'US-ATX-104',
    consumerName: 'Austin Compute Node LLC',
    consumerAddress: '4550 Mueller Blvd, Austin, TX 78723',
    consumerType: 'residential',
    transformerId: 'TX-ATX-01',
    sanctionedLoadKw: 5.0,
    currentPowerKw: 12.80,
    currentWaterLph: 31.0,
    voltageV: 236,
    powerFactor: 0.93,
    classification: 'overuse',
    theftProbability: 0.01,
    overuseProbability: 0.98,
    occupancyStatus: 'occupied',
    anomalyReason: 'SANCTIONED OVERLOAD: Continuous 12.80 kW load on 5.0 kW residential service (156% overload).',
    consecutiveOveruseHours: 6,
    tamperState: 'crypto_mining',
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'US-ATX-105',
    consumerName: 'Lauren & Mark Chen',
    consumerAddress: '3712 McCurdy St, Austin, TX 78723',
    consumerType: 'residential',
    transformerId: 'TX-ATX-01',
    sanctionedLoadKw: 6.0,
    currentPowerKw: 2.65,
    currentWaterLph: 22.0,
    voltageV: 240,
    powerFactor: 0.97,
    classification: 'normal',
    theftProbability: 0.02,
    overuseProbability: 0.02,
    occupancyStatus: 'occupied',
    anomalyReason: 'Normal residential consumption profile with synchronized water and power usage.',
    consecutiveOveruseHours: 0,
    tamperState: 'none',
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'US-ATX-106',
    consumerName: 'Mueller Pediatric Clinic',
    consumerAddress: '1301 Barbara Jordan Blvd, Austin, TX 78723',
    consumerType: 'commercial',
    transformerId: 'TX-ATX-01',
    sanctionedLoadKw: 18.0,
    currentPowerKw: 11.40,
    currentWaterLph: 52.0,
    voltageV: 239,
    powerFactor: 0.95,
    classification: 'normal',
    theftProbability: 0.01,
    overuseProbability: 0.03,
    occupancyStatus: 'occupied',
    anomalyReason: 'Medical office facility operating within contracted 18.0 kW commercial demand.',
    consecutiveOveruseHours: 0,
    tamperState: 'none',
    updatedAt: new Date().toISOString(),
  },

  // --- AUSTIN, TX (TX-ATX-02: East Travis Substation) ---
  {
    id: 'US-ATX-201',
    consumerName: 'Elena Rostova (Solar Prosumer)',
    consumerAddress: '1804 Philomena St, Austin, TX 78723',
    consumerType: 'residential',
    transformerId: 'TX-ATX-02',
    sanctionedLoadKw: 5.0,
    currentPowerKw: 1.45,
    currentWaterLph: 24.0,
    voltageV: 241,
    powerFactor: 0.98,
    classification: 'normal',
    theftProbability: 0.02,
    overuseProbability: 0.02,
    occupancyStatus: 'occupied',
    anomalyReason: 'Rooftop solar PV net-metered home with verified domestic water correlation.',
    consecutiveOveruseHours: 0,
    tamperState: 'none',
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'US-ATX-202',
    consumerName: 'Eastside Artisan Bakery & Roastery',
    consumerAddress: '2204 Manor Rd, Austin, TX 78722',
    consumerType: 'commercial',
    transformerId: 'TX-ATX-02',
    sanctionedLoadKw: 22.0,
    currentPowerKw: 16.50,
    currentWaterLph: 82.0,
    voltageV: 238,
    powerFactor: 0.94,
    classification: 'normal',
    theftProbability: 0.01,
    overuseProbability: 0.04,
    occupancyStatus: 'occupied',
    anomalyReason: 'Standard commercial food production schedule within approved 22.0 kW contract.',
    consecutiveOveruseHours: 0,
    tamperState: 'none',
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'US-ATX-203',
    consumerName: 'Marcus Thorne',
    consumerAddress: '1401 Robert Browning St, Austin, TX 78723',
    consumerType: 'residential',
    transformerId: 'TX-ATX-02',
    sanctionedLoadKw: 5.0,
    currentPowerKw: 2.30,
    currentWaterLph: 19.5,
    voltageV: 240,
    powerFactor: 0.96,
    classification: 'normal',
    theftProbability: 0.02,
    overuseProbability: 0.02,
    occupancyStatus: 'occupied',
    anomalyReason: 'Standard domestic residential consumption profile.',
    consecutiveOveruseHours: 0,
    tamperState: 'none',
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'US-ATX-204',
    consumerName: 'Apex Precision Prototyping',
    consumerAddress: '2800 E 4th St, Austin, TX 78702',
    consumerType: 'industrial',
    transformerId: 'TX-ATX-02',
    sanctionedLoadKw: 30.0,
    currentPowerKw: 21.40,
    currentWaterLph: 58.0,
    voltageV: 237,
    powerFactor: 0.91,
    classification: 'normal',
    theftProbability: 0.01,
    overuseProbability: 0.04,
    occupancyStatus: 'occupied',
    anomalyReason: 'Light industrial CNC equipment within sanctioned 30.0 kW capacity.',
    consecutiveOveruseHours: 0,
    tamperState: 'none',
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'US-ATX-205',
    consumerName: 'Carlos & Sofia Mendez',
    consumerAddress: '1610 Holly St, Austin, TX 78702',
    consumerType: 'residential',
    transformerId: 'TX-ATX-02',
    sanctionedLoadKw: 5.5,
    currentPowerKw: 0.04,
    currentWaterLph: 39.5,
    voltageV: 238,
    powerFactor: 0.87,
    classification: 'theft',
    theftProbability: 0.99,
    overuseProbability: 0.01,
    occupancyStatus: 'occupied',
    anomalyReason: 'METER BYPASS DETECTED: Active domestic water usage (39.5 L/h) with near-zero electric reading (0.04 kW).',
    consecutiveOveruseHours: 0,
    tamperState: 'meter_bypass',
    updatedAt: new Date().toISOString(),
  },

  // --- SAN DIEGO, CA (TX-SAN-01: Kearny Mesa Feeder) ---
  {
    id: 'US-SAN-101',
    consumerName: 'Pacific Coast Cold Storage',
    consumerAddress: '5420 Ruffin Rd, San Diego, CA 92123',
    consumerType: 'industrial',
    transformerId: 'TX-SAN-01',
    sanctionedLoadKw: 28.0,
    currentPowerKw: 20.80,
    currentWaterLph: 64.0,
    voltageV: 239,
    powerFactor: 0.92,
    classification: 'normal',
    theftProbability: 0.01,
    overuseProbability: 0.04,
    occupancyStatus: 'occupied',
    anomalyReason: 'Refrigeration compressors running within contracted 28.0 kW industrial service.',
    consecutiveOveruseHours: 0,
    tamperState: 'none',
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'US-SAN-102',
    consumerName: 'Brandon & Chloe Taylor',
    consumerAddress: '3811 Convoy St, San Diego, CA 92111',
    consumerType: 'residential',
    transformerId: 'TX-SAN-01',
    sanctionedLoadKw: 5.0,
    currentPowerKw: 2.40,
    currentWaterLph: 21.0,
    voltageV: 240,
    powerFactor: 0.96,
    classification: 'normal',
    theftProbability: 0.02,
    overuseProbability: 0.02,
    occupancyStatus: 'occupied',
    anomalyReason: 'Standard residential evening usage pattern.',
    consecutiveOveruseHours: 0,
    tamperState: 'none',
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'US-SAN-103',
    consumerName: 'Mesa EV Fast-Charge Garage',
    consumerAddress: '4190 Balboa Ave, San Diego, CA 92117',
    consumerType: 'residential',
    transformerId: 'TX-SAN-01',
    sanctionedLoadKw: 6.0,
    currentPowerKw: 14.20,
    currentWaterLph: 18.5,
    voltageV: 234,
    powerFactor: 0.94,
    classification: 'overuse',
    theftProbability: 0.01,
    overuseProbability: 0.98,
    occupancyStatus: 'occupied',
    anomalyReason: 'SANCTIONED OVERLOAD: Unauthorized dual Level-2 EV fleet chargers drawing 14.20 kW on 6.0 kW residential line.',
    consecutiveOveruseHours: 4,
    tamperState: 'crypto_mining',
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'US-SAN-104',
    consumerName: 'Dr. Hannah Lin',
    consumerAddress: '7120 Clairemont Mesa Blvd, San Diego, CA 92111',
    consumerType: 'residential',
    transformerId: 'TX-SAN-01',
    sanctionedLoadKw: 5.0,
    currentPowerKw: 0.11,
    currentWaterLph: 0.0,
    voltageV: 242,
    powerFactor: 0.95,
    classification: 'normal',
    theftProbability: 0.02,
    overuseProbability: 0.01,
    occupancyStatus: 'vacant',
    anomalyReason: 'FALSE ALARM SUPPRESSED: Zero water usage confirms unoccupied residence during conference travel.',
    consecutiveOveruseHours: 0,
    tamperState: 'vacation',
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'US-SAN-105',
    consumerName: 'Convoy Noodle House',
    consumerAddress: '4690 Convoy St, San Diego, CA 92111',
    consumerType: 'commercial',
    transformerId: 'TX-SAN-01',
    sanctionedLoadKw: 16.0,
    currentPowerKw: 11.90,
    currentWaterLph: 74.0,
    voltageV: 238,
    powerFactor: 0.95,
    classification: 'normal',
    theftProbability: 0.01,
    overuseProbability: 0.04,
    occupancyStatus: 'occupied',
    anomalyReason: 'Commercial kitchen electric induction and dishwashing within 16.0 kW limit.',
    consecutiveOveruseHours: 0,
    tamperState: 'none',
    updatedAt: new Date().toISOString(),
  },

  // --- BOULDER, CO (TX-BLD-01: Pearl Microgrid Feeder) ---
  {
    id: 'US-BLD-101',
    consumerName: 'Flatirons Alpine Gear Co.',
    consumerAddress: '1520 Pearl St, Boulder, CO 80302',
    consumerType: 'commercial',
    transformerId: 'TX-BLD-01',
    sanctionedLoadKw: 14.0,
    currentPowerKw: 8.60,
    currentWaterLph: 34.0,
    voltageV: 240,
    powerFactor: 0.96,
    classification: 'normal',
    theftProbability: 0.01,
    overuseProbability: 0.03,
    occupancyStatus: 'occupied',
    anomalyReason: 'Retail lighting and heat-pump operation within contracted capacity.',
    consecutiveOveruseHours: 0,
    tamperState: 'none',
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'US-BLD-102',
    consumerName: 'Derek & Jenna Walsh',
    consumerAddress: '2114 Canyon Blvd, Boulder, CO 80302',
    consumerType: 'residential',
    transformerId: 'TX-BLD-01',
    sanctionedLoadKw: 5.5,
    currentPowerKw: 0.05,
    currentWaterLph: 35.0,
    voltageV: 238,
    powerFactor: 0.89,
    classification: 'theft',
    theftProbability: 0.99,
    overuseProbability: 0.01,
    occupancyStatus: 'occupied',
    anomalyReason: 'METER BYPASS DETECTED: Active hot water draw (35.0 L/h) while electric AMI registers 0.05 kW.',
    consecutiveOveruseHours: 0,
    tamperState: 'meter_bypass',
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'US-BLD-103',
    consumerName: 'Nathaniel Brooks',
    consumerAddress: '940 Mapleton Ave, Boulder, CO 80304',
    consumerType: 'residential',
    transformerId: 'TX-BLD-01',
    sanctionedLoadKw: 5.0,
    currentPowerKw: 2.75,
    currentWaterLph: 25.0,
    voltageV: 241,
    powerFactor: 0.97,
    classification: 'normal',
    theftProbability: 0.02,
    overuseProbability: 0.03,
    occupancyStatus: 'occupied',
    anomalyReason: 'Normal residential heat-pump and domestic water profile.',
    consecutiveOveruseHours: 0,
    tamperState: 'none',
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'US-BLD-104',
    consumerName: 'Boulder Artisanal Hops Lab',
    consumerAddress: '3100 Arapahoe Ave, Boulder, CO 80303',
    consumerType: 'commercial',
    transformerId: 'TX-BLD-01',
    sanctionedLoadKw: 15.0,
    currentPowerKw: 10.90,
    currentWaterLph: 88.0,
    voltageV: 239,
    powerFactor: 0.93,
    classification: 'normal',
    theftProbability: 0.01,
    overuseProbability: 0.04,
    occupancyStatus: 'occupied',
    anomalyReason: 'Commercial brewing kettle and filtration cycles within 15.0 kW contract.',
    consecutiveOveruseHours: 0,
    tamperState: 'none',
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'US-BLD-105',
    consumerName: 'Claire & Evan Kowalski',
    consumerAddress: '1842 Spruce St, Boulder, CO 80302',
    consumerType: 'residential',
    transformerId: 'TX-BLD-01',
    sanctionedLoadKw: 4.5,
    currentPowerKw: 0.13,
    currentWaterLph: 0.1,
    voltageV: 242,
    powerFactor: 0.95,
    classification: 'normal',
    theftProbability: 0.02,
    overuseProbability: 0.01,
    occupancyStatus: 'vacant',
    anomalyReason: 'FALSE ALARM SUPPRESSED: Standby fridge load (0.13 kW) paired with zero water flow confirms vacancy.',
    consecutiveOveruseHours: 0,
    tamperState: 'vacation',
    updatedAt: new Date().toISOString(),
  },

  // --- CHICAGO, IL (TX-CHI-01: Bronzeville Smart Grid Feeder) ---
  {
    id: 'US-CHI-101',
    consumerName: 'Midwest Stamping & Fabrication',
    consumerAddress: '3410 S State St, Chicago, IL 60616',
    consumerType: 'industrial',
    transformerId: 'TX-CHI-01',
    sanctionedLoadKw: 35.0,
    currentPowerKw: 26.40,
    currentWaterLph: 54.0,
    voltageV: 237,
    powerFactor: 0.90,
    classification: 'normal',
    theftProbability: 0.01,
    overuseProbability: 0.04,
    occupancyStatus: 'occupied',
    anomalyReason: 'Industrial press operations within contracted 35.0 kW capacity.',
    consecutiveOveruseHours: 0,
    tamperState: 'none',
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'US-CHI-102',
    consumerName: 'Darnell & Keisha Washington',
    consumerAddress: '4122 S Michigan Ave, Chicago, IL 60653',
    consumerType: 'residential',
    transformerId: 'TX-CHI-01',
    sanctionedLoadKw: 5.0,
    currentPowerKw: 2.90,
    currentWaterLph: 27.5,
    voltageV: 240,
    powerFactor: 0.96,
    classification: 'normal',
    theftProbability: 0.02,
    overuseProbability: 0.03,
    occupancyStatus: 'occupied',
    anomalyReason: 'Healthy residential multi-source correlation during evening peak.',
    consecutiveOveruseHours: 0,
    tamperState: 'none',
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'US-CHI-103',
    consumerName: 'South Loop Server Hosting',
    consumerAddress: '3750 S Indiana Ave, Chicago, IL 60653',
    consumerType: 'residential',
    transformerId: 'TX-CHI-01',
    sanctionedLoadKw: 5.0,
    currentPowerKw: 13.40,
    currentWaterLph: 22.0,
    voltageV: 233,
    powerFactor: 0.91,
    classification: 'overuse',
    theftProbability: 0.01,
    overuseProbability: 0.98,
    occupancyStatus: 'occupied',
    anomalyReason: 'SANCTIONED OVERLOAD: High-density server racks drawing 13.40 kW on 5.0 kW residential tariff.',
    consecutiveOveruseHours: 7,
    tamperState: 'crypto_mining',
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'US-CHI-104',
    consumerName: 'Bronzeville Community Grocer',
    consumerAddress: '4301 S Cottage Grove Ave, Chicago, IL 60653',
    consumerType: 'commercial',
    transformerId: 'TX-CHI-01',
    sanctionedLoadKw: 20.0,
    currentPowerKw: 14.80,
    currentWaterLph: 48.0,
    voltageV: 238,
    powerFactor: 0.94,
    classification: 'normal',
    theftProbability: 0.01,
    overuseProbability: 0.04,
    occupancyStatus: 'occupied',
    anomalyReason: 'Commercial display refrigeration and lighting within 20.0 kW sanctioned limit.',
    consecutiveOveruseHours: 0,
    tamperState: 'none',
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'US-CHI-105',
    consumerName: 'Arthur & Gloria Kowalczyk',
    consumerAddress: '3918 S Calumet Ave, Chicago, IL 60653',
    consumerType: 'residential',
    transformerId: 'TX-CHI-01',
    sanctionedLoadKw: 4.5,
    currentPowerKw: 2.10,
    currentWaterLph: 19.0,
    voltageV: 240,
    powerFactor: 0.96,
    classification: 'normal',
    theftProbability: 0.02,
    overuseProbability: 0.02,
    occupancyStatus: 'occupied',
    anomalyReason: 'Normal residential baseline consumption.',
    consecutiveOveruseHours: 0,
    tamperState: 'none',
    updatedAt: new Date().toISOString(),
  },

  // --- ITHACA, NY (TX-ITH-01: Cayuga Heights Feeder) ---
  {
    id: 'US-ITH-101',
    consumerName: 'Prof. Julian Vance',
    consumerAddress: '412 Highland Rd, Ithaca, NY 14850',
    consumerType: 'residential',
    transformerId: 'TX-ITH-01',
    sanctionedLoadKw: 5.5,
    currentPowerKw: 2.80,
    currentWaterLph: 26.0,
    voltageV: 240,
    powerFactor: 0.97,
    classification: 'normal',
    theftProbability: 0.02,
    overuseProbability: 0.02,
    occupancyStatus: 'occupied',
    anomalyReason: 'Correlated residential hydronic heating and domestic water draw.',
    consecutiveOveruseHours: 0,
    tamperState: 'none',
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'US-ITH-102',
    consumerName: 'Cayuga Lakeview Inn',
    consumerAddress: '804 Hanshaw Rd, Ithaca, NY 14850',
    consumerType: 'commercial',
    transformerId: 'TX-ITH-01',
    sanctionedLoadKw: 20.0,
    currentPowerKw: 14.20,
    currentWaterLph: 76.0,
    voltageV: 239,
    powerFactor: 0.95,
    classification: 'normal',
    theftProbability: 0.01,
    overuseProbability: 0.04,
    occupancyStatus: 'occupied',
    anomalyReason: 'Hospitality laundry and guest water/electric demand within 20.0 kW contract.',
    consecutiveOveruseHours: 0,
    tamperState: 'none',
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'US-ITH-103',
    consumerName: 'Gregory & Patricia Shaw',
    consumerAddress: '219 Triphammer Rd, Ithaca, NY 14850',
    consumerType: 'residential',
    transformerId: 'TX-ITH-01',
    sanctionedLoadKw: 5.0,
    currentPowerKw: 0.04,
    currentWaterLph: 33.5,
    voltageV: 238,
    powerFactor: 0.88,
    classification: 'theft',
    theftProbability: 0.99,
    overuseProbability: 0.01,
    occupancyStatus: 'occupied',
    anomalyReason: 'METER BYPASS DETECTED: Active water usage (33.5 L/h) with bypassed electric meter (0.04 kW).',
    consecutiveOveruseHours: 0,
    tamperState: 'meter_bypass',
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'US-ITH-104',
    consumerName: ' Finger Lakes Botanical Conservatory',
    consumerAddress: '1020 N Cayuga St, Ithaca, NY 14850',
    consumerType: 'commercial',
    transformerId: 'TX-ITH-01',
    sanctionedLoadKw: 12.0,
    currentPowerKw: 7.90,
    currentWaterLph: 62.0,
    voltageV: 240,
    powerFactor: 0.96,
    classification: 'normal',
    theftProbability: 0.01,
    overuseProbability: 0.03,
    occupancyStatus: 'occupied',
    anomalyReason: 'Greenhouse irrigation and grow-lamp cycle within 12.0 kW commercial contract.',
    consecutiveOveruseHours: 0,
    tamperState: 'none',
    updatedAt: new Date().toISOString(),
  },
];

// Initial incident logs (Synthetic Grid)
export const INITIAL_INCIDENTS: Incident[] = [
  {
    id: 'INC-2026-081',
    meterId: 'MTR-103',
    consumerName: 'Rajesh Varma (Villa 7C)',
    type: 'theft',
    severity: 'critical',
    powerKw: 0.04,
    waterLph: 36.2,
    occupancyScore: 905.0,
    description: 'Confirmed physical meter bypass: Water usage sustained at 36.2 L/h while electric AMI registered 0.04 kW.',
    timestamp: new Date(Date.now() - 25 * 60000).toISOString(),
    status: 'investigating',
    inspectorAssigned: 'Field Unit A-101',
    actionNotes: 'Field inspection crew dispatched with optical probe and seal audit kit.',
  },
  {
    id: 'INC-2026-082',
    meterId: 'MTR-201',
    consumerName: 'Vikram Joshi (Residency 101)',
    type: 'overuse',
    severity: 'high',
    powerKw: 9.85,
    waterLph: 24.0,
    occupancyScore: 2.43,
    description: 'Sustained load breach: Consumer drew 9.85 kW continuously for 5 hours on a 4.0 kW sanctioned connection (146% overload).',
    timestamp: new Date(Date.now() - 65 * 60000).toISOString(),
    status: 'confirmed',
    inspectorAssigned: 'Field Unit B-204',
    actionNotes: 'Tariff revision notice issued. Phase balancing scheduled on TX-105.',
  },
];

// US Cities Incidents
export const US_CITIES_INCIDENTS: Incident[] = [
  {
    id: 'INC-US-001',
    meterId: 'US-ATX-103',
    consumerName: 'Robert C. Vance',
    type: 'theft',
    severity: 'critical',
    powerKw: 0.05,
    waterLph: 44.0,
    occupancyScore: 880.0,
    description: 'Austin Mueller Feeder Alert: Active municipal water flow (44.0 L/h) confirms occupancy while electric AMI registers 0.05 kW.',
    timestamp: new Date(Date.now() - 18 * 60000).toISOString(),
    status: 'investigating',
    inspectorAssigned: 'Field Unit A-101',
    actionNotes: 'Austin Energy revenue protection unit dispatched to 2100 Simond Ave.',
  },
  {
    id: 'INC-US-002',
    meterId: 'US-ATX-104',
    consumerName: 'Austin Compute Node LLC',
    type: 'overuse',
    severity: 'high',
    powerKw: 12.80,
    waterLph: 31.0,
    occupancyScore: 2.42,
    description: 'Mueller Feeder Overload: Consumer drawing 12.80 kW continuously against 5.0 kW sanctioned residential contract.',
    timestamp: new Date(Date.now() - 42 * 60000).toISOString(),
    status: 'confirmed',
    inspectorAssigned: 'Field Unit B-204',
    actionNotes: 'Commercial tariff reclassification notice issued.',
  },
  {
    id: 'INC-US-003',
    meterId: 'US-ATX-205',
    consumerName: 'Carlos & Sofia Mendez',
    type: 'theft',
    severity: 'critical',
    powerKw: 0.04,
    waterLph: 39.5,
    occupancyScore: 790.0,
    description: 'East Travis Feeder Alert: High water usage (39.5 L/h) decoupled from electric meter (0.04 kW). Suspected shunt bypass.',
    timestamp: new Date(Date.now() - 55 * 60000).toISOString(),
    status: 'investigating',
    inspectorAssigned: 'Field Unit C-309',
    actionNotes: 'Meter socket physical inspection queued.',
  },
  {
    id: 'INC-US-004',
    meterId: 'US-SAN-103',
    consumerName: 'Mesa EV Fast-Charge Garage',
    type: 'overuse',
    severity: 'high',
    powerKw: 14.20,
    waterLph: 18.5,
    occupancyScore: 1.30,
    description: 'San Diego Kearny Mesa Alert: Unsanctioned 14.20 kW continuous draw exceeding 6.0 kW residential rating by 137%.',
    timestamp: new Date(Date.now() - 75 * 60000).toISOString(),
    status: 'investigating',
    inspectorAssigned: 'Field Unit B-204',
    actionNotes: 'Transformer thermal load check initiated on TX-SAN-01.',
  },
  {
    id: 'INC-US-005',
    meterId: 'US-BLD-102',
    consumerName: 'Derek & Jenna Walsh',
    type: 'theft',
    severity: 'critical',
    powerKw: 0.05,
    waterLph: 35.0,
    occupancyScore: 700.0,
    description: 'Boulder Pearl Microgrid Alert: Water AMI registers 35.0 L/h while electric AMI reads 0.05 kW.',
    timestamp: new Date(Date.now() - 95 * 60000).toISOString(),
    status: 'investigating',
    inspectorAssigned: 'Field Unit A-101',
    actionNotes: 'Automated tamper flag verified by XGBoost multi-source classifier.',
  },
  {
    id: 'INC-US-006',
    meterId: 'US-CHI-103',
    consumerName: 'South Loop Server Hosting',
    type: 'overuse',
    severity: 'high',
    powerKw: 13.40,
    waterLph: 22.0,
    occupancyScore: 1.64,
    description: 'Chicago Bronzeville Alert: 13.40 kW continuous load for 7 hours on a 5.0 kW residential connection.',
    timestamp: new Date(Date.now() - 120 * 60000).toISOString(),
    status: 'confirmed',
    inspectorAssigned: 'Grid Audit Unit D-12',
    actionNotes: 'Demand limiter notice issued to account holder.',
  },
  {
    id: 'INC-US-007',
    meterId: 'US-ITH-103',
    consumerName: 'Gregory & Patricia Shaw',
    type: 'theft',
    severity: 'critical',
    powerKw: 0.04,
    waterLph: 33.5,
    occupancyScore: 670.0,
    description: 'Ithaca Cayuga Feeder Alert: Sustained domestic water consumption (33.5 L/h) with near-zero active power (0.04 kW).',
    timestamp: new Date(Date.now() - 140 * 60000).toISOString(),
    status: 'investigating',
    inspectorAssigned: 'Field Unit C-309',
    actionNotes: 'Scheduled for on-site secondary line tap check.',
  },
];

// Re-export SGCC State Grid Dataset
export { SGCC_METERS, SGCC_TRANSFORMERS, SGCC_INCIDENTS } from './sgccData';


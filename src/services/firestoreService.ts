import {
  collection,
  doc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  onSnapshot,
  query,
  where,
} from 'firebase/firestore';
import {
  User,
  browserLocalPersistence,
  setPersistence,
  signInWithEmailAndPassword,
  signOut as firebaseSignOut,
} from 'firebase/auth';
import { auth, db, handleFirestoreError, OperationType } from '../firebase';
import { Meter, Incident, Transformer, TamperState, AuthSession } from '../types';
import {
  INITIAL_METERS,
  INITIAL_TRANSFORMERS,
  INITIAL_INCIDENTS,
  US_CITIES_METERS,
  US_CITIES_TRANSFORMERS,
  US_CITIES_INCIDENTS,
  SGCC_METERS,
  SGCC_TRANSFORMERS,
  SGCC_INCIDENTS,
  generate24HourProfile,
} from './gridSimulation';
import { classifyMultiSourceReading } from './aiClassifier';
import { getGoogleNow } from './googleTimeService';
import { markSessionStarted, setAuthSignInInProgress } from './sessionManager';

const VALID_ID_PATTERN = /^[a-zA-Z0-9_-]{1,128}$/;

function isValidMeterIdClaim(value: unknown): value is string {
  return typeof value === 'string' && VALID_ID_PATTERN.test(value.trim());
}

/**
 * Verifies the Firebase Auth ID token custom claims on the live user object.
 * Never reads role, admin status, or meterId from localStorage.
 */
export async function resolveSessionFromFirebaseUser(
  firebaseUser: User,
  options?: { forceRefresh?: boolean; requiredRole?: 'admin' | 'user' }
): Promise<AuthSession | null> {
  const tokenResult = await firebaseUser.getIdTokenResult(options?.forceRefresh ?? true);
  const claims = tokenResult.claims;
  const now = getGoogleNow().toISOString();
  const verifiedEmail = firebaseUser.email || '';

  const isAdminClaim = claims.admin === true;
  const meterIdClaim = isValidMeterIdClaim(claims.meterId) ? claims.meterId.trim() : null;

  if (options?.requiredRole === 'admin') {
    if (!isAdminClaim) {
      return null;
    }
    return {
      id: `SES-ADMIN-${firebaseUser.uid.slice(0, 24)}`,
      role: 'admin',
      subjectId: verifiedEmail || firebaseUser.uid,
      displayName: firebaseUser.displayName || verifiedEmail || 'Administrator',
      subtitle: 'System Administrator',
      authMethod: 'firebase_email',
      firebaseUid: firebaseUser.uid,
      status: 'active',
      createdAt: now,
      lastActiveAt: now,
    };
  }

  if (options?.requiredRole === 'user') {
    if (!meterIdClaim) {
      return null;
    }
    return {
      id: `SES-USER-${meterIdClaim.slice(0, 24)}`,
      role: 'user',
      subjectId: meterIdClaim,
      meterId: meterIdClaim,
      displayName: firebaseUser.displayName || verifiedEmail || meterIdClaim,
      subtitle: verifiedEmail || `Smart Meter ${meterIdClaim}`,
      authMethod: 'firebase_email',
      firebaseUid: firebaseUser.uid,
      status: 'active',
      createdAt: now,
      lastActiveAt: now,
    };
  }

  // Session restore: check admin claim first, then consumer meterId claim.
  if (isAdminClaim) {
    return {
      id: `SES-ADMIN-${firebaseUser.uid.slice(0, 24)}`,
      role: 'admin',
      subjectId: verifiedEmail || firebaseUser.uid,
      displayName: firebaseUser.displayName || verifiedEmail || 'Administrator',
      subtitle: 'System Administrator',
      authMethod: 'firebase_email',
      firebaseUid: firebaseUser.uid,
      status: 'active',
      createdAt: now,
      lastActiveAt: now,
    };
  }

  if (meterIdClaim) {
    return {
      id: `SES-USER-${meterIdClaim.slice(0, 24)}`,
      role: 'user',
      subjectId: meterIdClaim,
      meterId: meterIdClaim,
      displayName: firebaseUser.displayName || verifiedEmail || meterIdClaim,
      subtitle: verifiedEmail || `Smart Meter ${meterIdClaim}`,
      authMethod: 'firebase_email',
      firebaseUid: firebaseUser.uid,
      status: 'active',
      createdAt: now,
      lastActiveAt: now,
    };
  }

  return null;
}

/**
 * Ensures the currently signed-in Firebase Auth user carries admin === true
 * before issuing privileged Firestore writes.
 */
async function requireAdminClaim(): Promise<User> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Administrator sign-in is required.');
  }
  const tokenResult = await user.getIdTokenResult();
  if (tokenResult.claims.admin !== true) {
    throw new Error('Administrator privileges (admin=true custom claim) are required.');
  }
  return user;
}

// Record an active admin authentication session in Firestore (admins only per firestore.rules)
async function recordAdminAuthSession(session: AuthSession): Promise<void> {
  try {
    await setDoc(doc(db, 'auth_sessions', session.id), session);
  } catch (error) {
    console.warn('Admin session audit record warning:', error);
  }
}

// Admin Sign-In using Firebase Auth Email & Password + mandatory admin=true custom claim
export async function signInAdminWithEmailPassword(
  email: string,
  password: string
): Promise<AuthSession> {
  const normalizedEmail = email.trim().toLowerCase();
  setAuthSignInInProgress(true);
  try {
    try {
      await setPersistence(auth, browserLocalPersistence);
    } catch {
      // Fallback to default Firebase persistence if storage is restricted
    }
    const cred = await signInWithEmailAndPassword(auth, normalizedEmail, password);
    const session = await resolveSessionFromFirebaseUser(cred.user, {
      forceRefresh: true,
      requiredRole: 'admin',
    });

    if (!session) {
      await firebaseSignOut(auth).catch(() => {});
      throw new Error('Access denied. This account does not have the admin=true custom claim.');
    }

    markSessionStarted(false);
    await recordAdminAuthSession(session);
    return session;
  } finally {
    setAuthSignInInProgress(false);
  }
}

// Consumer Sign-In using Firebase Auth Email & Password + mandatory meterId custom claim
export async function signInConsumerWithEmailPassword(
  email: string,
  password: string
): Promise<AuthSession> {
  const normalizedEmail = email.trim().toLowerCase();
  setAuthSignInInProgress(true);
  try {
    try {
      await setPersistence(auth, browserLocalPersistence);
    } catch {
      // Fallback to default Firebase persistence if storage is restricted
    }
    const cred = await signInWithEmailAndPassword(auth, normalizedEmail, password);
    const session = await resolveSessionFromFirebaseUser(cred.user, {
      forceRefresh: true,
      requiredRole: 'user',
    });

    if (!session) {
      await firebaseSignOut(auth).catch(() => {});
      throw new Error('Access denied. This account is not linked to a Smart Meter ID claim.');
    }

    markSessionStarted(false);
    return session;
  } finally {
    setAuthSignInInProgress(false);
  }
}

// End an active authentication session
export async function endFirebaseAuthSession(session: AuthSession | null): Promise<void> {
  try {
    if (session?.role === 'admin' && auth.currentUser) {
      const tokenResult = await auth.currentUser.getIdTokenResult();
      if (tokenResult.claims.admin === true) {
        await updateDoc(doc(db, 'auth_sessions', session.id), {
          status: 'signed_out',
          lastActiveAt: getGoogleNow().toISOString(),
        });
      }
    }
  } catch (error) {
    console.warn('Session sign-out audit update warning:', error);
  } finally {
    if (auth.currentUser) {
      await firebaseSignOut(auth).catch((err) => {
        console.warn('Firebase sign-out warning:', err);
      });
    }
  }
}

function attachHistoryProfile(data: Meter): Meter {
  return {
    ...data,
    history: generate24HourProfile(
      data.id,
      data.sanctionedLoadKw,
      data.tamperState || 'none',
      data.currentPowerKw,
      data.currentWaterLph,
      getGoogleNow().getHours(),
      data.consumerType
    ),
  };
}

// Admin-only: Subscribe to all meters in real-time
export function subscribeToMeters(
  callback: (meters: Meter[]) => void,
  onError?: (err: Error) => void
) {
  const metersCol = collection(db, 'meters');
  return onSnapshot(
    metersCol,
    (snapshot) => {
      const meters: Meter[] = [];
      snapshot.forEach((docSnap) => {
        meters.push(attachHistoryProfile(docSnap.data() as Meter));
      });
      meters.sort((a, b) => a.id.localeCompare(b.id));
      callback(meters);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, 'meters');
      } catch (e) {
        if (onError) onError(e as Error);
      }
    }
  );
}

// Consumer-scoped: Subscribe ONLY to the signed-in consumer's own meter document
export function subscribeToMeterById(
  meterId: string,
  callback: (meter: Meter | null) => void,
  onError?: (err: Error) => void
) {
  const meterRef = doc(db, 'meters', meterId);
  return onSnapshot(
    meterRef,
    (docSnap) => {
      if (!docSnap.exists()) {
        callback(null);
        return;
      }
      callback(attachHistoryProfile(docSnap.data() as Meter));
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.GET, `meters/${meterId}`);
      } catch (e) {
        if (onError) onError(e as Error);
      }
    }
  );
}

// Admin-only: Subscribe to all incidents in real-time
export function subscribeToIncidents(
  callback: (incidents: Incident[]) => void,
  onError?: (err: Error) => void
) {
  const incidentsCol = collection(db, 'incidents');
  return onSnapshot(
    incidentsCol,
    (snapshot) => {
      const incidents: Incident[] = [];
      snapshot.forEach((docSnap) => {
        incidents.push(docSnap.data() as Incident);
      });
      incidents.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
      callback(incidents);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, 'incidents');
      } catch (e) {
        if (onError) onError(e as Error);
      }
    }
  );
}

// Consumer-scoped: Subscribe ONLY to incidents matching the consumer's meterId claim
export function subscribeToIncidentsForMeter(
  meterId: string,
  callback: (incidents: Incident[]) => void,
  onError?: (err: Error) => void
) {
  const incidentsQuery = query(
    collection(db, 'incidents'),
    where('meterId', '==', meterId)
  );
  return onSnapshot(
    incidentsQuery,
    (snapshot) => {
      const incidents: Incident[] = [];
      snapshot.forEach((docSnap) => {
        incidents.push(docSnap.data() as Incident);
      });
      incidents.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
      callback(incidents);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, `incidents?meterId=${meterId}`);
      } catch (e) {
        if (onError) onError(e as Error);
      }
    }
  );
}

// Admin-only: Subscribe to transformers in real-time
export function subscribeToTransformers(
  callback: (transformers: Transformer[]) => void,
  onError?: (err: Error) => void
) {
  const transformersCol = collection(db, 'transformers');
  return onSnapshot(
    transformersCol,
    (snapshot) => {
      const transformers: Transformer[] = [];
      snapshot.forEach((docSnap) => {
        transformers.push(docSnap.data() as Transformer);
      });
      transformers.sort((a, b) => a.id.localeCompare(b.id));
      callback(transformers);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, 'transformers');
      } catch (e) {
        if (onError) onError(e as Error);
      }
    }
  );
}

// Admin-only: Update a meter reading and reclassify via XGBoost
export async function updateMeterSimulationReading(
  meter: Meter,
  updates: {
    powerKw?: number;
    waterLph?: number;
    voltageV?: number;
    powerFactor?: number;
    tamperState?: TamperState;
    hourOfDay?: number;
  }
): Promise<Meter> {
  await requireAdminClaim();

  const newPower = updates.powerKw !== undefined ? Number(updates.powerKw.toFixed(2)) : meter.currentPowerKw;
  const newWater = updates.waterLph !== undefined ? Number(updates.waterLph.toFixed(1)) : meter.currentWaterLph;
  const newVoltage = updates.voltageV !== undefined ? Math.round(updates.voltageV) : meter.voltageV;
  const newPowerFactor =
    updates.powerFactor !== undefined ? Number(updates.powerFactor.toFixed(2)) : meter.powerFactor;
  const newTamperState = updates.tamperState !== undefined ? updates.tamperState : meter.tamperState;
  const hour = updates.hourOfDay ?? getGoogleNow().getHours();

  const consecutiveHours = computeConsecutiveOveruseHours(meter, newPower);

  // Run XGBoost Multi-Source Classification
  const classificationResult = classifyMultiSourceReading({
    powerKw: newPower,
    waterLph: newWater,
    sanctionedLoadKw: meter.sanctionedLoadKw,
    consecutiveOveruseHours: consecutiveHours,
    hourOfDay: hour,
    consumerType: meter.consumerType,
    voltageV: newVoltage,
    powerFactor: newPowerFactor,
  });

  const safeReason = classificationResult.anomalyReason.slice(0, 490);

  const updatedMeter: Meter = {
    id: meter.id,
    consumerName: meter.consumerName,
    consumerAddress: meter.consumerAddress,
    consumerType: meter.consumerType,
    transformerId: meter.transformerId,
    sanctionedLoadKw: meter.sanctionedLoadKw,
    currentPowerKw: newPower,
    currentWaterLph: newWater,
    voltageV: newVoltage,
    powerFactor: newPowerFactor,
    classification: classificationResult.classification,
    theftProbability: Number(classificationResult.theftProbability.toFixed(4)),
    overuseProbability: Number(classificationResult.overuseProbability.toFixed(4)),
    occupancyStatus: classificationResult.occupancyStatus,
    anomalyReason: safeReason,
    consecutiveOveruseHours: consecutiveHours,
    tamperState: newTamperState,
    updatedAt: getGoogleNow().toISOString(),
  };

  try {
    await setDoc(doc(db, 'meters', meter.id), updatedMeter, { merge: true });

    // Create or update incident record when anomaly is detected
    if (classificationResult.classification === 'theft') {
      const incidentId = `INC-T-${meter.id}`;
      const incident: Incident = {
        id: incidentId,
        meterId: meter.id,
        consumerName: meter.consumerName,
        type: 'theft',
        severity: 'critical',
        powerKw: updatedMeter.currentPowerKw,
        waterLph: updatedMeter.currentWaterLph,
        occupancyScore: classificationResult.occupancyConsistencyIndex,
        description: safeReason,
        timestamp: getGoogleNow().toISOString(),
        status: 'investigating',
        inspectorAssigned: 'Field Unit A-101',
        actionNotes: 'Automated alert: Active water occupancy detected during suppressed electric meter flow.',
      };
      await setDoc(doc(db, 'incidents', incidentId), incident);
    } else if (classificationResult.classification === 'overuse') {
      const incidentId = `INC-O-${meter.id}`;
      const incident: Incident = {
        id: incidentId,
        meterId: meter.id,
        consumerName: meter.consumerName,
        type: 'overuse',
        severity: 'high',
        powerKw: updatedMeter.currentPowerKw,
        waterLph: updatedMeter.currentWaterLph,
        occupancyScore: classificationResult.occupancyConsistencyIndex,
        description: safeReason,
        timestamp: getGoogleNow().toISOString(),
        status: 'investigating',
        inspectorAssigned: 'Field Unit B-204',
        actionNotes: 'Automated alert: Sanctioned load capacity limit continuously breached.',
      };
      await setDoc(doc(db, 'incidents', incidentId), incident);
    }

    return {
      ...updatedMeter,
      history: generate24HourProfile(
        updatedMeter.id,
        updatedMeter.sanctionedLoadKw,
        updatedMeter.tamperState,
        updatedMeter.currentPowerKw,
        updatedMeter.currentWaterLph,
        hour,
        updatedMeter.consumerType
      ),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `meters/${meter.id}`);
    throw error;
  }
}

// Unified overuse duration rule (matches ml/generate_data.py):
// power > 1.25 * sanctionedLoadKw; first such hour is counted as 0.
function computeConsecutiveOveruseHours(meter: Meter, newPower: number): number {
  const threshold = meter.sanctionedLoadKw * 1.25;
  if (newPower > threshold) {
    const wasOveruse = meter.currentPowerKw > threshold;
    return wasOveruse ? Math.min((meter.consecutiveOveruseHours || 0) + 1, 24) : 0;
  }
  return 0;
}

// Admin-only: Update incident status or inspector
export async function updateIncident(
  incidentId: string,
  updates: Partial<Incident>
): Promise<void> {
  await requireAdminClaim();
  try {
    const cleanUpdates: Record<string, unknown> = {};
    Object.entries(updates).forEach(([k, v]) => {
      if (v !== undefined) cleanUpdates[k] = v;
    });
    await updateDoc(doc(db, 'incidents', incidentId), cleanUpdates);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `incidents/${incidentId}`);
  }
}

// Admin-only: Add a new consumer meter
export async function addCustomMeter(
  meter: Omit<
    Meter,
    | 'theftProbability'
    | 'overuseProbability'
    | 'occupancyStatus'
    | 'anomalyReason'
    | 'consecutiveOveruseHours'
    | 'updatedAt'
  >
): Promise<void> {
  await requireAdminClaim();

  const classificationResult = classifyMultiSourceReading({
    powerKw: meter.currentPowerKw,
    waterLph: meter.currentWaterLph,
    sanctionedLoadKw: meter.sanctionedLoadKw,
    consecutiveOveruseHours: 0,
    hourOfDay: getGoogleNow().getHours(),
    consumerType: meter.consumerType,
  });

  const fullMeter: Meter = {
    ...meter,
    classification: classificationResult.classification,
    theftProbability: Number(classificationResult.theftProbability.toFixed(4)),
    overuseProbability: Number(classificationResult.overuseProbability.toFixed(4)),
    occupancyStatus: classificationResult.occupancyStatus,
    anomalyReason: classificationResult.anomalyReason.slice(0, 490),
    consecutiveOveruseHours: 0,
    updatedAt: getGoogleNow().toISOString(),
  };

  try {
    await setDoc(doc(db, 'meters', fullMeter.id), fullMeter);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `meters/${fullMeter.id}`);
  }
}

// Admin-only: Reset grid back to default baseline
export async function resetGridToDefault(): Promise<void> {
  await switchGridDataset('default');
}

// Admin-only: Switch dataset between Synthetic Greenwood (12 nodes), US Cities (30 nodes), and SGCC State Grid (28 nodes)
export async function switchGridDataset(dataset: 'default' | 'us_cities' | 'sgcc'): Promise<void> {
  await requireAdminClaim();
  try {
    let metersToLoad = INITIAL_METERS;
    let transformersToLoad = INITIAL_TRANSFORMERS;
    let incidentsToLoad = INITIAL_INCIDENTS;

    if (dataset === 'sgcc') {
      metersToLoad = SGCC_METERS;
      transformersToLoad = SGCC_TRANSFORMERS;
      incidentsToLoad = SGCC_INCIDENTS;
    } else if (dataset === 'us_cities') {
      metersToLoad = US_CITIES_METERS;
      transformersToLoad = US_CITIES_TRANSFORMERS;
      incidentsToLoad = US_CITIES_INCIDENTS;
    }

    const currentMetersSnap = await getDocs(collection(db, 'meters'));
    await Promise.all(currentMetersSnap.docs.map((d) => deleteDoc(d.ref)));

    const currentTxSnap = await getDocs(collection(db, 'transformers'));
    await Promise.all(currentTxSnap.docs.map((d) => deleteDoc(d.ref)));

    const currentIncSnap = await getDocs(collection(db, 'incidents'));
    await Promise.all(currentIncSnap.docs.map((d) => deleteDoc(d.ref)));

    await Promise.all(
      transformersToLoad.map((tx) => setDoc(doc(db, 'transformers', tx.id), tx))
    );

    await Promise.all(
      metersToLoad.map((mtr) => {
        const { history, ...sanitized } = mtr;
        return setDoc(doc(db, 'meters', mtr.id), sanitized);
      })
    );

    await Promise.all(
      incidentsToLoad.map((inc) => setDoc(doc(db, 'incidents', inc.id), inc))
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'dataset_switch');
  }
}

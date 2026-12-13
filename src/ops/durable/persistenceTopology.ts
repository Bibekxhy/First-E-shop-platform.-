// Single source of truth for selecting the authoritative durable persistence backend
// and reporting multi-instance / cloud-replication topology without split-brain ambiguity.
import path from 'node:path';

export type DurableBackendPreference = 'auto' | 'supabase' | 'firestore' | 'file' | 'none';
export type DurableCandidateBackend = 'supabase' | 'firestore' | 'file';
export type ActiveDurableBackend = DurableCandidateBackend | 'memory' | 'none';

export interface PersistenceTopologyInput {
  env?: NodeJS.ProcessEnv;
  dataDir: string;
  supabaseAvailable: boolean;
  firestoreAvailable: boolean;
}

export interface PersistenceTopologyPlan {
  preference: DurableBackendPreference;
  disabled: boolean;
  candidateOrder: DurableCandidateBackend[];
  dualCloudConfigured: boolean;
  fileDirResolved: string | null;
  fileDirError: string | null;
  warnings: string[];
}

export interface ActivePersistenceTopology {
  preference: DurableBackendPreference;
  disabled: boolean;
  activeBackend: ActiveDurableBackend;
  persistenceMode: 'cloud-replicated' | 'persistent-disk' | 'ephemeral-local';
  multiInstanceMode: 'single-writer-cloud-backed' | 'single-instance-only';
  dualCloudConfigured: boolean;
  warnings: string[];
}

const VALID_PREFERENCES = new Set<DurableBackendPreference>(['auto', 'supabase', 'firestore', 'file', 'none']);

export function resolvePersistenceTopology(input: PersistenceTopologyInput): PersistenceTopologyPlan {
  const env = input.env || process.env;
  const warnings: string[] = [];
  const disabled = String(env.OPS_DURABLE_DISABLE || '').trim() === '1';

  const rawPref = String(env.OPS_DURABLE_BACKEND || 'auto').trim().toLowerCase();
  let preference: DurableBackendPreference = 'auto';
  if (VALID_PREFERENCES.has(rawPref as DurableBackendPreference)) {
    preference = rawPref as DurableBackendPreference;
  } else if (rawPref) {
    warnings.push(
      `OPS_DURABLE_BACKEND="${rawPref}" is not recognized (use auto, supabase, firestore, file, or none); falling back to auto.`
    );
  }

  let fileDirResolved: string | null = null;
  let fileDirError: string | null = null;
  const rawFileDir = String(env.OPS_DURABLE_DIR || '').trim();
  if (rawFileDir) {
    const resolvedDataDir = path.resolve(input.dataDir);
    const resolvedTarget = path.resolve(rawFileDir);
    if (resolvedTarget === resolvedDataDir || resolvedTarget.startsWith(resolvedDataDir + path.sep)) {
      fileDirError = 'OPS_DURABLE_DIR must be OUTSIDE the data folder, or it is wiped together with it';
    } else {
      fileDirResolved = resolvedTarget;
    }
  }

  const dualCloudConfigured = Boolean(input.supabaseAvailable && input.firestoreAvailable);

  if (disabled || preference === 'none') {
    if (disabled && (input.supabaseAvailable || input.firestoreAvailable)) {
      warnings.push('OPS_DURABLE_DISABLE=1 is set: cloud mirroring is paused even though cloud credentials exist.');
    }
    return {
      preference: disabled ? 'none' : preference,
      disabled: disabled || preference === 'none',
      candidateOrder: [],
      dualCloudConfigured,
      fileDirResolved,
      fileDirError,
      warnings
    };
  }

  if (dualCloudConfigured && preference === 'auto') {
    warnings.push(
      'Both Supabase and Firestore credentials are configured; Supabase is selected as the single authoritative cloud mirror. Set OPS_DURABLE_BACKEND=supabase (or firestore) to pin your preferred backend explicitly.'
    );
  }

  let candidateOrder: DurableCandidateBackend[] = [];
  if (preference === 'supabase') {
    candidateOrder = ['supabase'];
  } else if (preference === 'firestore') {
    candidateOrder = ['firestore'];
  } else if (preference === 'file') {
    candidateOrder = ['file'];
  } else {
    if (input.supabaseAvailable) candidateOrder.push('supabase');
    if (input.firestoreAvailable) candidateOrder.push('firestore');
    if (rawFileDir) candidateOrder.push('file');
  }

  return {
    preference,
    disabled: false,
    candidateOrder,
    dualCloudConfigured,
    fileDirResolved,
    fileDirError,
    warnings
  };
}

export function summarizeActiveTopology(
  plan: PersistenceTopologyPlan,
  activeStoreName: string | null | undefined
): ActivePersistenceTopology {
  const normalized = String(activeStoreName || '').trim().toLowerCase();
  let activeBackend: ActiveDurableBackend = 'none';
  if (normalized === 'supabase') activeBackend = 'supabase';
  else if (normalized === 'firestore') activeBackend = 'firestore';
  else if (normalized === 'file' || normalized.startsWith('file:')) activeBackend = 'file';
  else if (normalized === 'memory') activeBackend = 'memory';

  const persistenceMode: ActivePersistenceTopology['persistenceMode'] =
    activeBackend === 'supabase' || activeBackend === 'firestore'
      ? 'cloud-replicated'
      : activeBackend === 'file'
        ? 'persistent-disk'
        : 'ephemeral-local';

  const multiInstanceMode: ActivePersistenceTopology['multiInstanceMode'] =
    persistenceMode === 'cloud-replicated'
      ? 'single-writer-cloud-backed'
      : 'single-instance-only';

  return {
    preference: plan.preference,
    disabled: plan.disabled,
    activeBackend,
    persistenceMode,
    multiInstanceMode,
    dualCloudConfigured: plan.dualCloudConfigured,
    warnings: [...plan.warnings]
  };
}

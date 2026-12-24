import { randomUUID } from 'crypto';
import { DatabaseSync } from 'node:sqlite';

export type OperationStatus = 'PENDING' | 'EXECUTING' | 'APPLIED' | 'FAILED' | 'CANCELLED';

export interface StartOperationInput {
  idempotencyKey: string;
  operationType: string;
  target: Record<string, string>;
  intendedState: Record<string, string>;
}

export interface OperationalOperation extends StartOperationInput {
  id: string;
  status: OperationStatus;
  createdAt: string;
  updatedAt: string;
}

export type ProposalStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'STALE' | 'EXECUTING' | 'APPLIED' | 'FAILED' | 'CANCELLED';
export type AutomationMode = 'DISABLED' | 'ASSISTED' | 'AUTOMATIC';

export interface CreateProposalInput {
  automationType: string;
  resourceType: string;
  resourceId: string;
  snapshot: Record<string, unknown>;
  proposedChange: Record<string, unknown>;
  reason: string;
}

export interface Proposal extends CreateProposalInput {
  id: string;
  status: ProposalStatus;
  createdAt: string;
  updatedAt: string;
}

export interface ProposalEvent {
  id: string;
  proposalId: string;
  fromStatus: ProposalStatus | null;
  toStatus: ProposalStatus;
  actor: string;
  reason: string;
  occurredAt: string;
}

export interface AutomationPolicy {
  id: string;
  automationType: string;
  mode: AutomationMode;
  policy: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface AuditLog {
  id: string;
  proposalId?: string;
  eventType: string;
  details: Record<string, unknown>;
  occurredAt: string;
}

type OperationRow = {
  id: string;
  idempotency_key: string;
  operation_type: string;
  target_json: string;
  intended_state_json: string;
  status: OperationStatus;
  created_at: string;
  updated_at: string;
};

type ProposalRow = {
  id: string;
  automation_type: string;
  resource_type: string;
  resource_id: string;
  snapshot_json: string;
  proposed_change_json: string;
  reason: string;
  status: ProposalStatus;
  created_at: string;
  updated_at: string;
};

type ProposalEventRow = {
  id: string;
  proposal_id: string;
  from_status: ProposalStatus | null;
  to_status: ProposalStatus;
  actor: string;
  reason: string;
  occurred_at: string;
};

type AutomationPolicyRow = {
  id: string;
  automation_type: string;
  mode: AutomationMode;
  policy_json: string;
  created_at: string;
  updated_at: string;
};

type AuditLogRow = {
  id: string;
  proposal_id: string | null;
  event_type: string;
  details_json: string;
  occurred_at: string;
};

const INITIAL_MIGRATION = '001_initial_operational_schema';
const PROPOSAL_MIGRATION = '002_proposals_and_audit';
const MERCHANT_RESEARCH_MIGRATION = '003_merchant_research_cache';
const CLASSIFICATION_CACHE_MIGRATION = '004_classification_cache';
const PROVIDER_RATE_LIMITS_MIGRATION = '005_provider_rate_limits';

export interface MerchantResearchCacheEntry {
  merchantKey: string;
  research: string;
  updatedAt: string;
}

export type ClassificationResponseType = 'existing' | 'unidentified';

export interface ClassificationCacheEntry {
  fingerprint: string;
  responseType: ClassificationResponseType;
  categoryId?: string;
  updatedAt: string;
}

export interface ProviderDailyQuota {
  provider: string;
  requestsRemaining: number;
  resetAt: Date;
}

const allowedProposalTransitions: Record<ProposalStatus, ProposalStatus[]> = {
  PENDING: ['APPROVED', 'REJECTED', 'CANCELLED', 'STALE'],
  APPROVED: ['EXECUTING', 'STALE', 'CANCELLED'],
  REJECTED: [],
  STALE: [],
  EXECUTING: ['APPLIED', 'FAILED'],
  APPLIED: [],
  FAILED: ['APPROVED', 'CANCELLED', 'STALE'],
  CANCELLED: [],
};

class OperationalDatabase {
  private readonly database: DatabaseSync;

  private closed = false;

  constructor(path: string) {
    this.database = new DatabaseSync(path, { enableForeignKeyConstraints: true });
  }

  public migrate(): void {
    this.createMigrationTable();
    this.applyMigration(INITIAL_MIGRATION, () => this.createOperationalTables());
    this.applyMigration(PROPOSAL_MIGRATION, () => this.createProposalTables());
    this.applyMigration(MERCHANT_RESEARCH_MIGRATION, () => this.createMerchantResearchCache());
    this.applyMigration(CLASSIFICATION_CACHE_MIGRATION, () => this.createClassificationCache());
    this.applyMigration(PROVIDER_RATE_LIMITS_MIGRATION, () => this.createProviderRateLimits());
  }

  public getAppliedMigrations(): string[] {
    return this.database.prepare(
      'SELECT name FROM schema_migrations ORDER BY name',
    ).all().map((row) => String(row.name));
  }

  public getMerchantResearch(merchantKey: string): MerchantResearchCacheEntry | undefined {
    const row = this.database.prepare(
      'SELECT * FROM merchant_research_cache WHERE merchant_key = ?',
    ).get(merchantKey) as { merchant_key: string; research: string; updated_at: string } | undefined;
    return row ? {
      merchantKey: row.merchant_key,
      research: row.research,
      updatedAt: row.updated_at,
    } : undefined;
  }

  public saveMerchantResearch(merchantKey: string, research: string): MerchantResearchCacheEntry {
    const result = { merchantKey, research, updatedAt: new Date().toISOString() };
    this.database.prepare(`
      INSERT INTO merchant_research_cache (merchant_key, research, updated_at)
      VALUES (?, ?, ?)
      ON CONFLICT(merchant_key) DO UPDATE SET research = excluded.research, updated_at = excluded.updated_at
    `).run(result.merchantKey, result.research, result.updatedAt);
    return result;
  }

  public getClassification(fingerprint: string): ClassificationCacheEntry | undefined {
    const row = this.database.prepare(
      'SELECT * FROM classification_cache WHERE fingerprint = ?',
    ).get(fingerprint) as {
      fingerprint: string;
      response_type: ClassificationResponseType;
      category_id: string | null;
      updated_at: string;
    } | undefined;
    return row ? {
      fingerprint: row.fingerprint,
      responseType: row.response_type,
      categoryId: row.category_id ?? undefined,
      updatedAt: row.updated_at,
    } : undefined;
  }

  public saveClassification(
    fingerprint: string,
    responseType: ClassificationResponseType,
    categoryId?: string,
  ): ClassificationCacheEntry {
    const result: ClassificationCacheEntry = {
      fingerprint,
      responseType,
      categoryId,
      updatedAt: new Date().toISOString(),
    };
    this.database.prepare(`
      INSERT INTO classification_cache (fingerprint, response_type, category_id, updated_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(fingerprint) DO UPDATE SET
        response_type = excluded.response_type,
        category_id = excluded.category_id,
        updated_at = excluded.updated_at
    `).run(result.fingerprint, result.responseType, result.categoryId ?? null, result.updatedAt);
    return result;
  }

  public getProviderDailyQuota(provider: string): ProviderDailyQuota | undefined {
    const row = this.database.prepare(
      'SELECT provider, requests_remaining, reset_at FROM provider_rate_limits WHERE provider = ?',
    ).get(provider) as {
      provider: string;
      requests_remaining: number;
      reset_at: string;
    } | undefined;
    return row ? {
      provider: row.provider,
      requestsRemaining: row.requests_remaining,
      resetAt: new Date(row.reset_at),
    } : undefined;
  }

  public saveProviderDailyQuota(
    provider: string,
    requestsRemaining: number,
    resetAt: Date,
  ): ProviderDailyQuota {
    const updatedAt = new Date().toISOString();
    this.database.prepare(`
      INSERT INTO provider_rate_limits (provider, requests_remaining, reset_at, updated_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(provider) DO UPDATE SET
        requests_remaining = excluded.requests_remaining,
        reset_at = excluded.reset_at,
        updated_at = excluded.updated_at
    `).run(provider, requestsRemaining, resetAt.toISOString(), updatedAt);
    return { provider, requestsRemaining, resetAt };
  }

  public startOperation(input: StartOperationInput): OperationalOperation {
    const existing = this.getOperationByIdempotencyKey(input.idempotencyKey);
    if (existing) {
      return existing;
    }

    const now = new Date().toISOString();
    const operation: OperationalOperation = {
      id: randomUUID(),
      ...input,
      status: 'EXECUTING',
      createdAt: now,
      updatedAt: now,
    };

    this.database.prepare(`
      INSERT INTO operations (
        id, idempotency_key, operation_type, target_json, intended_state_json,
        status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      operation.id,
      operation.idempotencyKey,
      operation.operationType,
      JSON.stringify(operation.target),
      JSON.stringify(operation.intendedState),
      operation.status,
      operation.createdAt,
      operation.updatedAt,
    );

    return operation;
  }

  public getOperation(id: string): OperationalOperation | undefined {
    const row = this.database.prepare(
      'SELECT * FROM operations WHERE id = ?',
    ).get(id) as OperationRow | undefined;
    return row ? this.toOperation(row) : undefined;
  }

  public getRecoverableOperations(): OperationalOperation[] {
    return this.database.prepare(
      "SELECT * FROM operations WHERE status = 'EXECUTING' ORDER BY created_at",
    ).all().map((row) => this.toOperation(row as OperationRow));
  }

  public async reconcileInterruptedOperations(
    reconcile: (operation: OperationalOperation) => Promise<'APPLIED' | 'PENDING'>,
  ): Promise<string[]> {
    const reconciled: string[] = [];
    const operations = this.getRecoverableOperations();

    for (const operation of operations) {
      const status = await reconcile(operation);
      const now = new Date().toISOString();
      this.database.prepare(
        'UPDATE operations SET status = ?, updated_at = ? WHERE id = ?',
      ).run(status, now, operation.id);
      reconciled.push(operation.id);
    }

    return reconciled;
  }

  public createProposal(input: CreateProposalInput): Proposal {
    const now = new Date().toISOString();
    const proposal: Proposal = {
      id: randomUUID(),
      ...input,
      status: 'PENDING',
      createdAt: now,
      updatedAt: now,
    };

    this.database.prepare(`
      INSERT INTO proposals (
        id, automation_type, resource_type, resource_id, snapshot_json,
        proposed_change_json, reason, status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      proposal.id,
      proposal.automationType,
      proposal.resourceType,
      proposal.resourceId,
      JSON.stringify(proposal.snapshot),
      JSON.stringify(proposal.proposedChange),
      proposal.reason,
      proposal.status,
      proposal.createdAt,
      proposal.updatedAt,
    );
    this.recordProposalEvent(proposal.id, null, 'PENDING', 'SYSTEM', proposal.reason, now);
    return proposal;
  }

  public transitionProposal(
    id: string,
    toStatus: ProposalStatus,
    actor: string,
    reason: string,
  ): Proposal {
    const proposal = this.getProposal(id);
    if (!proposal) {
      throw new Error(`Proposal ${id} not found`);
    }
    if (!allowedProposalTransitions[proposal.status].includes(toStatus)) {
      throw new Error(`Invalid proposal transition from ${proposal.status} to ${toStatus}`);
    }

    const now = new Date().toISOString();
    this.database.prepare(
      'UPDATE proposals SET status = ?, updated_at = ? WHERE id = ?',
    ).run(toStatus, now, id);
    this.recordProposalEvent(id, proposal.status, toStatus, actor, reason, now);
    return { ...proposal, status: toStatus, updatedAt: now };
  }

  public getProposalEvents(proposalId: string): ProposalEvent[] {
    return this.database.prepare(
      'SELECT * FROM proposal_events WHERE proposal_id = ? ORDER BY occurred_at, id',
    ).all(proposalId).map((row) => this.toProposalEvent(row as ProposalEventRow));
  }

  public setAutomationPolicy(
    automationType: string,
    mode: AutomationMode,
    policy: Record<string, unknown>,
    actor = 'SYSTEM',
  ): AutomationPolicy {
    const existing = this.getAutomationPolicy(automationType);
    const now = new Date().toISOString();
    const result: AutomationPolicy = {
      id: existing?.id ?? randomUUID(),
      automationType,
      mode,
      policy,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };

    this.database.prepare(`
      INSERT INTO automation_policies (
        id, automation_type, mode, policy_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(automation_type) DO UPDATE SET
        mode = excluded.mode,
        policy_json = excluded.policy_json,
        updated_at = excluded.updated_at
    `).run(
      result.id,
      result.automationType,
      result.mode,
      JSON.stringify(result.policy),
      result.createdAt,
      result.updatedAt,
    );
    this.recordAuditLog(
      undefined,
      'automation_policy_updated',
      { automationType, mode, policy, actor },
      now,
    );
    return result;
  }

  public getAutomationPolicy(automationType: string): AutomationPolicy | undefined {
    const row = this.database.prepare(
      'SELECT * FROM automation_policies WHERE automation_type = ?',
    ).get(automationType) as AutomationPolicyRow | undefined;
    return row ? this.toAutomationPolicy(row) : undefined;
  }

  public listAutomationPolicies(): AutomationPolicy[] {
    return this.database.prepare(
      'SELECT * FROM automation_policies ORDER BY automation_type',
    ).all().map((row) => this.toAutomationPolicy(row as AutomationPolicyRow));
  }

  public getAuditLogs(): AuditLog[] {
    return this.database.prepare(
      'SELECT * FROM audit_logs ORDER BY occurred_at, id',
    ).all().map((row) => this.toAuditLog(row as AuditLogRow));
  }

  public close(): void {
    if (!this.closed) {
      this.database.close();
      this.closed = true;
    }
  }

  private createMigrationTable(): void {
    this.database.exec(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        name TEXT PRIMARY KEY NOT NULL,
        applied_at TEXT NOT NULL
      )
    `);
  }

  private applyMigration(name: string, apply: () => void): void {
    const existing = this.database.prepare(
      'SELECT name FROM schema_migrations WHERE name = ?',
    ).get(name);
    if (existing !== undefined) {
      return;
    }

    this.database.exec('BEGIN IMMEDIATE');
    try {
      apply();
      this.database.prepare(
        'INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)',
      ).run(name, new Date().toISOString());
      this.database.exec('COMMIT');
    } catch (error) {
      this.database.exec('ROLLBACK');
      throw error;
    }
  }

  private createOperationalTables(): void {
    this.database.exec(`
      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY NOT NULL,
        value_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS budget_connections (
        id TEXT PRIMARY KEY NOT NULL,
        budget_id TEXT NOT NULL UNIQUE,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS automation_policies (
        id TEXT PRIMARY KEY NOT NULL,
        automation_type TEXT NOT NULL,
        mode TEXT NOT NULL,
        policy_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE (automation_type)
      );

      CREATE TABLE IF NOT EXISTS operations (
        id TEXT PRIMARY KEY NOT NULL,
        idempotency_key TEXT NOT NULL UNIQUE,
        operation_type TEXT NOT NULL,
        target_json TEXT NOT NULL,
        intended_state_json TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('PENDING', 'EXECUTING', 'APPLIED', 'FAILED', 'CANCELLED')),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS operations_status_idx ON operations (status);
    `);
  }

  private createProposalTables(): void {
    this.database.exec(`
      CREATE TABLE IF NOT EXISTS proposals (
        id TEXT PRIMARY KEY NOT NULL,
        automation_type TEXT NOT NULL,
        resource_type TEXT NOT NULL,
        resource_id TEXT NOT NULL,
        snapshot_json TEXT NOT NULL,
        proposed_change_json TEXT NOT NULL,
        reason TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'STALE', 'EXECUTING', 'APPLIED', 'FAILED', 'CANCELLED')),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS proposal_events (
        id TEXT PRIMARY KEY NOT NULL,
        proposal_id TEXT NOT NULL REFERENCES proposals(id),
        from_status TEXT,
        to_status TEXT NOT NULL,
        actor TEXT NOT NULL,
        reason TEXT NOT NULL,
        occurred_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS audit_logs (
        id TEXT PRIMARY KEY NOT NULL,
        proposal_id TEXT REFERENCES proposals(id),
        event_type TEXT NOT NULL,
        details_json TEXT NOT NULL,
        occurred_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS proposals_status_idx ON proposals (status);
      CREATE INDEX IF NOT EXISTS proposal_events_proposal_idx ON proposal_events (proposal_id);
    `);
  }

  private createMerchantResearchCache(): void {
    this.database.exec(`
      CREATE TABLE IF NOT EXISTS merchant_research_cache (
        merchant_key TEXT PRIMARY KEY NOT NULL,
        research TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);
  }

  private createClassificationCache(): void {
    this.database.exec(`
      CREATE TABLE IF NOT EXISTS classification_cache (
        fingerprint TEXT PRIMARY KEY NOT NULL,
        response_type TEXT NOT NULL CHECK (response_type IN ('existing', 'unidentified')),
        category_id TEXT,
        updated_at TEXT NOT NULL
      );
    `);
  }

  private createProviderRateLimits(): void {
    this.database.exec(`
      CREATE TABLE IF NOT EXISTS provider_rate_limits (
        provider TEXT PRIMARY KEY NOT NULL,
        requests_remaining INTEGER NOT NULL CHECK (requests_remaining >= 0),
        reset_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);
  }

  private getOperationByIdempotencyKey(idempotencyKey: string): OperationalOperation | undefined {
    const row = this.database.prepare(
      'SELECT * FROM operations WHERE idempotency_key = ?',
    ).get(idempotencyKey) as OperationRow | undefined;
    return row ? this.toOperation(row) : undefined;
  }

  private toOperation(row: OperationRow): OperationalOperation {
    return {
      id: row.id,
      idempotencyKey: row.idempotency_key,
      operationType: row.operation_type,
      target: JSON.parse(row.target_json) as Record<string, string>,
      intendedState: JSON.parse(row.intended_state_json) as Record<string, string>,
      status: row.status,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  public getProposal(id: string): Proposal | undefined {
    const row = this.database.prepare(
      'SELECT * FROM proposals WHERE id = ?',
    ).get(id) as ProposalRow | undefined;
    return row ? this.toProposal(row) : undefined;
  }

  public listProposals(status?: ProposalStatus): Proposal[] {
    const rows = status === undefined
      ? this.database.prepare(
        'SELECT * FROM proposals ORDER BY created_at DESC, rowid DESC',
      ).all()
      : this.database.prepare(
        'SELECT * FROM proposals WHERE status = ? ORDER BY created_at DESC, rowid DESC',
      ).all(status);
    return rows.map((row) => this.toProposal(row as ProposalRow));
  }

  public findActiveProposal(
    automationType: string,
    resourceType: string,
    resourceId: string,
  ): Proposal | undefined {
    const row = this.database.prepare(`
      SELECT * FROM proposals
      WHERE automation_type = ? AND resource_type = ? AND resource_id = ?
        AND status IN ('PENDING', 'APPROVED', 'EXECUTING')
      ORDER BY created_at DESC
      LIMIT 1
    `).get(automationType, resourceType, resourceId) as ProposalRow | undefined;
    return row ? this.toProposal(row) : undefined;
  }

  private recordProposalEvent(
    proposalId: string,
    fromStatus: ProposalStatus | null,
    toStatus: ProposalStatus,
    actor: string,
    reason: string,
    occurredAt: string,
  ): void {
    this.database.prepare(`
      INSERT INTO proposal_events (
        id, proposal_id, from_status, to_status, actor, reason, occurred_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(randomUUID(), proposalId, fromStatus, toStatus, actor, reason, occurredAt);
    this.recordAuditLog(
      proposalId,
      'proposal_transition',
      { fromStatus, toStatus, actor, reason },
      occurredAt,
    );
  }

  private recordAuditLog(
    proposalId: string | undefined,
    eventType: string,
    details: Record<string, unknown>,
    occurredAt: string,
  ): void {
    this.database.prepare(`
      INSERT INTO audit_logs (id, proposal_id, event_type, details_json, occurred_at)
      VALUES (?, ?, ?, ?, ?)
    `).run(randomUUID(), proposalId ?? null, eventType, JSON.stringify(details), occurredAt);
  }

  private toProposal(row: ProposalRow): Proposal {
    return {
      id: row.id,
      automationType: row.automation_type,
      resourceType: row.resource_type,
      resourceId: row.resource_id,
      snapshot: JSON.parse(row.snapshot_json) as Record<string, unknown>,
      proposedChange: JSON.parse(row.proposed_change_json) as Record<string, unknown>,
      reason: row.reason,
      status: row.status,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  private toProposalEvent(row: ProposalEventRow): ProposalEvent {
    return {
      id: row.id,
      proposalId: row.proposal_id,
      fromStatus: row.from_status,
      toStatus: row.to_status,
      actor: row.actor,
      reason: row.reason,
      occurredAt: row.occurred_at,
    };
  }

  private toAutomationPolicy(row: AutomationPolicyRow): AutomationPolicy {
    return {
      id: row.id,
      automationType: row.automation_type,
      mode: row.mode,
      policy: JSON.parse(row.policy_json) as Record<string, unknown>,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  private toAuditLog(row: AuditLogRow): AuditLog {
    return {
      id: row.id,
      proposalId: row.proposal_id ?? undefined,
      eventType: row.event_type,
      details: JSON.parse(row.details_json) as Record<string, unknown>,
      occurredAt: row.occurred_at,
    };
  }
}

export default OperationalDatabase;

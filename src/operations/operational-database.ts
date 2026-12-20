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

const INITIAL_MIGRATION = '001_initial_operational_schema';

class OperationalDatabase {
  private readonly database: DatabaseSync;

  private closed = false;

  constructor(path: string) {
    this.database = new DatabaseSync(path, { enableForeignKeyConstraints: true });
  }

  public migrate(): void {
    this.createMigrationTable();
    const existing = this.database.prepare(
      'SELECT name FROM schema_migrations WHERE name = ?',
    );

    if (existing.get(INITIAL_MIGRATION) !== undefined) {
      return;
    }

    this.database.exec('BEGIN IMMEDIATE');
    try {
      this.createOperationalTables();
      this.database.prepare(
        'INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)',
      ).run(INITIAL_MIGRATION, new Date().toISOString());
      this.database.exec('COMMIT');
    } catch (error) {
      this.database.exec('ROLLBACK');
      throw error;
    }
  }

  public getAppliedMigrations(): string[] {
    return this.database.prepare(
      'SELECT name FROM schema_migrations ORDER BY name',
    ).all().map((row) => String(row.name));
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
}

export default OperationalDatabase;

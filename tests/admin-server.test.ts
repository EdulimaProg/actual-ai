import fs from 'fs';
import os from 'os';
import path from 'path';
import OperationalDatabase from '../src/operations/operational-database';
import ProposalWorkflowService from '../src/operations/proposal-workflow-service';
import AdminServer from '../src/web/admin-server';

describe('AdminServer', () => {
  let directory: string;
  let database: OperationalDatabase;
  let server: AdminServer;
  let baseUrl: string;
  const authorization = `Basic ${Buffer.from('admin:secret-password').toString('base64')}`;

  beforeEach(async () => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'actual-ai-admin-'));
    database = new OperationalDatabase(path.join(directory, 'operations.sqlite'));
    database.migrate();
    database.setAutomationPolicy('payee_normalization', 'ASSISTED', {});
    server = new AdminServer(database, new ProposalWorkflowService(database), {
      port: 0,
      username: 'admin',
      password: 'secret-password',
    });
    const port = await server.start();
    baseUrl = `http://127.0.0.1:${port}`;
  });

  afterEach(async () => {
    await server.stop();
    database.close();
    fs.rmSync(directory, { recursive: true, force: true });
  });

  function createProposal() {
    return database.createProposal({
      automationType: 'payee_normalization',
      resourceType: 'payee_equivalence',
      resourceId: 'drogasil',
      snapshot: { payees: ['one', 'two'] },
      proposedChange: { canonicalName: 'Drogasil' },
      reason: 'Equivalent names.',
    });
  }

  it('requires administrator credentials before exposing proposals', async () => {
    const response = await fetch(`${baseUrl}/api/proposals`);

    expect(response.status).toBe(401);
    expect(response.headers.get('www-authenticate')).toContain('Basic');
  });

  it('lists and approves a proposal through the authenticated API', async () => {
    const proposal = createProposal();

    const list = await fetch(`${baseUrl}/api/proposals?status=PENDING`, {
      headers: { authorization },
    });
    expect(list.status).toBe(200);
    await expect(list.json()).resolves.toEqual([
      expect.objectContaining({ id: proposal.id, status: 'PENDING' }),
    ]);

    const approve = await fetch(`${baseUrl}/api/proposals/${proposal.id}/approve`, {
      method: 'POST',
      headers: { authorization, 'content-type': 'application/json' },
      body: JSON.stringify({ reason: 'Confirmed after review' }),
    });
    expect(approve.status).toBe(200);
    await expect(approve.json()).resolves.toEqual(
      expect.objectContaining({ id: proposal.id, status: 'APPROVED' }),
    );

    const events = await fetch(`${baseUrl}/api/proposals/${proposal.id}/events`, {
      headers: { authorization },
    });
    await expect(events.json()).resolves.toEqual(
      expect.arrayContaining([expect.objectContaining({ toStatus: 'APPROVED', actor: 'ADMIN' })]),
    );
  });

  it('refuses a state-changing request without an explicit reason', async () => {
    const proposal = createProposal();

    const response = await fetch(`${baseUrl}/api/proposals/${proposal.id}/reject`, {
      method: 'POST',
      headers: { authorization, 'content-type': 'application/json' },
      body: JSON.stringify({}),
    });

    expect(response.status).toBe(400);
    expect(database.getProposal(proposal.id)?.status).toBe('PENDING');
  });

  it('updates an automation mode through the authenticated API', async () => {
    const response = await fetch(`${baseUrl}/api/policies/payee_normalization`, {
      method: 'PUT',
      headers: { authorization, 'content-type': 'application/json' },
      body: JSON.stringify({ mode: 'DISABLED', policy: { reason: 'Maintenance' } }),
    });

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual(
      expect.objectContaining({ automationType: 'payee_normalization', mode: 'DISABLED' }),
    );
    expect(database.getAutomationPolicy('payee_normalization')?.mode).toBe('DISABLED');
  });
});

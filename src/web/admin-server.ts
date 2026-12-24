import {
  createServer, IncomingMessage, Server, ServerResponse,
} from 'node:http';
import { AddressInfo } from 'node:net';
import { timingSafeEqual } from 'node:crypto';
import OperationalDatabase, { ProposalStatus } from '../operations/operational-database';
import ProposalWorkflowService from '../operations/proposal-workflow-service';

const proposalStatuses: ProposalStatus[] = [
  'PENDING', 'APPROVED', 'REJECTED', 'STALE', 'EXECUTING', 'APPLIED', 'FAILED', 'CANCELLED',
];

export interface AdminServerOptions {
  port: number;
  username: string;
  password: string;
}

class AdminServer {
  private readonly database: OperationalDatabase;

  private readonly workflow: ProposalWorkflowService;

  private readonly options: AdminServerOptions;

  private server?: Server;

  constructor(
    database: OperationalDatabase,
    workflow: ProposalWorkflowService,
    options: AdminServerOptions,
  ) {
    this.database = database;
    this.workflow = workflow;
    this.options = options;
  }

  public async start(): Promise<number> {
    if (this.server) {
      throw new Error('Administration server is already running');
    }
    this.server = createServer((request, response) => {
      void this.handle(request, response);
    });
    await new Promise<void>((resolve, reject) => {
      this.server?.once('error', reject);
      this.server?.listen(this.options.port, '0.0.0.0', resolve);
    });
    const address = this.server.address();
    if (!address || typeof address === 'string') {
      throw new Error('Administration server did not expose a TCP port');
    }
    return (address as AddressInfo).port;
  }

  public async stop(): Promise<void> {
    if (!this.server) return;
    const runningServer = this.server;
    this.server = undefined;
    await new Promise<void>((resolve, reject) => {
      runningServer.close((error) => (error ? reject(error) : resolve()));
    });
  }

  private async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    try {
      if (!this.isAuthenticated(request)) {
        response.setHeader('www-authenticate', 'Basic realm="Actual AI Fork"');
        this.respondJson(response, 401, { error: 'Authentication required' });
        return;
      }

      const url = new URL(request.url ?? '/', 'http://localhost');
      if (request.method === 'GET' && url.pathname === '/') {
        this.respondHtml(response, 200, this.renderPage());
        return;
      }
      if (request.method === 'GET' && url.pathname === '/api/proposals') {
        const status = this.parseProposalStatus(url.searchParams.get('status'));
        this.respondJson(response, 200, this.database.listProposals(status));
        return;
      }
      if (request.method === 'GET' && url.pathname === '/api/policies') {
        this.respondJson(response, 200, this.database.listAutomationPolicies());
        return;
      }
      const policyMatch = /^\/api\/policies\/([^/]+)$/u.exec(url.pathname);
      if (request.method === 'PUT' && policyMatch) {
        await this.handlePolicyUpdate(response, decodeURIComponent(policyMatch[1]), request);
        return;
      }

      const eventMatch = /^\/api\/proposals\/([^/]+)\/events$/u.exec(url.pathname);
      if (request.method === 'GET' && eventMatch) {
        const proposalId = decodeURIComponent(eventMatch[1]);
        if (!this.database.getProposal(proposalId)) {
          this.respondJson(response, 404, { error: 'Proposal not found' });
          return;
        }
        this.respondJson(response, 200, this.database.getProposalEvents(proposalId));
        return;
      }

      const proposalMatch = /^\/api\/proposals\/([^/]+)$/u.exec(url.pathname);
      if (request.method === 'GET' && proposalMatch) {
        const proposal = this.database.getProposal(decodeURIComponent(proposalMatch[1]));
        if (!proposal) {
          this.respondJson(response, 404, { error: 'Proposal not found' });
          return;
        }
        this.respondJson(response, 200, proposal);
        return;
      }

      const actionMatch = /^\/api\/proposals\/([^/]+)\/(approve|reject|cancel|execute)$/u.exec(url.pathname);
      if (request.method === 'POST' && actionMatch) {
        await this.handleAction(
          response,
          decodeURIComponent(actionMatch[1]),
          actionMatch[2] as 'approve' | 'reject' | 'cancel' | 'execute',
          request,
        );
        return;
      }

      this.respondJson(response, 404, { error: 'Not found' });
    } catch (error) {
      console.error('Administration request failed:', error);
      this.respondJson(response, 500, { error: 'Internal server error' });
    }
  }

  private async handleAction(
    response: ServerResponse,
    proposalId: string,
    action: 'approve' | 'reject' | 'cancel' | 'execute',
    request: IncomingMessage,
  ): Promise<void> {
    try {
      if (action === 'execute') {
        this.respondJson(response, 200, await this.workflow.execute(proposalId));
        return;
      }
      const { reason } = await this.parseActionBody(request);
      const proposal = action === 'approve'
        ? this.workflow.approve(proposalId, 'ADMIN', reason)
        : action === 'reject'
          ? this.workflow.reject(proposalId, 'ADMIN', reason)
          : this.workflow.cancel(proposalId, 'ADMIN', reason);
      this.respondJson(response, 200, proposal);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unable to change proposal';
      const status = message.includes('not found') ? 404
        : message.includes('reason') ? 400
          : 409;
      this.respondJson(response, status, { error: message });
    }
  }

  private async handlePolicyUpdate(
    response: ServerResponse,
    automationType: string,
    request: IncomingMessage,
  ): Promise<void> {
    try {
      const body = await this.readJsonBody(request);
      const mode = typeof body === 'object' && body !== null && 'mode' in body
        ? (body as { mode?: unknown }).mode
        : undefined;
      const policy = typeof body === 'object' && body !== null && 'policy' in body
        ? (body as { policy?: unknown }).policy
        : {};
      if (mode !== 'DISABLED' && mode !== 'ASSISTED' && mode !== 'AUTOMATIC') {
        throw new Error('Policy mode must be DISABLED, ASSISTED, or AUTOMATIC');
      }
      if (typeof policy !== 'object' || policy === null || Array.isArray(policy)) {
        throw new Error('Policy must be a JSON object');
      }
      this.respondJson(
        response,
        200,
        this.database.setAutomationPolicy(automationType, mode, policy as Record<string, unknown>, 'ADMIN'),
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unable to update policy';
      this.respondJson(response, 400, { error: message });
    }
  }

  private parseProposalStatus(value: string | null): ProposalStatus | undefined {
    if (value === null || value === '') return undefined;
    if ((proposalStatuses as string[]).includes(value)) return value as ProposalStatus;
    throw new Error('Invalid proposal status');
  }

  private async parseActionBody(request: IncomingMessage): Promise<{ reason: string }> {
    const body = await this.readJsonBody(request);
    const reason = typeof body === 'object' && body !== null && 'reason' in body
      ? (body as { reason?: unknown }).reason
      : undefined;
    if (typeof reason !== 'string' || reason.trim().length === 0 || reason.length > 1_000) {
      throw new Error('A reason between 1 and 1000 characters is required');
    }
    return { reason: reason.trim() };
  }

  private async readJsonBody(request: IncomingMessage): Promise<unknown> {
    const raw = await this.readBody(request);
    try {
      return JSON.parse(raw);
    } catch {
      throw new Error('Request body must be valid JSON');
    }
  }

  private readBody(request: IncomingMessage): Promise<string> {
    return new Promise((resolve, reject) => {
      const chunks: Buffer[] = [];
      let length = 0;
      request.on('data', (chunk: Buffer) => {
        length += chunk.length;
        if (length > 16_384) {
          reject(new Error('Request body is too large'));
          request.destroy();
          return;
        }
        chunks.push(chunk);
      });
      request.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
      request.on('error', reject);
    });
  }

  private isAuthenticated(request: IncomingMessage): boolean {
    const authorization = request.headers.authorization;
    if (!authorization?.startsWith('Basic ')) return false;
    const received = Buffer.from(authorization.slice('Basic '.length), 'base64');
    const expected = Buffer.from(`${this.options.username}:${this.options.password}`, 'utf8');
    return received.length === expected.length && timingSafeEqual(received, expected);
  }

  private respondJson(response: ServerResponse, status: number, body: unknown): void {
    response.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
    response.end(JSON.stringify(body));
  }

  private respondHtml(response: ServerResponse, status: number, body: string): void {
    response.writeHead(status, {
      'content-type': 'text/html; charset=utf-8',
      'content-security-policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'",
    });
    response.end(body);
  }

  private renderPage(): string {
    return `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Actual AI Fork — Propostas</title><style>body{font:16px system-ui;margin:2rem;background:#101828;color:#e5e7eb}button,select{padding:.5rem;margin:.2rem}article{background:#1f2937;padding:1rem;margin:.75rem 0;border-radius:.5rem}pre{white-space:pre-wrap}</style></head>
<body><h1>Propostas do Actual AI Fork</h1><label>Status <select id="status"><option value="">Todos</option><option>PENDING</option><option>APPROVED</option><option>REJECTED</option><option>STALE</option><option>EXECUTING</option><option>APPLIED</option><option>FAILED</option><option>CANCELLED</option></select></label><button onclick="load()">Atualizar</button><main id="items"></main><h2>Políticas de automação</h2><main id="policies"></main>
<script>const esc=x=>String(x).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));async function change(id,action){const reason=action==='execute'?null:prompt('Justificativa obrigatória:');if(action!=='execute'&&!reason)return;const r=await fetch('/api/proposals/'+id+'/'+action,{method:'POST',headers:{'content-type':'application/json'},body:reason?JSON.stringify({reason}):undefined});if(!r.ok)alert((await r.json()).error);load()}async function updatePolicy(type){const mode=document.getElementById('policy-'+type).value;const r=await fetch('/api/policies/'+encodeURIComponent(type),{method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify({mode,policy:{}})});if(!r.ok)alert((await r.json()).error);load()}async function load(){const s=document.getElementById('status').value;const r=await fetch('/api/proposals'+(s?'?status='+encodeURIComponent(s):''));const p=await r.json();document.getElementById('items').innerHTML=p.map(x=>'<article><b>'+esc(x.status)+'</b> · '+esc(x.automationType)+'<pre>'+esc(x.reason)+'</pre>'+(x.status==='PENDING'?'<button onclick="change(\\''+x.id+'\\',\\'approve\\')">Aprovar</button><button onclick="change(\\''+x.id+'\\',\\'reject\\')">Rejeitar</button><button onclick="change(\\''+x.id+'\\',\\'cancel\\')">Cancelar</button>':'')+(x.status==='APPROVED'?'<button onclick="change(\\''+x.id+'\\',\\'execute\\')">Executar</button>':'')+'</article>').join('')||'<p>Nenhuma proposta.</p>';const pr=await fetch('/api/policies');const ps=await pr.json();document.getElementById('policies').innerHTML=ps.map(x=>'<article><b>'+esc(x.automationType)+'</b> <select id="policy-'+esc(x.automationType)+'">'+['DISABLED','ASSISTED','AUTOMATIC'].map(m=>'<option '+(m===x.mode?'selected':'')+'>'+m+'</option>').join('')+'</select><button onclick="updatePolicy(\\''+x.automationType+'\\')">Salvar</button></article>').join('')||'<p>Nenhuma política configurada.</p>'}load()</script></body></html>`;
  }
}

export default AdminServer;

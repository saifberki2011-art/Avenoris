/* Tenant-scoped persistence. Callers must pass business_id from a verified
   session membership; this module never accepts a tenant id from the client. */

import { permissionsForRole } from "./auth.js";

export const DEFAULT_BUSINESS_AGENTS = Object.freeze([
  ["research", "Research Agent"],
  ["assistant", "Assistant Agent"],
  ["sales", "Sales Agent"],
  ["operations", "Operations Agent"],
  ["developer", "Developer Agent"],
  ["support", "Support Agent"],
  ["scheduling", "Scheduling Agent"],
]);

/* Effective agent state: a tenant can enable an agent, but a platform pause is
   absolute and is never cleared by a tenant write. */
export function agentIsEnabled(agent) {
  return Boolean(agent?.enabled) && Number(agent?.platform_disabled || 0) === 0;
}

export class TenantStore {
  constructor(db) {
    this.db = db;
  }

  stmt(sql, ...params) {
    return this.db.prepare(sql).bind(...params);
  }

  async first(sql, ...params) {
    return this.stmt(sql, ...params).first();
  }

  async all(sql, ...params) {
    const result = await this.stmt(sql, ...params).all();
    return result?.results ?? [];
  }

  async run(sql, ...params) {
    return this.stmt(sql, ...params).run();
  }

  async batch(statements) {
    return this.db.batch(statements);
  }

  async findUserByEmail(email) {
    return this.first("SELECT * FROM users WHERE email = ? COLLATE NOCASE LIMIT 1", email);
  }

  async findUserById(id) {
    return this.first("SELECT * FROM users WHERE id = ? LIMIT 1", id);
  }

  async getSession(tokenHash, now = new Date().toISOString()) {
    return this.first(
      `SELECT s.token_hash, s.user_id, s.active_business_id, s.csrf_token,
              s.created_at, s.expires_at, s.last_seen_at,
              u.email, u.display_name, u.platform_role, u.status AS user_status
         FROM sessions s
         JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = ? AND s.expires_at > ? AND u.status = 'active'
        LIMIT 1`,
      tokenHash,
      now,
    );
  }

  async touchSession(tokenHash, now = new Date().toISOString()) {
    return this.run("UPDATE sessions SET last_seen_at = ? WHERE token_hash = ?", now, tokenHash);
  }

  async getMembershipsForUser(userId) {
    return this.all(
      `SELECT m.business_id, m.role, m.permissions_json, m.status,
              b.name, b.slug, b.industry, b.status AS business_status
         FROM business_memberships m
         JOIN businesses b ON b.id = m.business_id
        WHERE m.user_id = ? AND m.status = 'active'
        ORDER BY b.name ASC`,
      userId,
    );
  }

  async getMembership(userId, businessId) {
    return this.first(
      `SELECT m.*, b.name, b.slug, b.industry, b.status AS business_status
         FROM business_memberships m
         JOIN businesses b ON b.id = m.business_id
        WHERE m.user_id = ? AND m.business_id = ? AND m.status = 'active'
        LIMIT 1`,
      userId,
      businessId,
    );
  }

  async getBusiness(businessId) {
    return this.first("SELECT * FROM businesses WHERE id = ? LIMIT 1", businessId);
  }

  async createSession({ tokenHash, userId, activeBusinessId, csrfToken, createdAt, expiresAt }) {
    await this.run(
      `INSERT INTO sessions
        (token_hash, user_id, active_business_id, csrf_token, created_at, expires_at, last_seen_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      tokenHash,
      userId,
      activeBusinessId,
      csrfToken,
      createdAt,
      expiresAt,
      createdAt,
    );
  }

  async deleteSession(tokenHash) {
    await this.run("DELETE FROM sessions WHERE token_hash = ?", tokenHash);
  }

  async updateSessionBusiness(tokenHash, businessId, now) {
    await this.run(
      "UPDATE sessions SET active_business_id = ?, last_seen_at = ? WHERE token_hash = ?",
      businessId,
      now,
      tokenHash,
    );
  }

  async createUserSession({
    userId,
    email,
    displayName,
    passwordHash,
    now,
    tokenHash,
    csrfToken,
    expiresAt,
  }) {
    return this.batch([
      this.stmt(
        `INSERT INTO users
          (id, email, display_name, password_hash, platform_role, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'user', 'active', ?, ?)`,
        userId,
        email,
        displayName,
        passwordHash,
        now,
        now,
      ),
      this.stmt(
        `INSERT INTO sessions
          (token_hash, user_id, active_business_id, csrf_token, created_at, expires_at, last_seen_at)
         VALUES (?, ?, NULL, ?, ?, ?, ?)`,
        tokenHash,
        userId,
        csrfToken,
        now,
        expiresAt,
        now,
      ),
      this.stmt(
        `INSERT INTO audit_log
          (id, actor_user_id, business_id, action, target_type, target_id, metadata_json, created_at)
         VALUES (?, ?, NULL, 'account.created', 'user', ?, '{}', ?)`,
        crypto.randomUUID(),
        userId,
        userId,
        now,
      ),
    ]);
  }

  async createBusinessForUser({
    userId,
    businessId,
    businessName,
    businessSlug,
    industry,
    membershipId,
    now,
    agentIds,
    profile = {},
  }) {
    return this.batch([
      this.stmt(
        `INSERT INTO businesses
          (id, name, slug, industry, status, profile_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'active', ?, ?, ?)`,
        businessId,
        businessName,
        businessSlug,
        industry,
        JSON.stringify(profile),
        now,
        now,
      ),
      this.stmt(
        `INSERT INTO business_memberships
          (id, business_id, user_id, role, permissions_json, status, created_at)
         VALUES (?, ?, ?, 'owner', ?, 'active', ?)`,
        membershipId,
        businessId,
        userId,
        JSON.stringify(permissionsForRole("owner")),
        now,
      ),
      ...DEFAULT_BUSINESS_AGENTS.map(([key, name], index) =>
        this.stmt(
          `INSERT INTO agents (id, business_id, agent_key, name, enabled, config_json, created_at)
           VALUES (?, ?, ?, ?, 1, '{}', ?)`,
          agentIds[index],
          businessId,
          key,
          name,
          now,
        ),
      ),
      this.stmt(
        `INSERT INTO audit_log
          (id, actor_user_id, business_id, action, target_type, target_id, metadata_json, created_at)
         VALUES (?, ?, ?, 'business.created', 'business', ?, ?, ?)`,
        crypto.randomUUID(),
        userId,
        businessId,
        businessId,
        JSON.stringify({ source: "onboarding", industry }),
        now,
      ),
    ]);
  }

  async createAccount({
    userId,
    email,
    displayName,
    passwordHash,
    businessId,
    businessName,
    businessSlug,
    industry,
    membershipId,
    now,
    tokenHash,
    csrfToken,
    expiresAt,
    agentIds,
  }) {
    const statements = [
      this.stmt(
        `INSERT INTO users
          (id, email, display_name, password_hash, platform_role, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'user', 'active', ?, ?)`,
        userId,
        email,
        displayName,
        passwordHash,
        now,
        now,
      ),
      this.stmt(
        `INSERT INTO businesses
          (id, name, slug, industry, status, profile_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'active', '{}', ?, ?)`,
        businessId,
        businessName,
        businessSlug,
        industry,
        now,
        now,
      ),
      this.stmt(
        `INSERT INTO business_memberships
          (id, business_id, user_id, role, permissions_json, status, created_at)
         VALUES (?, ?, ?, 'owner', ?, 'active', ?)`,
        membershipId,
        businessId,
        userId,
        JSON.stringify(permissionsForRole("owner")),
        now,
      ),
      ...DEFAULT_BUSINESS_AGENTS.map(([key, name], index) =>
        this.stmt(
          `INSERT INTO agents (id, business_id, agent_key, name, enabled, config_json, created_at)
           VALUES (?, ?, ?, ?, 1, '{}', ?)`,
          agentIds[index],
          businessId,
          key,
          name,
          now,
        ),
      ),
      this.stmt(
        `INSERT INTO sessions
          (token_hash, user_id, active_business_id, csrf_token, created_at, expires_at, last_seen_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        tokenHash,
        userId,
        businessId,
        csrfToken,
        now,
        expiresAt,
        now,
      ),
      this.stmt(
        `INSERT INTO audit_log
          (id, actor_user_id, business_id, action, target_type, target_id, metadata_json, created_at)
         VALUES (?, ?, ?, 'business.created', 'business', ?, ?, ?)`,
        crypto.randomUUID(),
        userId,
        businessId,
        businessId,
        JSON.stringify({ source: "self-service registration" }),
        now,
      ),
    ];
    return this.batch(statements);
  }

  async listBusinessMemory(businessId, { query = "", limit = 50 } = {}) {
    const boundedLimit = Math.max(1, Math.min(100, Number(limit) || 50));
    const search = String(query || "").trim().slice(0, 80);
    const rows = search
      ? await this.all(
          `SELECT * FROM business_memory
            WHERE business_id = ? AND (title LIKE ? OR content LIKE ?)
            ORDER BY pinned DESC, updated_at DESC LIMIT ?`,
          businessId,
          `%${search}%`,
          `%${search}%`,
          boundedLimit,
        )
      : await this.all(
          `SELECT * FROM business_memory
            WHERE business_id = ?
            ORDER BY pinned DESC, updated_at DESC LIMIT ?`,
          businessId,
          boundedLimit,
        );
    return rows.map((row) => this.memoryView(row));
  }

  memoryView(row) {
    return {
      id: row.id,
      title: row.title,
      content: row.content,
      kind: row.kind,
      pinned: Boolean(row.pinned),
      source: row.source,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  async getBusinessMemory(businessId, memoryId) {
    const row = await this.first(
      "SELECT * FROM business_memory WHERE business_id = ? AND id = ? LIMIT 1",
      businessId,
      memoryId,
    );
    return row ? this.memoryView(row) : null;
  }

  async createBusinessMemory({ id, businessId, userId, title, content, kind, pinned, now }) {
    await this.run(
      `INSERT INTO business_memory
        (id, business_id, title, content, kind, pinned, source, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 'manual', ?, ?, ?)`,
      id,
      businessId,
      title,
      content,
      kind,
      pinned ? 1 : 0,
      userId,
      now,
      now,
    );
    return this.getBusinessMemory(businessId, id);
  }

  async updateBusinessMemory({ businessId, memoryId, title, content, kind, pinned, now }) {
    const result = await this.run(
      `UPDATE business_memory
          SET title = ?, content = ?, kind = ?, pinned = ?, updated_at = ?
        WHERE business_id = ? AND id = ?`,
      title,
      content,
      kind,
      pinned ? 1 : 0,
      now,
      businessId,
      memoryId,
    );
    if (!Number(result?.meta?.changes ?? 0)) return null;
    return this.getBusinessMemory(businessId, memoryId);
  }

  async deleteBusinessMemory(businessId, memoryId) {
    const result = await this.run(
      "DELETE FROM business_memory WHERE business_id = ? AND id = ?",
      businessId,
      memoryId,
    );
    return Number(result?.meta?.changes ?? 0) > 0;
  }

  async getBusinessOverview(businessId, userId) {
    const [business, membership, members, agents, tasks, activity, usage, workflows, integrations, memory] =
      await Promise.all([
        this.getBusiness(businessId),
        this.getMembership(userId, businessId),
        this.first(
          "SELECT COUNT(*) AS count FROM business_memberships WHERE business_id = ? AND status = 'active'",
          businessId,
        ),
        this.first(
          `SELECT COUNT(*) AS total, SUM(CASE WHEN enabled = 1 THEN 1 ELSE 0 END) AS enabled
             FROM agents WHERE business_id = ?`,
          businessId,
        ),
        this.first(
          `SELECT COUNT(*) AS total,
                  SUM(CASE WHEN status IN ('running', 'queued') THEN 1 ELSE 0 END) AS active,
                  SUM(CASE WHEN status = 'needs_approval' THEN 1 ELSE 0 END) AS approval,
                  SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed
             FROM tasks WHERE business_id = ?`,
          businessId,
        ),
        this.all(
          `SELECT id, kind, detail, created_at
             FROM activities WHERE business_id = ?
            ORDER BY created_at DESC LIMIT 12`,
          businessId,
        ),
        this.first(
          `SELECT COUNT(*) AS requests,
                  COALESCE(SUM(input_tokens), 0) AS input_tokens,
                  COALESCE(SUM(output_tokens), 0) AS output_tokens,
                  COALESCE(SUM(total_tokens), 0) AS total_tokens,
                  COALESCE(ROUND(AVG(latency_ms)), 0) AS avg_latency_ms
             FROM ai_usage WHERE business_id = ?`,
          businessId,
        ),
        this.first(
          "SELECT COUNT(*) AS total, SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END) AS active FROM workflows WHERE business_id = ?",
          businessId,
        ),
        this.first(
          `SELECT COUNT(*) AS total,
                  SUM(CASE WHEN status = 'connected' THEN 1 ELSE 0 END) AS connected
             FROM integrations WHERE business_id = ?`,
          businessId,
        ),
        this.first(
          "SELECT COUNT(*) AS count FROM business_memory WHERE business_id = ?",
          businessId,
        ),
      ]);

    return {
      business: business
        ? {
            id: business.id,
            name: business.name,
            slug: business.slug,
            industry: business.industry,
            status: business.status,
            createdAt: business.created_at,
            profile: JSON.parse(business.profile_json || "{}"),
          }
        : null,
      membership: membership
        ? { role: membership.role, permissions: JSON.parse(membership.permissions_json || "[]") }
        : null,
      counts: {
        members: Number(members?.count ?? 0),
        agents: Number(agents?.total ?? 0),
        agentsEnabled: Number(agents?.enabled ?? 0),
        tasks: Number(tasks?.total ?? 0),
        tasksActive: Number(tasks?.active ?? 0),
        tasksApproval: Number(tasks?.approval ?? 0),
        tasksFailed: Number(tasks?.failed ?? 0),
        workflows: Number(workflows?.total ?? 0),
        workflowsActive: Number(workflows?.active ?? 0),
        integrations: Number(integrations?.total ?? 0),
        integrationsConnected: Number(integrations?.connected ?? 0),
        memory: Number(memory?.count ?? 0),
      },
      usage: {
        requests: Number(usage?.requests ?? 0),
        inputTokens: Number(usage?.input_tokens ?? 0),
        outputTokens: Number(usage?.output_tokens ?? 0),
        totalTokens: Number(usage?.total_tokens ?? 0),
        avgLatencyMs: Number(usage?.avg_latency_ms ?? 0),
      },
      activity: activity.map((item) => ({
        id: item.id,
        kind: item.kind,
        detail: item.detail,
        createdAt: item.created_at,
      })),
    };
  }

  async addMember({ membershipId, businessId, userId, role, permissions, now }) {
    await this.run(
      `INSERT INTO business_memberships
        (id, business_id, user_id, role, permissions_json, status, created_at)
       VALUES (?, ?, ?, ?, ?, 'active', ?)`,
      membershipId,
      businessId,
      userId,
      role,
      JSON.stringify(permissions),
      now,
    );
  }

  async listBusinessMembers(businessId) {
    return this.all(
      `SELECT u.id, u.display_name, u.email, m.role, m.status, m.created_at
         FROM business_memberships m
         JOIN users u ON u.id = m.user_id
        WHERE m.business_id = ? AND m.status = 'active'
        ORDER BY m.role DESC, u.display_name ASC`,
      businessId,
    );
  }

  async listBusinessAgents(businessId) {
    return this.all(
      `SELECT a.id, a.agent_key, a.name, a.enabled, a.config_json, a.created_at,
              CASE WHEN p.agent_key IS NULL THEN 0 ELSE 1 END AS platform_disabled
         FROM agents a
         LEFT JOIN agent_platform_pauses p
           ON p.business_id = a.business_id AND p.agent_key = a.agent_key
        WHERE a.business_id = ? ORDER BY a.name ASC`,
      businessId,
    );
  }

  workflowView(row) {
    let config = {};
    try {
      config = JSON.parse(row.config_json || "{}");
    } catch {
      config = {};
    }
    let inputSchema = {};
    try {
      inputSchema = JSON.parse(row.input_schema_json || "{}");
    } catch {
      inputSchema = {};
    }
    return {
      id: row.id,
      name: row.name,
      description: row.description || "",
      status: row.status,
      steps: Array.isArray(config.steps) ? config.steps : [],
      inputSchema,
      version: Number(row.version || 1),
      sourceProposalId: row.source_proposal_id || null,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  async listBusinessWorkflows(businessId) {
    const rows = await this.all(
      `SELECT w.*, (SELECT COUNT(*) FROM workflow_runs r WHERE r.workflow_id = w.id) AS runs
         FROM workflows w WHERE w.business_id = ? ORDER BY w.created_at DESC LIMIT 50`,
      businessId,
    );
    return rows.map((row) => ({ ...this.workflowView(row), runs: Number(row.runs ?? 0) }));
  }

  async getWorkflowBySourceProposal(businessId, proposalId) {
    const row = await this.first(
      "SELECT * FROM workflows WHERE business_id = ? AND source_proposal_id = ? ORDER BY created_at DESC LIMIT 1",
      businessId,
      proposalId,
    );
    return row ? this.workflowView(row) : null;
  }

  async getBusinessWorkflow(businessId, workflowId) {
    const row = await this.first(
      "SELECT * FROM workflows WHERE business_id = ? AND id = ? LIMIT 1",
      businessId,
      workflowId,
    );
    return row ? this.workflowView(row) : null;
  }

  async createBusinessWorkflow({
    id,
    businessId,
    name,
    steps,
    description = "",
    inputSchema = {},
    sourceProposalId = null,
    userId = null,
    now,
  }) {
    const config = { steps };
    await this.db.batch([
      this.stmt(
        `INSERT INTO workflows
          (id, business_id, name, description, status, config_json,
           input_schema_json, version, source_proposal_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'paused', ?, ?, 1, ?, ?, ?)`,
        id,
        businessId,
        name,
        description,
        JSON.stringify(config),
        JSON.stringify(inputSchema || {}),
        sourceProposalId,
        now,
        now,
      ),
      this.stmt(
        `INSERT INTO workflow_versions
          (id, business_id, workflow_id, version, config_json, status,
           created_by, created_at, activated_at)
         VALUES (?, ?, ?, 1, ?, 'draft', ?, ?, NULL)`,
        crypto.randomUUID(),
        businessId,
        id,
        JSON.stringify({ ...config, description, inputSchema: inputSchema || {} }),
        userId,
        now,
      ),
    ]);
    return this.getBusinessWorkflow(businessId, id);
  }

  async updateBusinessWorkflow({ id, businessId, name, description, steps, inputSchema, userId, now }) {
    const current = await this.getBusinessWorkflow(businessId, id);
    if (!current) return null;
    const version = Number(current.version || 1) + 1;
    const config = { steps };
    await this.db.batch([
      this.stmt(
        `UPDATE workflows
            SET name = ?, description = ?, config_json = ?, input_schema_json = ?,
                version = ?, updated_at = ?
          WHERE id = ? AND business_id = ?`,
        name,
        description,
        JSON.stringify(config),
        JSON.stringify(inputSchema || {}),
        version,
        now,
        id,
        businessId,
      ),
      this.stmt(
        `INSERT INTO workflow_versions
          (id, business_id, workflow_id, version, config_json, status,
           created_by, created_at, activated_at)
         VALUES (?, ?, ?, ?, ?, 'draft', ?, ?, NULL)`,
        crypto.randomUUID(),
        businessId,
        id,
        version,
        JSON.stringify({ ...config, description, inputSchema: inputSchema || {} }),
        userId,
        now,
        now,
      ),
    ]);
    return this.getBusinessWorkflow(businessId, id);
  }

  async setBusinessWorkflowStatus({ id, businessId, status, userId = null, now }) {
    const workflow = await this.getBusinessWorkflow(businessId, id);
    if (!workflow) return null;
    await this.db.batch([
      this.stmt(
        `UPDATE workflows SET status = ?, updated_at = ? WHERE id = ? AND business_id = ?`,
        status,
        now,
        id,
        businessId,
      ),
      this.stmt(
        `UPDATE workflow_versions
            SET status = CASE
                              WHEN ? = 'active' AND version != ? AND status = 'active' THEN 'retired'
                              WHEN ? = 'active' AND version = ? THEN 'active'
                              WHEN ? = 'tested' AND version = ? THEN 'tested'
                              WHEN ? = 'paused' AND status = 'active' THEN 'tested'
                              ELSE status END,
                activated_at = CASE WHEN ? = 'active' AND version = ? THEN COALESCE(activated_at, ?)
                                    ELSE activated_at END
          WHERE business_id = ? AND workflow_id = ?`,
        status,
        workflow.version,
        status,
        workflow.version,
        status,
        workflow.version,
        status,
        status,
        workflow.version,
        now,
        businessId,
        id,
      ),
    ]);
    await this.audit({
      actorUserId: userId,
      businessId,
      action: status === "active" ? "workflow.activated" : "workflow.paused",
      targetType: "workflow",
      targetId: id,
      metadata: { version: workflow.version },
      now,
    });
    return this.getBusinessWorkflow(businessId, id);
  }

  async listWorkflowVersions(businessId, workflowId) {
    return this.all(
      `SELECT id, version, status, created_by, created_at, activated_at
         FROM workflow_versions
        WHERE business_id = ? AND workflow_id = ?
        ORDER BY version DESC LIMIT 25`,
      businessId,
      workflowId,
    );
  }

  async restoreWorkflowVersion({ businessId, workflowId, version, userId, now }) {
    const row = await this.first(
      `SELECT * FROM workflow_versions
        WHERE business_id = ? AND workflow_id = ? AND version = ? LIMIT 1`,
      businessId,
      workflowId,
      version,
    );
    if (!row) return null;
    const current = await this.getBusinessWorkflow(businessId, workflowId);
    if (!current) return null;
    const nextVersion = Number(current.version || 1) + 1;
    let config = {};
    try {
      config = JSON.parse(row.config_json || "{}");
    } catch {
      config = {};
    }
    await this.db.batch([
      this.stmt(
        `UPDATE workflows
            SET description = ?, config_json = ?, input_schema_json = ?,
                version = ?, updated_at = ?
          WHERE id = ? AND business_id = ?`,
        config.description || current.description || "",
        JSON.stringify({ steps: Array.isArray(config.steps) ? config.steps : [] }),
        JSON.stringify(config.inputSchema || {}),
        nextVersion,
        now,
        workflowId,
        businessId,
      ),
      this.stmt(
        `INSERT INTO workflow_versions
          (id, business_id, workflow_id, version, config_json, status,
           created_by, created_at, activated_at)
         VALUES (?, ?, ?, ?, ?, 'tested', ?, ?, NULL)`,
        crypto.randomUUID(),
        businessId,
        workflowId,
        nextVersion,
        JSON.stringify(config),
        userId,
        now,
      ),
    ]);
    return this.getBusinessWorkflow(businessId, workflowId);
  }

  async createWorkflowRun({ id, businessId, workflowId, inputText, userId, now, workflowVersion = 1, triggerEventId = null }) {
    await this.run(
      `INSERT INTO workflow_runs
        (id, business_id, workflow_id, status, input_text, workflow_version,
         trigger_event_id, started_by, created_at, updated_at)
       VALUES (?, ?, ?, 'running', ?, ?, ?, ?, ?, ?)`,
      id,
      businessId,
      workflowId,
      inputText || "",
      Number(workflowVersion || 1),
      triggerEventId,
      userId,
      now,
      now,
    );
    return this.getWorkflowRun(businessId, id);
  }

  async linkWorkflowRun({ id, businessId, orchestrationId, now }) {
    await this.run(
      `UPDATE workflow_runs
          SET orchestration_id = ?, updated_at = ?
        WHERE id = ? AND business_id = ?`,
      orchestrationId,
      now,
      id,
      businessId,
    );
  }

  async getWorkflowRunByOrchestration(businessId, orchestrationId) {
    return this.first(
      `SELECT * FROM workflow_runs
        WHERE business_id = ? AND orchestration_id = ? LIMIT 1`,
      businessId,
      orchestrationId,
    );
  }

  async createPlannedWorkflowStep({
    id,
    runId,
    businessId,
    stepIndex,
    agentKey,
    title,
    instruction,
    now,
  }) {
    await this.run(
      `INSERT INTO workflow_run_steps
        (id, run_id, business_id, step_index, agent_key, title, instruction,
         status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'queued', ?, ?)`,
      id,
      runId,
      businessId,
      stepIndex,
      agentKey,
      title,
      instruction,
      now,
      now,
    );
  }

  async updateWorkflowStepExecution({ id, businessId, status, taskId, output, error, now }) {
    await this.run(
      `UPDATE workflow_run_steps
          SET status = ?, task_id = COALESCE(?, task_id), output = ?,
              error = ?, updated_at = ?
        WHERE id = ? AND business_id = ?`,
      status,
      taskId ?? null,
      output ?? null,
      error ?? null,
      now,
      id,
      businessId,
    );
  }

  async getWorkflowRun(businessId, runId) {
    return this.first(
      "SELECT * FROM workflow_runs WHERE business_id = ? AND id = ? LIMIT 1",
      businessId,
      runId,
    );
  }

  async listWorkflowRuns(businessId, workflowId = "", limit = 10) {
    const bounded = Math.min(Math.max(Number(limit) || 10, 1), 50);
    const rows = workflowId
      ? await this.all(
          `SELECT * FROM workflow_runs WHERE business_id = ? AND workflow_id = ?
            ORDER BY created_at DESC LIMIT ?`,
          businessId,
          workflowId,
          bounded,
        )
      : await this.all(
          `SELECT * FROM workflow_runs WHERE business_id = ?
            ORDER BY created_at DESC LIMIT ?`,
          businessId,
          bounded,
        );
    return rows;
  }

  // Synchronous runs cannot survive a Worker eviction. Close any run that has
  // been `running` beyond the execution window so the UI never shows a zombie.
  async failStaleWorkflowRuns({ businessId, cutoff, now }) {
    const rows = await this.db
      .prepare(
        `SELECT id FROM workflow_runs
         WHERE business_id = ? AND status = 'running' AND updated_at < ?`,
      )
      .bind(businessId, cutoff)
      .all();
    const ids = (rows.results || []).map((row) => row.id);
    if (!ids.length) return 0;
    const error = "The run was interrupted before it finished. Start it again.";
    const statements = [];
    for (const id of ids) {
      statements.push(
        this.stmt(
          `UPDATE workflow_run_steps
           SET status = 'failed', error = ?, updated_at = ?
           WHERE business_id = ? AND run_id = ? AND status IN ('queued', 'running')`,
          error,
          now,
          businessId,
          id,
        ),
        this.stmt(
          `UPDATE tasks SET status = 'failed', updated_at = ?
           WHERE business_id = ? AND status IN ('queued', 'running')
             AND id IN (SELECT task_id FROM workflow_run_steps WHERE business_id = ? AND run_id = ?)`,
          now,
          businessId,
          businessId,
          id,
        ),
        this.stmt(
          `UPDATE workflow_runs
           SET status = 'failed', error = ?, updated_at = ?, completed_at = ?
           WHERE business_id = ? AND id = ? AND status = 'running'`,
          error,
          now,
          now,
          businessId,
          id,
        ),
      );
    }
    await this.db.batch(statements);
    for (const id of ids) {
      await this.audit({
        actorUserId: null,
        businessId,
        action: "workflow.run_stale_closed",
        targetType: "workflow_run",
        targetId: id,
        metadata: { error },
        now,
      });
      await this.addActivity({
        businessId,
        actorUserId: null,
        kind: "error",
        detail: `An interrupted workflow run was closed: ${error}`,
        now,
      });
    }
    return ids.length;
  }

  async listWorkflowRunStepsForRuns(businessId, runIds) {
    if (!Array.isArray(runIds) || !runIds.length) return [];
    const placeholders = runIds.map(() => "?").join(", ");
    const rows = await this.db
      .prepare(
        `SELECT * FROM workflow_run_steps
         WHERE business_id = ? AND run_id IN (${placeholders})
         ORDER BY run_id, step_index`,
      )
      .bind(businessId, ...runIds)
      .all();
    return rows.results || [];
  }

  async listWorkflowRunSteps(businessId, runId) {
    return this.all(
      `SELECT * FROM workflow_run_steps WHERE business_id = ? AND run_id = ?
        ORDER BY step_index ASC`,
      businessId,
      runId,
    );
  }

  async claimStaleWorkflowRun({ id, businessId, cutoff, now }) {
    const result = await this.run(
      `UPDATE workflow_runs SET status = 'running', error = NULL, updated_at = ?
        WHERE id = ? AND business_id = ? AND status = 'running' AND updated_at < ?`,
      now,
      id,
      businessId,
      cutoff,
    );
    return Number(result?.meta?.changes ?? 0) === 1;
  }

  async createWorkflowStep({
    id,
    runId,
    businessId,
    stepIndex,
    agentKey,
    title,
    instruction,
    taskId,
    now,
  }) {
    await this.run(
      `INSERT INTO workflow_run_steps
        (id, run_id, business_id, step_index, agent_key, title, instruction,
         status, task_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'running', ?, ?, ?)`,
      id,
      runId,
      businessId,
      stepIndex,
      agentKey,
      title,
      instruction,
      taskId,
      now,
      now,
    );
    return this.first(
      "SELECT * FROM workflow_run_steps WHERE id = ? AND business_id = ? LIMIT 1",
      id,
      businessId,
    );
  }

  async updateWorkflowStep({ id, businessId, status, output, error, now }) {
    await this.run(
      `UPDATE workflow_run_steps SET status = ?, output = ?, error = ?, updated_at = ?
        WHERE id = ? AND business_id = ?`,
      status,
      output ?? null,
      error ?? null,
      now,
      id,
      businessId,
    );
  }

  async getWorkflowStepByTask(businessId, taskId) {
    return this.first(
      `SELECT * FROM workflow_run_steps WHERE business_id = ? AND task_id = ? LIMIT 1`,
      businessId,
      taskId,
    );
  }

  async listAutomationTriggers(businessId) {
    return this.all(
      `SELECT t.id, t.workflow_id, t.workflow_version, t.name, t.status,
              t.secret_hint, t.last_received_at, t.last_success_at, t.last_error,
              t.created_at, t.updated_at, t.rotated_at, w.name AS workflow_name
         FROM automation_triggers t
         JOIN workflows w ON w.id = t.workflow_id AND w.business_id = t.business_id
        WHERE t.business_id = ?
        ORDER BY t.created_at DESC LIMIT 25`,
      businessId,
    );
  }

  async getAutomationTrigger(businessId, triggerId) {
    return this.first(
      "SELECT * FROM automation_triggers WHERE business_id = ? AND id = ? LIMIT 1",
      businessId,
      triggerId,
    );
  }

  async getAutomationTriggerByWorkflow(businessId, workflowId) {
    return this.first(
      "SELECT * FROM automation_triggers WHERE business_id = ? AND workflow_id = ? ORDER BY created_at DESC LIMIT 1",
      businessId,
      workflowId,
    );
  }

  async getAutomationTriggerBySecretHash(secretHash) {
    return this.first(
      "SELECT * FROM automation_triggers WHERE secret_hash = ? LIMIT 1",
      secretHash,
    );
  }

  async createAutomationTrigger({
    id,
    businessId,
    workflowId,
    workflowVersion,
    name,
    secretHash,
    secretHint,
    userId,
    now,
  }) {
    await this.run(
      `INSERT INTO automation_triggers
        (id, business_id, workflow_id, workflow_version, name, secret_hash,
         secret_hint, status, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'paused', ?, ?, ?)`,
      id,
      businessId,
      workflowId,
      Number(workflowVersion || 1),
      name,
      secretHash,
      secretHint,
      userId,
      now,
      now,
    );
    return this.getAutomationTrigger(businessId, id);
  }

  async rotateAutomationTrigger({ id, businessId, secretHash, secretHint, now }) {
    await this.run(
      `UPDATE automation_triggers
          SET secret_hash = ?, secret_hint = ?, rotated_at = ?,
              status = 'paused', updated_at = ?
        WHERE id = ? AND business_id = ?`,
      secretHash,
      secretHint,
      now,
      now,
      id,
      businessId,
    );
    return this.getAutomationTrigger(businessId, id);
  }

  async markAutomationTriggerReceived({ id, businessId, error = null, now }) {
    await this.run(
      `UPDATE automation_triggers
          SET last_received_at = ?, last_error = ?, updated_at = ?
        WHERE id = ? AND business_id = ?`,
      now,
      error,
      now,
      id,
      businessId,
    );
  }

  async markAutomationTriggerSuccess({ id, businessId, now }) {
    await this.run(
      `UPDATE automation_triggers
          SET last_success_at = ?, last_error = NULL, updated_at = ?
        WHERE id = ? AND business_id = ?`,
      now,
      now,
      id,
      businessId,
    );
  }

  async setAutomationTriggerWorkflowVersion({ id, businessId, workflowVersion, now }) {
    await this.run(
      `UPDATE automation_triggers SET workflow_version = ?, updated_at = ?
        WHERE id = ? AND business_id = ?`,
      workflowVersion,
      now,
      id,
      businessId,
    );
    return this.getAutomationTrigger(businessId, id);
  }

  async setAutomationTriggerStatus({ id, businessId, status, error = null, now }) {
    await this.run(
      `UPDATE automation_triggers
          SET status = ?, last_error = ?, updated_at = ?
        WHERE id = ? AND business_id = ?`,
      status,
      error,
      now,
      id,
      businessId,
    );
    return this.getAutomationTrigger(businessId, id);
  }

  async recordTriggerEvent({
    id,
    businessId,
    triggerId,
    workflowId,
    idempotencyKey,
    payloadJson,
    payloadHash,
    now,
  }) {
    await this.run(
      `INSERT OR IGNORE INTO automation_trigger_events
        (id, business_id, trigger_id, workflow_id, idempotency_key,
         payload_json, payload_hash, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'received', ?)`,
      id,
      businessId,
      triggerId,
      workflowId,
      idempotencyKey,
      payloadJson,
      payloadHash,
      now,
    );
    return this.first(
      `SELECT * FROM automation_trigger_events
        WHERE business_id = ? AND trigger_id = ? AND idempotency_key = ? LIMIT 1`,
      businessId,
      triggerId,
      idempotencyKey,
    );
  }

  async getTriggerEvent(businessId, eventId) {
    return this.first(
      "SELECT * FROM automation_trigger_events WHERE business_id = ? AND id = ? LIMIT 1",
      businessId,
      eventId,
    );
  }

  async claimTriggerEvent({ id, businessId, now, staleBefore = "" }) {
    const result = await this.run(
      `UPDATE automation_trigger_events
          SET status = 'running', processed_at = ?
        WHERE id = ? AND business_id = ? AND workflow_run_id IS NULL
          AND (
            status = 'received'
            OR (status = 'running' AND processed_at IS NOT NULL AND processed_at < ?)
          )`,
      now,
      id,
      businessId,
      staleBefore,
    );
    return Number(result?.meta?.changes ?? result?.changes ?? 0) > 0;
  }

  async updateTriggerEvent({ id, businessId, status, workflowRunId = null, error = null, now }) {
    await this.run(
      `UPDATE automation_trigger_events
          SET status = ?, workflow_run_id = COALESCE(?, workflow_run_id),
              error = ?, processed_at = ?
        WHERE id = ? AND business_id = ?`,
      status,
      workflowRunId,
      error,
      now,
      id,
      businessId,
    );
  }

  async listTriggerEvents(businessId, limit = 20) {
    const bounded = Math.min(Math.max(Number(limit) || 20, 1), 50);
    return this.all(
      `SELECT * FROM automation_trigger_events
        WHERE business_id = ? ORDER BY created_at DESC LIMIT ?`,
      businessId,
      bounded,
    );
  }

  async getBusinessOwnerMembership(businessId) {
    return this.first(
      `SELECT u.* FROM business_memberships m
         JOIN users u ON u.id = m.user_id
        WHERE m.business_id = ? AND m.role = 'owner' AND m.status = 'active'
        ORDER BY m.created_at ASC LIMIT 1`,
      businessId,
    );
  }

  async listAllAutomationProposals() {
    return this.all(
      `SELECT p.*, b.name AS business_name FROM automation_proposals p
         JOIN businesses b ON b.id = p.business_id
        ORDER BY p.created_at DESC LIMIT 50`,
    );
  }

  async getAutomationProposalAny(proposalId) {
    return this.first(
      `SELECT p.*, b.name AS business_name FROM automation_proposals p
         JOIN businesses b ON b.id = p.business_id
        WHERE p.id = ? LIMIT 1`,
      proposalId,
    );
  }

  async listAutomationProposals(businessId) {
    return this.all(
      `SELECT * FROM automation_proposals
        WHERE business_id = ? ORDER BY created_at DESC LIMIT 25`,
      businessId,
    );
  }

  async getAutomationProposal(businessId, proposalId) {
    return this.first(
      "SELECT * FROM automation_proposals WHERE business_id = ? AND id = ? LIMIT 1",
      businessId,
      proposalId,
    );
  }

  async createAutomationProposal({
    id,
    businessId,
    workspaceRequestId = null,
    title,
    problem,
    solution = "",
    trigger = {},
    steps = [],
    inputSchema = {},
    integrations = [],
    outputs = [],
    approvals = [],
    limitations = "",
    userId,
    now,
  }) {
    await this.run(
      `INSERT INTO automation_proposals
        (id, business_id, workspace_request_id, title, problem, solution,
         trigger_json, steps_json, input_schema_json, integrations_json, outputs_json,
         approvals_json, limitations, status, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?)`,
      id,
      businessId,
      workspaceRequestId,
      title,
      problem,
      solution,
      JSON.stringify(trigger || {}),
      JSON.stringify(steps || []),
      JSON.stringify(inputSchema || {}),
      JSON.stringify(integrations || []),
      JSON.stringify(outputs || []),
      JSON.stringify(approvals || []),
      limitations,
      userId,
      now,
      now,
    );
    return this.getAutomationProposal(businessId, id);
  }

  async updateAutomationProposal({
    id,
    businessId,
    title,
    problem,
    solution,
    trigger,
    steps,
    inputSchema,
    integrations,
    outputs,
    approvals,
    limitations,
    status,
    reviewNote = null,
    reviewedBy = null,
    now,
  }) {
    await this.run(
      `UPDATE automation_proposals
          SET title = COALESCE(?, title), problem = COALESCE(?, problem),
              solution = COALESCE(?, solution), trigger_json = COALESCE(?, trigger_json),
              steps_json = COALESCE(?, steps_json), input_schema_json = COALESCE(?, input_schema_json),
              integrations_json = COALESCE(?, integrations_json),
              outputs_json = COALESCE(?, outputs_json), approvals_json = COALESCE(?, approvals_json),
              limitations = COALESCE(?, limitations), status = COALESCE(?, status),
              version = version + 1,
              review_note = COALESCE(?, review_note), reviewed_by = COALESCE(?, reviewed_by),
              reviewed_at = CASE WHEN ? IS NOT NULL THEN ? ELSE reviewed_at END,
              submitted_at = CASE WHEN ? = 'in_review' THEN COALESCE(submitted_at, ?) ELSE submitted_at END,
              updated_at = ?
        WHERE id = ? AND business_id = ?`,
      title ?? null,
      problem ?? null,
      solution ?? null,
      trigger === undefined ? null : JSON.stringify(trigger),
      steps === undefined ? null : JSON.stringify(steps),
      inputSchema === undefined ? null : JSON.stringify(inputSchema),
      integrations === undefined ? null : JSON.stringify(integrations),
      outputs === undefined ? null : JSON.stringify(outputs),
      approvals === undefined ? null : JSON.stringify(approvals),
      limitations ?? null,
      status ?? null,
      reviewNote,
      reviewedBy,
      status ?? null,
      now,
      status ?? null,
      now,
      now,
      id,
      businessId,
    );
    return this.getAutomationProposal(businessId, id);
  }

  async finishWorkflowRun({ id, businessId, status, output, error, now }) {
    await this.run(
      `UPDATE workflow_runs
          SET status = ?, output_text = ?, error = ?, updated_at = ?,
              completed_at = CASE WHEN ? IN ('completed', 'failed', 'cancelled') THEN ? ELSE NULL END
        WHERE id = ? AND business_id = ?`,
      status,
      output ?? null,
      error ?? null,
      now,
      status,
      now,
      id,
      businessId,
    );
  }

  async updateTaskStatus(id, businessId, status, now) {
    await this.run(
      "UPDATE tasks SET status = ?, updated_at = ? WHERE id = ? AND business_id = ?",
      status,
      now,
      id,
      businessId,
    );
  }

  /* ---- Multi-agent orchestration --------------------------------------- */

  async createOrchestratorRun({ id, businessId, goal, userId, now }) {
    await this.run(
      `INSERT INTO orchestrator_runs
        (id, business_id, goal, status, started_by, created_at, updated_at)
       VALUES (?, ?, ?, 'planning', ?, ?, ?)`,
      id,
      businessId,
      goal,
      userId,
      now,
      now,
    );
    return this.getOrchestratorRun(businessId, id);
  }

  async getOrchestratorRun(businessId, runId) {
    return this.first(
      "SELECT * FROM orchestrator_runs WHERE business_id = ? AND id = ? LIMIT 1",
      businessId,
      runId,
    );
  }

  async listOrchestratorRuns(businessId, limit = 20) {
    const bounded = Math.min(Math.max(Number(limit) || 20, 1), 50);
    return this.all(
      `SELECT * FROM orchestrator_runs WHERE business_id = ?
        ORDER BY created_at DESC LIMIT ?`,
      businessId,
      bounded,
    );
  }

  async saveOrchestratorPlan({ id, businessId, plan, summary, now }) {
    await this.run(
      `UPDATE orchestrator_runs
          SET plan_json = ?, summary = ?, status = 'running', error = NULL, updated_at = ?
        WHERE id = ? AND business_id = ?`,
      JSON.stringify(plan),
      summary,
      now,
      id,
      businessId,
    );
  }

  async finishOrchestratorRun({ id, businessId, status, output, verification, error, now }) {
    await this.run(
      `UPDATE orchestrator_runs
          SET status = ?, output_text = ?, verification_json = ?, error = ?, updated_at = ?,
              completed_at = CASE WHEN ? IN ('completed', 'failed', 'cancelled') THEN ? ELSE NULL END
        WHERE id = ? AND business_id = ? AND status <> 'cancelled'`,
      status,
      output ?? null,
      verification ? JSON.stringify(verification) : null,
      error ?? null,
      now,
      status,
      now,
      id,
      businessId,
    );
  }

  async setOrchestratorRunStatus({ id, businessId, status, now }) {
    await this.run(
      `UPDATE orchestrator_runs
          SET status = ?, updated_at = ?,
              completed_at = CASE WHEN ? IN ('completed', 'failed', 'cancelled') THEN ? ELSE NULL END
        WHERE id = ? AND business_id = ?`,
      status,
      now,
      status,
      now,
      id,
      businessId,
    );
  }

  // Atomically wins the right to resume exactly one waiting run. Two approval
  // requests can never both execute the same remaining steps.
  async claimOrchestratorResume({ id, businessId, now }) {
    const result = await this.run(
      `UPDATE orchestrator_runs
          SET status = 'running', error = NULL, updated_at = ?
        WHERE id = ? AND business_id = ? AND status = 'needs_approval'`,
      now,
      id,
      businessId,
    );
    return Number(result?.meta?.changes ?? 0) === 1;
  }

  async claimStaleOrchestratorRun({ id, businessId, cutoff, now }) {
    const result = await this.run(
      `UPDATE orchestrator_runs
          SET status = 'running', error = NULL, updated_at = ?
        WHERE id = ? AND business_id = ? AND status IN ('planning', 'running')
          AND updated_at < ?`,
      now,
      id,
      businessId,
      cutoff,
    );
    return Number(result?.meta?.changes ?? 0) === 1;
  }

  async claimOrchestratorVerification({ id, businessId, now }) {
    const result = await this.run(
      `UPDATE orchestrator_runs
          SET status = 'running', error = NULL, updated_at = ?
        WHERE id = ? AND business_id = ? AND status = 'needs_review'`,
      now,
      id,
      businessId,
    );
    return Number(result?.meta?.changes ?? 0) === 1;
  }

  async createOrchestratorStep({
    id,
    runId,
    businessId,
    stepIndex,
    agentKey,
    title,
    instruction,
    dependsOn,
    tool = null,
    now,
  }) {
    await this.run(
      `INSERT INTO orchestrator_steps
        (id, run_id, business_id, step_index, agent_key, title, instruction,
         depends_on_json, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'queued', ?, ?)`,
      id,
      runId,
      businessId,
      stepIndex,
      agentKey,
      title,
      instruction,
      JSON.stringify(dependsOn),
      now,
      now,
    );
    if (tool?.name) {
      await this.run(
        `INSERT INTO orchestrator_step_tools
          (step_id, business_id, run_id, tool, input_json, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 'planned', ?, ?)`,
        id,
        businessId,
        runId,
        tool.name,
        JSON.stringify(tool.input || {}),
        now,
        now,
      );
    }
    return this.first(
      `SELECT s.*, t.tool AS tool_name, t.input_json AS tool_input_json,
              t.status AS tool_status, t.execution_id AS tool_execution_id,
              t.approval_task_id AS tool_approval_task_id, t.result AS tool_result,
              t.error AS tool_error
         FROM orchestrator_steps s
         LEFT JOIN orchestrator_step_tools t ON t.step_id = s.id
        WHERE s.id = ? AND s.business_id = ? LIMIT 1`,
      id,
      businessId,
    );
  }

  async updateOrchestratorStepTool({
    stepId,
    businessId,
    status,
    executionId,
    approvalTaskId,
    result,
    error,
    now,
  }) {
    await this.run(
      `UPDATE orchestrator_step_tools
          SET status = ?, execution_id = COALESCE(?, execution_id),
              approval_task_id = COALESCE(?, approval_task_id),
              result = COALESCE(?, result), error = ?, updated_at = ?
        WHERE step_id = ? AND business_id = ?`,
      status,
      executionId ?? null,
      approvalTaskId ?? null,
      result ?? null,
      error ?? null,
      now,
      stepId,
      businessId,
    );
  }

  async acquireExecutionLease({ kind, runId, businessId, token, until, now }) {
    const result = await this.run(
      `INSERT INTO execution_leases
         (run_kind, run_id, business_id, lease_token, lease_until, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(run_kind, run_id) DO UPDATE SET
         lease_token = excluded.lease_token,
         lease_until = excluded.lease_until,
         updated_at = excluded.updated_at
       WHERE execution_leases.business_id = excluded.business_id
         AND execution_leases.lease_until < ?`,
      kind,
      runId,
      businessId,
      token,
      until,
      now,
      now,
    );
    if (Number(result?.meta?.changes || 0) > 0) return true;
    const existing = await this.first(
      "SELECT lease_token FROM execution_leases WHERE run_kind = ? AND run_id = ? AND business_id = ?",
      kind,
      runId,
      businessId,
    );
    return existing?.lease_token === token;
  }

  async renewExecutionLease({ kind, runId, businessId, token, until, now }) {
    const result = await this.run(
      `UPDATE execution_leases SET lease_until = ?, updated_at = ?
        WHERE run_kind = ? AND run_id = ? AND business_id = ? AND lease_token = ?`,
      until,
      now,
      kind,
      runId,
      businessId,
      token,
    );
    return Number(result?.meta?.changes || 0) > 0;
  }

  async releaseExecutionLease({ kind, runId, businessId, token }) {
    await this.run(
      `DELETE FROM execution_leases
        WHERE run_kind = ? AND run_id = ? AND business_id = ? AND lease_token = ?`,
      kind,
      runId,
      businessId,
      token,
    );
  }

  async isOrchestrationCancelled(businessId, runId) {
    const row = await this.first(
      "SELECT run_id FROM orchestrator_cancellations WHERE business_id = ? AND run_id = ? LIMIT 1",
      businessId,
      runId,
    );
    return Boolean(row);
  }

  async cancelOrchestration({ id, businessId, userId, reason, now }) {
    const run = await this.getOrchestratorRun(businessId, id);
    if (!run) return null;
    if (["completed", "failed", "cancelled"].includes(run.status)) return run;
    await this.run(
      `INSERT OR IGNORE INTO orchestrator_cancellations
        (run_id, business_id, requested_by, reason, created_at)
       VALUES (?, ?, ?, ?, ?)`,
      id,
      businessId,
      userId || null,
      reason ? String(reason).slice(0, 300) : null,
      now,
    );
    await this.db.batch([
      this.stmt(
        `UPDATE orchestrator_steps SET status = 'skipped', error = 'Cancelled by an operator.',
                updated_at = ?
          WHERE business_id = ? AND run_id = ? AND status IN ('queued', 'running', 'needs_approval')`,
        now,
        businessId,
        id,
      ),
      this.stmt(
        `UPDATE orchestrator_step_tools SET status = 'denied', error = 'Cancelled by an operator.',
                updated_at = ?
          WHERE business_id = ? AND run_id = ? AND status IN ('planned', 'running', 'pending_approval')`,
        now,
        businessId,
        id,
      ),
      this.stmt(
        `UPDATE tool_executions SET status = 'denied', error = 'Cancelled by an operator.',
                finished_at = ?, updated_at = ?
          WHERE business_id = ? AND status = 'pending_approval'
            AND id IN (
              SELECT execution_id FROM orchestrator_step_tools
               WHERE business_id = ? AND run_id = ? AND execution_id IS NOT NULL
            )`,
        now,
        now,
        businessId,
        businessId,
        id,
      ),
      this.stmt(
        `UPDATE orchestrator_runs SET status = 'cancelled', error = 'Cancelled by an operator.',
                updated_at = ?, completed_at = ?
          WHERE business_id = ? AND id = ? AND status NOT IN ('completed', 'failed', 'cancelled')`,
        now,
        now,
        businessId,
        id,
      ),
    ]);
    return this.getOrchestratorRun(businessId, id);
  }

  async listOrchestratorSteps(businessId, runId) {
    return this.all(
      `SELECT s.*, t.tool AS tool_name, t.input_json AS tool_input_json,
              t.status AS tool_status, t.execution_id AS tool_execution_id,
              t.approval_task_id AS tool_approval_task_id, t.result AS tool_result,
              t.error AS tool_error
         FROM orchestrator_steps s
         LEFT JOIN orchestrator_step_tools t ON t.step_id = s.id
        WHERE s.business_id = ? AND s.run_id = ?
        ORDER BY s.step_index ASC`,
      businessId,
      runId,
    );
  }

  async listOrchestratorStepsForRuns(businessId, runIds) {
    if (!Array.isArray(runIds) || !runIds.length) return [];
    const placeholders = runIds.map(() => "?").join(", ");
    const rows = await this.db
      .prepare(
        `SELECT s.*, t.tool AS tool_name, t.input_json AS tool_input_json,
                t.status AS tool_status, t.execution_id AS tool_execution_id,
                t.approval_task_id AS tool_approval_task_id, t.result AS tool_result,
                t.error AS tool_error
           FROM orchestrator_steps s
           LEFT JOIN orchestrator_step_tools t ON t.step_id = s.id
          WHERE s.business_id = ? AND s.run_id IN (${placeholders})
          ORDER BY s.run_id, s.step_index`,
      )
      .bind(businessId, ...runIds)
      .all();
    return rows.results || [];
  }

  async getOrchestratorStepByTask(businessId, taskId) {
    return this.first(
      `SELECT s.*, t.tool AS tool_name, t.input_json AS tool_input_json,
              t.status AS tool_status, t.execution_id AS tool_execution_id,
              t.approval_task_id AS tool_approval_task_id, t.result AS tool_result,
              t.error AS tool_error
         FROM orchestrator_steps s
         LEFT JOIN orchestrator_step_tools t ON t.step_id = s.id
        WHERE s.business_id = ? AND s.task_id = ? LIMIT 1`,
      businessId,
      taskId,
    );
  }

  async getOrchestratorStepByApprovalTask(businessId, taskId) {
    return this.first(
      `SELECT s.*, t.tool AS tool_name, t.input_json AS tool_input_json,
              t.status AS tool_status, t.execution_id AS tool_execution_id,
              t.approval_task_id AS tool_approval_task_id, t.result AS tool_result,
              t.error AS tool_error
         FROM orchestrator_steps s
         JOIN orchestrator_step_tools t ON t.step_id = s.id
        WHERE s.business_id = ? AND t.approval_task_id = ? LIMIT 1`,
      businessId,
      taskId,
    );
  }

  async markOrchestratorStepRunning({ id, businessId, taskId, now }) {
    await this.run(
      `UPDATE orchestrator_steps
          SET status = 'running', task_id = ?, attempts = attempts + 1,
              error = NULL, updated_at = ?
        WHERE id = ? AND business_id = ?`,
      taskId,
      now,
      id,
      businessId,
    );
  }

  async updateOrchestratorStep({ id, businessId, status, output, error, now }) {
    await this.run(
      `UPDATE orchestrator_steps
          SET status = ?, output = ?, error = ?, updated_at = ?
        WHERE id = ? AND business_id = ?`,
      status,
      output ?? null,
      error ?? null,
      now,
      id,
      businessId,
    );
  }

  async skipQueuedOrchestratorSteps({ runId, businessId, error, now }) {
    await this.run(
      `UPDATE orchestrator_steps
          SET status = 'skipped', error = ?, updated_at = ?
        WHERE business_id = ? AND run_id = ? AND status = 'queued'`,
      error ?? null,
      now,
      businessId,
      runId,
    );
  }

  async addOrchestratorMessage({
    id,
    runId,
    businessId,
    fromAgent,
    toAgent,
    kind,
    content,
    now,
  }) {
    await this.run(
      `INSERT INTO orchestrator_messages
        (id, run_id, business_id, from_agent, to_agent, kind, content, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      runId,
      businessId,
      fromAgent,
      toAgent,
      kind,
      content,
      now,
    );
  }

  async listOrchestratorMessages(businessId, runId) {
    return this.all(
      `SELECT * FROM orchestrator_messages WHERE business_id = ? AND run_id = ?
        ORDER BY created_at ASC`,
      businessId,
      runId,
    );
  }

  async listOrchestratorMessagesForRuns(businessId, runIds) {
    if (!Array.isArray(runIds) || !runIds.length) return [];
    const placeholders = runIds.map(() => "?").join(", ");
    const rows = await this.db
      .prepare(
        `SELECT * FROM orchestrator_messages
         WHERE business_id = ? AND run_id IN (${placeholders})
         ORDER BY run_id, created_at ASC`,
      )
      .bind(businessId, ...runIds)
      .all();
    return rows.results || [];
  }

  async countOrchestratorMessagesForRuns(businessId, runIds) {
    if (!Array.isArray(runIds) || !runIds.length) return [];
    const placeholders = runIds.map(() => "?").join(", ");
    return this.all(
      `SELECT run_id, COUNT(*) AS count FROM orchestrator_messages
        WHERE business_id = ? AND run_id IN (${placeholders})
        GROUP BY run_id`,
      businessId,
      ...runIds,
    );
  }

  async failStaleOrchestratorRuns({ businessId, cutoff, now }) {
    const rows = await this.db
      .prepare(
        `SELECT id FROM orchestrator_runs
         WHERE business_id = ? AND status IN ('planning', 'running') AND updated_at < ?`,
      )
      .bind(businessId, cutoff)
      .all();
    const ids = (rows.results || []).map((row) => row.id);
    if (!ids.length) return 0;
    const error = "The orchestration was interrupted before it finished. Start it again.";
    const statements = [];
    for (const id of ids) {
      statements.push(
        this.stmt(
          `UPDATE orchestrator_steps
           SET status = 'failed', error = ?, updated_at = ?
           WHERE business_id = ? AND run_id = ? AND status IN ('queued', 'running')`,
          error,
          now,
          businessId,
          id,
        ),
        this.stmt(
          `UPDATE tasks SET status = 'failed', updated_at = ?
           WHERE business_id = ? AND status IN ('queued', 'running')
             AND id IN (SELECT task_id FROM orchestrator_steps WHERE business_id = ? AND run_id = ?)`,
          now,
          businessId,
          businessId,
          id,
        ),
        this.stmt(
          `UPDATE orchestrator_runs
           SET status = 'failed', error = ?, updated_at = ?, completed_at = ?
           WHERE business_id = ? AND id = ? AND status IN ('planning', 'running')`,
          error,
          now,
          now,
          businessId,
          id,
        ),
      );
    }
    await this.db.batch(statements);
    for (const id of ids) {
      await this.audit({
        actorUserId: null,
        businessId,
        action: "orchestrator.run_stale_closed",
        targetType: "orchestrator_run",
        targetId: id,
        metadata: { error },
        now,
      });
      await this.addActivity({
        businessId,
        actorUserId: null,
        kind: "error",
        detail: `An interrupted orchestration was closed: ${error}`,
        now,
      });
    }
    return ids.length;
  }

  async listBusinessTasks(businessId, limit = 30) {
    return this.all(
      `SELECT id, agent_id, title, status, output, approval_json, created_at, updated_at
         FROM tasks WHERE business_id = ? ORDER BY created_at DESC LIMIT ?`,
      businessId,
      Math.min(Math.max(Number(limit) || 30, 1), 100),
    );
  }

  async listBusinessActivity(businessId, limit = 30) {
    return this.all(
      `SELECT id, kind, detail, created_at
         FROM activities WHERE business_id = ? ORDER BY created_at DESC LIMIT ?`,
      businessId,
      Math.min(Math.max(Number(limit) || 30, 1), 100),
    );
  }

  async listBusinessUsage(businessId) {
    return this.all(
      `SELECT id, agent_id, provider, model, input_tokens, output_tokens,
              orchestrator_run_id,
              total_tokens, latency_ms, status, created_at
         FROM ai_usage WHERE business_id = ? ORDER BY created_at DESC LIMIT 50`,
      businessId,
    );
  }

  async setBusinessStatus(businessId, status, now) {
    await this.run(
      "UPDATE businesses SET status = ?, updated_at = ? WHERE id = ?",
      status,
      now,
      businessId,
    );
  }

  async updateBusiness(businessId, { name, industry, profile }, now) {
    const existing = await this.getBusiness(businessId);
    const nextProfile =
      profile === undefined
        ? JSON.parse(existing?.profile_json || "{}")
        : profile;
    await this.run(
      "UPDATE businesses SET name = ?, industry = ?, profile_json = ?, updated_at = ? WHERE id = ?",
      name,
      industry,
      JSON.stringify(nextProfile),
      now,
      businessId,
    );
  }

  async audit({ actorUserId, businessId, action, targetType, targetId, metadata, now }) {
    await this.run(
      `INSERT INTO audit_log
        (id, actor_user_id, business_id, action, target_type, target_id, metadata_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      crypto.randomUUID(),
      actorUserId,
      businessId ?? null,
      action,
      targetType,
      targetId ?? null,
      JSON.stringify(metadata ?? {}),
      now,
    );
  }

  async getTask(businessId, taskId) {
    return this.first(
      "SELECT * FROM tasks WHERE business_id = ? AND id = ? LIMIT 1",
      businessId,
      taskId,
    );
  }

  async createTask({ id, businessId, userId, agentId, title, prompt, now }) {
    await this.run(
      `INSERT INTO tasks
        (id, business_id, user_id, agent_id, title, status, prompt, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'queued', ?, ?, ?)`,
      id,
      businessId,
      userId,
      agentId,
      title,
      prompt,
      now,
      now,
    );
  }

  async finishTask({ id, businessId, status, output, approval, now }) {
    await this.run(
      "UPDATE tasks SET status = ?, output = ?, approval_json = ?, updated_at = ? WHERE id = ? AND business_id = ?",
      status,
      output ?? null,
      approval ? JSON.stringify(approval) : null,
      now,
      id,
      businessId,
    );
  }

  // A post-decision external failure must be visible on the task itself, not
  // only in the n8n operation row. Approval metadata is preserved.
  async setTaskStatus({ id, businessId, status, now }) {
    await this.run(
      "UPDATE tasks SET status = ?, updated_at = ? WHERE id = ? AND business_id = ?",
      status,
      now,
      id,
      businessId,
    );
  }

  // Claim a decision exactly once. The status guard is the concurrency boundary:
  // a double click or two operators can never both resume a paid workflow step.
  async claimTaskDecision({ id, businessId, status, output, approval, now }) {
    const result = await this.run(
      `UPDATE tasks
       SET status = ?, output = ?, approval_json = ?, updated_at = ?
       WHERE id = ? AND business_id = ? AND status = 'needs_approval'`,
      status,
      output ?? null,
      approval ? JSON.stringify(approval) : null,
      now,
      id,
      businessId,
    );
    return Number(result?.meta?.changes ?? 0) === 1;
  }

  async addActivity({ businessId, actorUserId, kind, detail, now }) {
    await this.run(
      `INSERT INTO activities (id, business_id, actor_user_id, kind, detail, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      crypto.randomUUID(),
      businessId,
      actorUserId,
      kind,
      detail,
      now,
    );
  }

  async recordAiUsage({
    businessId,
    userId,
    agentId,
    provider,
    model,
    inputTokens,
    outputTokens,
    totalTokens,
    latencyMs,
    status,
    requestId,
    orchestratorRunId,
    costMicros,
    costBasis,
    attempts,
    now,
  }) {
    await this.run(
      `INSERT INTO ai_usage
        (id, business_id, user_id, agent_id, provider, model, input_tokens, output_tokens,
         total_tokens, latency_ms, status, request_id, orchestrator_run_id, cost_micros,
         cost_basis, provider_attempts_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      crypto.randomUUID(),
      businessId,
      userId,
      agentId ?? null,
      provider,
      model,
      inputTokens ?? null,
      outputTokens ?? null,
      totalTokens ?? null,
      latencyMs ?? null,
      status,
      requestId,
      orchestratorRunId ?? null,
      costMicros ?? null,
      costBasis ?? null,
      JSON.stringify(attempts || []),
      now,
    );
  }

  /* ---- Gated onboarding ------------------------------------------------ */

  async findPendingWorkspaceRequestByEmail(email) {
    return this.first(
      "SELECT id, email, status FROM workspace_requests WHERE email = ? COLLATE NOCASE AND status = 'pending' LIMIT 1",
      email,
    );
  }

  async createWorkspaceRequest({
    id,
    businessName,
    contactName,
    email,
    businessType,
    automationGoal,
    notes,
    now,
  }) {
    await this.run(
      `INSERT INTO workspace_requests
        (id, business_name, contact_name, email, business_type, automation_goal, notes,
         status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
      id,
      businessName,
      contactName,
      email,
      businessType,
      automationGoal,
      notes || null,
      now,
      now,
    );
  }

  async listWorkspaceRequests(status = "") {
    const allowed = new Set(["pending", "approved", "rejected", "activated"]);
    if (allowed.has(status)) {
      return this.all(
        `SELECT * FROM workspace_requests WHERE status = ?
          ORDER BY created_at DESC LIMIT 100`,
        status,
      );
    }
    return this.all(
      "SELECT * FROM workspace_requests ORDER BY created_at DESC LIMIT 100",
    );
  }

  async getWorkspaceRequest(id) {
    return this.first("SELECT * FROM workspace_requests WHERE id = ? LIMIT 1", id);
  }

  async createOnboardingTenant({
    request,
    businessId,
    businessSlug,
    agentIds,
    invitationId,
    tokenHash,
    reviewerId,
    reviewNote,
    now,
    expiresAt,
  }) {
    await this.batch([
      this.stmt(
        `INSERT INTO businesses
          (id, name, slug, industry, status, profile_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'onboarding', '{}', ?, ?)`,
        businessId,
        request.business_name,
        businessSlug,
        request.business_type,
        now,
        now,
      ),
      ...DEFAULT_BUSINESS_AGENTS.map(([key, name], index) =>
        this.stmt(
          `INSERT INTO agents (id, business_id, agent_key, name, enabled, config_json, created_at)
           VALUES (?, ?, ?, ?, 1, '{}', ?)`,
          agentIds[index],
          businessId,
          key,
          name,
          now,
        ),
      ),
      this.stmt(
        `INSERT INTO invitations
          (id, token_hash, email, business_id, request_id, created_by, created_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        invitationId,
        tokenHash,
        request.email,
        businessId,
        request.id,
        reviewerId,
        now,
        expiresAt,
      ),
    ]);

    const reviewed = await this.run(
      `UPDATE workspace_requests
          SET status = 'approved', business_id = ?, review_note = ?, reviewed_by = ?,
              reviewed_at = ?, updated_at = ?
        WHERE id = ? AND status = 'pending'`,
      businessId,
      reviewNote || null,
      reviewerId,
      now,
      now,
      request.id,
    );
    if (!reviewed?.meta?.changes) {
      await this.run("DELETE FROM businesses WHERE id = ?", businessId);
      throw new Error("REQUEST_ALREADY_REVIEWED");
    }

    await this.audit({
      actorUserId: reviewerId,
      businessId,
      action: "platform.workspace_request_approved",
      targetType: "workspace_request",
      targetId: request.id,
      metadata: { business: request.business_name, email: request.email },
      now,
    });
  }

  async rejectWorkspaceRequest({ requestId, reviewerId, reviewNote, now }) {
    const reviewed = await this.run(
      `UPDATE workspace_requests
          SET status = 'rejected', review_note = ?, reviewed_by = ?, reviewed_at = ?, updated_at = ?
        WHERE id = ? AND status = 'pending'`,
      reviewNote || null,
      reviewerId,
      now,
      now,
      requestId,
    );
    if (!reviewed?.meta?.changes) throw new Error("REQUEST_ALREADY_REVIEWED");
    await this.audit({
      actorUserId: reviewerId,
      businessId: null,
      action: "platform.workspace_request_rejected",
      targetType: "workspace_request",
      targetId: requestId,
      metadata: { reason: reviewNote || null },
      now,
    });
  }

  async createTeamInvitation({
    invitationId,
    tokenHash,
    email,
    businessId,
    createdBy,
    now,
    expiresAt,
  }) {
    await this.run(
      `INSERT INTO invitations
        (id, token_hash, email, business_id, request_id, created_by, created_at, expires_at)
       VALUES (?, ?, ?, ?, NULL, ?, ?, ?)`,
      invitationId,
      tokenHash,
      email,
      businessId,
      createdBy,
      now,
      expiresAt,
    );
  }

  async acceptTeamInvitation({
    invitation,
    userId,
    isNewUser,
    email,
    displayName,
    passwordHash,
    membershipId,
    permissions,
    tokenHash,
    csrfToken,
    now,
    expiresAt,
  }) {
    const statements = [];
    if (isNewUser) {
      statements.push(
        this.stmt(
          `INSERT INTO users
            (id, email, display_name, password_hash, platform_role, status, created_at, updated_at)
           VALUES (?, ?, ?, ?, 'user', 'active', ?, ?)`,
          userId,
          email,
          displayName,
          passwordHash,
          now,
          now,
        ),
      );
    }
    statements.push(
      this.stmt(
        `INSERT INTO business_memberships
          (id, business_id, user_id, role, permissions_json, status, created_at)
         VALUES (?, ?, ?, 'member', ?, 'active', ?)`,
        membershipId,
        invitation.business_id,
        userId,
        JSON.stringify(permissions),
        now,
      ),
      this.stmt(
        "UPDATE invitations SET accepted_at = ?, accepted_user_id = ? WHERE id = ? AND accepted_at IS NULL",
        now,
        userId,
        invitation.id,
      ),
      this.stmt(
        `INSERT INTO sessions
          (token_hash, user_id, active_business_id, csrf_token, created_at, expires_at, last_seen_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        tokenHash,
        userId,
        invitation.business_id,
        csrfToken,
        now,
        expiresAt,
        now,
      ),
      this.stmt(
        `INSERT INTO audit_log
          (id, actor_user_id, business_id, action, target_type, target_id, metadata_json, created_at)
         VALUES (?, ?, ?, 'team.invitation_accepted', 'business', ?, ?, ?)`,
        crypto.randomUUID(),
        userId,
        invitation.business_id,
        invitation.business_id,
        JSON.stringify({ invitationId: invitation.id, role: "member" }),
        now,
      ),
    );
    return this.batch(statements);
  }

  async getInvitationByTokenHash(tokenHash, now) {
    return this.first(
      `SELECT i.id, i.email, i.business_id, i.request_id, i.expires_at, i.accepted_at,
              b.name AS business_name, b.status AS business_status,
              r.contact_name, r.automation_goal, r.status AS request_status
         FROM invitations i
         JOIN businesses b ON b.id = i.business_id
         LEFT JOIN workspace_requests r ON r.id = i.request_id
        WHERE i.token_hash = ? AND i.accepted_at IS NULL AND i.expires_at > ?
        LIMIT 1`,
      tokenHash,
      now,
    );
  }

  async acceptOnboardingInvitation({
    invitation,
    userId,
    isNewUser,
    email,
    displayName,
    passwordHash,
    membershipId,
    permissions,
    tokenHash,
    csrfToken,
    now,
    expiresAt,
  }) {
    const statements = [];
    if (isNewUser) {
      statements.push(
        this.stmt(
          `INSERT INTO users
            (id, email, display_name, password_hash, platform_role, status, created_at, updated_at)
           VALUES (?, ?, ?, ?, 'user', 'active', ?, ?)`,
          userId,
          email,
          displayName,
          passwordHash,
          now,
          now,
        ),
      );
    }
    statements.push(
      this.stmt(
        `INSERT INTO business_memberships
          (id, business_id, user_id, role, permissions_json, status, created_at)
         VALUES (?, ?, ?, 'owner', ?, 'active', ?)`,
        membershipId,
        invitation.business_id,
        userId,
        JSON.stringify(permissions),
        now,
      ),
      this.stmt(
        "UPDATE invitations SET accepted_at = ?, accepted_user_id = ? WHERE id = ? AND accepted_at IS NULL",
        now,
        userId,
        invitation.id,
      ),
      this.stmt(
        "UPDATE businesses SET status = 'active', updated_at = ? WHERE id = ?",
        now,
        invitation.business_id,
      ),
      this.stmt(
        `UPDATE workspace_requests SET status = 'activated', updated_at = ?
          WHERE id = ? AND status = 'approved'`,
        now,
        invitation.request_id,
      ),
      this.stmt(
        `INSERT INTO sessions
          (token_hash, user_id, active_business_id, csrf_token, created_at, expires_at, last_seen_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        tokenHash,
        userId,
        invitation.business_id,
        csrfToken,
        now,
        expiresAt,
        now,
      ),
      this.stmt(
        `INSERT INTO audit_log
          (id, actor_user_id, business_id, action, target_type, target_id, metadata_json, created_at)
         VALUES (?, ?, ?, 'business.activated', 'business', ?, ?, ?)`,
        crypto.randomUUID(),
        userId,
        invitation.business_id,
        invitation.business_id,
        JSON.stringify({ requestId: invitation.request_id, invitationId: invitation.id }),
        now,
      ),
    );
    return this.batch(statements);
  }

  async setAgentEnabled(businessId, agentId, enabled, now) {
    const result = await this.run(
      "UPDATE agents SET enabled = ? WHERE id = ? AND business_id = ?",
      enabled ? 1 : 0,
      agentId,
      businessId,
    );
    return Number(result?.meta?.changes ?? 0) > 0;
  }

  /* Platform pause is separate from the tenant's own enable flag. Only this
     path writes it; a tenant PUT cannot clear it, and resuming an agent does not
     overwrite the tenant's own pause. */
  async setPlatformAgentEnabled(businessId, agentId, enabled, now = new Date().toISOString()) {
    const agent = await this.first(
      "SELECT agent_key FROM agents WHERE id = ? AND business_id = ? LIMIT 1",
      agentId,
      businessId,
    );
    if (!agent) return false;
    if (enabled) {
      await this.run(
        "DELETE FROM agent_platform_pauses WHERE business_id = ? AND agent_key = ?",
        businessId,
        agent.agent_key,
      );
    } else {
      await this.run(
        `INSERT INTO agent_platform_pauses (business_id, agent_key, paused_at)
         VALUES (?, ?, ?)
         ON CONFLICT(business_id, agent_key) DO UPDATE SET paused_at = excluded.paused_at`,
        businessId,
        agent.agent_key,
        now,
      );
    }
    return true;
  }

  async getOwnerBusinessDetail(businessId) {
    const business = await this.getBusiness(businessId);
    if (!business) return null;
    const [
      members,
      agents,
      tasks,
      activity,
      usage,
      integrations,
      workflows,
      orchestrations,
      jobs,
      errors,
      n8nConnections,
      n8nExecutions,
    ] = await Promise.all([
        this.listBusinessMembers(businessId),
        this.listBusinessAgents(businessId),
        this.listBusinessTasks(businessId, 50),
        this.listBusinessActivity(businessId, 50),
        this.listBusinessUsage(businessId),
        this.all(
          `SELECT provider, status, last_checked_at, health_json FROM integrations
            WHERE business_id = ? ORDER BY provider`,
          businessId,
        ).catch(() => []),
        this.all(
          "SELECT status, COUNT(*) AS count FROM workflow_runs WHERE business_id = ? GROUP BY status",
          businessId,
        ).catch(() => []),
        this.all(
          "SELECT status, COUNT(*) AS count FROM orchestrator_runs WHERE business_id = ? GROUP BY status",
          businessId,
        ).catch(() => []),
        this.all(
          "SELECT status, COUNT(*) AS count FROM background_jobs WHERE business_id = ? GROUP BY status",
          businessId,
        ).catch(() => []),
        this.all(
          `SELECT id, source, code, message, created_at FROM error_events
            WHERE business_id = ? ORDER BY created_at DESC LIMIT 10`,
          businessId,
        ).catch(() => []),
        this.all(
          `SELECT id, base_url, status, last_checked_at, health_json, updated_at,
                  (api_key_enc IS NOT NULL) AS has_api_key,
                  (webhook_secret_enc IS NOT NULL) AS has_webhook_secret
             FROM n8n_connections WHERE business_id = ? ORDER BY updated_at DESC`,
          businessId,
        ).catch(() => []),
        this.all(
          `SELECT e.id, e.status, e.trigger, e.attempts, e.error, e.created_at, e.finished_at,
                  w.name AS workflow_name, w.template_key
             FROM n8n_executions e
             LEFT JOIN n8n_workflows w ON w.id = e.workflow_id
            WHERE e.business_id = ? ORDER BY e.created_at DESC LIMIT 15`,
          businessId,
        ).catch(() => []),
      ]);
    const countByStatus = (rows) =>
      Object.fromEntries(rows.map((row) => [row.status, Number(row.count || 0)]));
    return {
      business: {
        id: business.id,
        name: business.name,
        slug: business.slug,
        industry: business.industry,
        status: business.status,
        createdAt: business.created_at,
        profile: JSON.parse(business.profile_json || "{}"),
      },
      members: members.map((member) => ({
        id: member.id,
        name: member.display_name,
        email: member.email,
        role: member.role,
        status: member.status,
        createdAt: member.created_at,
      })),
      agents,
      tasks: tasks.map((task) => ({
        id: task.id,
        agentId: task.agent_id,
        title: task.title,
        status: task.status,
        output: task.output,
        createdAt: task.created_at,
        updatedAt: task.updated_at,
      })),
      n8n: {
        connections: n8nConnections.map((row) => ({
          id: row.id,
          baseUrl: row.base_url,
          status: row.status,
          lastCheckedAt: row.last_checked_at,
          health: (() => {
            try {
              return JSON.parse(row.health_json || "{}");
            } catch {
              return {};
            }
          })(),
          hasApiKey: Boolean(row.has_api_key),
          hasWebhookSecret: Boolean(row.has_webhook_secret),
          updatedAt: row.updated_at,
        })),
        executions: n8nExecutions.map((row) => ({
          id: row.id,
          workflowName: row.workflow_name,
          templateKey: row.template_key,
          status: row.status,
          trigger: row.trigger,
          attempts: Number(row.attempts || 0),
          error: row.error,
          createdAt: row.created_at,
          finishedAt: row.finished_at,
        })),
      },
      activity: activity.map((event) => ({
        id: event.id,
        kind: event.kind,
        detail: event.detail,
        createdAt: event.created_at,
      })),
      usage: usage.map((row) => ({
        id: row.id,
        provider: row.provider,
        model: row.model,
        tokens: Number(row.total_tokens || 0),
        status: row.status,
        createdAt: row.created_at,
      })),
      operational: {
        workflows: countByStatus(workflows),
        orchestrations: countByStatus(orchestrations),
        jobs: countByStatus(jobs),
        integrations: integrations.map((row) => ({
          provider: row.provider,
          status: row.status,
          lastCheckedAt: row.last_checked_at,
          health: JSON.parse(row.health_json || "{}"),
        })),
        errors: errors.map((row) => ({
          id: row.id,
          source: row.source,
          code: row.code,
          message: row.message,
          createdAt: row.created_at,
        })),
      },
    };
  }

  async getOwnerBusiness(businessId) {
    return this.first("SELECT id, name, status FROM businesses WHERE id = ? LIMIT 1", businessId);
  }

  async getOwnerOverview() {
    const requestCounts = await this.first(
      `SELECT
        (SELECT COUNT(*) FROM workspace_requests) AS total,
        (SELECT COUNT(*) FROM workspace_requests WHERE status = 'pending') AS pending,
        (SELECT COUNT(*) FROM workspace_requests WHERE status = 'approved') AS approved,
        (SELECT COUNT(*) FROM workspace_requests WHERE status = 'rejected') AS rejected,
        (SELECT COUNT(*) FROM workspace_requests WHERE status = 'activated') AS activated`,
    );
    const [businesses, totals, usage, audit] = await Promise.all([
      this.all(
        `SELECT b.id, b.name, b.slug, b.industry, b.status, b.created_at,
                (SELECT COUNT(*) FROM business_memberships m
                  WHERE m.business_id = b.id AND m.status = 'active') AS users,
                (SELECT COUNT(*) FROM agents a WHERE a.business_id = b.id) AS agents,
                (SELECT COUNT(*) FROM tasks t WHERE t.business_id = b.id) AS tasks,
                (SELECT COUNT(*) FROM ai_usage u WHERE u.business_id = b.id) AS requests,
                (SELECT COALESCE(SUM(u.total_tokens), 0) FROM ai_usage u
                  WHERE u.business_id = b.id) AS tokens
           FROM businesses b
          ORDER BY b.created_at DESC`,
      ),
      this.first(
        `SELECT
          (SELECT COUNT(*) FROM businesses) AS businesses,
          (SELECT COUNT(*) FROM businesses WHERE status = 'active') AS active_businesses,
          (SELECT COUNT(*) FROM businesses WHERE status = 'inactive') AS inactive_businesses,
          (SELECT COUNT(*) FROM users WHERE status = 'active') AS users,
          (SELECT COUNT(*) FROM agents) AS agents,
          (SELECT COUNT(*) FROM tasks) AS tasks,
          (SELECT COUNT(*) FROM tasks WHERE status IN ('queued', 'running')) AS running_tasks,
          (SELECT COUNT(*) FROM tasks WHERE status = 'needs_approval') AS approval_tasks,
          (SELECT COUNT(*) FROM tasks WHERE status = 'completed') AS completed_tasks,
          (SELECT COUNT(*) FROM tasks WHERE status = 'failed') AS failed_tasks,
          (SELECT COUNT(*) FROM ai_usage) AS requests,
          (SELECT COALESCE(SUM(total_tokens), 0) FROM ai_usage) AS tokens,
          (SELECT COALESCE(SUM(cost_micros), 0) FROM ai_usage) AS cost_micros,
          (SELECT COUNT(*) FROM ai_usage WHERE cost_micros IS NULL) AS unpriced_requests`,
      ),
      this.all(
        `SELECT b.id, b.name, b.industry, b.status,
                COUNT(u.id) AS requests,
                COALESCE(SUM(u.total_tokens), 0) AS tokens
           FROM businesses b
           LEFT JOIN ai_usage u ON u.business_id = b.id
          GROUP BY b.id
          ORDER BY b.name ASC`,
      ),
      this.all(
        `SELECT id, action, target_type, target_id, metadata_json, created_at
           FROM audit_log ORDER BY created_at DESC LIMIT 20`,
      ),
    ]);

    return {
      requests: {
        total: Number(requestCounts?.total ?? 0),
        pending: Number(requestCounts?.pending ?? 0),
        approved: Number(requestCounts?.approved ?? 0),
        rejected: Number(requestCounts?.rejected ?? 0),
        activated: Number(requestCounts?.activated ?? 0),
      },
      totals: {
        businesses: Number(totals?.businesses ?? 0),
        activeBusinesses: Number(totals?.active_businesses ?? 0),
        inactiveBusinesses: Number(totals?.inactive_businesses ?? 0),
        users: Number(totals?.users ?? 0),
        agents: Number(totals?.agents ?? 0),
        tasks: Number(totals?.tasks ?? 0),
        runningTasks: Number(totals?.running_tasks ?? 0),
        approvalTasks: Number(totals?.approval_tasks ?? 0),
        completedTasks: Number(totals?.completed_tasks ?? 0),
        failedTasks: Number(totals?.failed_tasks ?? 0),
        requests: Number(totals?.requests ?? 0),
        tokens: Number(totals?.tokens ?? 0),
        costMicros: Number(totals?.cost_micros ?? 0),
        unpricedRequests: Number(totals?.unpriced_requests ?? 0),
      },
      businesses: businesses.map((business) => ({
        id: business.id,
        name: business.name,
        slug: business.slug,
        industry: business.industry,
        status: business.status,
        createdAt: business.created_at,
        users: Number(business.users ?? 0),
        agents: Number(business.agents ?? 0),
        tasks: Number(business.tasks ?? 0),
        requests: Number(business.requests ?? 0),
        tokens: Number(business.tokens ?? 0),
      })),
      usage: usage.map((row) => ({
        businessId: row.id,
        name: row.name,
        industry: row.industry,
        status: row.status,
        requests: Number(row.requests ?? 0),
        tokens: Number(row.tokens ?? 0),
      })),
      audit: audit.map((row) => ({
        id: row.id,
        action: row.action,
        targetType: row.target_type,
        targetId: row.target_id,
        metadata: JSON.parse(row.metadata_json || "{}"),
        createdAt: row.created_at,
      })),
    };
  }
}

/* Tenant-scoped persistence. Callers must pass business_id from a verified
   session membership; this module never accepts a tenant id from the client. */

export const DEFAULT_BUSINESS_AGENTS = Object.freeze([
  ["research", "Research Agent"],
  ["assistant", "Assistant Agent"],
  ["sales", "Sales Agent"],
  ["operations", "Operations Agent"],
  ["developer", "Developer Agent"],
  ["support", "Support Agent"],
  ["scheduling", "Scheduling Agent"],
]);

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
        JSON.stringify([
          "overview.read",
          "agents.read",
          "agents.manage",
          "tasks.read",
          "workflows.read",
          "activity.read",
          "team.manage",
          "settings.manage",
          "usage.read",
          "ai.execute",
        ]),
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
        JSON.stringify([
          "overview.read",
          "agents.read",
          "agents.manage",
          "tasks.read",
          "workflows.read",
          "activity.read",
          "team.manage",
          "settings.manage",
          "usage.read",
          "ai.execute",
        ]),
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

  async getBusinessOverview(businessId, userId) {
    const [business, membership, members, agents, tasks, activity, usage, workflows, integrations] =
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
      `SELECT id, agent_key, name, enabled, config_json, created_at
         FROM agents WHERE business_id = ? ORDER BY name ASC`,
      businessId,
    );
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
    now,
  }) {
    await this.run(
      `INSERT INTO ai_usage
        (id, business_id, user_id, agent_id, provider, model, input_tokens, output_tokens,
         total_tokens, latency_ms, status, request_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
      now,
    );
  }

  async getOwnerBusiness(businessId) {
    return this.first("SELECT id, name, status FROM businesses WHERE id = ? LIMIT 1", businessId);
  }

  async getOwnerOverview() {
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
          (SELECT COUNT(*) FROM ai_usage) AS requests,
          (SELECT COALESCE(SUM(total_tokens), 0) FROM ai_usage) AS tokens`,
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
      totals: {
        businesses: Number(totals?.businesses ?? 0),
        activeBusinesses: Number(totals?.active_businesses ?? 0),
        inactiveBusinesses: Number(totals?.inactive_businesses ?? 0),
        users: Number(totals?.users ?? 0),
        agents: Number(totals?.agents ?? 0),
        tasks: Number(totals?.tasks ?? 0),
        requests: Number(totals?.requests ?? 0),
        tokens: Number(totals?.tokens ?? 0),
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

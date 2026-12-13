/* Tenant-scoped persistence for the platform completion layer.

   Every method that touches tenant data requires a business_id supplied by the
   Worker from the verified session, never by the browser. This class shares the
   D1 database with TenantStore; it exists separately so the completed feature
   set can evolve without rewriting the preserved account/tenant store. */

function parseJson(value, fallback) {
  try {
    const parsed = JSON.parse(value ?? "");
    return parsed ?? fallback;
  } catch {
    return fallback;
  }
}

function likePattern(query) {
  return `%${String(query).replace(/[\\%_]/g, (character) => `\\${character}`)}%`;
}

export class PlatformStore {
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

  /* ------------------------------------------------------- agent configs */

  async listAgentConfigs(businessId) {
    return this.all(
      "SELECT * FROM agent_configs WHERE business_id = ? ORDER BY agent_key ASC",
      businessId,
    );
  }

  async getAgentConfig(businessId, agentKey) {
    return this.first(
      "SELECT * FROM agent_configs WHERE business_id = ? AND agent_key = ? LIMIT 1",
      businessId,
      agentKey,
    );
  }

  async upsertAgentConfig({
    id,
    businessId,
    agentKey,
    instructions,
    allowedTools,
    enabled,
    userId,
    now,
  }) {
    await this.run(
      `INSERT INTO agent_configs
         (id, business_id, agent_key, instructions, allowed_tools_json, enabled, updated_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(business_id, agent_key) DO UPDATE SET
         instructions = excluded.instructions,
         allowed_tools_json = excluded.allowed_tools_json,
         enabled = excluded.enabled,
         updated_by = excluded.updated_by,
         updated_at = excluded.updated_at`,
      id,
      businessId,
      agentKey,
      instructions,
      JSON.stringify(allowedTools),
      enabled ? 1 : 0,
      userId,
      now,
      now,
    );
    return this.getAgentConfig(businessId, agentKey);
  }

  /* ----------------------------------------------------------- documents */

  async createDocument({
    id,
    businessId,
    userId,
    name,
    mimeType,
    sizeBytes,
    storage,
    storageKey,
    contentB64,
    now,
  }) {
    await this.run(
      `INSERT INTO documents
         (id, business_id, uploaded_by, name, mime_type, size_bytes, storage, storage_key, content_b64, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      businessId,
      userId,
      name,
      mimeType,
      sizeBytes,
      storage,
      storageKey,
      contentB64,
      now,
      now,
    );
    return this.getDocument(businessId, id);
  }

  async getAgentByKey(businessId, agentKey) {
    return this.first(
      `SELECT a.*, CASE WHEN p.agent_key IS NULL THEN 0 ELSE 1 END AS platform_disabled
         FROM agents a
         LEFT JOIN agent_platform_pauses p
           ON p.business_id = a.business_id AND p.agent_key = a.agent_key
        WHERE a.business_id = ? AND a.agent_key = ? LIMIT 1`,
      businessId,
      agentKey,
    );
  }

  async listDocumentStorageKeys(businessId) {
    const rows = await this.all(
      "SELECT storage_key FROM documents WHERE business_id = ? AND storage = 'r2' AND storage_key IS NOT NULL",
      businessId,
    );
    return rows.map((row) => row.storage_key).filter(Boolean);
  }

  async getDocument(businessId, documentId) {
    return this.first(
      "SELECT * FROM documents WHERE business_id = ? AND id = ? LIMIT 1",
      businessId,
      documentId,
    );
  }

  async listDocuments(businessId, limit = 50) {
    return this.all(
      `SELECT id, name, mime_type, size_bytes, storage, status, text_chars, error, created_at, updated_at
         FROM documents WHERE business_id = ? ORDER BY created_at DESC LIMIT ?`,
      businessId,
      Math.min(Math.max(Number(limit) || 50, 1), 100),
    );
  }

  async updateDocument({
    businessId,
    documentId,
    status,
    textChars,
    extraction,
    error,
    now,
  }) {
    await this.run(
      `UPDATE documents SET status = ?, text_chars = ?, extraction = ?, error = ?, updated_at = ?
        WHERE business_id = ? AND id = ?`,
      status,
      textChars ?? 0,
      extraction ?? "",
      error ?? null,
      now,
      businessId,
      documentId,
    );
  }

  async deleteDocument(businessId, documentId) {
    await this.run(
      "DELETE FROM documents WHERE business_id = ? AND id = ?",
      businessId,
      documentId,
    );
  }

  async addDocumentChunks(businessId, documentId, chunks, now) {
    if (!chunks.length) return;
    const statements = chunks.map((chunk, index) =>
      this.db
        .prepare(
          `INSERT INTO document_chunks
             (id, business_id, document_id, chunk_index, content, created_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .bind(crypto.randomUUID(), businessId, documentId, index, chunk, now),
    );
    await this.db.batch(statements);
  }

  async listDocumentChunks(businessId, documentId, limit = 200) {
    return this.all(
      `SELECT chunk_index, content FROM document_chunks
        WHERE business_id = ? AND document_id = ? ORDER BY chunk_index ASC LIMIT ?`,
      businessId,
      documentId,
      limit,
    );
  }

  async searchDocumentChunks(businessId, query, limit = 8) {
    return this.all(
      `SELECT c.document_id, c.chunk_index, c.content, d.name
         FROM document_chunks c
         JOIN documents d ON d.id = c.document_id AND d.business_id = c.business_id
        WHERE c.business_id = ? AND c.content LIKE ? ESCAPE '\\'
        ORDER BY d.created_at DESC, c.chunk_index ASC LIMIT ?`,
      businessId,
      likePattern(query),
      Math.min(Math.max(Number(limit) || 8, 1), 20),
    );
  }

  async documentStats(businessId) {
    const row = await this.first(
      `SELECT COUNT(*) AS documents,
              COALESCE(SUM(text_chars), 0) AS text_chars,
              COALESCE(SUM(size_bytes), 0) AS bytes
         FROM documents WHERE business_id = ?`,
      businessId,
    );
    return {
      documents: Number(row?.documents || 0),
      textChars: Number(row?.text_chars || 0),
      bytes: Number(row?.bytes || 0),
    };
  }

  /* -------------------------------------------------------- integrations */

  async listIntegrations(businessId) {
    return this.all(
      "SELECT * FROM integrations WHERE business_id = ? ORDER BY provider ASC",
      businessId,
    );
  }

  async getIntegration(businessId, provider) {
    return this.first(
      "SELECT * FROM integrations WHERE business_id = ? AND provider = ? LIMIT 1",
      businessId,
      provider,
    );
  }

  async upsertIntegration({
    id,
    businessId,
    provider,
    status,
    config,
    credentialsEnc,
    scopes,
    connectedBy,
    health,
    lastCheckedAt,
    now,
  }) {
    await this.run(
      `INSERT INTO integrations
         (id, business_id, provider, status, config_json, credentials_enc, scopes_json, connected_by, last_checked_at, health_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(business_id, provider) DO UPDATE SET
         status = excluded.status,
         config_json = excluded.config_json,
         credentials_enc = COALESCE(excluded.credentials_enc, integrations.credentials_enc),
         scopes_json = excluded.scopes_json,
         connected_by = excluded.connected_by,
         last_checked_at = excluded.last_checked_at,
         health_json = excluded.health_json,
         updated_at = excluded.updated_at`,
      id,
      businessId,
      provider,
      status,
      JSON.stringify(config || {}),
      credentialsEnc ?? null,
      JSON.stringify(scopes || []),
      connectedBy ?? null,
      lastCheckedAt ?? null,
      JSON.stringify(health || {}),
      now,
      now,
    );
    return this.getIntegration(businessId, provider);
  }

  async updateIntegration({
    businessId,
    provider,
    status,
    config,
    credentialsEnc,
    scopes,
    health,
    lastCheckedAt,
    now,
  }) {
    const current = await this.getIntegration(businessId, provider);
    if (!current) return null;
    await this.run(
      `UPDATE integrations SET
         status = ?,
         config_json = ?,
         credentials_enc = COALESCE(?, credentials_enc),
         scopes_json = ?,
         health_json = ?,
         last_checked_at = ?,
         updated_at = ?
       WHERE business_id = ? AND provider = ?`,
      status ?? current.status,
      JSON.stringify(config ?? parseJson(current.config_json, {})),
      credentialsEnc ?? null,
      JSON.stringify(scopes ?? parseJson(current.scopes_json, [])),
      JSON.stringify(health ?? parseJson(current.health_json, {})),
      lastCheckedAt ?? current.last_checked_at,
      now,
      businessId,
      provider,
    );
    return this.getIntegration(businessId, provider);
  }

  async deleteIntegration(businessId, provider) {
    await this.run(
      "DELETE FROM integrations WHERE business_id = ? AND provider = ?",
      businessId,
      provider,
    );
  }

  async addIntegrationEvent({ businessId, provider, kind, detail, now }) {
    await this.run(
      `INSERT INTO integration_events (id, business_id, provider, kind, detail, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      crypto.randomUUID(),
      businessId,
      provider,
      kind,
      detail,
      now,
    );
  }

  async listIntegrationEvents(businessId, limit = 20) {
    return this.all(
      `SELECT provider, kind, detail, created_at FROM integration_events
        WHERE business_id = ? ORDER BY created_at DESC LIMIT ?`,
      businessId,
      Math.min(Math.max(Number(limit) || 20, 1), 100),
    );
  }

  /* --------------------------------------------------------- oauth state */

  async createOAuthState({
    id,
    businessId,
    provider,
    userId,
    verifierEnc,
    bindingHash,
    configJson,
    redirectUri,
    now,
    expiresAt,
  }) {
    await this.run(
      `INSERT INTO oauth_states
         (id, business_id, provider, user_id, verifier_enc, binding_hash, config_json, redirect_uri, created_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      businessId,
      provider,
      userId,
      verifierEnc ?? null,
      bindingHash ?? null,
      configJson ?? "{}",
      redirectUri,
      now,
      expiresAt,
    );
  }

  async getOAuthState(id, now) {
    return this.first(
      "SELECT * FROM oauth_states WHERE id = ? AND used_at IS NULL AND expires_at > ? LIMIT 1",
      id,
      now,
    );
  }

  async consumeOAuthState(id, now) {
    const row = await this.first(
      "SELECT * FROM oauth_states WHERE id = ? AND used_at IS NULL AND expires_at > ? LIMIT 1",
      id,
      now,
    );
    if (!row) return null;
    const result = await this.run(
      "UPDATE oauth_states SET used_at = ? WHERE id = ? AND used_at IS NULL",
      now,
      id,
    );
    if (Number(result?.meta?.changes || 0) !== 1) return null;
    return row;
  }

  async purgeOAuthStates(now) {
    await this.run("DELETE FROM oauth_states WHERE expires_at < ?", now);
  }

  /* ---------------------------------------------------- tenant OAuth apps */

  /* The app credentials belong to one tenant. Every lookup takes the
     business_id from the verified session, never from the request body. */
  async getActiveMembership(userId, businessId) {
    return this.first(
      `SELECT m.*, b.status AS business_status
         FROM business_memberships m
         JOIN businesses b ON b.id = m.business_id
        WHERE m.user_id = ? AND m.business_id = ?
          AND m.status = 'active' AND b.status = 'active'
        LIMIT 1`,
      userId,
      businessId,
    );
  }

  async getTenantOAuthApp(businessId, app) {
    return this.first(
      "SELECT * FROM tenant_oauth_apps WHERE business_id = ? AND app = ? LIMIT 1",
      businessId,
      app,
    );
  }

  async upsertTenantOAuthApp({
    id,
    businessId,
    app,
    clientId,
    clientSecretEnc,
    userId,
    now,
  }) {
    await this.run(
      `INSERT INTO tenant_oauth_apps
         (id, business_id, app, client_id, client_secret_enc, test_status, test_detail, tested_at, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'untested', '', NULL, ?, ?, ?)
       ON CONFLICT(business_id, app) DO UPDATE SET
         client_id = excluded.client_id,
         client_secret_enc = excluded.client_secret_enc,
         test_status = 'untested',
         test_detail = '',
         tested_at = NULL,
         created_by = excluded.created_by,
         updated_at = excluded.updated_at`,
      id,
      businessId,
      app,
      clientId,
      clientSecretEnc,
      userId ?? null,
      now,
      now,
    );
    return this.getTenantOAuthApp(businessId, app);
  }

  async updateTenantOAuthAppTest({
    businessId,
    app,
    testStatus,
    testDetail,
    testedAt,
    now,
  }) {
    await this.run(
      `UPDATE tenant_oauth_apps
          SET test_status = ?, test_detail = ?, tested_at = ?, updated_at = ?
        WHERE business_id = ? AND app = ?`,
      testStatus,
      testDetail,
      testedAt,
      now,
      businessId,
      app,
    );
    return this.getTenantOAuthApp(businessId, app);
  }

  async deleteTenantOAuthApp(businessId, app) {
    await this.run(
      "DELETE FROM tenant_oauth_apps WHERE business_id = ? AND app = ?",
      businessId,
      app,
    );
  }

  async createSheetWriteRequest({
    id,
    businessId,
    provider,
    userId,
    payloadHash,
    expiresAt,
    now,
  }) {
    await this.run(
      `INSERT INTO sheet_write_requests
         (id, business_id, provider, requested_by, payload_hash, status, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?, 'pending', ?, ?)`,
      id,
      businessId,
      provider,
      userId ?? null,
      payloadHash,
      expiresAt,
      now,
    );
    return this.getSheetWriteRequest(id, businessId);
  }

  async getSheetWriteRequest(id, businessId) {
    return this.first(
      "SELECT * FROM sheet_write_requests WHERE id = ? AND business_id = ? LIMIT 1",
      id,
      businessId,
    );
  }

  async approveSheetWriteRequest({ id, businessId, userId, now }) {
    const result = await this.run(
      `UPDATE sheet_write_requests
          SET status = 'approved', approved_by = ?, approved_at = ?
        WHERE id = ? AND business_id = ? AND status = 'pending' AND expires_at > ?`,
      userId ?? null,
      now,
      id,
      businessId,
      now,
    );
    if (Number(result?.meta?.changes || 0) !== 1) return null;
    return this.getSheetWriteRequest(id, businessId);
  }

  async markSheetWriteExecuted({ id, businessId, now }) {
    await this.run(
      `UPDATE sheet_write_requests
          SET status = 'executed', executed_at = ?
        WHERE id = ? AND business_id = ? AND status = 'approved'`,
      now,
      id,
      businessId,
    );
  }

  /* ---------------------------------------------------------------- n8n */

  async getN8nConnection(businessId) {
    return this.first("SELECT * FROM n8n_connections WHERE business_id = ? LIMIT 1", businessId);
  }

  async upsertN8nConnection({
    id,
    businessId,
    baseUrl,
    apiKeyEnc,
    webhookSecretEnc,
    status,
    health,
    lastCheckedAt,
    userId,
    now,
  }) {
    await this.run(
      `INSERT INTO n8n_connections
         (id, business_id, base_url, api_key_enc, webhook_secret_enc, status, health_json, last_checked_at, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(business_id) DO UPDATE SET
         base_url = excluded.base_url,
         api_key_enc = COALESCE(excluded.api_key_enc, n8n_connections.api_key_enc),
         webhook_secret_enc = COALESCE(excluded.webhook_secret_enc, n8n_connections.webhook_secret_enc),
         status = excluded.status,
         health_json = excluded.health_json,
         last_checked_at = excluded.last_checked_at,
         updated_at = excluded.updated_at`,
      id,
      businessId,
      baseUrl,
      apiKeyEnc ?? null,
      webhookSecretEnc ?? null,
      status,
      JSON.stringify(health || {}),
      lastCheckedAt ?? null,
      userId ?? null,
      now,
      now,
    );
    return this.getN8nConnection(businessId);
  }

  async updateN8nConnection({ businessId, status, health, lastCheckedAt, now }) {
    await this.run(
      `UPDATE n8n_connections SET status = ?, health_json = ?, last_checked_at = ?, updated_at = ?
        WHERE business_id = ?`,
      status,
      JSON.stringify(health || {}),
      lastCheckedAt ?? null,
      now,
      businessId,
    );
  }

  async deleteN8nConnection(businessId) {
    await this.run("DELETE FROM n8n_connections WHERE business_id = ?", businessId);
    await this.run("UPDATE n8n_workflows SET remote_id = NULL, webhook_path = NULL WHERE business_id = ?", businessId);
  }

  async listN8nWorkflows(businessId) {
    return this.all(
      "SELECT * FROM n8n_workflows WHERE business_id = ? ORDER BY created_at DESC",
      businessId,
    );
  }

  async getN8nWorkflow(businessId, id) {
    return this.first(
      "SELECT * FROM n8n_workflows WHERE business_id = ? AND id = ? LIMIT 1",
      businessId,
      id,
    );
  }

  async createN8nWorkflow({
    id,
    businessId,
    name,
    templateKey,
    remoteId,
    webhookPath,
    mode,
    active,
    config,
    userId,
    now,
  }) {
    await this.run(
      `INSERT INTO n8n_workflows
         (id, business_id, name, template_key, remote_id, webhook_path, mode, active, config_json, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      businessId,
      name,
      templateKey ?? null,
      remoteId ?? null,
      webhookPath ?? null,
      mode,
      active ? 1 : 0,
      JSON.stringify(config || {}),
      userId ?? null,
      now,
      now,
    );
    return this.getN8nWorkflow(businessId, id);
  }

  async updateN8nWorkflow({
    businessId,
    id,
    name,
    remoteId,
    webhookPath,
    mode,
    active,
    config,
    now,
  }) {
    const current = await this.getN8nWorkflow(businessId, id);
    if (!current) return null;
    await this.run(
      `UPDATE n8n_workflows SET name = ?, remote_id = ?, webhook_path = ?, mode = ?, active = ?, config_json = ?, updated_at = ?
        WHERE business_id = ? AND id = ?`,
      name ?? current.name,
      remoteId === undefined ? current.remote_id : remoteId,
      webhookPath === undefined ? current.webhook_path : webhookPath,
      mode ?? current.mode,
      active === undefined ? current.active : active ? 1 : 0,
      JSON.stringify(config ?? parseJson(current.config_json, {})),
      now,
      businessId,
      id,
    );
    return this.getN8nWorkflow(businessId, id);
  }

  async deleteN8nWorkflow(businessId, id) {
    await this.run("DELETE FROM n8n_workflows WHERE business_id = ? AND id = ?", businessId, id);
  }

  async createN8nExecution({
    id,
    businessId,
    workflowId,
    trigger,
    request,
    now,
  }) {
    await this.run(
      `INSERT INTO n8n_executions
         (id, business_id, workflow_id, status, trigger, request_json, created_at, updated_at)
       VALUES (?, ?, ?, 'queued', ?, ?, ?, ?)`,
      id,
      businessId,
      workflowId,
      trigger,
      JSON.stringify(request || {}),
      now,
      now,
    );
    return this.getN8nExecution(businessId, id);
  }

  async getN8nExecution(businessId, id) {
    return this.first(
      "SELECT * FROM n8n_executions WHERE business_id = ? AND id = ? LIMIT 1",
      businessId,
      id,
    );
  }

  async updateN8nExecution({
    businessId,
    id,
    status,
    remoteExecutionId,
    result,
    error,
    attempts,
    finishedAt,
    now,
  }) {
    await this.run(
      `UPDATE n8n_executions SET
         status = ?,
         remote_execution_id = COALESCE(?, remote_execution_id),
         result_json = COALESCE(?, result_json),
         error = ?,
         attempts = COALESCE(?, attempts),
         updated_at = ?,
         finished_at = ?
       WHERE business_id = ? AND id = ?`,
      status,
      remoteExecutionId ?? null,
      result ? JSON.stringify(result) : null,
      error ?? null,
      attempts ?? null,
      now,
      finishedAt ?? null,
      businessId,
      id,
    );
    return this.getN8nExecution(businessId, id);
  }

  async listN8nExecutions(businessId, limit = 25) {
    return this.all(
      `SELECT * FROM n8n_executions WHERE business_id = ? ORDER BY created_at DESC LIMIT ?`,
      businessId,
      Math.min(Math.max(Number(limit) || 25, 1), 100),
    );
  }

  async findN8nExecutionByRemote(businessId, remoteId) {
    return this.first(
      `SELECT * FROM n8n_executions WHERE business_id = ? AND remote_execution_id = ? LIMIT 1`,
      businessId,
      remoteId,
    );
  }

  /* --------------------------------------------------------------- tasks */

  async createTask({ id, businessId, userId, agentId, title, prompt, now }) {
    await this.run(
      `INSERT INTO tasks (id, business_id, user_id, agent_id, title, status, prompt, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'queued', ?, ?, ?)`,
      id,
      businessId,
      userId,
      agentId ?? null,
      title,
      prompt,
      now,
      now,
    );
  }

  async finishTask({ id, businessId, status, output, approval, now }) {
    await this.run(
      `UPDATE tasks SET status = ?, output = ?, approval_json = ?, updated_at = ?
        WHERE business_id = ? AND id = ?`,
      status,
      output ?? null,
      approval ? JSON.stringify(approval) : null,
      now,
      businessId,
      id,
    );
  }

  async addActivity({ businessId, actorUserId, kind, detail, now }) {
    await this.run(
      `INSERT INTO activities (id, business_id, actor_user_id, kind, detail, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      crypto.randomUUID(),
      businessId,
      actorUserId ?? null,
      kind,
      detail,
      now,
    );
  }

  /* --------------------------------------------------------------- tools */

  async createToolExecution({
    id,
    businessId,
    userId,
    agentKey,
    tool,
    status,
    input,
    approvalTaskId,
    idempotencyKey,
    now,
  }) {
    await this.run(
      `INSERT INTO tool_executions
         (id, business_id, user_id, agent_key, tool, status, input_json, approval_task_id, idempotency_key, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      businessId,
      userId ?? null,
      agentKey,
      tool,
      status,
      JSON.stringify(input || {}),
      approvalTaskId ?? null,
      idempotencyKey ?? null,
      now,
      now,
    );
    return this.getToolExecution(businessId, id);
  }

  async getToolExecution(businessId, id) {
    return this.first(
      "SELECT * FROM tool_executions WHERE business_id = ? AND id = ? LIMIT 1",
      businessId,
      id,
    );
  }

  async updateToolExecution({
    businessId,
    id,
    status,
    output,
    error,
    attempts,
    now,
    finishedAt,
  }) {
    await this.run(
      `UPDATE tool_executions SET
         status = ?,
         output_json = COALESCE(?, output_json),
         error = ?,
         attempts = COALESCE(?, attempts),
         updated_at = ?,
         finished_at = ?
       WHERE business_id = ? AND id = ?`,
      status,
      output ? JSON.stringify(output) : null,
      error ?? null,
      attempts ?? null,
      now,
      finishedAt ?? null,
      businessId,
      id,
    );
    return this.getToolExecution(businessId, id);
  }

  async listToolExecutions(businessId, limit = 25) {
    return this.all(
      `SELECT * FROM tool_executions WHERE business_id = ? ORDER BY created_at DESC LIMIT ?`,
      businessId,
      Math.min(Math.max(Number(limit) || 25, 1), 100),
    );
  }

  async findToolExecutionByApprovalTask(businessId, taskId) {
    return this.first(
      `SELECT * FROM tool_executions WHERE business_id = ? AND approval_task_id = ? LIMIT 1`,
      businessId,
      taskId,
    );
  }

  async findToolExecutionByIdempotency(businessId, agentKey, key) {
    return this.first(
      `SELECT * FROM tool_executions
        WHERE business_id = ? AND agent_key = ? AND idempotency_key = ? LIMIT 1`,
      businessId,
      agentKey,
      key,
    );
  }

  /* ---------------------------------------------------------------- jobs */

  async enqueueJob({ id, businessId, kind, payload, runAt, maxAttempts, now }) {
    await this.run(
      `INSERT INTO background_jobs
         (id, business_id, kind, payload_json, status, run_at, max_attempts, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'queued', ?, ?, ?, ?)`,
      id,
      businessId ?? null,
      kind,
      JSON.stringify(payload || {}),
      runAt || now,
      Math.min(Math.max(Number(maxAttempts) || 3, 1), 10),
      now,
      now,
    );
    return this.first("SELECT * FROM background_jobs WHERE id = ?", id);
  }

  async getJob(id) {
    return this.first("SELECT * FROM background_jobs WHERE id = ? LIMIT 1", id);
  }

  async claimDueJob(now, leaseUntil) {
    const candidate = await this.first(
      `SELECT * FROM background_jobs
        WHERE status = 'queued' AND run_at <= ?
        ORDER BY run_at ASC LIMIT 1`,
      now,
    );
    if (!candidate) return null;
    const leaseToken = crypto.randomUUID();
    const result = await this.run(
      `UPDATE background_jobs
          SET status = 'running', attempts = attempts + 1, lease_until = ?, updated_at = ?
        WHERE id = ? AND status = 'queued'`,
      leaseUntil,
      now,
      candidate.id,
    );
    if (Number(result?.meta?.changes || 0) !== 1) return null;
    await this.run(
      `INSERT INTO background_job_runtime (job_id, lease_token, progress_json, updated_at)
       VALUES (?, ?, '{}', ?)
       ON CONFLICT(job_id) DO UPDATE SET lease_token = excluded.lease_token,
         progress_json = '{}', updated_at = excluded.updated_at`,
      candidate.id,
      leaseToken,
      now,
    );
    return { ...(await this.getJob(candidate.id)), lease_token: leaseToken };
  }

  async jobLeaseValid(id, leaseToken) {
    if (!leaseToken) return true;
    const row = await this.first(
      "SELECT lease_token FROM background_job_runtime WHERE job_id = ? LIMIT 1",
      id,
    );
    return Boolean(row && row.lease_token === leaseToken);
  }

  async updateJobProgress({ id, leaseToken, progress, now }) {
    if (!(await this.jobLeaseValid(id, leaseToken))) return false;
    await this.run(
      `UPDATE background_job_runtime SET progress_json = ?, updated_at = ? WHERE job_id = ?`,
      JSON.stringify(progress || {}).slice(0, 4000),
      now,
      id,
    );
    await this.run("UPDATE background_jobs SET updated_at = ? WHERE id = ?", now, id);
    return true;
  }

  async finishJob(id, now, leaseToken = null) {
    if (!(await this.jobLeaseValid(id, leaseToken))) return false;
    await this.run(
      `UPDATE background_jobs SET status = 'completed', lease_until = NULL, finished_at = ?, updated_at = ?
        WHERE id = ?`,
      now,
      now,
      id,
    );
    await this.run("DELETE FROM background_job_runtime WHERE job_id = ?", id);
    return true;
  }

  async failJob({ id, error, retry, runAt, now, leaseToken = null }) {
    if (!(await this.jobLeaseValid(id, leaseToken))) return false;
    if (retry) {
      await this.run(
        `UPDATE background_jobs SET status = 'queued', lease_until = NULL, last_error = ?, run_at = ?, updated_at = ?
          WHERE id = ?`,
        error,
        runAt,
        now,
        id,
      );
      await this.run("DELETE FROM background_job_runtime WHERE job_id = ?", id);
      return true;
    }
    await this.run(
      `UPDATE background_jobs SET status = 'failed', lease_until = NULL, last_error = ?, finished_at = ?, updated_at = ?
        WHERE id = ?`,
      error,
      now,
      now,
      id,
    );
    await this.run("DELETE FROM background_job_runtime WHERE job_id = ?", id);
    return true;
  }

  async requeueExpiredJobs(now) {
    const rows = await this.all(
      `SELECT id FROM background_jobs WHERE status = 'running' AND lease_until IS NOT NULL AND lease_until < ?`,
      now,
    );
    for (const row of rows) {
      await this.run(
        `UPDATE background_jobs
            SET status = CASE WHEN attempts >= max_attempts THEN 'failed' ELSE 'queued' END,
                lease_until = NULL,
                last_error = COALESCE(last_error, 'The worker lease expired before completion.'),
                run_at = ?,
                finished_at = CASE WHEN attempts >= max_attempts THEN ? ELSE finished_at END,
                updated_at = ?
          WHERE id = ? AND status = 'running'`,
        now,
        now,
        now,
        row.id,
      );
      await this.run("DELETE FROM background_job_runtime WHERE job_id = ?", row.id);
    }
    return rows.length;
  }

  async listJobs(businessId, limit = 25) {
    return this.all(
      `SELECT j.*, r.progress_json, r.updated_at AS progress_updated_at
         FROM background_jobs j
         LEFT JOIN background_job_runtime r ON r.job_id = j.id
        WHERE j.business_id = ? ORDER BY j.created_at DESC LIMIT ?`,
      businessId,
      Math.min(Math.max(Number(limit) || 25, 1), 100),
    );
  }

  async listAllJobs(limit = 50) {
    return this.all(
      `SELECT j.*, r.progress_json FROM background_jobs j
         LEFT JOIN background_job_runtime r ON r.job_id = j.id
        ORDER BY j.created_at DESC LIMIT ?`,
      Math.min(Math.max(Number(limit) || 50, 1), 200),
    );
  }

  async jobStats() {
    const rows = await this.all(
      `SELECT status, COUNT(*) AS count FROM background_jobs GROUP BY status`,
    );
    const stats = { queued: 0, running: 0, completed: 0, failed: 0 };
    for (const row of rows) stats[row.status] = Number(row.count || 0);
    return stats;
  }

  /* ---------------------------------------------------------- monitoring */

  async recordError({ businessId, source, code, message, detail, now }) {
    await this.run(
      `INSERT INTO error_events (id, business_id, source, code, message, detail_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      crypto.randomUUID(),
      businessId ?? null,
      source,
      code,
      String(message || "").slice(0, 500),
      JSON.stringify(detail || {}),
      now,
    );
  }

  async listErrors(businessId, limit = 25) {
    return this.all(
      `SELECT source, code, message, created_at FROM error_events
        WHERE business_id = ? ORDER BY created_at DESC LIMIT ?`,
      businessId,
      Math.min(Math.max(Number(limit) || 25, 1), 100),
    );
  }

  async listPlatformErrors(limit = 50) {
    return this.all(
      `SELECT business_id, source, code, message, created_at FROM error_events
        ORDER BY created_at DESC LIMIT ?`,
      Math.min(Math.max(Number(limit) || 50, 1), 200),
    );
  }

  async errorCount(businessId) {
    const row = await this.first(
      "SELECT COUNT(*) AS count FROM error_events WHERE business_id = ?",
      businessId,
    );
    return Number(row?.count || 0);
  }

  async rateLimitConsume({ key, windowStart, max }) {
    await this.run(
      `INSERT INTO rate_limits (key, window_start, count) VALUES (?, ?, 1)
       ON CONFLICT(key, window_start) DO UPDATE SET count = count + 1`,
      key,
      windowStart,
    );
    const row = await this.first(
      "SELECT count FROM rate_limits WHERE key = ? AND window_start = ?",
      key,
      windowStart,
    );
    const count = Number(row?.count || 0);
    return { allowed: count <= max, count, remaining: Math.max(0, max - count) };
  }

  /* ------------------------------------------------------------ webhooks */

  async recordWebhookEvent({ businessId, provider, eventId, payload, now }) {
    const id = crypto.randomUUID();
    const result = await this.run(
      `INSERT OR IGNORE INTO webhook_events (id, business_id, provider, event_id, payload_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      id,
      businessId,
      provider,
      eventId,
      JSON.stringify(payload || {}),
      now,
    );
    return Number(result?.meta?.changes || 0) === 1;
  }

  /* ---------------------------------------------------------------- usage */

  async updateUsageCost({ businessId, requestId, costMicros, costBasis, attempts, now }) {
    await this.run(
      `UPDATE ai_usage SET cost_micros = ?, cost_basis = ?, provider_attempts_json = ?
        WHERE business_id = ? AND request_id = ?`,
      costMicros ?? null,
      costBasis ?? null,
      JSON.stringify(attempts || []),
      businessId,
      requestId,
    );
  }

  async getUsageLimits(businessId) {
    return this.first("SELECT * FROM usage_limits WHERE business_id = ? LIMIT 1", businessId);
  }

  async setUsageLimits({
    businessId,
    monthlyTokenLimit,
    monthlyCostLimitMicros,
    monthlyExecutionLimit,
    warningPercent,
    updatedBy,
    now,
  }) {
    await this.run(
      `INSERT INTO usage_limits
        (business_id, monthly_token_limit, monthly_cost_limit_micros, monthly_execution_limit,
         warning_percent, updated_by, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(business_id) DO UPDATE SET
         monthly_token_limit = excluded.monthly_token_limit,
         monthly_cost_limit_micros = excluded.monthly_cost_limit_micros,
         monthly_execution_limit = excluded.monthly_execution_limit,
         warning_percent = excluded.warning_percent,
         updated_by = excluded.updated_by,
         updated_at = excluded.updated_at`,
      businessId,
      monthlyTokenLimit,
      monthlyCostLimitMicros,
      monthlyExecutionLimit,
      Math.min(Math.max(Number(warningPercent) || 80, 1), 100),
      updatedBy || null,
      now,
    );
    return this.getUsageLimits(businessId);
  }

  async createComputerSession({ id, businessId, agentKey, tool, target, input, now }) {
    await this.run(
      `INSERT INTO computer_use_sessions
        (id, business_id, agent_key, tool, target, input_json, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 'requested', ?, ?)`,
      id,
      businessId,
      agentKey,
      tool,
      target,
      JSON.stringify(input || {}).slice(0, 8000),
      now,
      now,
    );
    return this.getComputerSession(businessId, id);
  }

  async getComputerSession(businessId, id) {
    return this.first(
      "SELECT * FROM computer_use_sessions WHERE business_id = ? AND id = ? LIMIT 1",
      businessId,
      id,
    );
  }

  async updateComputerSession({
    id,
    businessId,
    status,
    sessionRef,
    result,
    error,
    startedAt,
    finishedAt,
    now,
  }) {
    await this.run(
      `UPDATE computer_use_sessions
          SET status = ?, session_ref = COALESCE(?, session_ref), result_json = COALESCE(?, result_json),
              error = ?, started_at = COALESCE(?, started_at), finished_at = COALESCE(?, finished_at),
              updated_at = ?
        WHERE id = ? AND business_id = ?`,
      status,
      sessionRef ?? null,
      result ? JSON.stringify(result).slice(0, 12000) : null,
      error ?? null,
      startedAt ?? null,
      finishedAt ?? null,
      now,
      id,
      businessId,
    );
    return this.getComputerSession(businessId, id);
  }

  async appendComputerAction({ id, businessId, action, result, now }) {
    const session = await this.getComputerSession(businessId, id);
    if (!session) return null;
    let parsed = {};
    try {
      parsed = JSON.parse(session.result_json || "{}");
    } catch {
      parsed = {};
    }
    const actions = Array.isArray(parsed.actions) ? parsed.actions : [];
    actions.push({
      action: String(action || "observe").slice(0, 60),
      result: String(result || "").slice(0, 2000),
      at: now,
    });
    await this.run(
      `UPDATE computer_use_sessions SET result_json = ?, updated_at = ?
        WHERE id = ? AND business_id = ?`,
      JSON.stringify({ ...parsed, actions: actions.slice(-25) }).slice(0, 12000),
      now,
      id,
      businessId,
    );
    return this.getComputerSession(businessId, id);
  }

  async listComputerSessions(businessId, limit = 20) {
    return this.all(
      `SELECT id, agent_key, tool, status, target, error, started_at, finished_at, created_at
         FROM computer_use_sessions WHERE business_id = ? ORDER BY created_at DESC LIMIT ?`,
      businessId,
      Math.min(Math.max(Number(limit) || 20, 1), 100),
    );
  }

  async usageCostSummary(businessId) {
    const row = await this.first(
      `SELECT COUNT(*) AS rows_count,
              COALESCE(SUM(total_tokens), 0) AS tokens,
              COALESCE(SUM(cost_micros), 0) AS cost_micros,
              SUM(CASE WHEN cost_micros IS NULL THEN 1 ELSE 0 END) AS unpriced
         FROM ai_usage WHERE business_id = ?`,
      businessId,
    );
    return {
      rows: Number(row?.rows_count || 0),
      tokens: Number(row?.tokens || 0),
      costMicros: Number(row?.cost_micros || 0),
      unpricedRows: Number(row?.unpriced || 0),
    };
  }

  /* ------------------------------------------------------------- sessions */

  async listUserSessions(userId, now) {
    return this.all(
      `SELECT token_hash, active_business_id, created_at, expires_at, last_seen_at
         FROM sessions WHERE user_id = ? AND expires_at > ?
        ORDER BY last_seen_at DESC`,
      userId,
      now,
    );
  }

  async deleteUserSession(userId, tokenHash) {
    const result = await this.run(
      "DELETE FROM sessions WHERE user_id = ? AND token_hash = ?",
      userId,
      tokenHash,
    );
    return Number(result?.meta?.changes || 0) === 1;
  }

  async deleteOtherUserSessions(userId, keepTokenHash) {
    const result = await this.run(
      "DELETE FROM sessions WHERE user_id = ? AND token_hash != ?",
      userId,
      keepTokenHash,
    );
    return Number(result?.meta?.changes || 0);
  }

  /* ------------------------------------------------------ export/delete */

  async collectBusinessExport(businessId) {
    const tables = [
      "businesses",
      "business_memberships",
      "agents",
      "agent_configs",
      "agent_platform_pauses",
      "tasks",
      "activities",
      "workflows",
      "business_memory",
      "documents",
      "document_chunks",
      "integrations",
      "tenant_oauth_apps",
      "sheet_write_requests",
      "n8n_connections",
      "n8n_workflows",
      "n8n_executions",
      "n8n_operations",
      "tool_executions",
      "orchestrator_runs",
      "orchestrator_steps",
      "orchestrator_messages",
      "orchestrator_step_tools",
      "orchestrator_cancellations",
      "computer_use_sessions",
      "usage_limits",
      "execution_leases",
      "workflow_runs",
      "workflow_run_steps",
      "workflow_versions",
      "automation_proposals",
      "automation_triggers",
      "automation_trigger_events",
      "agent_events",
      "agent_profiles",
      "task_runtime",
      "assistant_messages",
      "ai_usage",
      "agent_daily_usage",
      "ai_budget_settings",
      "ai_agent_budgets",
      "ai_budget_ledger",
      "ai_budget_events",
      "ai_result_cache",
      "leads",
      "lead_events",
      "lead_drafts",
      "lead_research_runs",
      "automations",
      "automation_runs",
      "notification_events",
      "notification_preferences",
      "paid_ai_approvals",
      "audit_log",
      "background_jobs",
      "integration_events",
      "webhook_events",
      "error_events",
    ];
    const data = {};
    for (const table of tables) {
      data[table] = await this.all(
        `SELECT * FROM ${table} WHERE business_id = ?`,
        businessId,
      ).catch(() => []);
    }
    data.businesses = await this.all("SELECT * FROM businesses WHERE id = ?", businessId);
    data.background_job_runtime = await this.all(
      `SELECT r.* FROM background_job_runtime r
         JOIN background_jobs j ON j.id = r.job_id
        WHERE j.business_id = ?`,
      businessId,
    ).catch(() => []);
    return data;
  }

  async deleteBusinessCascade(businessId) {
    const statements = [
      "DELETE FROM assistant_messages WHERE business_id = ?",
      "DELETE FROM agent_events WHERE business_id = ?",
      "DELETE FROM task_runtime WHERE business_id = ?",
      "DELETE FROM agent_profiles WHERE business_id = ?",
      "DELETE FROM n8n_operations WHERE business_id = ?",
      "DELETE FROM webhook_events WHERE business_id = ?",
      "DELETE FROM integration_events WHERE business_id = ?",
      "DELETE FROM n8n_executions WHERE business_id = ?",
      "DELETE FROM n8n_workflows WHERE business_id = ?",
      "DELETE FROM n8n_connections WHERE business_id = ?",
      "DELETE FROM tool_executions WHERE business_id = ?",
      "DELETE FROM document_chunks WHERE business_id = ?",
      "DELETE FROM documents WHERE business_id = ?",
      "DELETE FROM oauth_states WHERE business_id = ?",
      "DELETE FROM tenant_oauth_apps WHERE business_id = ?",
      "DELETE FROM sheet_write_requests WHERE business_id = ?",
      "DELETE FROM integrations WHERE business_id = ?",
      "DELETE FROM agent_configs WHERE business_id = ?",
      "DELETE FROM agent_platform_pauses WHERE business_id = ?",
      "DELETE FROM background_job_runtime WHERE job_id IN (SELECT id FROM background_jobs WHERE business_id = ?)",
      "DELETE FROM background_jobs WHERE business_id = ?",
      "DELETE FROM computer_use_sessions WHERE business_id = ?",
      "DELETE FROM execution_leases WHERE business_id = ?",
      "DELETE FROM usage_limits WHERE business_id = ?",
      "DELETE FROM error_events WHERE business_id = ?",
      "DELETE FROM ai_usage WHERE business_id = ?",
      "DELETE FROM orchestrator_messages WHERE business_id = ?",
      "DELETE FROM orchestrator_step_tools WHERE business_id = ?",
      "DELETE FROM orchestrator_cancellations WHERE business_id = ?",
      "DELETE FROM orchestrator_steps WHERE business_id = ?",
      "DELETE FROM orchestrator_runs WHERE business_id = ?",
      "DELETE FROM workflow_run_steps WHERE business_id = ?",
      "DELETE FROM workflow_runs WHERE business_id = ?",
      "DELETE FROM activities WHERE business_id = ?",
      "DELETE FROM business_memory WHERE business_id = ?",
      "DELETE FROM workflows WHERE business_id = ?",
      "DELETE FROM tasks WHERE business_id = ?",
      "DELETE FROM agents WHERE business_id = ?",
      "DELETE FROM audit_log WHERE business_id = ?",
      "DELETE FROM business_memberships WHERE business_id = ?",
      "DELETE FROM sessions WHERE active_business_id = ?",
      "DELETE FROM businesses WHERE id = ?",
    ];
    /* D1 batch is transactional on the remote platform and on the local
       adapter, so a mid-way failure cannot leave a half-deleted tenant. */
    await this.db.batch(
      statements.map((sql) => this.db.prepare(sql).bind(businessId)),
    );
  }

  async businessOwnerCount(businessId) {
    const row = await this.first(
      "SELECT COUNT(*) AS count FROM business_memberships WHERE business_id = ? AND role = 'owner'",
      businessId,
    );
    return Number(row?.count || 0);
  }

  async countTenant(table, businessId) {
    const allowed = new Set([
      "agents",
      "agent_configs",
      "tasks",
      "documents",
      "document_chunks",
      "integrations",
      "tool_executions",
      "workflows",
      "orchestrator_runs",
      "n8n_workflows",
      "n8n_executions",
      "activities",
      "business_memory",
    ]);
    if (!allowed.has(table)) throw new Error("Unsupported tenant table.");
    const row = await this.first(
      `SELECT COUNT(*) AS count FROM ${table} WHERE business_id = ?`,
      businessId,
    );
    return Number(row?.count || 0);
  }

  async countAll(table) {
    const allowed = new Set([
      "businesses",
      "users",
      "tasks",
      "agents",
      "documents",
      "integrations",
      "background_jobs",
      "error_events",
      "tool_executions",
      "n8n_executions",
    ]);
    if (!allowed.has(table)) throw new Error("Unsupported table.");
    const row = await this.first(`SELECT COUNT(*) AS count FROM ${table}`);
    return Number(row?.count || 0);
  }

  parseJson(value, fallback = {}) {
    return parseJson(value, fallback);
  }

  /* ------------------------------------------------------- agent center */

  async listAgentProfiles(businessId) {
    return this.all(
      "SELECT * FROM agent_profiles WHERE business_id = ? ORDER BY created_at ASC",
      businessId,
    );
  }

  async getAgentProfile(businessId, agentKey) {
    return this.first(
      "SELECT * FROM agent_profiles WHERE business_id = ? AND agent_key = ? LIMIT 1",
      businessId,
      agentKey,
    );
  }

  async upsertAgentProfile({
    businessId,
    agentKey,
    description,
    roleLabel,
    permissionLevel,
    modelProvider,
    modelName,
    dailyTaskLimit,
    isCustom,
    userId,
    now,
  }) {
    await this.run(
      `INSERT INTO agent_profiles
         (business_id, agent_key, description, role_label, permission_level,
          model_provider, model_name, daily_task_limit, is_custom, created_by,
          created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(business_id, agent_key) DO UPDATE SET
         description = excluded.description,
         role_label = excluded.role_label,
         permission_level = excluded.permission_level,
         model_provider = excluded.model_provider,
         model_name = excluded.model_name,
         daily_task_limit = excluded.daily_task_limit,
         is_custom = excluded.is_custom,
         updated_at = excluded.updated_at`,
      businessId,
      agentKey,
      description ?? "",
      roleLabel ?? "",
      permissionLevel ?? "read_only",
      modelProvider || null,
      modelName || null,
      Number(dailyTaskLimit) || 0,
      isCustom ? 1 : 0,
      userId ?? null,
      now,
      now,
    );
    return this.getAgentProfile(businessId, agentKey);
  }

  async countAgentTasksToday(businessId, agentKey, sinceIso) {
    const row = await this.first(
      `SELECT COUNT(*) AS count FROM tasks
        WHERE business_id = ? AND agent_id IN (
          SELECT id FROM agents WHERE business_id = ? AND agent_key = ?
        ) AND created_at >= ?`,
      businessId,
      businessId,
      agentKey,
      sinceIso,
    );
    return Number(row?.count || 0);
  }

  /* Atomic admission for a daily task limit. The insert and the conditional
     conflict update are one statement, so two concurrent requests cannot both
     pass a count-then-insert check. Returns false when the limit is reached. */
  async claimAgentDailyTask({ businessId, agentKey, day, limit }) {
    if (!(Number(limit) > 0)) return true;
    const result = await this.run(
      `INSERT INTO agent_daily_usage (business_id, agent_key, day, used_count)
       VALUES (?, ?, ?, 1)
       ON CONFLICT(business_id, agent_key, day) DO UPDATE SET
         used_count = agent_daily_usage.used_count + 1
       WHERE agent_daily_usage.used_count < ?`,
      businessId,
      agentKey,
      day,
      Number(limit),
    );
    return Number(result?.meta?.changes ?? 0) === 1;
  }

  /* A quota claim that is not followed by a stored task is returned. Provider
     failures and user cancellations keep the claim because a task did exist. */
  async releaseAgentDailyTask({ businessId, agentKey, day }) {
    await this.run(
      `UPDATE agent_daily_usage
          SET used_count = MAX(used_count - 1, 0)
        WHERE business_id = ? AND agent_key = ? AND day = ?`,
      businessId,
      agentKey,
      day,
    );
  }

  async recordAgentEvent({
    businessId,
    agentId = null,
    agentKey,
    taskId = null,
    runKind = "task",
    runId = null,
    stage,
    status = "info",
    detail = "",
    payload = {},
    now,
  }) {
    await this.run(
      `INSERT INTO agent_events
         (id, business_id, agent_id, agent_key, task_id, run_kind, run_id,
          stage, status, detail, payload_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      crypto.randomUUID(),
      businessId,
      agentId,
      agentKey,
      taskId,
      runKind,
      runId,
      stage,
      status,
      String(detail || "").slice(0, 500),
      JSON.stringify(payload || {}),
      now,
    );
  }

  async listAgentEvents(businessId, { limit = 100, since = "", agentKey = "" } = {}) {
    const bounded = Math.min(Math.max(Number(limit) || 100, 1), 200);
    /* A timestamp alone can lose events written in the same millisecond or
       beyond a batch boundary. The cursor also carries SQLite rowid, which is
       monotonic for inserts. A legacy timestamp-only cursor still works. */
    const raw = String(since || "");
    const splitAt = raw.lastIndexOf("|");
    const cursorTime = splitAt > 0 ? raw.slice(0, splitAt) : raw;
    const cursorSeq = splitAt > 0 ? Number(raw.slice(splitAt + 1)) || -1 : -1;
    if (agentKey) {
      return this.all(
        `SELECT rowid AS event_seq, * FROM agent_events
          WHERE business_id = ? AND agent_key = ?
            AND (created_at > ? OR (created_at = ? AND rowid > ?))
          ORDER BY created_at ASC, rowid ASC LIMIT ?`,
        businessId,
        agentKey,
        cursorTime,
        cursorTime,
        cursorSeq,
        bounded,
      );
    }
    return this.all(
      `SELECT rowid AS event_seq, * FROM agent_events
        WHERE business_id = ?
          AND (created_at > ? OR (created_at = ? AND rowid > ?))
        ORDER BY created_at ASC, rowid ASC LIMIT ?`,
      businessId,
      cursorTime,
      cursorTime,
      cursorSeq,
      bounded,
    );
  }

  async listTaskEvents(businessId, taskId) {
    return this.all(
      `SELECT * FROM agent_events
        WHERE business_id = ? AND task_id = ? ORDER BY created_at ASC LIMIT 200`,
      businessId,
      taskId,
    );
  }

  async createTaskRuntime({
    taskId,
    businessId,
    agentKey,
    attempt = 1,
    retryOf = null,
    parentTaskId = null,
    modelProvider = null,
    modelName = null,
    correlationId = null,
    now,
  }) {
    await this.run(
      `INSERT INTO task_runtime
         (task_id, business_id, agent_key, attempt, retry_of, parent_task_id,
          model_provider, model_name, correlation_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      taskId,
      businessId,
      agentKey,
      attempt,
      retryOf,
      parentTaskId,
      modelProvider,
      modelName,
      correlationId,
      now,
      now,
    );
    return this.getTaskRuntime(businessId, taskId);
  }

  async getTaskRuntime(businessId, taskId) {
    return this.first(
      "SELECT * FROM task_runtime WHERE business_id = ? AND task_id = ? LIMIT 1",
      businessId,
      taskId,
    );
  }

  async markTaskRuntimeStarted(businessId, taskId, now) {
    await this.run(
      `UPDATE task_runtime SET started_at = COALESCE(started_at, ?), updated_at = ?
        WHERE business_id = ? AND task_id = ?`,
      now,
      now,
      businessId,
      taskId,
    );
  }

  async markTaskRuntimeFinished(businessId, taskId, now) {
    await this.run(
      `UPDATE task_runtime SET finished_at = ?, updated_at = ?
        WHERE business_id = ? AND task_id = ?`,
      now,
      now,
      businessId,
      taskId,
    );
  }

  /* A budget hold is not a finish. Clear a stale finish marker so the queue is
     visible as waiting, not as a completed task with an error. */
  async markTaskRuntimeQueued(businessId, taskId, now) {
    await this.run(
      `UPDATE task_runtime
          SET finished_at = NULL, cancelled_at = NULL, updated_at = ?
        WHERE business_id = ? AND task_id = ?`,
      now,
      businessId,
      taskId,
    );
  }

  async requestTaskCancel({ businessId, taskId, userId, now }) {
    await this.run(
      `UPDATE task_runtime
          SET cancel_requested_at = COALESCE(cancel_requested_at, ?),
              cancel_requested_by = COALESCE(cancel_requested_by, ?), updated_at = ?
        WHERE business_id = ? AND task_id = ?`,
      now,
      userId,
      now,
      businessId,
      taskId,
    );
    return this.getTaskRuntime(businessId, taskId);
  }

  async markTaskRuntimeCancelled(businessId, taskId, now) {
    await this.run(
      `UPDATE task_runtime
          SET cancelled_at = ?, finished_at = COALESCE(finished_at, ?), updated_at = ?
        WHERE business_id = ? AND task_id = ?`,
      now,
      now,
      now,
      businessId,
      taskId,
    );
  }

  /* -------------------------------------------------------- n8n operations */

  async createN8nOperation({
    id,
    businessId,
    kind,
    remoteId,
    input,
    status,
    approvalTaskId,
    idempotencyKey,
    userId,
    now,
  }) {
    await this.run(
      `INSERT INTO n8n_operations
         (id, business_id, kind, remote_id, input_json, status, approval_task_id,
          idempotency_key, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      businessId,
      kind,
      remoteId || null,
      JSON.stringify(input || {}),
      status,
      approvalTaskId || null,
      idempotencyKey || null,
      userId ?? null,
      now,
      now,
    );
    return this.getN8nOperation(businessId, id);
  }

  async getN8nOperation(businessId, id) {
    return this.first(
      "SELECT * FROM n8n_operations WHERE business_id = ? AND id = ? LIMIT 1",
      businessId,
      id,
    );
  }

  async getN8nOperationByApprovalTask(businessId, approvalTaskId) {
    return this.first(
      "SELECT * FROM n8n_operations WHERE business_id = ? AND approval_task_id = ? LIMIT 1",
      businessId,
      approvalTaskId,
    );
  }

  async findN8nOperationByIdempotency(businessId, idempotencyKey) {
    return this.first(
      "SELECT * FROM n8n_operations WHERE business_id = ? AND idempotency_key = ? LIMIT 1",
      businessId,
      idempotencyKey,
    );
  }

  async listN8nOperations(businessId, limit = 25) {
    return this.all(
      `SELECT * FROM n8n_operations WHERE business_id = ?
        ORDER BY created_at DESC LIMIT ?`,
      businessId,
      Math.min(Math.max(Number(limit) || 25, 1), 100),
    );
  }

  async updateN8nOperation({
    businessId,
    id,
    status,
    result,
    error,
    finishedAt,
    now,
  }) {
    await this.run(
      `UPDATE n8n_operations
          SET status = ?, result_json = COALESCE(?, result_json),
              error = ?, finished_at = COALESCE(?, finished_at), updated_at = ?
        WHERE business_id = ? AND id = ?`,
      status,
      result === undefined ? null : JSON.stringify(result || {}),
      error === undefined ? null : error,
      finishedAt || null,
      now,
      businessId,
      id,
    );
    return this.getN8nOperation(businessId, id);
  }

  /* The status guard is the concurrency boundary for an approved external
     mutation. Two approvals, retries or workers can never both dispatch it. */
  async claimN8nOperation({ businessId, id, now }) {
    const result = await this.run(
      `UPDATE n8n_operations SET status = 'running', updated_at = ?
        WHERE business_id = ? AND id = ? AND status = 'pending_approval'`,
      now,
      businessId,
      id,
    );
    return Number(result?.meta?.changes ?? 0) === 1;
  }

  /* ---------------------------------------------------- assistant history */

  async addAssistantMessage({
    id,
    businessId,
    userId,
    role,
    content,
    mode = null,
    agentKey = null,
    taskId = null,
    orchestrationId = null,
    status = "completed",
    errorCode = null,
    now,
  }) {
    await this.run(
      `INSERT INTO assistant_messages
         (id, business_id, user_id, role, content, mode, agent_key, task_id,
          orchestration_id, status, error_code, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      businessId,
      userId ?? null,
      role,
      String(content || "").slice(0, 20000),
      mode,
      agentKey,
      taskId,
      orchestrationId,
      status,
      errorCode,
      now,
    );
  }

  async listAssistantMessages(businessId, limit = 40) {
    const rows = await this.all(
      `SELECT * FROM assistant_messages WHERE business_id = ?
        ORDER BY created_at DESC LIMIT ?`,
      businessId,
      Math.min(Math.max(Number(limit) || 40, 1), 100),
    );
    return rows.reverse();
  }

  /* ------------------------------------------------------- owner secrets */

  async getOwnerSecret(name) {
    return this.first("SELECT * FROM owner_secrets WHERE name = ? LIMIT 1", name);
  }

  async upsertOwnerSecret({ name, secretEnc, userId, now }) {
    await this.run(
      `INSERT INTO owner_secrets (name, secret_enc, updated_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(name) DO UPDATE SET
         secret_enc = excluded.secret_enc,
         updated_by = excluded.updated_by,
         updated_at = excluded.updated_at`,
      name,
      secretEnc,
      userId ?? null,
      now,
      now,
    );
    return this.getOwnerSecret(name);
  }

  async deleteOwnerSecret(name) {
    await this.run("DELETE FROM owner_secrets WHERE name = ?", name);
  }
}

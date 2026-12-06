/* Durable background jobs.

   Cloudflare Workers cannot hold a request open indefinitely, and this project
   does not assume a separate queue binding exists. Jobs are persisted in D1,
   claimed with a lease and executed either from the scheduled handler or from
   waitUntil after the request that enqueued them. An expired lease is requeued,
   so a killed isolate cannot strand a job permanently. */

import { executeN8nTrigger } from "./n8n.js";
import { processDocument } from "./documents.js";
import { executeApprovedTool } from "./tools.js";

const LEASE_MS = 2 * 60 * 1000;

function nowIso() {
  return new Date().toISOString();
}

export async function runDueJobs({
  platformStore,
  env,
  limit = 5,
  now = nowIso(),
} = {}) {
  const summary = { claimed: 0, completed: 0, failed: 0, requeued: 0, errors: [] };
  const recovered = await platformStore.requeueExpiredJobs(now).catch(() => 0);
  if (recovered) summary.requeued += recovered;
  const leaseUntil = new Date(Date.now() + LEASE_MS).toISOString();
  for (let index = 0; index < Math.min(Math.max(limit, 1), 20); index += 1) {
    const job = await platformStore.claimDueJob(now, leaseUntil).catch(() => null);
    if (!job) break;
    summary.claimed += 1;
    try {
      const payload = JSON.parse(job.payload_json || "{}");
      if (job.kind === "n8n.trigger") {
        await executeN8nTrigger({
          platformStore,
          env,
          executionId: payload.executionId,
          now: nowIso(),
        });
      } else if (job.kind === "document.process") {
        await processDocument({
          platformStore,
          env,
          businessId: job.business_id,
          documentId: payload.documentId,
          now: nowIso(),
        });
      } else if (job.kind === "tool.execute") {
        await executeApprovedTool({
          platformStore,
          env,
          businessId: job.business_id,
          userId: payload.userId || null,
          approvalTaskId: payload.approvalTaskId,
          now: nowIso(),
        });
      } else {
        throw new Error(`Unknown job kind: ${job.kind}`);
      }
      await platformStore.finishJob(job.id, nowIso());
      summary.completed += 1;
    } catch (error) {
      const message = String(error?.message || "Job failed.").slice(0, 300);
      const attempts = Number(job.attempts || 0) + 1;
      const maxAttempts = Number(job.max_attempts || 3);
      const retry = attempts < maxAttempts;
      await platformStore.failJob({
        id: job.id,
        error: message,
        retry,
        runAt: new Date(Date.now() + attempts * 60 * 1000).toISOString(),
        now: nowIso(),
      });
      if (retry) {
        summary.requeued += 1;
      } else {
        summary.failed += 1;
        await platformStore.recordError({
          businessId: job.business_id,
          source: `job.${job.kind}`,
          code: error?.code || "JOB_FAILED",
          message,
          detail: { jobId: job.id },
          now: nowIso(),
        });
        summary.errors.push({ jobId: job.id, code: error?.code || "JOB_FAILED", message });
      }
    }
  }
  return summary;
}

export function pumpJobs(ctx, { platformStore, env, limit = 3 } = {}) {
  if (!ctx || typeof ctx.waitUntil !== "function") return;
  ctx.waitUntil(
    runDueJobs({ platformStore, env, limit }).catch((error) => {
      console.error(
        JSON.stringify({
          level: "error",
          event: "jobs.pump_failed",
          message: String(error?.message || "unknown"),
          at: nowIso(),
        }),
      );
    }),
  );
}

export async function enqueueDocumentJob({ platformStore, businessId, documentId, now = nowIso() }) {
  return platformStore.enqueueJob({
    id: crypto.randomUUID(),
    businessId,
    kind: "document.process",
    payload: { documentId },
    runAt: now,
    maxAttempts: 3,
    now,
  });
}

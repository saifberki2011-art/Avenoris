/* Durable background jobs.

   Cloudflare Workers cannot hold a request open indefinitely, and this project
   does not assume a separate queue binding exists. Jobs are persisted in D1,
   claimed with a lease and executed either from the scheduled handler or from
   waitUntil after the request that enqueued them. An expired lease is requeued,
   so a killed isolate cannot strand a job permanently. */

import { executeN8nTrigger } from "./n8n.js";
import { TenantStore } from "./store.js";
import { resumeQueuedTask } from "./agent-center.js";
import { recoverOrchestration, startQueuedOrchestration } from "./orchestrator.js";
import { notify, notifyPlatform } from "./push.js";
import {
  recoverWorkflow,
  startQueuedWorkflow,
  syncWorkflowRunFromOrchestration,
} from "./workflow-runner.js";

const LEASE_MS = 2 * 60 * 1000;

function nowIso() {
  return new Date().toISOString();
}

export async function runDueJobs({
  platformStore,
  env,
  limit = 5,
  now = nowIso(),
  executeBusinessAi = null,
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
      } else if (job.kind === "orchestration.start") {
        if (typeof executeBusinessAi !== "function") {
          throw Object.assign(new Error("Queued orchestration needs the AI runtime."), {
            code: "EXECUTION_AI_UNAVAILABLE",
          });
        }
        await platformStore.updateJobProgress({
          id: job.id,
          leaseToken: job.lease_token,
          progress: { runId: payload.runId, stage: "planning" },
          now: nowIso(),
        });
        const started = await startQueuedOrchestration({
          store: new TenantStore(env.DB),
          platformStore,
          env,
          businessId: job.business_id,
          runId: payload.runId,
          executeBusinessAi,
          now: nowIso(),
        });
        await platformStore.updateJobProgress({
          id: job.id,
          leaseToken: job.lease_token,
          progress: { runId: payload.runId, stage: "executed", result: started },
          now: nowIso(),
        });
      } else if (job.kind === "workflow.start") {
        if (typeof executeBusinessAi !== "function") {
          throw Object.assign(new Error("Queued workflow needs the AI runtime."), {
            code: "EXECUTION_AI_UNAVAILABLE",
          });
        }
        await platformStore.updateJobProgress({
          id: job.id,
          leaseToken: job.lease_token,
          progress: { runId: payload.runId, stage: "executing" },
          now: nowIso(),
        });
        const started = await startQueuedWorkflow({
          store: new TenantStore(env.DB),
          env,
          businessId: job.business_id,
          runId: payload.runId,
          executeBusinessAi,
          now: nowIso(),
        });
        await platformStore.updateJobProgress({
          id: job.id,
          leaseToken: job.lease_token,
          progress: { runId: payload.runId, stage: "executed", result: started },
          now: nowIso(),
        });
      } else if (job.kind === "ai.task_resume") {
        if (typeof executeBusinessAi !== "function") {
          throw Object.assign(new Error("The held task needs the AI runtime."), {
            code: "EXECUTION_AI_UNAVAILABLE",
          });
        }
        const resumed = await resumeQueuedTask({
          store: new TenantStore(env.DB),
          platformStore,
          businessId: job.business_id,
          taskId: payload.taskId,
          options: { executeBusinessAi },
          now: nowIso(),
        });
        await platformStore.updateJobProgress({
          id: job.id,
          leaseToken: job.lease_token,
          progress: { taskId: payload.taskId, stage: "resumed", result: resumed },
          now: nowIso(),
        });
      } else if (job.kind === "workflow.watch") {
        const run = await platformStore.first(
          "SELECT * FROM workflow_runs WHERE business_id = ? AND id = ? LIMIT 1",
          job.business_id,
          payload.runId,
        );
        if (!run || ["completed", "failed", "cancelled", "needs_approval"].includes(run.status)) {
          await platformStore.finishJob(job.id, nowIso(), job.lease_token);
          summary.completed += 1;
          continue;
        }
        const workflowLease = await platformStore.first(
          "SELECT lease_until FROM execution_leases WHERE run_kind = 'workflow' AND run_id = ? AND business_id = ?",
          run.id,
          job.business_id,
        );
        if (
          Date.parse(run.updated_at) > Date.now() - 90 * 1000 ||
          (workflowLease && Date.parse(workflowLease.lease_until) > Date.now())
        ) {
          await platformStore.failJob({
            id: job.id,
            error: "The workflow is still running; recovery check deferred.",
            retry: true,
            runAt: new Date(Date.now() + 60 * 1000).toISOString(),
            now: nowIso(),
            leaseToken: job.lease_token,
          });
          summary.requeued += 1;
          continue;
        }
        if (typeof executeBusinessAi !== "function") {
          throw Object.assign(new Error("Recovery needs the AI runtime."), {
            code: "RECOVERY_AI_UNAVAILABLE",
          });
        }
        await platformStore.updateJobProgress({
          id: job.id,
          leaseToken: job.lease_token,
          progress: { runId: run.id, stage: "recovering", priorStatus: run.status },
          now: nowIso(),
        });
        const runStore = new TenantStore(env.DB);
        const recovered = run.orchestration_id
          ? await recoverOrchestration({
              store: runStore,
              platformStore,
              env,
              businessId: job.business_id,
              runId: run.orchestration_id,
              executeBusinessAi,
              now: nowIso(),
            }).then(async (result) => {
              await syncWorkflowRunFromOrchestration(
                runStore,
                job.business_id,
                run.orchestration_id,
                { env },
              ).catch(() => null);
              return result;
            })
          : await recoverWorkflow({
              store: runStore,
              env,
              businessId: job.business_id,
              runId: run.id,
              executeBusinessAi,
              now: nowIso(),
            });
        await platformStore.updateJobProgress({
          id: job.id,
          leaseToken: job.lease_token,
          progress: { runId: run.id, stage: "recovered", result: recovered },
          now: nowIso(),
        });
      } else if (job.kind === "orchestration.watch") {
        const run = await platformStore.first(
          "SELECT * FROM orchestrator_runs WHERE business_id = ? AND id = ? LIMIT 1",
          job.business_id,
          payload.runId,
        );
        if (!run || ["completed", "failed", "cancelled", "needs_approval", "needs_review"].includes(run.status)) {
          summary.completed += 1;
          await platformStore.finishJob(job.id, nowIso(), job.lease_token);
          continue;
        }
        const orchestrationLease = await platformStore.first(
          "SELECT lease_until FROM execution_leases WHERE run_kind = 'orchestration' AND run_id = ? AND business_id = ?",
          run.id,
          job.business_id,
        );
        if (
          Date.parse(run.updated_at) > Date.now() - 90 * 1000 ||
          (orchestrationLease && Date.parse(orchestrationLease.lease_until) > Date.now())
        ) {
          // The original request is still working; check again later without
          // treating this as a failed attempt.
          await platformStore.failJob({
            id: job.id,
            error: "The orchestration is still running; recovery check deferred.",
            retry: true,
            runAt: new Date(Date.now() + 60 * 1000).toISOString(),
            now: nowIso(),
            leaseToken: job.lease_token,
          });
          summary.requeued += 1;
          continue;
        }
        if (typeof executeBusinessAi !== "function") {
          throw Object.assign(new Error("Recovery needs the AI runtime."), {
            code: "RECOVERY_AI_UNAVAILABLE",
          });
        }
        await platformStore.updateJobProgress({
          id: job.id,
          leaseToken: job.lease_token,
          progress: { runId: run.id, stage: "recovering", priorStatus: run.status },
          now: nowIso(),
        });
        const recovered = await recoverOrchestration({
          store: new TenantStore(env.DB),
          platformStore,
          env,
          businessId: job.business_id,
          runId: run.id,
          executeBusinessAi,
          now: nowIso(),
        });
        await platformStore.updateJobProgress({
          id: job.id,
          leaseToken: job.lease_token,
          progress: { runId: run.id, stage: "recovered", result: recovered },
          now: nowIso(),
        });
      } else {
        throw Object.assign(new Error(`Unknown job kind: ${job.kind}`), {
          code: "JOB_KIND_UNKNOWN",
        });
      }
      await platformStore.finishJob(job.id, nowIso(), job.lease_token);
      summary.completed += 1;
    } catch (error) {
      const message = String(error?.message || "Job failed.").slice(0, 300);
      /* claimDueJob already incremented attempts before this handler ran. */
      const attempts = Number(job.attempts || 1);
      const maxAttempts = Number(job.max_attempts || 3);
      const retry = attempts < maxAttempts;
      await platformStore.failJob({
        id: job.id,
        error: message,
        retry,
        runAt: new Date(Date.now() + attempts * 60 * 1000).toISOString(),
        now: nowIso(),
        leaseToken: job.lease_token,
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
        if (job.business_id) {
          await notify({
            platformStore,
            env,
            businessId: job.business_id,
            category: "critical_error",
            dedupeKey: `job:${job.id}:failed`,
            title: "Avenoris — Background job failed",
            body: "A background job failed after its retries. Open Avenoris to inspect the error.",
            url: "/os/#monitoring",
            severity: "critical",
            audience: "business",
          }).catch(() => null);
          await notifyPlatform({
            platformStore,
            env,
            category: "critical_error",
            dedupeKey: `job:${job.id}:failed`,
            title: "Avenoris — Background job failed",
            body: "A background job failed. Open the Agency Center to inspect it.",
            url: "/os/#platform",
            severity: "critical",
            sourceBusinessId: job.business_id,
          }).catch(() => null);
        }
        summary.errors.push({ jobId: job.id, code: error?.code || "JOB_FAILED", message });
      }
    }
  }
  return summary;
}


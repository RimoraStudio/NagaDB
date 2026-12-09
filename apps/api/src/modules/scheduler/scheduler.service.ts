import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { config } from "../../config.js";

export interface SchedulerTask {
  /** Stable identifier; also used for overlap protection. */
  name: string;
  intervalMs: number;
  run: () => Promise<unknown> | unknown;
  /** Run once as soon as the scheduler starts (default false). */
  immediate?: boolean;
}

/**
 * Single owner of every periodic background task.
 *
 * Before this service each module started its own `setInterval`, which meant a
 * second API replica duplicated metrics sampling, backup scheduling, billing
 * polling and audit retention. Tasks are now registered here and only start
 * when the process is allowed to run background work
 * (`NAGADB_BACKGROUND_WORKERS`, default on). HTTP-only replicas set it to
 * `off`; the same switch will host a real leader lock once the registry has
 * one.
 */
@Injectable()
export class SchedulerService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(SchedulerService.name);
  private readonly tasks: SchedulerTask[] = [];
  private readonly timers = new Map<string, NodeJS.Timeout>();
  private readonly running = new Set<string>();
  private started = false;

  register(task: SchedulerTask) {
    if (!config.backgroundWorkers) return;
    if (this.tasks.some((t) => t.name === task.name)) return;
    this.tasks.push(task);
    if (this.started) this.start(task);
  }

  onModuleInit() {
    if (!config.backgroundWorkers) {
      this.log.log("background workers disabled (NAGADB_BACKGROUND_WORKERS=off)");
      return;
    }
    this.started = true;
    for (const task of this.tasks) this.start(task);
  }

  onModuleDestroy() {
    for (const timer of this.timers.values()) clearInterval(timer);
    this.timers.clear();
    this.started = false;
  }

  private start(task: SchedulerTask) {
    if (this.timers.has(task.name)) return;
    const kickoff = () => void this.run(task);
    if (task.immediate) kickoff();
    const timer = setInterval(kickoff, task.intervalMs);
    timer.unref();
    this.timers.set(task.name, timer);
  }

  private async run(task: SchedulerTask) {
    // Long tasks (backups) must not overlap the next tick.
    if (this.running.has(task.name)) return;
    this.running.add(task.name);
    try {
      await task.run();
    } catch (error) {
      this.log.warn(
        `scheduled task "${task.name}" failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    } finally {
      this.running.delete(task.name);
    }
  }
}

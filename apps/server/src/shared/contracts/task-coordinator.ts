export type Task = () => Promise<void>;

export class TaskCoordinator {
  private readonly tasks = new Set<Promise<void>>();

  async run(task: Task): Promise<void> {
    const execution = Promise.resolve().then(task);
    this.tasks.add(execution);
    try {
      await execution;
    } finally {
      this.tasks.delete(execution);
    }
  }

  async waitForCompletion(): Promise<void> {
    // Why: Tasks spawned while waiting (for example a flush scheduling its next batch) must finish too, so drain until none remain.
    while (this.tasks.size > 0) {
      await Promise.allSettled(this.tasks);
    }
  }
}

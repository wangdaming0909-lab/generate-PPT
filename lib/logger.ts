import { GenerationLogEntry } from "./types";

export class TaskLogger {
  private readonly entries: GenerationLogEntry[] = [];

  add(stage: string, level: GenerationLogEntry["level"], message: string, meta?: Record<string, unknown>) {
    const entry: GenerationLogEntry = {
      timestamp: new Date().toISOString(),
      stage,
      level,
      message,
      meta,
    };
    this.entries.push(entry);
  }

  info(stage: string, message: string, meta?: Record<string, unknown>) {
    this.add(stage, "info", message, meta);
  }

  warn(stage: string, message: string, meta?: Record<string, unknown>) {
    this.add(stage, "warn", message, meta);
  }

  error(stage: string, message: string, meta?: Record<string, unknown>) {
    this.add(stage, "error", message, meta);
  }

  toJSON() {
    return [...this.entries];
  }
}

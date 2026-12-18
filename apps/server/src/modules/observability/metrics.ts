export interface MetricsSnapshot {
  uptimeSeconds: number;
  matchesPerHour: number;
  totalMatchesCompleted: number;
  verificationTotal: number;
  verificationPassRate: number;
  disputeRate: number;
  averageScanTimeMs: number;
  errorsRecorded: number;
}

export class ObservabilityTracker {
  private readonly startedAtMs = Date.now();
  private readonly matchCompletedAt: number[] = [];
  private totalMatchesCompleted = 0;
  private verificationTotal = 0;
  private verificationPassed = 0;
  private disputesCount = 0;
  private readonly scanLatenciesMs: number[] = [];
  private errorsRecorded = 0;

  constructor(private readonly errorWebhookUrl?: string) {}

  recordMatchCompleted(disputed: boolean): void {
    const now = Date.now();
    this.totalMatchesCompleted += 1;
    this.matchCompletedAt.push(now);
    if (disputed) this.disputesCount += 1;
    // Prune timestamps older than 1 hour.
    const cutoff = now - 3_600_000;
    while (this.matchCompletedAt.length > 0 && this.matchCompletedAt[0]! < cutoff) {
      this.matchCompletedAt.shift();
    }
  }

  recordVerification(passed: boolean, avgFrameMs?: number): void {
    this.verificationTotal += 1;
    if (passed) this.verificationPassed += 1;
    if (avgFrameMs !== undefined && Number.isFinite(avgFrameMs)) {
      this.scanLatenciesMs.push(avgFrameMs);
      if (this.scanLatenciesMs.length > 500) this.scanLatenciesMs.shift();
    }
  }

  reportError(context: string, err: unknown): void {
    this.errorsRecorded += 1;
    const message = err instanceof Error ? err.message : String(err);
    const payload = {
      level: "error",
      timestamp: new Date().toISOString(),
      context,
      message,
      stack: err instanceof Error ? err.stack : undefined,
    };
    console.error(JSON.stringify(payload));

    if (this.errorWebhookUrl) {
      void fetch(this.errorWebhookUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      }).catch(() => {
        // Error hook must never crash the main request path.
      });
    }
  }

  getSnapshot(): MetricsSnapshot {
    const now = Date.now();
    const cutoff = now - 3_600_000;
    const matchesLastHour = this.matchCompletedAt.filter((t) => t >= cutoff).length;
    const avgScan =
      this.scanLatenciesMs.length > 0
        ? this.scanLatenciesMs.reduce((a, b) => a + b, 0) / this.scanLatenciesMs.length
        : 0;

    return {
      uptimeSeconds: Math.floor((now - this.startedAtMs) / 1000),
      matchesPerHour: matchesLastHour,
      totalMatchesCompleted: this.totalMatchesCompleted,
      verificationTotal: this.verificationTotal,
      verificationPassRate:
        this.verificationTotal > 0
          ? Number((this.verificationPassed / this.verificationTotal).toFixed(4))
          : 1,
      disputeRate:
        this.totalMatchesCompleted > 0
          ? Number((this.disputesCount / this.totalMatchesCompleted).toFixed(4))
          : 0,
      averageScanTimeMs: Number(avgScan.toFixed(2)),
      errorsRecorded: this.errorsRecorded,
    };
  }
}

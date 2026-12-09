package org.saplingagent.android;

/**
 * Decides whether the standalone service keeps the CPU awake for AI work.
 * The lock is held while the project reports active AI runs and is released
 * only after a confirmed idle report. An unreadable status keeps the current
 * decision; the lock's own timeout bounds it if the runtime stops answering.
 */
final class AiWakePolicy {
    enum Decision { HOLD, RELEASE, KEEP }

    /** @param activeRuns active AI runs reported by the project, or null when the status is unavailable */
    static Decision decide(Integer activeRuns) {
        if (activeRuns == null) return Decision.KEEP;
        return activeRuns > 0 ? Decision.HOLD : Decision.RELEASE;
    }

    private AiWakePolicy() { }
}

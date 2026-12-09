package org.saplingagent.android;

final class RuntimeRecovery {
    enum Health { READY, STARTING, FAILED, ABSENT, UNCERTAIN }
    enum Action { SHOW_PAGE, KEEP_PAGE, CONNECTING, RECONNECTING, START, STOPPED, FAILED }

    private int misses;
    private int unavailableChecks;
    private boolean automaticStartAvailable = true;

    void resumed() {
        misses = 0;
        unavailableChecks = 0;
    }

    Action observe(Health health, boolean hasPage) {
        if (health == Health.READY || health == Health.STARTING || health == Health.FAILED) {
            automaticStartAvailable = false;
            resumed();
            if (health == Health.READY) return Action.SHOW_PAGE;
            return health == Health.FAILED ? Action.FAILED : Action.CONNECTING;
        }
        unavailableChecks++;
        misses = health == Health.ABSENT ? misses + 1 : 0;
        if (misses >= 2) {
            if (automaticStartAvailable && !hasPage) {
                automaticStartAvailable = false;
                return Action.START;
            }
            return Action.STOPPED;
        }
        if (hasPage && unavailableChecks < 3) return Action.KEEP_PAGE;
        return health == Health.ABSENT && !hasPage ? Action.CONNECTING : Action.RECONNECTING;
    }
}

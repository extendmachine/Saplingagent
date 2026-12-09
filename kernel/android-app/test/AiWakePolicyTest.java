package org.saplingagent.android;

import static org.saplingagent.android.AiWakePolicy.Decision;

public final class AiWakePolicyTest {
    public static void main(String[] args) {
        expect(AiWakePolicy.decide(1), Decision.HOLD);
        expect(AiWakePolicy.decide(3), Decision.HOLD);
        // Only a confirmed idle report releases the lock.
        expect(AiWakePolicy.decide(0), Decision.RELEASE);
        // An unreadable status (restart, slow response) keeps the current decision.
        expect(AiWakePolicy.decide(null), Decision.KEEP);
    }

    private static void expect(Decision actual, Decision expected) {
        if (actual != expected) throw new AssertionError("Expected " + expected + ", got " + actual);
    }
}

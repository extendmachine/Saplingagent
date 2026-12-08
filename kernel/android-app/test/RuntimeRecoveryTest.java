package org.saplingagent.android;

import static org.saplingagent.android.RuntimeRecovery.Action;
import static org.saplingagent.android.RuntimeRecovery.Health;

public final class RuntimeRecoveryTest {
    public static void main(String[] args) {
        coldStartNeedsTwoDefiniteMisses();
        delayedResponsesKeepTheChatPage();
        returningToAStoppedRuntimeOffersManualStart();
        knownStartupAndFailureDoNotLaunchAnotherProcess();
    }

    private static void coldStartNeedsTwoDefiniteMisses() {
        RuntimeRecovery recovery = new RuntimeRecovery();
        expect(recovery.observe(Health.ABSENT, false), Action.CONNECTING);
        expect(recovery.observe(Health.UNCERTAIN, false), Action.RECONNECTING);
        expect(recovery.observe(Health.ABSENT, false), Action.CONNECTING);
        expect(recovery.observe(Health.ABSENT, false), Action.START);
        expect(recovery.observe(Health.ABSENT, false), Action.STOPPED);
    }

    private static void delayedResponsesKeepTheChatPage() {
        RuntimeRecovery recovery = new RuntimeRecovery();
        expect(recovery.observe(Health.READY, false), Action.SHOW_PAGE);
        recovery.resumed();
        expect(recovery.observe(Health.UNCERTAIN, true), Action.KEEP_PAGE);
        expect(recovery.observe(Health.ABSENT, true), Action.KEEP_PAGE);
        expect(recovery.observe(Health.UNCERTAIN, true), Action.RECONNECTING);
        expect(recovery.observe(Health.READY, true), Action.SHOW_PAGE);
        expect(recovery.observe(Health.UNCERTAIN, true), Action.KEEP_PAGE);
    }

    private static void returningToAStoppedRuntimeOffersManualStart() {
        RuntimeRecovery recovery = new RuntimeRecovery();
        expect(recovery.observe(Health.READY, false), Action.SHOW_PAGE);
        recovery.resumed();
        expect(recovery.observe(Health.ABSENT, true), Action.KEEP_PAGE);
        expect(recovery.observe(Health.ABSENT, true), Action.STOPPED);
    }

    private static void knownStartupAndFailureDoNotLaunchAnotherProcess() {
        RuntimeRecovery recovery = new RuntimeRecovery();
        expect(recovery.observe(Health.STARTING, false), Action.CONNECTING);
        expect(recovery.observe(Health.FAILED, false), Action.FAILED);
        expect(recovery.observe(Health.ABSENT, false), Action.CONNECTING);
        expect(recovery.observe(Health.ABSENT, false), Action.STOPPED);
    }

    private static void expect(Action actual, Action expected) {
        if (actual != expected) throw new AssertionError("Expected " + expected + ", got " + actual);
    }
}

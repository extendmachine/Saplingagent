# Legacy shared AI compatibility

The project-local AI design does not start or contact the same-user account
manager introduced in 1.0.2. The two legacy import paths and their named
exports let an application Agent from that distribution still load after a
kernel-only update. They cannot discover accounts, read shared credentials or
start a manager. Existing project credentials and workspaces remain usable.
A project that only used the old shared default must choose its own AI scheme.

# Documentation

| Document | For |
|---|---|
| [Installing the admin console](install.md) | Operators: installed first, before the portal; the database, the roles, updates |
| [The host probe](host-probe.md) | Operators: the probe on every server, its certificate and port, which servers the console reads |
| [The schema platform](platform-schema.md) | Operators and developers: the operator's tables, who reads and writes them, the console without a portal |
| [Settings](configuration.md) | Operators: every setting the API reads from its environment, with its default |
| [Local development](development.md) | Developers: the setup, the core-schema snapshot, the checks, the public copy |
| [Development keys](development-keys.md) | Developers: the one rule for development keys, shared with the portal |
| [The platform handbook](handbooks/platform/README.md) | The platform team: every area of the console, page by page. The console shows it under **Help** |
| [Contributing](../CONTRIBUTING.md) | Contributors: licence, the rules that keep the console apart, code style |
| [Security](../SECURITY.md) | Everyone: how to report a vulnerability |

The contracts the console shares with the portal are described in the portal's repository:
[platform jobs](https://github.com/example-org/academy-portal/blob/main/docs/platform-jobs.md)
and [database consumers](https://github.com/example-org/academy-portal/blob/main/docs/database-consumers.md).
The decisions behind the split are the portal's
ADR 0261
and ADR 0264.

# Chapter 1: Getting Started

This handbook explains how the Acme deployment pipeline works. It is written for engineers who have already completed the onboarding checklist and have access to the staging environment.

## 1.1 Installing the toolchain

The toolchain ships as a single archive. Download it from the internal mirror, verify the checksum, and extract it into a directory that is on your PATH. The installer does not require administrator privileges on any supported platform.

- Download the archive for your operating system from the internal mirror.
- Verify the SHA-256 checksum before extracting anything.
- Extract the archive into a directory that already exists on your PATH.

### 1.2 First run

Run the command below to confirm that everything is wired up correctly. The first invocation creates a configuration directory in your home folder and prints a short summary of the detected environment.

1. Open a new terminal so that the updated PATH is picked up.
2. Run acme doctor and read the diagnostics report carefully.
3. Fix anything that the report marks as an error before continuing.

# Chapter 2: Environments

Acme runs three long-lived environments. Each one is provisioned from the same set of modules, but the sizing parameters and the retention windows are deliberately different so that a mistake in one tier cannot cascade into the next.

## 2.1 Comparison table

| Environment | Replicas | Retention |
| --- | --- | --- |
| Development | 1 | 3 days |
| Staging | 3 | 14 days |
| Production | 12 | 400 days |

Retention windows are enforced by a nightly job. If a job fails twice in a row the on-call engineer receives a page, because silent data loss is much more expensive than a false alarm.

### 2.2 Access control

Access is granted per environment and reviewed every quarter. Nobody keeps standing write access to production; elevated permissions are requested through the internal portal and expire automatically after eight hours.

# Chapter 3: Troubleshooting

Most incidents fall into a small number of categories. Before escalating, work through the checklist in this chapter, because roughly two thirds of reported problems are resolved by the first three steps alone.

- Check the status page before assuming the problem is local to your machine.
- Re-run the failing command with the verbose flag enabled.
- Collect the diagnostics bundle and attach it to the incident ticket.

## 3.1 Known issues

A small number of issues are known and already tracked. They are listed here so that you do not spend time reproducing something that the platform team is already working on.

The synchronisation service occasionally reports a spurious conflict when two clients write to the same key within the same millisecond. The conflict is harmless and the next successful write clears it.

# Appendix A: Glossary

The terms below appear throughout the handbook and are used with a specific meaning that may differ from their meaning elsewhere in the industry.

- Artifact: an immutable build output that is addressed by its content hash.
- Promotion: copying an artifact from one environment to the next without rebuilding it.
- Rollback: pointing an environment back at the previously promoted artifact.

Anything that is not defined here follows the definitions in the platform glossary, which is maintained separately and updated more frequently than this handbook.


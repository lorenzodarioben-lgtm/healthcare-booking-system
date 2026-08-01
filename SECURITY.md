# Security policy

## Supported code

Security fixes are assessed against the current `main` branch. This repository is
an engineering reference, not a certified clinical system or a hosted healthcare
service; do not submit real patient, credential, or production-environment data.

## Reporting a vulnerability

Please use [GitHub's private security advisory form](https://github.com/lorenzodarioben-lgtm/healthcare-booking-system/security/advisories/new) rather than opening a public issue. Include:

- a concise description and affected commit or path;
- safe, minimal reproduction steps;
- the impact you observed and any mitigation you tested; and
- contact details only if you want a follow-up.

Do not include passwords, access tokens, connection strings, personal health
information, or a proof of access to a real system. If the advisory form is not
available, open a public issue containing only a request for a private contact
channel—do not disclose the vulnerability details there.

## Handling and disclosure

Maintainers will acknowledge reports when they can, assess reproducibility and
impact, and coordinate a fix before public disclosure. No response or remediation
time is guaranteed. Reporters should avoid testing against systems they do not own
or have explicit permission to test, and should not disrupt services, exfiltrate
data, or access accounts or records beyond what is necessary for a safe report.

Once a fix is available, maintainers may publish a GitHub Security Advisory that
credits the reporter if they agree. The advisory will describe the affected code,
mitigation, and any required user action without exposing sensitive details.

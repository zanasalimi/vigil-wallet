# Security policy

Vigil has not been audited and is not intended to hold real funds. Use testnets.

## Reporting a vulnerability

Please report vulnerabilities privately through
[GitHub private vulnerability reporting](../../security/advisories/new).
Do not open a public issue, pull request or discussion.

Include what you found, how to reproduce it, and the impact you expect. You will get an
acknowledgement within 72 hours and a status update at least weekly until it is resolved.
Fixes are released before details are published, and reporters are credited unless they
prefer otherwise.

## Scope

In scope: the mobile app, the Rust crates, the API, and anything in this repository that
could expose keys, forge a server response, bypass a signing check or leak user data.

Out of scope: third-party RPC providers, public phishing lists, and issues that require a
rooted or jailbroken device the user has already compromised.

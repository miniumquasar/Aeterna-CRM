# Reporting a security problem

Email **debug-support@bitopi.co.uk** with "Security" in the subject. Say what you found, which version of AETERNA CRM it affects (Help → About), and how to reproduce it. Please don't include any client data.

We acknowledge reports within three working days and say what we will do. Fixes ship as a new full installer; every firm on a licence is told when one is needed.

How the app protects a practice's data — encryption, the audit log and its seals, sign-in, backups and licensing — is described in [docs/SECURITY.md](docs/SECURITY.md) and [docs/LICENSING.md](docs/LICENSING.md).

Never commit a signing key, a certificate, a password or a client's data to this repository. Every push is scanned for secrets.

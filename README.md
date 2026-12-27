# JARVIS AEGIS — v1.0.0-beta.6 Public

**Advanced Financial Intelligence & Risk Audit**

Precision. Protection. Intelligence.

An offline, paper-only risk audit skill for equity, spot and simulated USDT perpetual proposals. It does not execute orders, predict prices, or establish profitability. Developed collaboratively with JARVIS and Claude. MIT licensed.

## Installation
Download the repository ZIP from Code > Download ZIP. For a compatible agent skill importer, package the folder with SKILL.md and its supporting scripts and examples. See [SKILL.md](SKILL.md) for the workflow and schema. Live import has not been verified.

## Tests
Node.js 18+; no JavaScript dependencies.
```sh
node scripts/risk_audit.js --test
node scripts/target_split.js --test
python3 tests/reference_model.py 1 25000
node -e "const {audit}=require('./scripts/risk_audit'); const d=require('./examples/synthetic-paper.json'); console.log(audit(d,Date.parse(d.state.at)))"
```
The public edition removes private historical regression examples and internal instructions, while retaining the audit engine and fixed paper risk constraints. 489 risk and 207 split assertions passed in JavaScript before publication; Python CLI and live import were not rerun. The example is synthetic and must not be used as current data.

## Limitations
Known issue: the profile and venue are not fully bound, so verify both independently before relying on results. Input provenance, real order acceptance, liquidation, full ledger reconstruction and profitability are not verified. The perpetual profile has fixed AED/USDT paper limits, not universal trading rules. WAIT means investigate, never relax rules. No real trades.

See [LICENSE](LICENSE).

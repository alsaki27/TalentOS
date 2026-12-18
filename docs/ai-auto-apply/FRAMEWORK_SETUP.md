# Development framework setup

Recorded 2026-12-14. Scope: Codex project skills in this repository, no global skills or startup hooks. The OpenSpec executable is installed separately for this Windows account: `openspec.cmd --version` verified 2.4.1, and `openspec.cmd config set telemetry.enabled false` succeeded. There are no global skills or startup hooks. User authorized both repositories. Application runtime/dependencies, production controls, portal origins and recruiting stages are not changed by this setup.

| Framework | Installed pin | State |
|---|---|---|
| [BMAD](https://github.com/bmad-code-org/BMAD-METHOD) | Installer/modules 7.2.1; tag `v7.2.1`, source `5b9138e610fb5f9d16e302b4be3f5f031f440864` | Core-tools/method skills and official `_bmad/` runtime configured and verified current |
| [OpenSpec](https://github.com/Fission-AI/OpenSpec) | CLI 2.4.1; tag source `288182470c89874d098609396b98ce129ff4d4ab` | Initialized with seven Codex project skills, spec-driven schema and project context |
| [superpowers](https://github.com/obra/superpowers) | 7.1.0; source `522986dabe61efd8bee711a6ffe30df679cf6195` | Fifteen project-local source skills installed; 81 files verified against pinned Git blobs |

`skills-lock.json` is authoritative for BMAD source commits/content hashes. superpowers metadata and license are in `../../talentos-docs/SUPERPOWERS_INSTALL.json` and `../../talentos-docs/framework-attribution/superpowers-LICENSE.txt` relative to this folder. superpowers installation is skills-only: no native Codex plugin or Claude session hook was installed. Do not claim native plugin activation.

The frameworks support incremental enhancements to the existing working design and Auto Apply workflow. Their installation does not replace the product architecture or authorize application rewrites.

## Verified commands and discovery

Prerequisites: Node 22.20+, npm, Git; uv/Python for BMAD setup. Commands were run with `OPENSPEC_TELEMETRY=0` and `DO_NOT_TRACK=1` as appropriate. BMAD's `--no-telemetry` opts out of its child skills CLI telemetry; `--copy` avoids Windows symlink dependence.

```powershell
npx.cmd --yes bmad-method@7.2.1 install -m core-tools#v7.2.1,method#v7.2.1 -t codex -y --copy --no-telemetry
npx.cmd --yes @fission-ai/openspec@2.4.1 init --tools codex --scope project --profile core --no-animation --no-copilot-cloud
```

superpowers used the official Codex `skill-installer/scripts/install-skill-from-github.py` with `--repo obra/superpowers --ref 522986dabe61efd8bee711a6ffe30df679cf6195 --method download --dest <repo>/.agents/skills --path <all 15 skills/... paths>`. The complete skill names and installed hashes are in its metadata JSON. Verify existing destinations before restoring; the helper refuses overwrites. No downloaded instruction or hook was executed by installation.

Skills live under `.agents/skills/`. In a subsequent Codex turn, discover them from that directory and invoke the relevant skill. Files can be read directly in the current session; installed files alone do not prove the current skill catalog refreshed. Start with `using-superpowers/SKILL.md`, `bmad/SKILL.md`, and the relevant `openspec-*` skill. Current user instructions override framework workflows that would otherwise add unnecessary approval gates.

BMAD runtime was initialized with its official setup script after the user confirmed no dedicated design-system directory. Recorded settings: empty `design_system`, verified sibling-repository topology `polyrepo`, the repository name as project name, and `{project-root}/_bmad-output` as output folder. No runtime files were fabricated. Fresh official checks in both repositories returned `current:true`, `bmad_exists:true`, `pending_questions:[]`, no duplicates/unmet dependencies/problems, and no local issues or updates in the no-network startup check. Each project has 48 skill directories: 26 BMAD, seven OpenSpec and 15 superpowers. These setup results remain separate from application baseline results.

OpenSpec CLI inspection commands (use `--offline` once the pinned npm package is cached):

```powershell
npx.cmd --offline --yes @fission-ai/openspec@2.4.1 list --json
npx.cmd --offline --yes @fission-ai/openspec@2.4.1 status --change ai-apply-day12-baseline --json
npx.cmd --offline --yes @fission-ai/openspec@2.4.1 validate ai-apply-day12-baseline --type change --strict
```

Baseline artifacts describe C0.1 evidence collection, not completed tests or a product redesign. Do not check tasks complete until fresh evidence exists. Framework setup is separate from runtime readiness and owner decisions OD-1 through OD-13.

MIT attribution is preserved in `../../talentos-docs/framework-attribution/` for all three frameworks. BMAD license SHA-256: `0aa79baf6328b4a1e694ce10a12ffc36d7666554da128dff0e8fcda0fc536a66`; OpenSpec license SHA-256: `2351e1e9ba9604dfdd59e4fe588bbe98ee227057094ba72be40b94357d6fcbb2`. OpenSpec tag source was checked to declare package version 2.4.1.

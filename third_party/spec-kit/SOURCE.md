# Source and license record

- Repository: https://github.com/github/spec-kit
- Pinned commit: `f2010547121b3351e4923fe467205079e4593a32` (shallow clone)
- License checked at this commit: root `LICENSE` is MIT; no closer license file applies to the selected preset files. `extensions/template/LICENSE` is outside the selected paths and is not used.
- **Modified for open-instinct:** the local skill manifests and todo/task-agent workflow are independent, data-only adaptations.

## Taken

- `presets/lean/commands/speckit.constitution.md` — sha256 `56ca2ffc2938d04285adc8e0a7cc33164d7f0b8538d5b8aa70791de6ddb9f0a0`
- `presets/lean/commands/speckit.specify.md` — sha256 `9d68997ce418cc3293f66f946681bed0a33328c64a05757c0554ded19eec0ce2`
- `presets/lean/commands/speckit.plan.md` — sha256 `d4dbd594dc8ea9853583353cfc556ac419ffedf2300c207d4ce75c24debe2ab9`
- `presets/lean/commands/speckit.tasks.md` — sha256 `b363acd5cdbc3312b2fa03c763913515947feb214702281fe13355401ebd0210`
- `presets/lean/commands/speckit.implement.md` — sha256 `d50654ebfad997092a939d7020e546c48be47aa676c7ddeb90eb70b5cf20767c`
- `presets/self-test/templates/constitution-template.md` — sha256 `70e00709af58ecfb933b5f138eaa6779a57a1c463d11b0e1a9d30b0e4be303bc`
- `presets/self-test/templates/plan-template.md` — sha256 `513e5b5437b77c0eb0889a65f0a35f5c55e8a0b46134e52adec18d9062edb3f8`
- `presets/self-test/templates/tasks-template.md` — sha256 `d489949350e1e1111b892d50f384eb76a599280938830effa88d93c186dfeb9a`

## Reviewed and not taken

- `src/specify_cli/**`, `scripts/**`, `extensions/**` other than no selected files, and `presets/**` outside the eight listed paths: executable installer/catalog/integration machinery or unrelated material; not needed for local fixture workflows.
- `presets/self-test/commands/**` and `presets/self-test/preset.yml`: self-test scaffolding, not part of the selected lifecycle.
- `extensions/template/LICENSE`: separate path/license evidence, not applicable to the selected MIT preset files and not copied.
- All other repository paths were not imported.

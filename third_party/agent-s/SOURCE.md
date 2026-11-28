# Source review — simular-ai/Agent-S

- Repository: https://github.com/simular-ai/Agent-S
- Pinned commit: `4d0ea23881959656c92dcf1ff90019ff83f75455`
- License: Apache-2.0; exact upstream `LICENSE` is retained here (SHA-256 `43070e2d4e532684de521b885f385d0841030efa2b1a20bafb76133a5e1379c1`). No upstream `NOTICE` file was present at the pinned root.
- Files reviewed at the pinned commit (not retained as executable source):
  - `gui_agents/s1/aci/WindowsOSACI.py` — SHA-256 `e3a5ddeb944ea0dff5a0e88a137219cd89338aa3e9466720f9f9513d767e3196`; inspected method signatures/docstrings for click, type, scroll, hotkey, and wait.
  - `gui_agents/s1/cli_app.py` — SHA-256 `b0ef562ec2303eb7066e9bac02c0a93f4f759e4d54aba17ac8407b43f4b77270`; inspected the screenshot observation field.
- Adapted shapes: `click(element_id, num_clicks, button_type, hold_keys)`; `type(element_id?, text, overwrite, enter)`; `scroll(element_id, clicks)`; `hotkey(keys)` as a key shape; `wait(time)`; and the observation's `screenshot` field as screenshot metadata. Local fixtures are marked **Modified for open-instinct** and cap text, counts, scroll units, and wait seconds.
- Explicit exclusion: the reviewed ACI methods build or invoke `pyautogui` command strings, and the screenshot path captures the desktop. Those implementations were not copied, imported, executed, or tested; only their input signatures and observation-field shape informed inert JSON. Tests pass example data to a recording fake and return placeholder metadata only.

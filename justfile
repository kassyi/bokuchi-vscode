set windows-shell := ["pwsh.exe", "-NoLogo", "-NoProfile", "-Command"]

update-agents:
    npx --yes "git+ssh://git@github.com/kassyi/antigravity-global-agents.git" --copy
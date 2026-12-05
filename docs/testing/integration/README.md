# Functional regression checks

Start with the capability you changed. Use the owning test suite to exercise
the behavior, then choose the native or live scenario that needs a separate
environment. Record the package version, platform, evidence and outstanding
checks in the [release verification record](../release-verification.md).

| Looking for | Entry |
| --- | --- |
| SSH, temporary bastion, Tasks, PTY/curl and ZMODEM | [SSH and bastion](ssh-and-bastion.md) |
| Flow control, Wait Until, retry, history and sync | [Flow](flow.md) |
| API, environments, secrets, workspace exchange and Cloud Sync | [API and workspace](api-and-workspace.md) |
| SQL, Redis and MCP client/policy checks | [Database and MCP](database-and-mcp.md) |
| UI regressions, Windows WebView2 and 4 GB/RDP field measurements | [Desktop performance](desktop-performance.md) |
| Test locations, runners and discovery | [Testing layout](../testing-layout.md) |
| Browser smoke and screenshot capture | [Playwright](../playwright.md) |
| Installer, native UI and live-service scenarios | [Manual test cases](../manual-test-cases.md) |
| Protocols, ownership and feature contracts | [Context map](../../agents/START_HERE.md) |
| Earlier investigations and dated measurements | [Archive](../../archive/README.md) |

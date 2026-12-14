# App Shell Scope

Own workbench composition, workspace switcher wiring, module navigation,
command palette, diagnostics actions, and layout slots.

Mount features through their public interfaces. Use shared layout primitives
and pass props, callbacks, or children across the shell boundary. Keep
`DesktopApp.tsx` and its helpers focused on composition. The
[desktop entry point](../../apps/desktop/src/main.tsx) wires the shared i18n provider.

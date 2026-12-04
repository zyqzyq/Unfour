use super::*;
use serde_json::{json, to_value};

fn manager_patch(name: &str, command: &str) -> String {
    format!("# managed by DSH\n- id: mcp-manager\n  config:\n    servers:\n      {name}:\n        transport: stdio\n        command: '{command}'\n")
}

fn client_patch(command: &str) -> String {
    format!("- id: unfour-mcp\n  name: '@deepseek-ai/dsh-mcp-client'\n  config: {{serverName: unfour, transport: stdio, command: '{command}', args: []}}\n")
}

#[test]
fn unmatched_id_patches_require_an_actual_profile_insert() {
    let manager = manager_patch("unfour", ALIAS).replace(
        "- id: mcp-manager",
        "- id: custom-manager\n  name: '@deepseek-ai/dsh-mcp-manager'",
    );
    for (patch, source_layer) in [(manager, "profile"), (client_patch(ALIAS), "global")] {
        let root = tempdir().unwrap();
        let profile = init(root.path(), "web");
        let home = root.path().join("cordis.patch.yml");
        fs::write(&profile, "[]\n").unwrap();
        fs::write(&home, &patch).unwrap();
        let listed = list(root.path(), ALIAS).unwrap().profiles.pop().unwrap();
        assert_eq!(listed.status, McpClientStatus::NotConfigured);
        assert!(listed.source.is_none());

        for _ in 0..2 {
            let clicked = configure(root.path(), "web", ALIAS, true).unwrap();
            let listed = list(root.path(), ALIAS).unwrap().profiles.pop().unwrap();
            for result in [clicked, listed] {
                assert_eq!(result.status, McpClientStatus::Configured);
                let source = to_value(result.source.unwrap()).unwrap();
                assert_eq!(source["kind"], "client");
                assert_eq!(source["layer"], source_layer);
            }
            assert_eq!(
                fs::read_to_string(&profile).unwrap(),
                dsh_patch::snippet(ALIAS)
            );
            assert_eq!(
                fs::read_to_string(crate::mcp_client_config::backup_path(&profile)).unwrap(),
                "[]\n"
            );
            assert_eq!(fs::read_to_string(&home).unwrap(), patch);
        }
    }
}

#[test]
fn a_profile_override_before_the_generated_insert_is_skipped() {
    let root = tempdir().unwrap();
    let profile = init(root.path(), "web");
    let patch = "- id: unfour-mcp\n  disabled: true\n";
    fs::write(&profile, patch).unwrap();
    assert_eq!(
        list(root.path(), ALIAS).unwrap().profiles[0].status,
        McpClientStatus::NotConfigured
    );
    assert_eq!(
        configure(root.path(), "web", ALIAS, true).unwrap().status,
        McpClientStatus::Configured
    );
    assert_eq!(
        list(root.path(), ALIAS).unwrap().profiles[0].status,
        McpClientStatus::Configured
    );
    assert_eq!(
        fs::read_to_string(&profile).unwrap(),
        format!("{patch}{}", dsh_patch::snippet(ALIAS))
    );
}

#[test]
fn mismatched_name_cannot_convert_the_plugin_occupying_the_client_id() {
    let root = tempdir().unwrap();
    let profile = init(root.path(), "web");
    let home = root.path().join("cordis.patch.yml");
    let occupied = "- insert:\n    - id: unfour-mcp\n      name: some-other-plugin\n";
    let patch = client_patch(ALIAS);
    fs::write(&profile, occupied).unwrap();
    fs::write(&home, &patch).unwrap();
    for result in [
        list(root.path(), ALIAS).unwrap().profiles.pop().unwrap(),
        configure(root.path(), "web", ALIAS, true).unwrap(),
    ] {
        assert_eq!(result.status, McpClientStatus::Error);
        assert_eq!(
            to_value(result.source.unwrap()).unwrap(),
            json!({"kind": "client", "layer": "profile", "path": profile, "issue": "conflict"})
        );
    }
    assert_eq!(fs::read_to_string(&profile).unwrap(), occupied);
    assert_eq!(fs::read_to_string(&home).unwrap(), patch);
    assert!(!crate::mcp_client_config::backup_path(&profile).exists());
}

#[test]
fn a_named_disable_only_applies_to_a_matching_client() {
    let root = tempdir().unwrap();
    let profile = init(root.path(), "web");
    let home = root.path().join("cordis.patch.yml");
    let valid = dsh_patch::snippet(ALIAS);
    fs::write(&profile, &valid).unwrap();
    for (plugin, status, source) in [
        (
            "some-other-plugin",
            McpClientStatus::Configured,
            json!({"kind": "client", "layer": "profile", "path": profile}),
        ),
        (
            "@deepseek-ai/dsh-mcp-client",
            McpClientStatus::Error,
            json!({"kind": "client", "layer": "global", "path": home, "issue": "disabled"}),
        ),
    ] {
        let patch = format!("- id: unfour-mcp\n  name: '{plugin}'\n  disabled: true\n");
        fs::write(&home, &patch).unwrap();
        for result in [
            list(root.path(), ALIAS).unwrap().profiles.pop().unwrap(),
            configure(root.path(), "web", ALIAS, true).unwrap(),
        ] {
            assert_eq!(result.status, status);
            assert_eq!(to_value(result.source.unwrap()).unwrap(), source);
        }
        assert_eq!(fs::read_to_string(&profile).unwrap(), valid);
        assert_eq!(fs::read_to_string(&home).unwrap(), patch);
        assert!(!crate::mcp_client_config::backup_path(&profile).exists());
    }
}

#[test]
fn a_matching_global_config_override_can_block_the_prospective_client() {
    let root = tempdir().unwrap();
    let profile = init(root.path(), "web");
    let home = root.path().join("cordis.patch.yml");
    let patch = client_patch("other-command");
    fs::write(&home, &patch).unwrap();
    for result in [
        list(root.path(), ALIAS).unwrap().profiles.pop().unwrap(),
        configure(root.path(), "web", ALIAS, true).unwrap(),
    ] {
        assert_eq!(result.status, McpClientStatus::Error);
        assert_eq!(
            to_value(result.source.unwrap()).unwrap(),
            json!({"kind": "client", "layer": "global", "path": home, "issue": "conflict"})
        );
    }
    assert!(!profile.exists());
    assert_eq!(fs::read_to_string(&home).unwrap(), patch);
}

#[test]
fn native_manager_reports_its_server_key_and_preserves_the_file() {
    let root = tempdir().unwrap();
    let path = init(root.path(), "web");
    for (command, issue) in [(ALIAS, None), ("another-program", Some("conflict"))] {
        let patch = manager_patch("unfour", command);
        fs::write(&path, &patch).unwrap();
        let listed = list(root.path(), ALIAS).unwrap().profiles.pop().unwrap();
        let clicked = configure(root.path(), "web", ALIAS, true).unwrap();
        let expected = if issue.is_none() {
            McpClientStatus::Configured
        } else {
            McpClientStatus::Error
        };
        for result in [listed, clicked] {
            assert_eq!(result.status, expected);
            let source = to_value(result.source.unwrap()).unwrap();
            assert_eq!(source["kind"], "manager");
            assert_eq!(source["layer"], "profile");
            assert_eq!(source["path"], json!(path));
            assert_eq!(source["issue"], json!(issue));
        }
        assert_eq!(fs::read_to_string(&path).unwrap(), patch);
        assert!(!crate::mcp_client_config::backup_path(&path).exists());
    }
    let unrelated = manager_patch("github", "another-program");
    fs::write(&path, &unrelated).unwrap();
    assert_eq!(
        list(root.path(), ALIAS).unwrap().profiles[0].status,
        McpClientStatus::NotConfigured
    );
    configure(root.path(), "web", ALIAS, true).unwrap();
    assert_eq!(
        fs::read_to_string(&path).unwrap(),
        format!("{unrelated}{}", dsh_patch::snippet(ALIAS))
    );
}

#[test]
fn a_home_registration_satisfies_the_profile_without_creating_a_patch() {
    let root = tempdir().unwrap();
    let profile = init(root.path(), "desktop");
    let home = root.path().join("cordis.patch.yml");
    // The named mount is the documented manager composition form.
    let declared = format!("- insert:\n    - id: mcp\n      name: '@deepseek-ai/dsh-mcp-manager'\n      inject: [credentials]\n      config:\n        servers:\n          unfour:\n            transport: stdio\n            command: {ALIAS}\n            args: []\n            enabled: true\n");
    for (text, kind) in [
        (declared, "manager"),
        (manager_patch("unfour", ALIAS), "manager"),
        (dsh_patch::snippet(ALIAS), "client"),
        (
            dsh_patch::snippet(ALIAS).replace("id: unfour-mcp", "id: existing-client"),
            "client",
        ),
    ] {
        fs::write(&home, &text).unwrap();
        let listed = list(root.path(), ALIAS).unwrap().profiles.pop().unwrap();
        let clicked = configure(root.path(), "desktop", ALIAS, true).unwrap();
        for result in [listed, clicked] {
            assert_eq!(result.status, McpClientStatus::Configured);
            assert_eq!(result.config_path, profile);
            assert_eq!(
                to_value(result.source.unwrap()).unwrap(),
                json!({"kind": kind, "layer": "global", "path": home})
            );
        }
        assert_eq!(fs::read_to_string(&home).unwrap(), text);
        assert!(!profile.exists());
    }
}

#[test]
fn a_home_disable_blocks_both_a_prospective_and_an_existing_profile_client() {
    let root = tempdir().unwrap();
    let profile = init(root.path(), "web");
    let home = root.path().join("cordis.patch.yml");
    let disable = "# machine policy\n- id: unfour-mcp\n  disabled: true\n";
    fs::write(&home, disable).unwrap();
    for before in [None, Some(dsh_patch::snippet(ALIAS))] {
        if let Some(text) = &before {
            fs::write(&profile, text).unwrap();
        }
        let listed = list(root.path(), ALIAS).unwrap().profiles.pop().unwrap();
        let clicked = configure(root.path(), "web", ALIAS, true).unwrap();
        for result in [listed, clicked] {
            assert_eq!(result.status, McpClientStatus::Error);
            assert_eq!(
                to_value(result.source.unwrap()).unwrap(),
                json!({"kind": "client", "layer": "global", "path": home, "issue": "disabled"})
            );
        }
        assert_eq!(fs::read_to_string(&home).unwrap(), disable);
        assert_eq!(fs::read_to_string(&profile).ok(), before);
        assert!(!crate::mcp_client_config::backup_path(&profile).exists());
    }
}

#[test]
fn later_manager_config_replaces_the_entire_profile_servers_map() {
    let root = tempdir().unwrap();
    let profile = init(root.path(), "web");
    let home = root.path().join("cordis.patch.yml");
    fs::write(&profile, manager_patch("unfour", "other-command")).unwrap();
    fs::write(&home, manager_patch("unfour", ALIAS)).unwrap();
    assert_eq!(
        list(root.path(), ALIAS).unwrap().profiles[0].status,
        McpClientStatus::Configured
    );
    let replacement = manager_patch("github", "other-command");
    fs::write(&home, &replacement).unwrap();
    assert_eq!(
        list(root.path(), ALIAS).unwrap().profiles[0].status,
        McpClientStatus::NotConfigured
    );
    configure(root.path(), "web", ALIAS, true).unwrap();
    assert_eq!(
        list(root.path(), ALIAS).unwrap().profiles[0].status,
        McpClientStatus::Configured
    );
    assert_eq!(fs::read_to_string(&home).unwrap(), replacement);
}

#[test]
fn global_manager_conflicts_and_opaque_commands_are_never_copied_into_a_profile() {
    let root = tempdir().unwrap();
    let profile = init(root.path(), "web");
    let home = root.path().join("cordis.patch.yml");
    for patch in [
        manager_patch("unfour", "other-program"),
        manager_patch("unfour", ALIAS).replace(&format!("'{ALIAS}'"), &format!("!!js '{ALIAS}'")),
        format!("{}        enabled: false\n", manager_patch("unfour", ALIAS)),
        format!(
            "{}        url: https://example.org\n",
            manager_patch("unfour", ALIAS)
        ),
    ] {
        fs::write(&home, &patch).unwrap();
        for result in [
            list(root.path(), ALIAS).unwrap().profiles.pop().unwrap(),
            configure(root.path(), "web", ALIAS, true).unwrap(),
        ] {
            assert_eq!(result.status, McpClientStatus::Error);
            assert_eq!(
                to_value(result.source.unwrap()).unwrap(),
                json!({"kind": "manager", "layer": "global", "path": home, "issue": "conflict"})
            );
        }
        assert!(!profile.exists());
        assert_eq!(fs::read_to_string(&home).unwrap(), patch);
    }
}

#[test]
fn disabling_the_one_click_id_keeps_an_independent_registration_effective() {
    let root = tempdir().unwrap();
    let profile = init(root.path(), "web");
    let home = root.path().join("cordis.patch.yml");
    let disable = "- id: unfour-mcp\n  disabled: true\n";
    for (local, global, expected) in [
        (
            manager_patch("unfour", ALIAS),
            disable.to_owned(),
            "manager",
        ),
        (
            dsh_patch::snippet(ALIAS).replace("id: unfour-mcp", "id: my-client"),
            disable.to_owned(),
            "client",
        ),
        (
            "[]\n".into(),
            format!(
                "{disable}{}",
                dsh_patch::snippet(ALIAS).replace("id: unfour-mcp", "id: my-client")
            ),
            "client",
        ),
    ] {
        fs::write(&profile, &local).unwrap();
        fs::write(&home, &global).unwrap();
        let result = configure(root.path(), "web", ALIAS, true).unwrap();
        assert_eq!(result.status, McpClientStatus::Configured);
        assert_eq!(to_value(result.source.unwrap()).unwrap()["kind"], expected);
        assert_eq!(fs::read_to_string(&profile).unwrap(), local);
        assert_eq!(fs::read_to_string(&home).unwrap(), global);
    }
}

#[test]
fn a_custom_manager_mount_is_identified_by_plugin_name() {
    let root = tempdir().unwrap();
    let profile = init(root.path(), "web");
    let home = root.path().join("cordis.patch.yml");
    for (id, plugin, expected) in [
        (
            "custom-manager",
            "@deepseek-ai/dsh-mcp-manager",
            McpClientStatus::Configured,
        ),
        ("mcp", "some-other-plugin", McpClientStatus::NotConfigured),
        (
            "mcp-manager",
            "some-other-plugin",
            McpClientStatus::NotConfigured,
        ),
    ] {
        fs::write(
            &profile,
            format!("- insert:\n    - id: {id}\n      name: '{plugin}'\n"),
        )
        .unwrap();
        fs::write(
            &home,
            manager_patch("unfour", ALIAS).replace("- id: mcp-manager", &format!("- id: {id}")),
        )
        .unwrap();
        assert_eq!(
            list(root.path(), ALIAS).unwrap().profiles[0].status,
            expected
        );
    }
}
